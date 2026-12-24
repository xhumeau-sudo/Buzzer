/* Buzzer — écran téléphone (manette) */
(function () {
  'use strict';
  const { $, $$, esc, LEVELS, LEVEL_ORDER, fmt } = Buzzer;

  const app = $('#app');
  const socket = Buzzer.connect({ role: 'player' });

  let meta = { avatars: [], levels: [] };
  let state = null;
  let joined = false;
  let renderedKey = '';
  let rafId = null;
  let form = {
    name: Buzzer.storage.get('name') || '',
    avatar: Buzzer.storage.get('avatar') || '',
    level: Buzzer.storage.get('level') || '',
    team: '',
  };
  let publicTeams = null; // équipes connues avant d'avoir rejoint

  function loadMeta() {
    return fetch('/api/meta').then((r) => r.json()).then((m) => {
      meta = m;
      Buzzer.applyTheme(m.theme);
      Buzzer.applyBackground(m.background, m.theme);
      publicTeams = m.teams;
      if (!form.avatar) form.avatar = m.avatars[Math.floor(Math.random() * m.avatars.length)];
      if (!joined) renderJoin(m.phase !== 'lobby' ? 'Une partie est en cours : tu peux la rejoindre en route !' : undefined);
    }).catch(() => {});
  }

  // ---------- Connexion / reprise ----------
  socket.on('connect', async () => {
    const token = Buzzer.storage.get('token');
    if (token) {
      const r = await Buzzer.emit(socket, 'resume', { token });
      if (r.ok) { joined = true; return; }
      // Réseau trop lent : on garde sa place et on réessaie, au lieu de perdre ses points.
      if (!r.gone) { if (socket.connected) socket.disconnect().connect(); return; }
      Buzzer.storage.del('token');
    }
    joined = false;
    state = null;
    renderedKey = '';
    $('#bar').classList.add('hidden');
    renderJoin();
    loadMeta();
  });

  socket.on('state', (s) => {
    Buzzer.syncClock(s);
    const prev = state;
    state = s;
    joined = true;
    if (prev && prev.phase !== s.phase && s.phase === 'question') Buzzer.vibrate(60);
    render();
    syncGift();
  });

  // ---------- Cadeau surprise : garder l'offre ou ouvrir la boîte mystère ----------
  let giftShown = null;
  let giftTick = null;
  function syncGift() {
    const g = state && state.me && state.me.gift;
    let box = $('#giftBox');
    if (!g) { if (box && !box.classList.contains('result')) box.remove(); giftShown = null; clearInterval(giftTick); return; }
    if (giftShown === g.id && box) return;
    giftShown = g.id;
    if (!box) { box = document.createElement('div'); box.id = 'giftBox'; box.className = 'gift-overlay'; document.body.appendChild(box); }
    box.innerHTML = `<div class="gift-card">
      <div class="gift-emoji emoji">🎁</div>
      <h1>Cadeau surprise !</h1>
      <p>Tu gagnes <b>+${fmt(g.offer)} pts</b>… ou tu tentes la <b>boîte mystère</b> ? Elle peut rapporter gros… ou te coûter cher !</p>
      <div class="gift-btns"><button type="button" class="btn big green" data-gift="keep">💰 Je garde ${fmt(g.offer)} pts</button>
      <button type="button" class="btn big purple" data-gift="open">❓ J’ouvre la boîte</button></div>
      <small id="giftLeft"></small></div>`;
    Buzzer.vibrate([80, 60, 80]);
    clearInterval(giftTick);
    const upd = () => { const el = $('#giftLeft'); if (el) el.textContent = `Sans réponse, tu gardes les ${fmt(g.offer)} pts dans ${Math.max(0, Math.ceil((g.until - Buzzer.now()) / 1000))} s`; };
    upd(); giftTick = setInterval(upd, 500);
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-gift]');
    if (!b) return;
    document.querySelectorAll('[data-gift]').forEach((x) => { x.disabled = true; });
    const r = await Buzzer.emit(socket, 'gift', { choice: b.dataset.gift });
    if (!r.ok) { Buzzer.toast(r.error || 'Trop tard'); return; }
    const box = $('#giftBox');
    if (box && r.text) {
      box.classList.add('result');
      clearInterval(giftTick);
      box.innerHTML = `<div class="gift-card"><div class="gift-emoji emoji open">🎉</div><h1>${esc(r.text)}</h1>${r.detail ? `<p>${esc(r.detail)}</p>` : ''}<small>Regarde la télé !</small></div>`;
      setTimeout(() => box.remove(), 4000);
    } else if (box) box.remove();
  });

  socket.on('kicked', () => {
    Buzzer.storage.del('token');
    joined = false;
    state = null;
    renderedKey = '';
    $('#bar').classList.add('hidden');
    renderJoin('L’animateur t’a retiré de la partie. Tu peux la rejoindre à nouveau.');
  });

  // ---------- Formulaire de profil (rejoindre / modifier) ----------
  function profileFields(showTeam, teams) {
    const avatars = meta.avatars.map((a) => `<button type="button" data-avatar="${esc(a)}" aria-pressed="${a === form.avatar}" aria-label="Avatar ${esc(a)}">${esc(a)}</button>`).join('');
    const levels = LEVEL_ORDER.map((id) => `<button type="button" data-level="${id}" aria-pressed="${id === form.level}">
      <span class="emoji">${LEVELS[id].icon}</span>${LEVELS[id].label}<small>${{ enfant: 'jusqu’à 14 ans', ado: '15 à 20 ans', adulte: '21 ans et +' }[id]}</small></button>`).join('');
    const teamHtml = showTeam && teams && teams.length ? `<div class="field-block"><h2>Ton équipe</h2><div class="seg teams">${teams.map((t) => `<button type="button" data-team="${esc(t.id)}" style="--tc:${esc(t.color)}" aria-pressed="${t.id === form.team}">${esc(t.name)}</button>`).join('')}</div></div>` : '';
    return `
      <label class="field">Ton prénom
        <input type="text" id="name" maxlength="16" autocomplete="given-name" autocapitalize="words" enterkeyhint="done" value="${esc(form.name)}" placeholder="Prénom">
      </label>
      <div><h2>Ton niveau</h2></div>
      <div class="seg three" id="levels">${levels}</div>
      ${teamHtml}
      <div><h2>Ton avatar</h2></div>
      <div class="avatars" id="avatars">${avatars}</div>`;
  }

  function bindProfile(root) {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-avatar],button[data-level],button[data-team]');
      if (!b) return;
      for (const k of ['avatar', 'level', 'team']) {
        if (b.dataset[k] !== undefined) {
          form[k] = b.dataset[k];
          root.querySelectorAll(`button[data-${k}]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        }
      }
    });
    const input = root.querySelector('#name');
    input.addEventListener('input', () => { form.name = input.value; const er = root.querySelector('.error'); if (er) er.textContent = ''; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  }

  function renderJoin(message) {
    cancelAnimationFrame(rafId);
    app.innerHTML = `
      <h1 class="brand">Buzzer</h1>
      <p class="sub">${esc(message || 'Rejoins la partie affichée sur la télé')}</p>
      ${profileFields(true, publicTeams)}
      <div class="error" id="err" role="alert"></div>
      <button class="btn" id="go" type="button">Rejoindre la partie</button>`;
    bindProfile(app);
    $('#go').addEventListener('click', async () => {
      const err = $('#err');
      if (!form.name.trim()) { err.textContent = 'Écris ton prénom.'; $('#name').focus(); return; }
      if (!form.level) { err.textContent = 'Choisis ton niveau.'; return; }
      $('#go').disabled = true;
      Buzzer.audioUnlock();
      const r = await Buzzer.emit(socket, 'join', form);
      if (!r.ok) { err.textContent = r.error || 'Impossible de rejoindre.'; $('#go').disabled = false; return; }
      Buzzer.storage.set('token', r.token);
      for (const k of ['name', 'avatar', 'level']) Buzzer.storage.set(k, form[k]);
      joined = true;
    });
  }

  function openProfile() {
    if (!state) return;
    form = { name: state.me.name, avatar: state.me.avatar, level: state.me.level, team: state.me.team || '' };
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    const canTeam = state.mode === 'equipes' && state.phase === 'lobby';
    sheet.innerHTML = `<div class="sheet-inner"><h1>Mon profil</h1>
      ${profileFields(canTeam, state.teams)}
      <div class="error" id="perr" role="alert"></div>
      <button class="btn" id="save" type="button">Enregistrer</button>
      <button class="btn ghost small" id="cancel" type="button">Annuler</button>
      <button class="btn ghost small" id="quit" type="button">Quitter la partie</button></div>`;
    document.body.appendChild(sheet);
    bindProfile(sheet);
    sheet.querySelector('#cancel').addEventListener('click', () => sheet.remove());
    sheet.querySelector('#save').addEventListener('click', async () => {
      const r = await Buzzer.emit(socket, 'profile', form);
      if (!r.ok) { sheet.querySelector('#perr').textContent = r.error || 'Modification impossible.'; return; }
      for (const k of ['name', 'avatar', 'level']) Buzzer.storage.set(k, form[k]);
      sheet.remove();
    });
    sheet.querySelector('#quit').addEventListener('click', async () => {
      if (!confirm('Quitter la partie ? Tes points seront perdus.')) return;
      await Buzzer.emit(socket, 'leave', {});
      Buzzer.storage.del('token');
      sheet.remove();
      joined = false; state = null; renderedKey = '';
      $('#bar').classList.add('hidden');
      renderJoin();
    });
  }
  $('#meBtn').addEventListener('click', openProfile);

  // ---------- Rendu du jeu ----------
  function render() {
    const s = state;
    $('#bar').classList.remove('hidden');
    $('#meAvatar').textContent = s.me.avatar;
    $('#meName').textContent = s.me.name;
    $('#meScore').textContent = (s.me.streak >= 3 ? `🔥${s.me.streak} · ` : '') + fmt(s.me.score) + ' pts';

    const q = s.question;
    const drawing = s.phase === 'challenge' && s.challenge && s.challenge.mine && s.challenge.mode === 'draw' && s.challenge.step === 'play';
    const key = JSON.stringify([s.phase, s.round && s.round.index, q && q.id, q && q.myAnswer, q && q.buzz && [q.buzz.current, q.buzz.excludedMe], s.me.level, s.me.team, s.mode, drawing ? 0 : s.paused, s.phase === 'scores' || s.phase === 'final' || s.phase === 'bet' ? [s.me.rank, s.me.score] : 0,
      s.me.jokers, s.me.armedDouble, s.me.betShare, q && [q.removed, q.stealing, q.frozenMe, q.cancelled, q.shortMe, q.boostMe], s.bonuses, s.announce, s.challengeOffer, q && q.special && [q.special.step, q.special.myFake, q.special.myVote, q.special.holder, q.special.sub && q.special.sub.id, q.special.exploded], s.collect && s.collect.myAnswer,
      s.challenge && [s.challenge.id, s.challenge.step, s.challenge.mode, s.challenge.result, s.challenge.mine && s.challenge.mode === 'draw' && s.challenge.step === 'play' ? 0 : [s.challenge.buzz, s.paused]]]);
    // Le dessinateur garde sa feuille : on ne met à jour que la ligne d'état.
    if (s.phase === 'challenge' && s.challenge && s.challenge.mine && s.challenge.mode === 'draw' && s.challenge.step === 'play' && $('#pad')) {
      const st = $('#status');
      if (st) st.textContent = s.challenge.buzz.current ? `🎤 ${s.challenge.buzz.current.name} propose une réponse…` : 'Dessine ! Les autres buzzent pour répondre.';
    }
    if (key === renderedKey) return;
    renderedKey = key;
    cancelAnimationFrame(rafId);
    // Un texte en cours de saisie survit à un changement d'écran (joker offert, pause…).
    const typing = $('#famText') || $('#bluffText');
    const draft = typing && { id: typing.id, text: typing.value, focus: document.activeElement === typing, ctx: s.phase + (q ? q.id : '') };
    ({ lobby: viewLobby, rules: viewRules, intro: viewIntro, bet: viewBet, collect: viewCollect, challenge: viewChallenge, question: viewQuestion, reveal: viewReveal, scores: viewScores, final: viewFinal }[s.phase] || viewLobby)();
    const again = draft && draft.ctx === s.phase + (q ? q.id : '') && document.getElementById(draft.id);
    if (again && draft.text) { again.value = draft.text; if (draft.focus) again.focus(); }
  }

  // ---------- Jokers ----------
  const JOKER_INFO = {
    double: { icon: '💰', label: 'Double mise', hint: 'Juste : ×2 · Faux : −300' },
    fifty: { icon: '✂️', label: '50/50', hint: 'Retire la moitié des mauvaises réponses' },
    steal: { icon: '🦹', label: 'Vol', hint: 'Juste : tu prends 200 pts au joueur devant toi' },
  };
  // Les jokers utilisables à ce moment : la double mise avant la question, le 50/50 et le vol pendant.
  function jokersHtml(during) {
    const s = state;
    const b = s.bonuses || {};
    const kinds = during ? ['fifty', 'steal'] : ['double'];
    const items = kinds.filter((k) => b[k]).map((k) => {
      const n = s.me.jokers[k] || 0;
      const q = s.question;
      const armed = k === 'double' ? s.me.armedDouble : k === 'steal' ? q && q.stealing : q && q.removed && q.removed.length;
      const blocked = k === 'fifty' && q && q.buzz;
      if (!n && !armed) return '';
      if (blocked) return '';
      return `<button type="button" class="joker ${armed ? 'armed' : ''}" data-joker="${k}" ${during && armed ? 'disabled' : ''}>
        <span class="emoji">${JOKER_INFO[k].icon}</span><span><b>${JOKER_INFO[k].label}${n > 1 ? ` ×${n}` : ''}</b><small>${armed ? (k === 'double' ? 'Activée pour la prochaine question · touche pour annuler' : 'Activé !') : JOKER_INFO[k].hint}</small></span></button>`;
    }).join('');
    return items ? `<div class="jokers">${items}</div>` : '';
  }
  app.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-joker]');
    if (!b || b.disabled) return;
    b.disabled = true;
    Buzzer.vibrate(30);
    const r = await Buzzer.emit(socket, 'joker', { kind: b.dataset.joker });
    if (!r.ok) { Buzzer.toast(r.error || 'Joker indisponible'); b.disabled = false; }
  });

  function badges() {
    const q = state.question;
    if (!q) return '';
    const out = [];
    if (q.gold) out.push('<span class="badge gold">⭐ Question en or ×2</span>');
    if (q.finale) out.push('<span class="badge finale">🏁 Finale ×3</span>');
    if (q.doubled) out.push('<span class="badge dbl">💰 Double mise</span>');
    if (q.stealing) out.push('<span class="badge steal">🦹 Vol activé</span>');
    if (q.bet && state.me.bet) out.push(`<span class="badge bet">🎲 Mise : ${fmt(state.me.bet)} pts</span>`);
    return out.length ? `<div class="badges">${out.join('')}</div>` : '';
  }

  function extrasHtml() {
    const q = state.question;
    const ex = (q && q.extras) || [];
    if (!ex.length) return '';
    return `<div class="extras">${ex.map((x) => `<div class="extra ${x.pts > 0 ? 'plus' : x.pts < 0 ? 'minus' : ''}"><span class="emoji">${esc(x.icon)}</span><span>${esc(x.label)}</span><b>${x.pts > 0 ? '+' : ''}${x.pts ? fmt(x.pts) : ''}</b></div>`).join('')}</div>`;
  }

  function viewBet() {
    const sc = state.me.score;
    const shares = [[0, 'Rien'], [0.1, '10 %'], [0.25, '25 %'], [0.5, '50 %']];
    app.innerHTML = `<div class="center">
      <div class="big emoji">🎲</div>
      <h1>Pari final</h1>
      <p class="sub">Dernière question ! Mise une part de tes ${fmt(sc)} points : tu la gagnes si tu réponds juste, tu la perds sinon.</p>
      <div class="bets">${shares.map(([v, l]) => `<button type="button" class="bet ${state.me.betShare === v ? 'on' : ''}" data-bet="${v}" ${sc || !v ? '' : 'disabled'}><b>${l}</b><small>${v ? fmt(Math.round(sc * v)) + ' pts' : 'je ne mise pas'}</small></button>`).join('')}</div>
      <div class="bar-time" id="time"><i></i></div>
    </div>`;
    app.querySelector('.bets').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-bet]');
      if (!b || b.disabled) return;
      Buzzer.vibrate(30);
      const r = await Buzzer.emit(socket, 'bet', { share: Number(b.dataset.bet) });
      if (!r.ok) Buzzer.toast(r.error || 'Mise impossible');
    });
    timeLoop();
  }

  function teamTag() {
    const t = state.mode === 'equipes' && state.teams.find((x) => x.id === state.me.team);
    return t ? `<span class="tag" style="border-color:${esc(t.color)}">Équipe ${esc(t.name)}</span>` : '';
  }

  function viewLobby() {
    const lv = LEVELS[state.me.level];
    app.innerHTML = `<div class="center">
      <div class="big emoji">${esc(state.me.avatar)}</div>
      <h1>Tu es dans la partie, ${esc(state.me.name)} !</h1>
      <div><span class="tag"><span class="emoji">${lv.icon}</span> Niveau ${lv.label.toLowerCase()}</span> ${teamTag()}</div>
      <p class="sub">Regarde la télé : la partie va bientôt commencer.</p>
      <button class="btn ghost small" id="edit" type="button" style="max-width:260px">Modifier mon profil</button>
    </div>`;
    $('#edit').addEventListener('click', openProfile);
  }

  function viewRules() {
    app.innerHTML = `<div class="center">
      <div class="big emoji">🎬</div>
      <h1>C’est parti !</h1>
      <p class="sub">Regarde la télé : on te rappelle les règles du jeu.</p>
      <p class="sub">Ton téléphone, c’est ta manette : les questions et tes jokers s’afficheront ici.</p>
    </div>`;
  }

  function viewIntro() {
    const r = state.round;
    const how = {
      culture: 'Lis ta question ici et choisis ta réponse.',
      zoom: 'Regarde la télé et choisis la bonne réponse.',
      images: 'Regarde la télé et choisis la bonne réponse.',
      blindtest: 'Écoute la télé et trouve le morceau.',
      buzzer: 'Buzze en premier, puis réponds à voix haute !',
      bluff: 'Invente une fausse réponse crédible, puis trouve la vraie parmi celles des autres.',
      bombe: 'Si tu as la bombe, réponds juste pour la passer avant qu’elle explose !',
      famille: 'Réponds en secret, puis devine qui a répondu quoi.',
      mystere: 'Regarde la télé : un objet en très gros plan, puis en plan large. Trouve ce que c’est !',
    }[r.type];
    app.innerHTML = `<div class="center">
      <div class="big emoji">${esc(r.icon)}</div>
      <p class="sub">Manche ${r.index + 1} sur ${r.total}</p>
      <h1>${esc(r.label)}</h1>
      ${r.theme ? `<span class="tag">${esc(r.theme)}</span>` : ''}
      <p class="sub">${esc(how)}</p>
      ${state.finaleRound ? '<span class="badge finale big">🏁 Manche finale : points triplés !</span>' : ''}
      ${announceHtml()}
      ${r.type === 'buzzer' ? '' : jokersHtml(false)}
    </div>`;
  }

  function announceHtml() {
    const a = state.announce;
    if (!a || a.type !== 'remontada') return '';
    const mine = a.players.find((p) => p.id === state.me.id);
    return mine
      ? `<div class="verdict ok"><span class="emoji">🚀</span><b>Remontada !</b><small>Tu reçois un joker ${esc(JOKER_INFO[mine.joker].label)} en plus pour revenir dans la course.</small></div>`
      : `<p class="sub">🚀 Remontada : ${a.players.map((p) => esc(p.name)).join(', ')} reçoivent un joker.</p>`;
  }

  function head() {
    const r = state.round;
    return `<div class="q-head"><span>${esc(r.icon)} ${esc(r.label)}</span><span>${state.question && state.question.difficulty ? `<span class="stars">${'★'.repeat(state.question.difficulty)}</span> ` : ''}Question ${r.question}/${r.count}</span></div>
      <div class="bar-time" id="time"><i></i></div>${badges()}`;
  }

  function choicesHtml(q, cls) {
    const n = q.choices.length;
    // Plus de 4 choix : deux colonnes pour que tout tienne sans faire défiler.
    return `<div class="choices ${n > 4 ? 'cols2' : ''} ${cls}" id="choices">${q.choices.map((c, i) => {
      const classes = ['choice', 'choice-' + (i % 8)];
      if (q.myAnswer === i) classes.push('mine');
      if (q.correct === i) classes.push('good');
      const gone = (q.removed || []).includes(i);
      if (gone) classes.push('gone');
      return `<button type="button" class="${classes.join(' ')}" data-i="${i}" ${gone ? 'disabled' : ''}><span class="shape"></span><span>${esc(c)}</span></button>`;
    }).join('')}</div>`;
  }

  function viewQuestion() {
    const q = state.question;
    if (q.frozenMe) {
      app.innerHTML = `${head()}<div class="center"><div class="big emoji">❄️</div><h1>Gelé !</h1><p class="sub">L’animateur t’a gelé pour cette question. Tu rejoues à la suivante.</p></div>`;
      timeLoop();
      return undefined;
    }
    if (q.buzz) return viewBuzz();
    if (q.type === 'bluff') return viewBluff();
    if (q.type === 'bombe') return viewBomb();
    if (q.type === 'famille' && q.special && q.special.isAuthor) {
      app.innerHTML = `${head()}<p class="q-text">${esc(q.text)}</p><div class="center"><div class="big emoji">🤫</div><h1>C’est ta réponse !</h1><p class="sub">Ne dis rien et regarde les autres chercher…</p></div>`;
      timeLoop();
      return undefined;
    }
    const answered = q.myAnswer !== null;
    const fx = `${q.shortMe ? '<span class="tag warn">⏳ Chrono réduit de 30 %</span>' : ''}${q.boostMe ? '<span class="tag">⚡ Cette question compte triple pour toi</span>' : ''}`;
    app.innerHTML = `${head()}${fx ? `<div class="fx-tags">${fx}</div>` : ''}
      <p class="q-text">${esc(q.text)}</p>
      ${choicesHtml(q, answered ? 'locked' : '')}
      <div class="status" id="status">${answered ? '✅ Réponse enregistrée' : state.paused ? '⏸ Pause' : ''}</div>
      ${answered ? '' : jokersHtml(true)}`;
    fitChoices();
    if (!answered) {
      $('#choices').addEventListener('click', async (e) => {
        const b = e.target.closest('.choice');
        if (!b || b.disabled || $('#choices').classList.contains('locked') || state.paused) return;
        $$('.jokers').forEach((j) => j.remove());
        $('#choices').classList.add('locked');
        b.classList.add('mine');
        Buzzer.vibrate(40);
        const r = await new Promise((res) => socket.timeout(5000).emit('answer', { choice: Number(b.dataset.i) }, (err, v) => res(err ? { ok: false } : v)));
        const st = $('#status');
        if (r && r.ok) { if (st) st.textContent = '✅ Réponse enregistrée'; }
        else if (r && r.reason === 'already') { if (st) st.textContent = '✅ Réponse déjà enregistrée'; }
        else if (r && r.reason === 'late') { if (st) st.textContent = '⏳ Trop tard : ton chrono était réduit'; }
        else if (state.phase === 'question' && state.question && state.question.id === q.id && state.question.myAnswer === null) {
          // Échec réseau : on laisse rejouer.
          $('#choices').classList.remove('locked');
          b.classList.remove('mine');
          if (st) st.textContent = '⚠️ Réponse non envoyée, réessaie';
        }
      });
    }
    timeLoop();
  }

  // Petits écrans : si un choix déborde de son bouton, on resserre la grille.
  function fitChoices() {
    const box = $('#choices');
    if (!box) return;
    const over = () => [...box.children].some((b) => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1);
    if (over()) box.classList.add('tight');
  }

  function viewBuzz() {
    const q = state.question;
    const b = q.buzz;
    let label = 'BUZZ !';
    let sub = '';
    let disabled = false;
    let status = '';
    if (b.mine) { label = 'À TOI !'; sub = 'Réponds à voix haute'; disabled = true; status = '🎤 L’animateur valide ta réponse…'; }
    else if (b.current) { label = '…'; sub = `${b.current.name} répond`; disabled = true; status = `${b.current.avatar} ${b.current.name} a buzzé en premier`; }
    else if (b.excludedMe) { label = '✖'; sub = 'Raté pour cette question'; disabled = true; status = 'Tu pourras rebuzzer à la prochaine question.'; }
    app.innerHTML = `${head()}
      <p class="q-text" style="text-align:center">${esc(q.text)}</p>
      <div class="buzz-wrap"><button class="buzz" id="buzz" type="button" ${disabled ? 'disabled' : ''}><span id="buzzLabel">${esc(label)}</span><small id="buzzSub">${esc(sub)}</small></button></div>
      <div class="status" id="status">${esc(status)}</div>
      ${b.current || b.excludedMe ? '' : jokersHtml(true)}`;
    const btn = $('#buzz');
    const press = async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      Buzzer.vibrate(80);
      const r = await new Promise((res) => socket.timeout(4000).emit('buzz', {}, (err, v) => res(err ? { ok: false } : v)));
      if (r && !r.ok && r.reason === 'early') Buzzer.toast('Encore un instant…', 900);
    };
    // « pointerdown » réagit plus vite qu'un clic : chaque milliseconde compte.
    btn.addEventListener('pointerdown', press);
    timeLoop();
  }

  function offerHtml() {
    const o = state.challengeOffer;
    if (!o) return '';
    if (o.pending) return '<div class="offer on"><span class="emoji">🎨</span><div><b>Défi accepté !</b><small>Il commence dans un instant : prépare-toi à dessiner ou mimer.</small></div></div>';
    return `<button type="button" class="offer" id="offer"><span class="emoji">🎨</span><div><b>Défi : double ton bonus !</b><small>Mise tes ${fmt(o.stake)} pts : fais deviner un mot en dessinant ou en mimant. Trouvé : +${fmt(o.stake)}, raté : −${fmt(o.stake)}.</small></div><span class="go">Je tente !</span></button>`;
  }
  app.addEventListener('click', async (e) => {
    if (!e.target.closest('#offer')) return;
    const r = await Buzzer.emit(socket, 'challengeAccept', {});
    if (!r.ok) Buzzer.toast(r.error || 'Défi impossible');
  });

  function viewReveal() {
    const q = state.question;
    if (q.type === 'bluff' && !q.cancelled) return viewBluffReveal();
    if (q.type === 'bombe' && !q.cancelled) {
      const x = q.special.exploded;
      const me = x && x.id === state.me.id;
      app.innerHTML = `${head()}<div class="center">${x ? `<div class="verdict ${me ? 'ko' : 'none'}"><span class="emoji">💥</span><b>${me ? 'Boum ! La bombe t’a explosé dans les mains' : `Boum ! Chez ${esc(x.name)}`}</b><small>${me ? `−${fmt(x.loss)} pts` : 'Ouf, ce n’était pas toi !'}</small></div>` : ''}${q.points > 0 ? `<span class="tag">+${fmt(q.points)} pts en passant la bombe</span>` : ''}${extrasHtml()}<p class="sub">Regarde la télé…</p></div>`;
      $('#time').classList.add('hidden');
      return;
    }
    if (q.cancelled) {
      app.innerHTML = `${head()}<div class="center"><div class="big emoji">🚫</div><h1>Question annulée</h1><p class="sub">L’animateur l’a annulée : les points sont remis comme avant.</p></div>`;
      $('#time').classList.add('hidden');
      return;
    }
    let verdict;
    if (q.buzz) {
      if (q.points) verdict = `<div class="verdict ok"><span class="emoji">🎉</span><b>Bravo ! +${fmt(q.points)}</b></div>`;
      else verdict = `<div class="verdict none"><span class="emoji">🔔</span><b>${esc(q.answerLabel || '')}</b><small>C’était la bonne réponse</small></div>`;
      app.innerHTML = `${head()}<div class="center">${verdict}${extrasHtml()}${offerHtml()}<p class="sub">Regarde la télé…</p></div>${jokersHtml(false)}`;
      $('#time').classList.add('hidden');
      return;
    }
    if (q.special && q.special.isAuthor) verdict = '<div class="verdict none"><span class="emoji">🤫</span><b>C’était ta réponse !</b><small>Regarde la télé pour voir qui t’a reconnu</small></div>';
    else if (q.frozenMe) verdict = '<div class="verdict none"><span class="emoji">❄️</span><b>Tu étais gelé</b><small>Tu rejoues à la prochaine question</small></div>';
    else if (q.myAnswer === null) verdict = '<div class="verdict none"><span class="emoji">⏰</span><b>Trop tard !</b><small>Tu n’as pas répondu à temps</small></div>';
    else if (q.myAnswer === q.correct) verdict = `<div class="verdict ok"><span class="emoji">🎉</span><b>Bravo ! +${fmt(q.points)}</b></div>`;
    else verdict = `<div class="verdict ko"><span class="emoji">😬</span><b>Raté !</b><small>La bonne réponse : ${esc(q.choices[q.correct])}</small></div>`;
    app.innerHTML = `${head()}${verdict}${extrasHtml()}${offerHtml()}
      ${choicesHtml(q, 'locked revealed')}
      ${q.info ? `<p class="info">${Buzzer.infoHtml(q.info, q.infoType)}</p>` : ''}
      ${jokersHtml(false)}`;
    fitChoices();
    $('#time').classList.add('hidden');
  }

  function rankText() {
    const { rank, of } = state.me;
    return rank === 1 ? '1er' : `${rank}e`;
  }

  function viewScores() {
    const t = state.team;
    app.innerHTML = `<div class="center">
      <div class="big emoji">${state.me.rank === 1 ? '🥇' : state.me.rank === 2 ? '🥈' : state.me.rank === 3 ? '🥉' : '📊'}</div>
      <h1>Tu es ${rankText()} sur ${state.me.of}</h1>
      <span class="tag">${fmt(state.me.score)} points</span>
      ${t ? `<span class="tag" style="border-color:${esc(t.color)}">Équipe ${esc(t.name)} : ${fmt(t.score)} pts</span>` : ''}
      <p class="sub">Le classement est sur la télé.</p>
      ${offerHtml()}
      ${jokersHtml(false)}
    </div>`;
  }

  function viewFinal() {
    const r = state.me.rank;
    app.innerHTML = `<div class="center">
      <div class="big emoji">${r === 1 ? '🏆' : r === 2 ? '🥈' : r === 3 ? '🥉' : '👏'}</div>
      <h1>${r === 1 ? 'Tu as gagné !' : `Tu termines ${rankText()} sur ${state.me.of}`}</h1>
      <span class="tag">${fmt(state.me.score)} points</span>
      <p class="sub">Merci d’avoir joué ! Reste sur cette page pour la prochaine partie.</p>
    </div>`;
  }

  // ---------- Manche famille : réponse secrète ----------
  function viewCollect() {
    const c = state.collect || {};
    app.innerHTML = `<div class="center">
      <div class="big emoji">👨‍👩‍👧</div>
      <p class="sub">Réponds en secret : les autres devront deviner que c’est toi !</p>
      <h1>${esc(c.prompt || '')}</h1>
      <form id="famForm" class="write"><input id="famText" maxlength="60" autocomplete="off" placeholder="Ta réponse" value="${esc(c.myAnswer || '')}" enterkeyhint="send"><button class="btn">${c.myAnswer ? 'Modifier' : 'Envoyer'}</button></form>
      <div class="status" id="status">${c.myAnswer ? '✅ Réponse enregistrée' : ''}</div>
      <div class="bar-time" id="time"><i></i></div>
    </div>`;
    $('#famForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = $('#famText').value.trim();
      if (!text) return;
      $('#famText').blur();
      const r = await Buzzer.emit(socket, 'family', { text });
      if (!r.ok) Buzzer.toast(r.error || 'Réponse non envoyée');
    });
    timeLoop();
  }

  // ---------- Manche Bluff ----------
  function viewBluff() {
    const q = state.question;
    const b = q.special || {};
    if (b.step === 'write') {
      app.innerHTML = `${head()}<p class="q-text">${esc(q.text)}</p>
        ${b.myFake ? `<div class="center"><div class="big emoji">🃏</div><h1>Bien joué</h1><p class="sub">Ta fausse réponse : <b>${esc(b.myFake)}</b>. On attend les autres…</p></div>` : `<p class="sub">Invente une <b>fausse</b> réponse assez crédible pour piéger les autres :</p>
        <form id="bluffForm" class="write"><input id="bluffText" maxlength="60" autocomplete="off" placeholder="Ta fausse réponse" enterkeyhint="send"><button class="btn">Envoyer</button></form>`}
        <div class="status" id="status"></div>`;
      const f = $('#bluffForm');
      if (f) f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = $('#bluffText').value.trim();
        if (!text) return;
        $('#bluffText').blur();
        const r = await Buzzer.emit(socket, 'bluff', { text });
        if (!r.ok) { const st = $('#status'); if (st) st.textContent = '⚠️ ' + (r.error || 'Non envoyé'); }
      });
      timeLoop();
      return;
    }
    const voted = b.myVote !== null && b.myVote !== undefined;
    app.innerHTML = `${head()}<p class="q-text">${esc(q.text)}</p>
      <p class="sub">${voted ? '✅ Vote enregistré' : 'Laquelle est la vraie réponse ?'}</p>
      <div class="vote-list ${voted ? 'locked' : ''}" id="votes">${(b.options || []).map((o, i) => `<button type="button" class="vote ${b.myVote === i ? 'mine' : ''}" data-i="${i}" ${o.mine || voted ? 'disabled' : ''}>${esc(o.text)}${o.mine ? ' <small>(ta réponse)</small>' : ''}</button>`).join('')}</div>`;
    if (!voted) $('#votes').addEventListener('click', async (e) => {
      const btn = e.target.closest('.vote');
      if (!btn || btn.disabled) return;
      $('#votes').classList.add('locked');
      btn.classList.add('mine');
      Buzzer.vibrate(40);
      const r = await Buzzer.emit(socket, 'answer', { choice: Number(btn.dataset.i) });
      if (!r.ok && r.reason !== 'already') { $('#votes').classList.remove('locked'); btn.classList.remove('mine'); Buzzer.toast('Vote non envoyé, réessaie'); }
    });
    timeLoop();
  }

  function viewBluffReveal() {
    const q = state.question;
    const b = q.special || {};
    const found = b.myVote !== null && b.options && b.options[b.myVote] && b.options[b.myVote].truth;
    app.innerHTML = `${head()}
      <div class="verdict ${found ? 'ok' : 'none'}"><span class="emoji">${found ? '🎯' : '🃏'}</span><b>${found ? 'Tu as trouvé la vérité !' : 'La vraie réponse'}</b><small>${esc(b.truth || '')}</small></div>
      ${b.fooled ? `<div class="verdict ok"><span class="emoji">😈</span><b>Tu as piégé ${b.fooled} joueur${b.fooled > 1 ? 's' : ''} !</b></div>` : ''}
      ${q.points ? `<span class="tag" style="align-self:center">+${fmt(q.points)} pts</span>` : ''}
      ${extrasHtml()}${offerHtml()}
      ${q.info ? `<p class="info">${Buzzer.infoHtml(q.info, q.infoType)}</p>` : ''}`;
    $('#time').classList.add('hidden');
  }

  // ---------- Manche La bombe ----------
  function viewBomb() {
    const q = state.question;
    const b = q.special || {};
    if (!b.mine) {
      app.innerHTML = `${head()}<div class="center"><div class="big emoji bomb-shake">💣</div><h1>La bombe est chez ${esc(b.holder ? b.holder.name : '…')}</h1><p class="sub">Elle peut exploser à tout moment… Prépare-toi, elle peut arriver chez toi !</p></div>`;
      $('#time').classList.add('hidden');
      return;
    }
    Buzzer.vibrate([80, 60, 80]);
    const sub = b.sub || { choices: [] };
    app.innerHTML = `${head()}<div class="bomb-alert">💣 Tu as la bombe ! Réponds juste pour la passer.</div>
      <p class="q-text">${esc(sub.text || '')}</p>
      <div class="choices" id="choices">${sub.choices.map((c, i) => `<button type="button" class="choice choice-${i % 8}" data-i="${i}"><span class="shape"></span><span>${esc(c)}</span></button>`).join('')}</div>`;
    $('#time').classList.add('hidden');
    fitChoices();
    $('#choices').addEventListener('click', async (e) => {
      const btn = e.target.closest('.choice');
      if (!btn || $('#choices').classList.contains('locked')) return;
      $('#choices').classList.add('locked');
      btn.classList.add('mine');
      const r = await Buzzer.emit(socket, 'answer', { choice: Number(btn.dataset.i) });
      if (r.ok && !r.correct) { Buzzer.toast('Raté ! Nouvelle question…', 1200); Buzzer.vibrate(200); }
      if (!r.ok) $('#choices').classList.remove('locked');
    });
  }

  // ---------- Défi « Dessine ou mime » ----------
  const COLORS = ['#ffffff', '#f5c24c', '#e5484d', '#3e8ef7', '#30a46c', '#ff7ac8', '#111111'];
  function viewChallenge() {
    const c = state.challenge;
    if (!c) return viewLobby();
    const stakeLine = c.fromBonus ? `Mise : ${fmt(c.stake)} pts` : `À gagner : ${fmt(c.stake)} pts`;
    if (c.step === 'done') {
      const r = c.result || {};
      const meFound = r.finder && r.finder.id === state.me.id;
      app.innerHTML = `<div class="center">
        <div class="big emoji">${r.found ? '🎉' : r.stopped ? '✋' : '⌛'}</div>
        <h1>${r.stopped ? 'Défi arrêté' : r.found ? (c.mine ? 'Bien joué !' : meFound ? 'Tu as trouvé !' : `${esc(r.finder.name)} a trouvé !`) : 'Personne n’a trouvé…'}</h1>
        <p class="sub">C’était : <b>${esc(c.word || '')}</b></p>
        ${c.mine && r.drawerPts ? `<span class="tag">${r.drawerPts > 0 ? '+' : ''}${fmt(r.drawerPts)} pts</span>` : ''}
        ${meFound ? `<span class="tag">+${fmt(r.finder.points)} pts</span>` : ''}
      </div>`;
      return;
    }
    if (c.mine && c.step === 'choose') {
      app.innerHTML = `<div class="center">
        <p class="sub">🎨 Ton défi · ${esc(stakeLine)}</p>
        <span class="tag">${esc(c.category || 'À deviner')}</span>
        <h1 class="secret">${esc(c.word)}</h1>
        <p class="sub">Garde-le secret ! Comment veux-tu le faire deviner ?</p>
        <div class="grid2 modes"><button type="button" class="btn" data-mode="draw">✏️ Je dessine</button><button type="button" class="btn" data-mode="mime">🎭 Je mime</button></div>
        <div class="bar-time" id="time"><i></i></div>
      </div>`;
      app.querySelector('.modes').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-mode]');
        if (!b) return;
        const r = await Buzzer.emit(socket, 'challengeMode', { mode: b.dataset.mode });
        if (!r.ok) Buzzer.toast(r.error || 'Impossible');
      });
      timeLoop();
      return;
    }
    if (c.mine && c.mode === 'draw') return viewPad(c);
    if (c.mine) {
      app.innerHTML = `<div class="center">
        <div class="big emoji">🎭</div>
        <h1 class="secret">${esc(c.word)}</h1>
        <span class="tag">${esc(c.category || '')}</span>
        <p class="sub">Mime ! Sans parler ni montrer de lettres. Les autres buzzent pour répondre.</p>
        <div class="status" id="status">${c.buzz.current ? `🎤 ${esc(c.buzz.current.name)} propose une réponse…` : ''}</div>
        <div class="bar-time" id="time"><i></i></div>
      </div>`;
      timeLoop();
      return;
    }
    // Les autres joueurs : on regarde la télé et on buzze.
    if (c.step === 'choose') {
      app.innerHTML = `<div class="center"><div class="big emoji">${esc(c.avatar)}</div><h1>Défi de ${esc(c.name)}</h1><p class="sub">${esc(c.name)} découvre son mot… Prépare-toi à buzzer !</p></div>`;
      return;
    }
    const b = c.buzz;
    let label = 'J’AI TROUVÉ !';
    let sub = 'Réponds à voix haute';
    let disabled = !!state.paused;
    if (b.mineBuzz) { label = 'À TOI !'; sub = 'Dis ta réponse'; disabled = true; }
    else if (b.current) { label = '…'; sub = `${b.current.name} répond`; disabled = true; }
    else if (b.excludedMe) { label = '✖'; sub = 'Raté pour ce défi'; disabled = true; }
    app.innerHTML = `<div class="q-head"><span>${c.mode === 'draw' ? '✏️ Dessin' : '🎭 Mime'} de ${esc(c.name)}</span><span>${esc(c.category || '')}</span></div>
      <div class="bar-time" id="time"><i></i></div>
      <p class="q-text" style="text-align:center">Regarde la télé${c.mode === 'mime' ? ' et ' + esc(c.name) : ''} : qu’est-ce que c’est ?</p>
      <div class="buzz-wrap"><button class="buzz" id="cbuzz" type="button" ${disabled ? 'disabled' : ''}><span>${esc(label)}</span><small>${esc(sub)}</small></button></div>`;
    $('#cbuzz').addEventListener('pointerdown', async (e) => {
      e.preventDefault();
      if ($('#cbuzz').disabled) return;
      Buzzer.vibrate(80);
      const r = await Buzzer.emit(socket, 'challengeBuzz', {});
      if (r && !r.ok && r.reason === 'taken') Buzzer.toast('Trop tard, quelqu’un a buzzé', 1200);
    });
    timeLoop();
  }

  // Feuille de dessin : les traits partent vers la télé par petits paquets.
  function viewPad(c) {
    app.innerHTML = `<div class="q-head"><span>✏️ <b class="secret-sm">${esc(c.word)}</b></span><span>${esc(c.category || '')}</span></div>
      <div class="bar-time" id="time"><i></i></div>
      <canvas id="pad" class="pad"></canvas>
      <div class="pad-tools">${COLORS.map((col, i) => `<button type="button" data-col="${col}" style="background:${col}" aria-label="Couleur ${i + 1}" ${i === 0 ? 'aria-pressed="true"' : ''}></button>`).join('')}
        <button type="button" data-w="5" aria-pressed="true">fin</button><button type="button" data-w="14">gros</button><button type="button" id="padClear">🗑</button></div>
      <div class="status" id="status">Dessine ! Les autres buzzent pour répondre.</div>`;
    const cv = $('#pad');
    const ratio = window.devicePixelRatio || 1;
    const rect = cv.getBoundingClientRect();
    // Même format que la télé (16:9 couché) pour que le dessin ne soit pas déformé.
    const h = Math.min(rect.width * 0.75, window.innerHeight * 0.55);
    cv.style.height = h + 'px';
    cv.width = rect.width * ratio; cv.height = h * ratio;
    const g = cv.getContext('2d');
    g.lineCap = 'round'; g.lineJoin = 'round';
    let color = COLORS[0];
    let width = 5;
    let last = null;
    let batch = [];
    let isNew = true;
    const flush = () => {
      if (!batch.length) return;
      socket.emit('draw', { pts: batch, c: color, w: width, n: isNew });
      isNew = false;
      batch = [batch[batch.length - 1]];
    };
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    cv.addEventListener('pointerdown', (e) => {
      e.preventDefault(); cv.setPointerCapture(e.pointerId);
      last = pos(e); batch = [last]; isNew = true;
      g.fillStyle = color; g.beginPath(); g.arc(last[0] * cv.width, last[1] * cv.height, width * ratio / 2, 0, Math.PI * 2); g.fill();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!last) return;
      const p = pos(e);
      g.strokeStyle = color; g.lineWidth = width * ratio;
      g.beginPath(); g.moveTo(last[0] * cv.width, last[1] * cv.height); g.lineTo(p[0] * cv.width, p[1] * cv.height); g.stroke();
      last = p; batch.push(p);
      if (batch.length >= 12) flush();
    });
    const end = () => { if (!last) return; flush(); last = null; batch = []; };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    const tools = app.querySelector('.pad-tools');
    tools.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.col) { color = b.dataset.col; tools.querySelectorAll('[data-col]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }
      else if (b.dataset.w) { width = Number(b.dataset.w); tools.querySelectorAll('[data-w]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }
      else if (b.id === 'padClear') { g.clearRect(0, 0, cv.width, cv.height); socket.emit('draw', { clear: true }); }
    });
    timeLoop();
  }

  // ---------- Barre de temps et déverrouillage du buzzer ----------
  function timeLoop() {
    cancelAnimationFrame(rafId);
    const step = () => {
      if (!state || !['question', 'bet', 'challenge', 'collect'].includes(state.phase)) return;
      const bar = $('#time');
      const q = state.question;
      const c = state.challenge;
      const total = state.phase === 'bet' ? 15000 : state.phase === 'collect' ? 45000 : state.phase === 'challenge' ? (c && c.step === 'play' ? c.duration || 60000 : 20000) : state.questionMs || 20000;
      const rem = Buzzer.remainingMs(state);
      if (bar && rem != null) {
        bar.firstElementChild.style.transform = `scaleX(${Math.min(1, rem / total)})`;
        bar.classList.toggle('low', rem <= 5000);
      }
      const btn = $('#buzz');
      if (btn && q && q.buzz && !q.buzz.current && !q.buzz.excludedMe) {
        const wait = q.buzz.unlockAt - Buzzer.now();
        const locked = wait > 0 || state.paused;
        btn.disabled = locked;
        $('#buzzLabel').textContent = wait > 0 ? Math.ceil(wait / 1000) : 'BUZZ !';
        $('#buzzSub').textContent = wait > 0 ? 'Les plus jeunes d’abord…' : state.paused ? 'Pause' : '';
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  // Au réveil du téléphone, on redemande l'état en se reconnectant si besoin.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
  });
})();
