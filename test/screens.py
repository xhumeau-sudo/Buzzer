"""Tests d'écran : joue une partie complète avec 18 joueurs simulés et capture chaque écran
(télé 1920×1080, téléphone 390×844, animateur), en vérifiant qu'aucun texte n'est coupé."""
import subprocess, sys, time, json, os
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8090'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/shots'
PIN = os.environ.get('ADMIN_PIN', '1234')
os.makedirs(OUT, exist_ok=True)
problems = []

# Repère les éléments dont le contenu déborde (texte coupé) ou qui sortent de l'écran.
CHECK = """() => {
  const out = [];
  const vw = innerWidth, vh = innerHeight;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
    if (el.closest('.hidden,.confetti,svg,.eq,.sheet')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const text = (el.childElementCount === 0 ? el.textContent : '').trim().slice(0, 40);
    const allowEllipsis = cs.textOverflow === 'ellipsis';
    if (el.childElementCount === 0 && text && !allowEllipsis && (el.scrollWidth > el.clientWidth + 2) && cs.overflow !== 'visible')
      out.push(['texte coupé (largeur)', el.className || el.tagName, text]);
    if (allowEllipsis && el.scrollWidth > el.clientWidth + 2) out.push(['tronqué par …', el.className || el.tagName, el.textContent.trim().slice(0, 40)]);
    if ((cs.overflowY === 'hidden' || cs.overflow === 'hidden') && el.scrollHeight > el.clientHeight + 3 && !el.closest('.media-box') && !['row'].includes(el.className.split(' ')[0]))
      out.push(['contenu coupé (hauteur)', el.className || el.tagName, (el.textContent || '').trim().slice(0, 40)]);
    if (document.body.classList.length >= 0 && document.documentElement.scrollHeight <= vh + 2 && (r.right > vw + 2 || r.left < -2 || r.bottom > vh + 2) && !el.closest('.zoom-emoji,#zoomEl,.media-box') && cs.position !== 'fixed')
      out.push(['hors écran', el.className || el.tagName, text || (el.textContent || '').trim().slice(0, 30)]);
  }
  if (document.documentElement.scrollWidth > vw + 1) out.push(['défilement horizontal', 'page', String(document.documentElement.scrollWidth)]);
  return out;
}"""


def shot(page, name, check=True):
    page.wait_for_timeout(350)
    page.screenshot(path=f'{OUT}/{name}.png')
    if check:
        for p in page.evaluate(CHECK):
            problems.append((name, *p))


def admin_click(admin, label):
    admin.get_by_role('button', name=label).first.click()
    admin.wait_for_timeout(250)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
    tv = browser.new_context(viewport={'width': 1920, 'height': 1080}).new_page()
    phone_ctx = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    kid = browser.new_context(**phone_ctx).new_page()
    adult = browser.new_context(**phone_ctx).new_page()
    small = browser.new_context(viewport={'width': 320, 'height': 568}, device_scale_factor=2, is_mobile=True, has_touch=True).new_page()
    admin = browser.new_context(**phone_ctx).new_page()
    errors = []
    for name, p in [('tv', tv), ('kid', kid), ('adult', adult), ('admin', admin), ('small', small)]:
        p.on('pageerror', lambda e, name=name: errors.append((name, str(e))))
        p.on('console', lambda m, name=name: errors.append((name, m.text)) if m.type == 'error' else None)

    # --- Accueil et télé vide ---
    home = browser.new_context(**phone_ctx).new_page()
    home.goto(URL + '/')
    shot(home, '00-accueil')
    tv.goto(URL + '/tv')
    shot(tv, '01-tv-son', check=False)
    tv.click('#soundBtn')
    shot(tv, '02-tv-attente-vide')

    # --- Animateur : connexion ---
    admin.goto(URL + '/admin')
    shot(admin, '03-admin-connexion')
    admin.fill('#pin', '0000')
    admin.click('#loginForm button')
    admin.wait_for_timeout(300)
    assert 'incorrect' in admin.inner_text('#loginErr'), 'le mauvais code doit être refusé'
    admin.fill('#pin', PIN)
    admin.click('#loginForm button')
    admin.wait_for_selector('#main:not(.hidden)')
    shot(admin, '04-admin-partie-vide')

    # --- Un enfant rejoint via le formulaire ---
    kid.goto(URL + '/play')
    kid.wait_for_selector('#go')
    shot(kid, '05-tel-rejoindre')
    kid.click('#go')
    assert 'prénom' in kid.inner_text('#err')
    kid.fill('#name', 'Zoé')
    kid.click('button[data-level=enfant]')
    kid.click('button[data-avatar="🦄"]')
    shot(kid, '06-tel-rejoindre-rempli')
    kid.click('#go')
    kid.wait_for_selector('#edit')
    shot(kid, '07-tel-attente')
    adult.goto(URL + '/play')
    adult.wait_for_selector('#go')
    adult.fill('#name', 'Papy Jean-Pierre')
    adult.click('button[data-level=adulte]')
    adult.click('#go')
    adult.wait_for_selector('#edit')
    small.goto(URL + '/play')
    small.wait_for_selector('#go')
    shot(small, '05b-petit-tel-rejoindre')
    small.fill('#name', 'Mamie')
    small.click('button[data-level=adulte]')
    small.click('#go')
    small.wait_for_selector('#edit')
    # Prénom déjà pris
    dup = browser.new_context(**phone_ctx).new_page()
    dup.goto(URL + '/play'); dup.wait_for_selector('#go')
    dup.fill('#name', 'zoé'); dup.click('button[data-level=ado]'); dup.click('#go'); dup.wait_for_timeout(300)
    assert 'déjà pris' in dup.inner_text('#err'), dup.inner_text('#err')
    dup.close()

    # --- 18 joueurs simulés ---
    bots = subprocess.Popen(['node', os.path.join(os.path.dirname(__file__), 'bots.js'), URL, '--fast'], stdout=subprocess.DEVNULL)
    tv.wait_for_function("document.querySelectorAll('.chip').length >= 21", timeout=15000)
    shot(tv, '08-tv-attente-21-joueurs')

    # --- Animateur : onglets ---
    admin.click('button[data-tab=players]')
    shot(admin, '09-admin-joueurs')
    admin.click('button[data-tab=setup]')
    shot(admin, '10-admin-reglages')
    admin.screenshot(path=f'{OUT}/10b-admin-reglages-complet.png', full_page=True)
    # Wi-Fi invités
    admin.fill('#ssid', 'Livebox-A1B2')
    admin.fill('#wpass', 'motdepasse;test')
    admin.click('#wifiForm button.btn')
    tv.wait_for_selector('.wifi-row')
    shot(tv, '11-tv-attente-wifi')
    # Mode équipes
    admin.click('button[data-mode=equipes]')
    admin.select_option('#teamCount', '3')
    admin.click('#saveCfg')
    tv.wait_for_selector('.team-col')
    shot(tv, '12-tv-attente-equipes')
    kid.wait_for_timeout(300)
    shot(kid, '13-tel-attente-equipe')
    kid.click('#meBtn')
    shot(kid, '14-tel-profil')
    kid.click('#cancel')
    admin.click('button[data-tab=players]')
    shot(admin, '15-admin-joueurs-equipes')
    admin.click('button[data-tab=setup]')

    # --- Manches de test : une de chaque type, en mode manuel pour capturer chaque écran ---
    cfg = {
        'mode': 'equipes', 'teamCount': 3, 'autoAdvance': False,
        'rounds': [
            {'type': 'culture', 'count': 3, 'theme': ''},
            {'type': 'zoom', 'count': 1, 'theme': ''},
            {'type': 'images', 'count': 1, 'theme': ''},
            {'type': 'blindtest', 'count': 1, 'theme': ''},
            {'type': 'buzzer', 'count': 2, 'source': 'blindtest'},
        ],
    }
    # L'ajout de manches par l'interface est testé plus bas ; ici on envoie la configuration directement.
    admin.evaluate("(cfg) => new Promise((res) => { const s = io({auth:{role:'admin'}}); s.on('connect', () => s.emit('login', {pin: '%s'}, () => s.emit('action', {type:'config', data: cfg}, (r) => { s.close(); res(r); }))); })" % PIN, cfg)
    admin.click('button[data-tab=game]')
    admin.wait_for_timeout(400)
    shot(admin, '16-admin-pret')
    admin_click(admin, '▶ Lancer la partie')

    def play_round(prefix, label, questions=1, wait_q=1300, kid_answer=True):
        tv.wait_for_selector('.round-title')
        shot(tv, f'{prefix}-tv-intro')
        shot(kid, f'{prefix}-tel-intro')
        admin_click(admin, '⏭ Commencer la manche') if admin.get_by_role('button', name='⏭ Commencer la manche').count() else tv.wait_for_selector('#timer', timeout=7000)
        for n in range(questions):
            tv.wait_for_selector('#timer', timeout=8000)
            tv.wait_for_timeout(wait_q)
            shot(tv, f'{prefix}-tv-question{n + 1}')
            shot(kid, f'{prefix}-tel-enfant-question{n + 1}')
            shot(adult, f'{prefix}-tel-adulte-question{n + 1}')
            shot(small, f'{prefix}-petit-tel-question{n + 1}')
            shot(admin, f'{prefix}-admin-question{n + 1}')
            if kid_answer and kid.locator('.choice').count():
                kid.locator('.choice').first.click()
                adult.locator('.choice').nth(3).click()
                kid.wait_for_timeout(300)
                shot(kid, f'{prefix}-tel-enfant-repondu{n + 1}')
            if admin.get_by_role('button', name='⏭ Afficher la réponse').count():
                admin_click(admin, '⏭ Afficher la réponse')
            tv.wait_for_selector('.revealed, .answer-label', timeout=30000)
            shot(tv, f'{prefix}-tv-reponse{n + 1}')
            shot(kid, f'{prefix}-tel-enfant-reponse{n + 1}')
            shot(adult, f'{prefix}-tel-adulte-reponse{n + 1}')
            shot(admin, f'{prefix}-admin-reponse{n + 1}')
            admin_click(admin, '⏭ Question suivante')
        tv.wait_for_selector('.board')
        tv.wait_for_timeout(1200)
        shot(tv, f'{prefix}-tv-classement')
        shot(kid, f'{prefix}-tel-classement')
        admin_click(admin, '⏭ Manche suivante')

    play_round('20-culture', 'culture', questions=3)
    play_round('21-zoom', 'zoom')
    play_round('22-photos', 'images')
    play_round('23-blindtest', 'blindtest')

    # --- Manche Buzzer ---
    tv.wait_for_selector('.round-title')
    shot(tv, '24-buzzer-tv-intro')
    admin_click(admin, '⏭ Commencer la manche')
    tv.wait_for_selector('#timer')
    shot(adult, '24-buzzer-tel-adulte-attente')
    shot(kid, '24-buzzer-tel-enfant-pret')
    kid.locator('#buzz').dispatch_event('pointerdown')
    tv.wait_for_selector('.buzzed')
    shot(tv, '24-buzzer-tv-buzz')
    shot(kid, '24-buzzer-tel-a-toi')
    shot(adult, '24-buzzer-tel-autre')
    shot(admin, '24-buzzer-admin-verdict')
    admin_click(admin, '✖ Fausse')
    kid.wait_for_timeout(300)
    shot(kid, '24-buzzer-tel-exclu')
    shot(tv, '24-buzzer-tv-reprise')
    # Un autre joueur (simulé ou non) finit par buzzer : on valide.
    admin.wait_for_selector('.buzzcard', timeout=40000)
    admin_click(admin, '✔ Bonne')
    tv.wait_for_selector('.answer-label')
    shot(tv, '24-buzzer-tv-reponse')
    shot(kid, '24-buzzer-tel-reponse')
    admin_click(admin, '⏭ Question suivante')
    # Pause
    tv.wait_for_selector('#timer')
    admin_click(admin, '⏸ Pause')
    shot(tv, '25-tv-pause', check=False)
    shot(admin, '25-admin-pause')
    admin_click(admin, '▶ Reprendre')
    admin.once('dialog', lambda d: d.accept())
    admin_click(admin, 'Terminer (podium)')
    tv.wait_for_selector('.podium')
    tv.wait_for_timeout(2500)
    shot(tv, '26-tv-podium', check=False)
    shot(kid, '26-tel-final')
    shot(admin, '26-admin-final')

    # --- Nouvelle partie en solo, enchaînement automatique, reprise après rechargement ---
    admin.once('dialog', lambda d: d.accept())
    admin_click(admin, 'Nouvelle partie')
    admin.click('button[data-tab=setup]')
    admin.click('button[data-mode=solo]')
    admin.click('#addRound')
    admin.click('#saveCfg')
    admin.wait_for_timeout(400)
    shot(admin, '27-admin-reglages-solo')
    tv.wait_for_selector('.players-grid')
    kid.reload()
    kid.wait_for_selector('#edit')  # le joueur retrouve sa place sans se réinscrire
    assert 'Zoé' in kid.inner_text('#meName')
    shot(tv, '28-tv-attente-solo')

    bots.terminate()
    browser.close()

print(f'{len(os.listdir(OUT))} captures dans {OUT}')
if errors:
    print('ERREURS JS :')
    for e in errors: print('  ', e)
if problems:
    print('PROBLÈMES DE MISE EN PAGE :')
    seen = set()
    for p in problems:
        if p in seen: continue
        seen.add(p); print('  ', p)
sys.exit(1 if errors or problems else 0)
