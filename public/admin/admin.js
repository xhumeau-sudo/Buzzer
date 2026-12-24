/* Buzzer — page animateur */
(function () {
  'use strict';
  const { $, $$, esc, LEVELS, LEVEL_ORDER, fmt } = Buzzer;

  Buzzer.noBackground = true; // la page animateur reste sobre pour rester lisible
  const socket = Buzzer.connect({ role: 'admin' });
  let state = null;
  let tab = 'game';
  let draft = null; // réglages en cours d'édition (non envoyés)
  let dirty = false;
  let rafId = null;
  let keys = { game: '', msg: '', myst: '', players: '', setup: '' };
  let pinCode = Buzzer.storage.get('pin') || ''; // gardé en mémoire : la navigation privée n'enregistre rien
  let playing = Buzzer.storage.get('hostPlays') === '1'; // l'animateur joue aussi : on masque les réponses

  const PHASES = { lobby: 'Salle d’attente', rules: 'Vidéo des règles', intro: 'Annonce de la manche', bet: 'Pari final', collect: 'Réponses secrètes (famille)', challenge: 'Défi « Dessine ou mime »', question: 'Question en cours', reveal: 'Réponse affichée', scores: 'Classement', final: 'Podium final' };
  const DIFFS = [[1, '★ Facile'], [2, '★★ Moyen'], [3, '★★★ Difficile'], [4, '🎓 Expert']];
  // Réglage d'un niveau sous forme de liste de difficultés cochées (« mix » = les trois classiques).
  const diffList = (v) => (Array.isArray(v) ? v.map(Number) : v === 'mix' || v === 'prog' ? [1, 2, 3] : [Number(v) || 1]);
  const SOURCES = { blindtest: 'Musique', zoom: 'Zoom mystère', images: 'Photos' };

  // ---------- Connexion ----------
  async function login(pin, silent) {
    const r = await Buzzer.emit(socket, 'login', { pin });
    if (r.ok) {
      pinCode = pin;
      Buzzer.storage.set('pin', pin);
      $('#login').classList.add('hidden');
      $('#main').classList.remove('hidden');
    } else if (!silent) {
      $('#loginErr').textContent = r.error || 'Connexion impossible.';
    } else if (!r.badPin) {
      // Réseau lent ou trop d'essais : le code enregistré reste bon, on réessaie un peu plus tard.
      setTimeout(() => { if (socket.connected) login(pin, true); }, 5000);
    } else {
      pinCode = '';
      Buzzer.storage.del('pin');
      $('#login').classList.remove('hidden');
      $('#main').classList.add('hidden');
    }
  }
  $('#loginForm').addEventListener('submit', (e) => { e.preventDefault(); login($('#pin').value.trim()); });
  socket.on('connect', () => { if (pinCode) login(pinCode, true); });

  async function act(type, data) {
    const r = await Buzzer.emit(socket, 'action', { type, data });
    if (!r.ok) Buzzer.toast(r.error || 'Action impossible.');
    return r.ok;
  }

  socket.on('state', (s) => {
    Buzzer.syncClock(s);
    state = s;
    if (!draft || !dirty) draft = draftFrom(s);
    render();
  });

  function draftFrom(s) {
    return {
      mode: s.mode,
      teamCount: s.teams.length,
      teamNames: s.teams.map((t) => t.name),
      rounds: s.rounds.filter((r) => !r.surprise).map((r) => ({ type: r.type, count: r.count, theme: r.theme || '', source: r.source || '' })),
      autoAdvance: s.autoAdvance,
      choiceCounts: { ...s.choiceCounts },
      buzzDelays: { ...s.buzzDelays },
      themesOff: (s.themesOff || []).slice(),
      difficulty: { ...s.difficulty },
      answerTime: s.answerTime,
      challengeTime: s.challengeTime,
      familyPrompts: (s.familyPrompts || []).slice(),
      bonuses: { ...(s.bonusConfig || s.bonuses || {}) },
      bonusesOn: s.bonusesOn !== false,
    };
  }

  // ---------- Onglets ----------
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    $$('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    for (const t of ['game', 'players', 'setup']) $('#tab-' + t).classList.toggle('hidden', t !== tab);
    render();
  }));

  function render() {
    if (!state) return;
    const n = state.players.filter((p) => p.connected).length;
    $('#pcount').textContent = `(${n})`;
    $('#phase').textContent = PHASES[state.phase] + (state.paused ? ' · en pause' : '');
    if (tab === 'game') renderGame();
    if (tab === 'players') renderPlayers();
    if (tab === 'setup') renderSetup();
  }

  // ---------- Onglet Partie ----------
  function renderGame() {
    const s = state;
    const q = s.question;
    const key = JSON.stringify([s.phase, s.paused, s.round, q && q.id, q && q.answered.length, q && q.buzz, s.solution, s.players.length, s.players.filter((p) => p.connected).length, s.autoAdvance, s.rounds, s.betting, s.collect, q && q.special, s.challenge, s.pendingChallenge, s.forceGold, q && [q.gold, q.cancelled, q.frozen], playing]);
    renderGameForms(s);
    if (key === keys.game) return;
    keys.game = key;
    const el = $('#gameLive');
    const connected = s.players.filter((p) => p.connected).length;
    let html = '';

    if (s.phase === 'lobby') {
      html += `<div class="card now">
        <div class="title">${connected} joueur${connected > 1 ? 's' : ''} connecté${connected > 1 ? 's' : ''}</div>
        <p class="hint">${s.rounds.length} manche${s.rounds.length > 1 ? 's' : ''} prévue${s.rounds.length > 1 ? 's' : ''} : ${s.rounds.map((r) => `${esc(r.icon)} ${esc(r.label)} (${r.count})`).join(' · ')}</p>
        <button class="btn big" data-act="start" ${connected ? '' : 'disabled'}>▶ Lancer la partie</button>
        ${connected ? '' : '<p class="hint">Les joueurs rejoignent en scannant le QR code affiché sur la télé.</p>'}
      </div>`;
    } else {
      const r = s.round;
      html += `<div class="card now">
        ${r ? `<h3>Manche ${r.index + 1}/${r.total} · ${esc(r.icon)} ${esc(r.label)}${r.theme ? ' · ' + esc(r.theme) : ''}</h3>` : ''}
        <div class="title">${esc(PHASES[s.phase])}${r && (s.phase === 'question' || s.phase === 'reveal') ? ` ${r.question}/${r.count}` : ''}</div>
        <div class="progress ${s.phase === 'final' ? 'hidden' : ''}"><i id="prog"></i></div>
        ${q && (s.phase === 'question' || s.phase === 'reveal') && (q.gold || q.finale || q.bet) ? `<p class="hint bonus-line">${q.gold ? '⭐ Question en or (×2) ' : ''}${q.finale ? '🏁 Finale (×3) ' : ''}${q.bet ? '🎲 Question du pari' : ''}</p>` : ''}
        ${s.phase === 'bet' && s.betting ? `<p class="hint">${s.betting.filter((p) => p.share).length}/${s.betting.length} ont misé</p>` : ''}`;
      const c = s.challenge;
      if (s.phase === 'challenge' && c) {
        html += `<div class="buzzcard"><div class="who">🎨 Défi de ${esc(c.avatar)} ${esc(c.name)} · ${c.fromBonus ? 'mise' : 'à gagner'} ${fmt(c.stake)} pts</div>
          <div class="solution">${playing ? 'Mot masqué (tu joues aussi)' : `Mot : <b>${esc(c.word || '')}</b> <span class="hint">${esc(c.category || '')}</span>`}</div>
          <p class="hint">${c.step === 'choose' ? 'Le joueur choisit : dessin ou mime…' : c.step === 'play' ? (c.mode === 'draw' ? '✏️ Il dessine' : '🎭 Il mime') : c.result && c.result.found ? `Trouvé par ${esc(c.result.finder.name)}` : 'Terminé'}</p>
          ${c.buzz.current ? `<div class="who">${esc(c.buzz.current.avatar)} ${esc(c.buzz.current.name)} propose une réponse</div><div class="grid2"><button class="btn green big" data-act="challengeJudge" data-ok="1">✔ Trouvé</button><button class="btn red big" data-act="challengeJudge" data-ok="0">✖ Non</button></div>` : ''}
          <button class="btn ghost sm" data-act="challengeStop" ${c.step === 'done' ? '' : 'data-confirm="Arrêter le défi sans points ?"'}>${c.step === 'done' ? '⏭ Reprendre la partie' : '✋ Arrêter le défi'}</button></div>`;
      } else if (q && q.buzz && q.buzz.current && s.phase === 'question') {
        html += `<div class="buzzcard"><div class="who">${esc(q.buzz.current.avatar)} ${esc(q.buzz.current.name)} a buzzé</div>
          <div class="solution">${playing ? 'Réponse masquée (tu joues aussi)' : `Bonne réponse : <b>${esc(s.solution || '')}</b>`}</div>
          <div class="grid2"><button class="btn green big" data-act="judge" data-ok="1">✔ Bonne</button><button class="btn red big" data-act="judge" data-ok="0">✖ Fausse</button></div></div>`;
      } else if (s.solution && s.phase === 'question' && playing) {
        html += '<div class="solution hint">Réponse masquée : tu joues aussi.</div>';
      } else if (s.solution && s.phase === 'question') {
        html += `<div class="solution">${typeof s.solution === 'string'
          ? `Réponse : <b>${esc(s.solution)}</b>`
          : LEVEL_ORDER.filter((lv) => s.solution[lv]).map((lv) => `<div>${LEVELS[lv].icon} <b>${esc(s.solution[lv])}</b></div>`).join('')}</div>`;
      }
      if (q && s.phase === 'question' && !q.buzz) html += `<p class="hint">${q.answered.length}/${connected} ont répondu</p>`;
      if (q && (s.phase === 'question' || s.phase === 'reveal')) html += '<button class="btn ghost sm" data-act="flag" data-confirm="Signaler cette question ? Elle ne sera plus posée, et tu pourras la faire corriger.">🚩 Signaler cette question</button>';
      if (s.pendingChallenge) {
        const pp = s.players.find((p) => p.id === s.pendingChallenge.playerId);
        html += `<p class="hint">🎨 ${esc(pp ? pp.name : '')} tente un défi (${fmt(s.pendingChallenge.stake)} pts) : il commence à l’étape suivante.</p>`;
      }
      if (s.phase !== 'final' && s.phase !== 'challenge') {
        const special = q && q.special;
        const nextLabel = special && special.step === 'write' && s.phase === 'question' ? 'Passer au vote' : q && q.type === 'bombe' && s.phase === 'question' ? 'Faire exploser la bombe' : { rules: 'Passer la vidéo des règles', intro: 'Commencer la manche', bet: 'Fermer les paris', collect: 'Commencer les questions', question: 'Afficher la réponse', reveal: 'Question suivante', scores: 'Manche suivante' }[s.phase];
        const waitingVerdict = q && q.buzz && q.buzz.current && s.phase === 'question';
        html += `<button class="btn big" data-act="next" ${s.paused || waitingVerdict ? 'disabled' : ''}>⏭ ${nextLabel}</button>
          <div class="grid2">
            <button class="btn ghost" data-act="${s.paused ? 'resume' : 'pause'}" ${waitingVerdict ? 'disabled' : ''}>${s.paused ? '▶ Reprendre' : '⏸ Pause'}</button>
            <button class="btn ghost" data-act="skipRound">Passer la manche</button>
          </div>`;
      } else if (s.phase === 'final') {
        html += '<p class="hint">La partie est terminée : le podium est affiché sur la télé.</p>';
      }
      html += '</div>';
      html += `<div class="card"><label class="check"><input type="checkbox" id="auto" ${s.autoAdvance ? 'checked' : ''}> Enchaîner automatiquement</label>
        <p class="hint">Décoché : c’est toi qui passes à la suite après chaque réponse.</p>
        <div class="grid2">
          ${s.phase !== 'final' ? '<button class="btn ghost sm" data-act="endGame" data-confirm="Terminer la partie et afficher le podium ?">Terminer (podium)</button>' : '<span></span>'}
          <button class="btn ghost sm" data-act="lobby" data-confirm="Revenir à la salle d’attente ? Les scores seront remis à zéro.">Nouvelle partie</button>
        </div></div>`;
      if (s.phase !== 'final') html += powersHtml(s, q);
    }
    el.innerHTML = html;
    progressLoop();
  }

  // Photos choisies, pas encore envoyées. mainSent : gros plan déjà reçu par le NAS, seul le plan large reste à envoyer.
  const myst = { main: null, wide: null, mainSent: '' };
  let mystBusy = false;
  let mystMsg = { text: '', bad: false }; // gardé hors de la page : elle est redessinée à chaque photo reçue
  function photoField(slot, label) {
    return `<div class="field">${label}<div class="grid2">
        <label class="btn ghost sm">📷 Prendre<input type="file" class="sr-file" data-slot="${slot}" accept="image/*" capture="environment"></label>
        <label class="btn ghost sm">🖼️ Galerie<input type="file" class="sr-file" data-slot="${slot}" accept="image/*"></label></div>
        <span class="myst-picked" id="picked-${slot}"></span></div>`;
  }

  // Formulaires de l'onglet Partie : à part du direct, pour qu'une saisie en cours ne cache jamais un joueur qui buzze.
  function renderGameForms(s) {
    const inGame = s.phase !== 'lobby' && s.phase !== 'final';
    const msgKey = JSON.stringify([inGame, s.tvMessage]);
    if (msgKey !== keys.msg && !(inGame && keys.msg && document.activeElement && document.activeElement.id === 'msgText')) {
      keys.msg = msgKey;
      $('#gameMsg').innerHTML = inGame ? messageHtml(s) : '';
    }
    const mystKey = String(s.counts.mystery);
    if (mystKey === keys.myst) return;
    // Photo choisie ou réponse en cours de saisie, pas encore envoyée.
    if (keys.myst && (mystBusy || myst.main || myst.wide || ['#mystAnswer', '#mystDecoys'].some((k) => $(k) && $(k).value))) return;
    keys.myst = mystKey;
    let html = '';
    html += `<form class="card" id="mystForm"><h2>📷 Photo mystère</h2>
      <p class="hint">Prends un objet de la maison : d’abord en très gros plan, puis en plan plus large. Sur la télé, le gros plan s’affiche, puis le plan large à mi-temps comme indice. ${s.counts.mystery} photo${s.counts.mystery > 1 ? 's' : ''} en réserve.</p>
      ${photoField('main', '1. Très gros plan')}
      ${photoField('wide', '2. Plan plus large (facultatif)')}
      <input id="mystAnswer" maxlength="60" placeholder="La bonne réponse (ex. une passoire)" autocomplete="off">
      <input id="mystDecoys" maxlength="400" placeholder="Fausses réponses, séparées par ; (ex. un tamis ; une râpe ; un entonnoir)" autocomplete="off">
      <p class="hint">Avec des fausses réponses, chacun choisit sur son téléphone (plus on répond tôt, plus on gagne). Sans, c’est au buzzer.</p>
      <div class="grid2"><button class="btn sm" id="mystSend" ${mystBusy ? 'disabled' : ''}>Envoyer la photo</button><button type="button" class="btn ghost sm" data-act="mysteryClear" data-confirm="Vider la réserve de photos mystère ?" ${s.counts.mystery ? '' : 'disabled'}>Vider la réserve</button></div>
      <p class="myst-status${mystMsg.bad ? ' bad' : ''}" id="mystStatus" role="status">${esc(mystMsg.text)}</p>
      <p class="hint">Ajoute ensuite une manche « 📷 Photo mystère » dans les réglages, ou pendant la partie entre deux manches.</p></form>`;
    html += `<div class="card"><label class="check"><input type="checkbox" id="playing" ${playing ? 'checked' : ''}> Je joue aussi (masquer les bonnes réponses ici)</label>
      <p class="hint">Rejoins la partie avec ton téléphone comme les autres ; cette page ne t’affichera plus les réponses.</p></div>`;
    $('#gameMyst').innerHTML = html;
  }

  // ---------- Pouvoirs de l'animateur ----------
  function powersHtml(s, q) {
    const inQ = q && s.phase === 'question';
    const goldLabel = inQ ? (q.gold ? '⭐ Question en or (active)' : '⭐ Celle-ci vaut double !') : s.forceGold ? '⭐ Prochaine en or ✔' : '⭐ Prochaine en or';
    return `<div class="card powers"><h2>Pouvoirs de l’animateur</h2>
      <div class="grid2">
        <button class="btn ghost sm" data-act="gold" ${inQ && q.gold ? 'disabled' : ''}>${goldLabel}</button>
        <button class="btn ghost sm" data-act="surprise" data-confirm="Ajouter une manche Buzzer éclair (3 questions) juste après celle-ci ?" ${s.availability.buzzer ? '' : 'disabled'}>⚡ Buzzer surprise</button>
        <button class="btn ghost sm" data-act="scoreAll" data-delta="100">🎁 +100 à tous</button>
        <button class="btn ghost sm" data-act="scoreAll" data-delta="-100">🌧 −100 à tous</button>
      </div>
      <button class="btn ghost sm" data-act="scoreAllCustom">✏️ Points à tous (montant au choix)</button>
      ${q && ['question', 'reveal'].includes(s.phase) && !q.cancelled ? '<button class="btn ghost sm" data-act="cancelQuestion" data-confirm="Annuler cette question ? Les points et les jokers joués dessus sont rendus.">🚫 Annuler la question (contestée)</button>' : ''}
      <p class="hint">Geler un joueur, lui offrir un joker ou lui lancer un défi « Dessine ou mime » : onglet Joueurs.</p></div>`;
  }

  function messageHtml(s) {
    return `<div class="card"><h2>Message sur la télé</h2>
      <form id="msgForm" class="msg-row"><input id="msgText" maxlength="120" placeholder="Message sur la télé (ex. Pause dessert ! 🍰)" value="${esc(s.tvMessage ? s.tvMessage.text : '')}"><button class="btn sm">📢 Afficher</button></form>
      ${s.tvMessage ? '<button class="btn ghost sm" data-act="message">Retirer le message</button>' : ''}</div>`;
  }

  // Montant libre : 500 pour donner, -250 pour retirer.
  function askPoints(who) {
    const t = prompt(`Combien de points pour ${who} ?\nEx. 500 pour donner, -250 pour retirer.`);
    if (t === null) return 0;
    const d = Math.round(Number(String(t).replace(/\s/g, '').replace(',', '.').replace('−', '-')));
    if (!Number.isFinite(d) || !d) { Buzzer.toast('Montant invalide'); return 0; }
    return Math.max(-100000, Math.min(100000, d));
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
    const type = b.dataset.act;
    if (type === 'judge') act('judge', { ok: b.dataset.ok === '1' });
    else if (type === 'challengeJudge') act('challengeJudge', { ok: b.dataset.ok === '1' });
    else if (type === 'scoreAll') act('scoreAll', { delta: Number(b.dataset.delta) });
    else if (type === 'scoreAllCustom') { const d = askPoints('tout le monde'); if (d) act('scoreAll', { delta: d }); }
    else if (type === 'playerCustom') { const d = askPoints(b.dataset.name); if (d) act('player', { id: b.dataset.id, scoreDelta: d }); }
    else if (type === 'message') act('message', { text: '' });
    else if (type === 'gold') act('gold', {}).then((ok) => ok && Buzzer.toast('⭐ Question en or !'));
    else if (type === 'freeze') act('freeze', { id: b.dataset.id }).then((ok) => ok && Buzzer.toast('❄️ C’est noté'));
    else if (type === 'challenge') act('challenge', { id: b.dataset.id });
    else if (type === 'gift') act('gift', { id: b.dataset.id }).then((ok) => ok && Buzzer.toast('🎁 Cadeau envoyé'));
    else if (type === 'shortTime') act('shortTime', { id: b.dataset.id });
    else if (type === 'player') act('player', { id: b.dataset.id, scoreDelta: Number(b.dataset.delta) });
    else if (type === 'kick') act('kick', { id: b.dataset.id });
    else if (type === 'flag') act('flag', {}).then((ok) => ok && Buzzer.toast('Question signalée : elle ne sera plus posée'));
    else act(type, {});
  });
  // Ouvre la photo : createImageBitmap d'abord, sinon une balise image (anciens téléphones, photos HEIC sur iPhone).
  async function decode(file) {
    if (window.createImageBitmap) {
      const bmp = await createImageBitmap(file).catch(() => null);
      if (bmp) return bmp;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      return img;
    } catch { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 10000); }
  }
  // Photo réduite dans le navigateur avant l'envoi (plus rapide, et le NAS n'a rien à convertir).
  async function shrink(file) {
    const img = await decode(file);
    let blob = null;
    if (img) {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const k = Math.min(1, 1600 / Math.max(w, h));
      const cv = document.createElement('canvas');
      cv.width = Math.round(w * k); cv.height = Math.round(h * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      if (img.close) img.close();
      blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
    }
    if (blob) return blob;
    // Réduction impossible : l'original part tel quel si la télé sait l'afficher.
    if (/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    throw new Error('Ce téléphone n’arrive pas à lire cette photo (format non reconnu). Reprends-la avec « Prendre », ou choisis une photo JPEG.');
  }
  // Réseau faible : trois essais. Le même numéro d'envoi évite d'enregistrer la photo deux fois.
  async function sendPhoto(blob, headers, label) {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    for (let n = 1; ; n++) {
      try { return await postPhoto(blob, { ...headers, 'x-upload-id': id }, label); }
      catch (err) {
        if (!err.network || n >= 3) throw err;
        mystStatus(`Connexion coupée, nouvel essai (${n + 1}/3)…`);
        await new Promise((r) => setTimeout(r, 2000 * n));
      }
    }
  }
  function postPhoto(blob, headers, label) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', '/api/mystere');
      x.timeout = 120000;
      x.setRequestHeader('Content-Type', blob.type || 'image/jpeg');
      x.setRequestHeader('x-pin', pinCode);
      for (const k of Object.keys(headers)) x.setRequestHeader(k, encodeURIComponent(headers[k]));
      x.upload.onprogress = (e) => { if (e.lengthComputable) mystStatus(`Envoi ${label} : ${Math.round((e.loaded / e.total) * 100)} %`); };
      x.onload = () => {
        let r = null;
        try { r = JSON.parse(x.responseText); } catch { /* réponse du proxy, pas du jeu */ }
        if (r && r.ok) resolve(r); else reject(new Error((r && r.error) || `Le serveur a refusé la photo (erreur ${x.status}).`));
      };
      const cut = (msg) => () => reject(Object.assign(new Error(msg), { network: true }));
      x.onerror = cut('Connexion coupée pendant l’envoi. Vérifie le réseau, puis réessaie.');
      x.ontimeout = cut('Envoi trop long : le réseau est lent. Réessaie.');
      x.send(blob);
    });
  }
  // Message qui reste affiché sous le bouton (un message furtif se rate facilement).
  function mystStatus(text, bad) {
    mystMsg = { text, bad: !!bad };
    const el = $('#mystStatus');
    if (el) { el.textContent = text; el.classList.toggle('bad', !!bad); }
  }
  document.addEventListener('change', (e) => {
    const slot = e.target.dataset && e.target.dataset.slot;
    if (!slot || !e.target.files[0]) return;
    myst[slot] = e.target.files[0];
    if (slot === 'main') myst.mainSent = '';
    e.target.value = '';
    $('#picked-' + slot).textContent = '✅ Photo prête';
    mystStatus('');
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'mystForm') return;
    e.preventDefault();
    if (mystBusy) return;
    const { main, wide } = myst;
    if (!main) { mystStatus('Prends ou choisis d’abord une photo (gros plan).', true); return; }
    mystBusy = true;
    $('#mystSend').disabled = true;
    try {
      mystStatus('Préparation de la photo…');
      if (!myst.mainSent) {
        const r = await sendPhoto(await shrink(main), { 'x-answer': $('#mystAnswer').value.trim(), 'x-decoys': $('#mystDecoys').value.trim() }, 'de la photo');
        myst.mainSent = r.file;
      }
      if (wide) {
        try { await sendPhoto(await shrink(wide), { 'x-wide-for': myst.mainSent }, 'du plan large'); }
        catch (err) { throw new Error(`Gros plan enregistré, mais pas le plan large. ${err.message}`); }
      }
      Object.assign(myst, { main: null, wide: null, mainSent: '' });
      ['#mystAnswer', '#mystDecoys'].forEach((k) => { $(k).value = ''; });
      ['main', 'wide'].forEach((k) => { $('#picked-' + k).textContent = ''; });
      mystStatus('✅ Photo ajoutée à la réserve');
    } catch (err) { mystStatus('⚠️ ' + (err.message || 'Envoi impossible'), true); }
    mystBusy = false;
    $('#mystSend').disabled = false;
    render();
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'msgForm') return;
    e.preventDefault();
    const text = $('#msgText').value.trim();
    document.activeElement.blur();
    act('message', { text }).then((ok) => ok && Buzzer.toast(text ? '📢 Message affiché sur la télé' : 'Message retiré'));
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'playing') { playing = e.target.checked; Buzzer.storage.set('hostPlays', playing ? '1' : '0'); keys.game = ''; render(); return; }
    if (e.target.id === 'auto') {
      // Changeable en cours de partie : le serveur l'accepte hors salle d'attente via une action dédiée.
      act('auto', { autoAdvance: e.target.checked });
    }
  });

  const DUR = { rules: 45000, intro: 5000, reveal: 8000, scores: 10000 };
  function progressLoop() {
    cancelAnimationFrame(rafId);
    const step = () => {
      const bar = $('#prog');
      if (!bar || !state || tab !== 'game') return;
      const total = state.phase === 'question' ? state.questionMs || 20000 : DUR[state.phase] || 1;
      const rem = Buzzer.remainingMs(state);
      bar.style.transform = `scaleX(${rem == null ? 0 : Math.min(1, rem / total)})`;
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  // ---------- Onglet Joueurs ----------
  function renderPlayers() {
    const s = state;
    const key = JSON.stringify([s.players, s.mode, s.teams, s.phase, s.freezeNext, s.question && s.question.frozen, s.bonuses]);
    if (key === keys.players) return;
    // Ne pas reconstruire la liste pendant qu'un menu déroulant est ouvert.
    if (document.activeElement && document.activeElement.tagName === 'SELECT' && $('#tab-players').contains(document.activeElement)) return;
    keys.players = key;
    const el = $('#tab-players');
    const teams = s.mode === 'equipes';
    const list = s.players.slice().sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'fr'));
    if (!list.length) { el.innerHTML = '<div class="card"><p class="hint">Aucun joueur pour l’instant. Ils rejoignent en scannant le QR code de la télé.</p></div>'; return; }
    const byLevel = LEVEL_ORDER.map((lv) => `${LEVELS[lv].icon} ${list.filter((p) => p.level === lv).length}`).join(' · ');
    el.innerHTML = `<p class="hint">${list.length} joueur${list.length > 1 ? 's' : ''} · ${byLevel}</p>` + list.map((p) => `
      <div class="player ${p.connected ? '' : 'off'}">
        <span class="av emoji">${esc(p.avatar)}</span>
        <span class="nm">${esc(p.name)}${p.streak >= 3 ? ` 🔥${p.streak}` : ''}<small><span class="dot"></span>${p.connected ? 'connecté' : 'déconnecté'}${jokerLine(p)}</small></span>
        <span class="sc">${fmt(p.score)}</span>
        <div class="tools ${teams ? '' : 'noteam'}">
          <select data-id="${p.id}" data-field="level" aria-label="Niveau de ${esc(p.name)}">${LEVEL_ORDER.map((lv) => `<option value="${lv}" ${p.level === lv ? 'selected' : ''}>${LEVELS[lv].icon} ${LEVELS[lv].label}</option>`).join('')}</select>
          ${teams ? `<select data-id="${p.id}" data-field="team" aria-label="Équipe de ${esc(p.name)}">${s.teams.map((t) => `<option value="${t.id}" ${p.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>` : ''}
          <button class="btn ghost sm icon" data-act="player" data-id="${p.id}" data-delta="-100" aria-label="Retirer 100 points à ${esc(p.name)}">−100</button>
          <button class="btn ghost sm icon" data-act="player" data-id="${p.id}" data-delta="100" aria-label="Ajouter 100 points à ${esc(p.name)}">+100</button>
          <button class="btn ghost sm icon" data-act="playerCustom" data-id="${p.id}" data-name="${esc(p.name)}" aria-label="Donner ou retirer un montant au choix à ${esc(p.name)}" title="Montant au choix">±</button>
          <button class="btn ghost sm icon" data-act="kick" data-id="${p.id}" data-confirm="Retirer ${esc(p.name)} de la partie ?" aria-label="Retirer ${esc(p.name)}">🗑</button>
        </div>
        ${s.phase !== 'lobby' && s.phase !== 'final' ? `<div class="tools powers-row">
          <button class="btn ghost sm" data-act="freeze" data-id="${p.id}">${frozenState(p.id)}</button>
          <select data-give="${p.id}" aria-label="Offrir un joker à ${esc(p.name)}"><option value="">🎁 Offrir un joker…</option><option value="double">💰 Double mise</option><option value="fifty">✂️ 50/50</option><option value="steal">🦹 Vol</option></select>
          <button class="btn ghost sm" data-act="challenge" data-id="${p.id}" data-confirm="Lancer un défi « Dessine ou mime » pour ${esc(p.name)} maintenant ?">🎨 Défi</button>
        </div>
        <div class="tools powers-row two">
          <button class="btn ghost sm" data-act="gift" data-id="${p.id}" ${p.gift ? 'disabled' : ''}>${p.gift ? '🎁 Cadeau en cours…' : '🎁 Cadeau surprise'}</button>
          <button class="btn ghost sm" data-act="shortTime" data-id="${p.id}">${p.shortLeft ? `⏳ Chrono −30 % (${p.shortLeft}) · retirer` : '⏳ Chrono −30 % (3 questions)'}</button>
        </div>` : ''}
      </div>`).join('');
  }
  function frozenState(id) {
    const q = state.question;
    if (q && state.phase === 'question' && (q.frozen || []).includes(id)) return '❄️ Gelé (dégeler)';
    if ((state.freezeNext || []).includes(id)) return '❄️ Gelé à la prochaine';
    return '❄️ Geler';
  }
  function jokerLine(p) {
    const b = state.bonuses || {};
    const j = p.jokers || {};
    const parts = [['double', '💰'], ['fifty', '✂️'], ['steal', '🦹']].filter(([k]) => b[k] && j[k]).map(([k, i]) => i + (j[k] > 1 ? '×' + j[k] : ''));
    return parts.length || p.armedDouble ? ` · jokers ${parts.join(' ')}${p.armedDouble ? ' (double mise armée)' : ''}` : '';
  }
  $('#tab-players').addEventListener('change', (e) => {
    const give = e.target.closest('select[data-give]');
    if (give) { const kind = give.value; give.value = ''; give.blur(); if (kind) act('giveJoker', { id: give.dataset.give, kind }).then((ok) => ok && Buzzer.toast('🎁 Joker offert')); return; }
    const sel = e.target.closest('select[data-field]');
    if (!sel) return;
    sel.blur();
    act('player', { id: sel.dataset.id, [sel.dataset.field]: sel.value });
  });

  // ---------- Onglet Réglages ----------
  function renderSetup() {
    const s = state;
    const key = JSON.stringify([draft, dirty, s.phase, s.availability, s.themes, s.counts, s.deezer, s.theme, s.background, s.backgrounds, s.flagged]);
    if (key === keys.setup) return;
    // On évite de reconstruire le formulaire pendant la saisie.
    const active = document.activeElement;
    if (active && $('#tab-setup').contains(active) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName) && keys.setup) return;
    keys.setup = key;
    const el = $('#tab-setup');
    const locked = s.phase !== 'lobby' && s.phase !== 'final'; // une partie terminée (podium) ne bloque plus les réglages
    const d = draft;
    const typeOptions = (cur) => Object.entries(s.roundTypes).map(([id, t]) => `<option value="${id}" ${id === cur ? 'selected' : ''} ${s.availability[id] ? '' : 'disabled'}>${t.icon} ${t.label}${s.availability[id] ? '' : ' (aucun contenu)'}</option>`).join('');
    const themeOptions = (r) => {
      let list = [];
      if (r.type === 'culture') list = s.themes;
      else if (r.type === 'images' || r.type === 'blindtest') list = s.counts.mediaThemes[r.type] || [];
      else if (r.type === 'buzzer' && (r.source === 'images' || r.source === 'blindtest')) list = s.counts.mediaThemes[r.source] || [];
      return `<option value="">Tous les thèmes</option>` + list.map((t) => `<option ${t === r.theme ? 'selected' : ''}>${esc(t)}</option>`).join('');
    };
    const dz = s.deezer || {};
    const total = d.rounds.reduce((n, r) => n + (Number(r.count) || 0), 0);

    el.innerHTML = `
      ${locked ? '<div class="card"><p class="hint">🔒 Une partie est en cours : les réglages du jeu se modifient depuis la salle d’attente (onglet Partie → Nouvelle partie).</p></div>' : ''}
      <fieldset class="card" ${locked ? 'disabled' : ''} style="border:1px solid var(--line);margin:0">
        <h2>Mode de jeu</h2>
        <div class="seg"><button type="button" data-mode="solo" aria-pressed="${d.mode === 'solo'}">Chacun pour soi</button><button type="button" data-mode="equipes" aria-pressed="${d.mode === 'equipes'}">Par équipes</button></div>
        ${d.mode === 'equipes' ? `<label class="field">Nombre d’équipes<select id="teamCount">${[2, 3, 4].map((n) => `<option ${n === d.teamCount ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <div class="grid2">${Array.from({ length: d.teamCount }, (_, i) => `<input data-team="${i}" maxlength="16" value="${esc(d.teamNames[i] || '')}" aria-label="Nom de l’équipe ${i + 1}">`).join('')}</div>
          <p class="hint">Le score d’une équipe est la moyenne de ses joueurs : une grande équipe n’est pas avantagée.</p>` : ''}

        <h2 style="margin-top:8px">Manches <span class="hint">(${total} questions, environ ${Math.max(1, Math.round(total * 0.6))} min)</span></h2>
        ${d.rounds.map((r, i) => `<div class="round">
          <select data-r="${i}" data-k="type" aria-label="Type de la manche ${i + 1}">${typeOptions(r.type)}</select>
          <input data-r="${i}" data-k="count" type="number" min="1" max="30" value="${r.count}" aria-label="Nombre de questions">
          <div class="r2">
            ${r.type === 'buzzer' ? `<select data-r="${i}" data-k="source" aria-label="Support du buzzer">${Object.entries(SOURCES).map(([id, l]) => `<option value="${id}" ${id === r.source ? 'selected' : ''} ${s.counts[id] ? '' : 'disabled'}>${l}</option>`).join('')}</select>` : `<select data-r="${i}" data-k="theme" aria-label="Thème">${themeOptions(r)}</select>`}
            <button type="button" class="btn ghost sm icon" data-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Monter">↑</button>
            <button type="button" class="btn ghost sm icon" data-move="${i}" data-dir="1" ${i === d.rounds.length - 1 ? 'disabled' : ''} aria-label="Descendre">↓</button>
            <button type="button" class="btn ghost sm icon" data-del="${i}" ${d.rounds.length === 1 ? 'disabled' : ''} aria-label="Supprimer la manche">🗑</button>
          </div></div>`).join('')}
        <button type="button" class="btn ghost sm" id="addRound" ${d.rounds.length >= 12 ? 'disabled' : ''}>＋ Ajouter une manche</button>

        <h2 style="margin-top:8px">Thèmes de culture générale <span class="hint">(${s.themes.length - d.themesOff.length}/${s.themes.length})</span></h2>
        <p class="hint">Touche un thème pour l’écarter de cette partie. Une manche réglée sur un thème précis le joue quand même.</p>
        <div class="themes">${s.themes.map((t) => `<button type="button" data-theme="${esc(t)}" aria-pressed="${!d.themesOff.includes(t)}">${esc(t)}</button>`).join('')}</div>
        <div class="grid2"><button type="button" class="btn ghost sm" id="themesAll">Tout garder</button><button type="button" class="btn ghost sm" id="themesNone">Tout écarter</button></div>

        <h2 style="margin-top:8px">Difficulté des questions</h2>
        <div class="stack">${LEVEL_ORDER.map((lv) => `<div class="diff-row"><span class="diff-who">${LEVELS[lv].icon} ${LEVELS[lv].plural}</span>
          <div class="diff-boxes">${DIFFS.map(([v, l]) => `<label class="chk ${d.difficulty[lv] === 'prog' ? 'off' : ''}"><input type="checkbox" data-diffbox="${lv}" value="${v}" ${diffList(d.difficulty[lv]).includes(v) ? 'checked' : ''} ${d.difficulty[lv] === 'prog' ? 'disabled' : ''}> ${l} <small>(${s.counts.difficulty[lv][v - 1] || 0})</small></label>`).join('')}
          <label class="chk"><input type="checkbox" data-diffprog="${lv}" ${d.difficulty[lv] === 'prog' ? 'checked' : ''}> 📈 Progressif</label></div></div>`).join('')}</div>
        <p class="hint">Coche une ou plusieurs difficultés par tranche d’âge (le nombre de questions en stock est entre parenthèses). Moyen rapporte ×1,5, difficile ×2 et expert ×2,5. « Progressif » : de plus en plus dur au fil de la partie. Si une difficulté est épuisée, le jeu prend la plus proche.</p>
        <label class="field">Temps pour répondre<select id="answerTime">${[5, 8, 10, 15, 20, 25, 30, 45, 60].map((n) => `<option value="${n}" ${n === d.answerTime ? 'selected' : ''}>${n} secondes</option>`).join('')}</select></label>
        <p class="hint">Le blind test a 5 s de plus, le buzzer 10 s de plus.</p>

        <h2 style="margin-top:8px">Bonus et jokers</h2>
        <label class="check master"><input type="checkbox" id="bonusesOn" ${d.bonusesOn ? 'checked' : ''}> <span><b>✨ Jouer avec les bonus</b><br><small class="hint">Décoché : partie classique, sans aucun bonus ni joker (tes choix ci-dessous sont gardés pour la prochaine fois).</small></span></label>
        <p class="hint">Les jokers (double mise, 50/50, vol) : un de chaque par joueur et par partie, utilisés depuis le téléphone.</p>
        <div class="stack ${d.bonusesOn ? '' : 'dimmed'}">${Object.entries(s.bonusTypes || {}).map(([k, b]) => `<label class="check"><input type="checkbox" data-bonus="${k}" ${d.bonuses[k] ? 'checked' : ''}> <span><b>${b.icon} ${esc(b.label)}</b><br><small class="hint">${esc(b.hint)}</small></span></label>`).join('')}</div>

        <label class="field">Manche famille : les questions secrètes (une par ligne)<textarea id="famPrompts" rows="6">${esc(d.familyPrompts.join('\n'))}</textarea></label>
        <p class="hint">Chaque joueur en reçoit une au hasard et y répond en secret ; les autres devinent ensuite qui a répondu quoi.</p>
        <label class="field">Défi « Dessine ou mime » : temps pour faire deviner<select id="challengeTime">${[30, 45, 60, 90].map((n) => `<option value="${n}" ${n === d.challengeTime ? 'selected' : ''}>${n} secondes</option>`).join('')}</select></label>

        <h2 style="margin-top:8px">Nombre de propositions</h2>
        <div class="grid3">${LEVEL_ORDER.map((lv) => `<label class="field">${LEVELS[lv].icon} ${LEVELS[lv].plural}<select data-choices="${lv}">${[2, 3, 4, 5, 6, 7, 8].map((n) => `<option ${n === d.choiceCounts[lv] ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`).join('')}</div>

        <h2 style="margin-top:8px">Buzzer : délai avant de pouvoir buzzer</h2>
        <div class="grid3">${LEVEL_ORDER.map((lv) => `<label class="field">${LEVELS[lv].icon} ${LEVELS[lv].plural}<select data-delay="${lv}">${[0, 1, 2, 3, 4, 5, 6, 8, 10].map((n) => `<option value="${n}" ${n === d.buzzDelays[lv] ? 'selected' : ''}>${n} s</option>`).join('')}</select></label>`).join('')}</div>

        <button type="button" class="btn" id="saveCfg" ${dirty ? '' : 'disabled'}>${dirty ? 'Enregistrer les réglages' : 'Réglages enregistrés'}</button>
      </fieldset>

      <div class="card">
        <h2>Ambiance</h2>
        <p class="hint">Change l’apparence de la télé et des téléphones, même en cours de partie.</p>
        <div class="skins">${Buzzer.THEMES.map((t) => `<button type="button" data-skin="${t.id}" aria-pressed="${s.theme === t.id}" style="--a:${t.accent};--b:${t.bg}"><i></i>${esc(t.label)}</button>`).join('')}</div>
        <h3>Fond d’écran</h3>
        <div class="bgs">
          <button type="button" data-bg="scene" aria-pressed="${s.background === 'scene'}"><span class="thumb" style="background-image:url('/static/shared/fonds/${esc(s.theme)}.svg')"></span>Décor</button>
          <button type="button" data-bg="none" aria-pressed="${s.background === 'none'}"><span class="thumb plain"></span>Uni</button>
          ${(s.backgrounds || []).map((b) => `<button type="button" data-bg="${esc(b.src)}" aria-pressed="${s.background === b.src}"><span class="thumb" style="background-image:url('${esc(b.src)}')"></span>${esc(b.name)}</button>`).join('')}
        </div>
        <p class="hint">Pour tes propres images : dépose-les dans le dossier « fonds » de Buzzer sur le NAS, puis rouvre cet onglet.</p>
      </div>

      <div class="card">
        <h2>Questions signalées <span class="hint">(${(s.flagged || []).length})</span></h2>
        ${(s.flagged || []).length ? `<p class="hint">Elles ne sont plus posées. Rétablis celles qui étaient bonnes, et garde les autres ici pour les faire corriger.</p>
        <div class="flagged">${s.flagged.map((f) => `<div class="flag-row"><div><b>${esc(f.text)}</b><small>${f.theme ? esc(f.theme) + ' · ' : ''}${f.answer ? 'Réponse : ' + esc(f.answer) : ''}</small></div><button type="button" class="btn ghost sm" data-unflag="${esc(f.id)}">Rétablir</button></div>`).join('')}</div>
        ${s.flagged.length > 1 ? '<button type="button" class="btn ghost sm" data-unflag-all="1">Tout rétablir</button>' : ''}`
        : '<p class="hint">Aucune. Pendant une partie, le bouton « 🚩 Signaler cette question » de l’onglet Partie écarte la question affichée.</p>'}
      </div>

      <div class="card">
        <h2>Contenu disponible</h2>
        <div class="kv"><span>🧠 Questions de culture générale</span><b>${s.counts.questions}</b></div>
        <div class="kv"><span>🔍 Zooms mystère</span><b>${s.counts.zoom}</b></div>
        <div class="kv"><span>🎵 Morceaux de blind test</span><b>${s.counts.blindtest}</b></div>
        <div class="kv"><span>🖼️ Photos (dossier images)</span><b>${s.counts.images}</b></div>
        <p class="hint">${dz.online === false ? '⚠️ Deezer est injoignable : seuls tes MP3 du dossier « blindtest » sont utilisés.' : dz.online ? `Deezer connecté : ${dz.tracks} extraits prêts.` : 'Recherche des extraits Deezer en cours…'}</p>
        <button type="button" class="btn ghost sm" data-act="reload">Recharger le contenu (après ajout de fichiers)</button>
      </div>
      <form class="card" id="pinForm">
        <h2>Code animateur</h2>
        <label class="field">Nouveau code (4 à 8 chiffres)<input id="newPin" inputmode="numeric" pattern="\\d{4,8}" maxlength="8" autocomplete="off" required></label>
        <button class="btn sm">Changer le code</button>
      </form>

      <div class="card links">
        <h2>Adresses utiles</h2>
        <div class="kv"><span>Écran télé</span><a href="/tv" target="_blank" rel="noopener">${esc(location.host)}/tv</a></div>
        <div class="kv"><span>Joueurs</span><a href="/play" target="_blank" rel="noopener">${esc(location.host)}/j</a></div>
      </div>`;
  }

  function touch() { dirty = true; keys.setup = ''; renderSetup(); }

  const setup = $('#tab-setup');
  setup.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.skin) { act('theme', { theme: t.dataset.skin }); }
    else if (t.dataset.unflag) { act('unflag', { id: t.dataset.unflag }).then((ok) => ok && Buzzer.toast('Question rétablie')); }
    else if (t.dataset.unflagAll) { if (confirm('Rétablir toutes les questions signalées ?')) act('unflag', { all: true }).then((ok) => ok && Buzzer.toast('Questions rétablies')); }
    else if (t.dataset.bg) { act('background', { value: t.dataset.bg }); }
    else if (t.dataset.mode) { draft.mode = t.dataset.mode; touch(); }
    else if (t.dataset.theme !== undefined) {
      const th = t.dataset.theme;
      draft.themesOff = draft.themesOff.includes(th) ? draft.themesOff.filter((x) => x !== th) : [...draft.themesOff, th];
      touch();
    } else if (t.id === 'themesAll') { draft.themesOff = []; touch(); }
    else if (t.id === 'themesNone') { draft.themesOff = state.themes.slice(1); touch(); Buzzer.toast('Un thème reste coché : il en faut au moins un'); }
    else if (t.dataset.del !== undefined) { draft.rounds.splice(Number(t.dataset.del), 1); touch(); }
    else if (t.dataset.move !== undefined) {
      const i = Number(t.dataset.move);
      const j = i + Number(t.dataset.dir);
      [draft.rounds[i], draft.rounds[j]] = [draft.rounds[j], draft.rounds[i]];
      touch();
    } else if (t.id === 'addRound') { draft.rounds.push({ type: 'culture', count: 8, theme: '', source: '' }); touch(); }
    else if (t.id === 'saveCfg') {
      const ok = await act('config', { ...draft, teamNames: draft.teamNames.slice(0, draft.teamCount) });
      if (ok) { dirty = false; keys.setup = ''; Buzzer.toast('Réglages enregistrés'); renderSetup(); }
    }
  });
  setup.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.r !== undefined) {
      const r = draft.rounds[Number(t.dataset.r)];
      r[t.dataset.k] = t.dataset.k === 'count' ? Math.max(1, Math.min(30, parseInt(t.value, 10) || 1)) : t.value;
      if (t.dataset.k === 'type') {
        r.theme = '';
        r.source = r.type === 'buzzer' ? Object.keys(SOURCES).find((k) => state.counts[k]) || 'zoom' : '';
      }
      if (t.dataset.k === 'source') r.theme = '';
      t.blur(); touch();
    } else if (t.id === 'teamCount') {
      draft.teamCount = Number(t.value);
      const defaults = ['Rennes', 'Lutins', 'Flocons', 'Étoiles'];
      for (let i = 0; i < draft.teamCount; i++) if (!draft.teamNames[i]) draft.teamNames[i] = defaults[i];
      t.blur(); touch();
    } else if (t.dataset.team !== undefined) { draft.teamNames[Number(t.dataset.team)] = t.value; dirty = true; $('#saveCfg').disabled = false; $('#saveCfg').textContent = 'Enregistrer les réglages'; }
    else if (t.dataset.diffbox) {
      const lv = t.dataset.diffbox;
      const list = $$(`[data-diffbox="${lv}"]`).filter((x) => x.checked).map((x) => Number(x.value));
      if (!list.length) { t.checked = true; Buzzer.toast('Garde au moins une difficulté'); return; }
      draft.difficulty[lv] = list; t.blur(); touch();
    } else if (t.dataset.diffprog) {
      draft.difficulty[t.dataset.diffprog] = t.checked ? 'prog' : [1, 2, 3]; t.blur(); touch(true);
    }
    else if (t.id === 'answerTime') { draft.answerTime = Number(t.value); t.blur(); touch(); }
    else if (t.id === 'challengeTime') { draft.challengeTime = Number(t.value); t.blur(); touch(); }
    else if (t.id === 'famPrompts') { draft.familyPrompts = t.value.split('\n').map((x) => x.trim()).filter(Boolean); t.blur(); touch(); }
    else if (t.dataset.choices) { draft.choiceCounts[t.dataset.choices] = Number(t.value); t.blur(); touch(); }
    else if (t.dataset.delay) { draft.buzzDelays[t.dataset.delay] = Number(t.value); t.blur(); touch(); }
    else if (t.dataset.bonus) { draft.bonuses[t.dataset.bonus] = t.checked; t.blur(); touch(); }
    else if (t.id === 'bonusesOn') { draft.bonusesOn = t.checked; t.blur(); touch(); }
  });
  setup.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.id === 'pinForm') {
      const pin = $('#newPin').value.trim();
      document.activeElement.blur();
      if (await act('pin', { pin })) { Buzzer.storage.set('pin', pin); Buzzer.toast('Code animateur changé'); $('#newPin').value = ''; }
    }
  });
})();
