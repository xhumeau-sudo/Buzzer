/* Buzzer — écran téléphone (manette) */
(function () {
  'use strict';
  const { $, esc, LEVELS, LEVEL_ORDER, fmt } = Buzzer;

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
    $('#meScore').textContent = fmt(s.me.score) + ' pts';

    const q = s.question;
    const key = JSON.stringify([s.phase, s.round && s.round.index, q && q.id, q && q.myAnswer, q && q.buzz && [q.buzz.current, q.buzz.excludedMe], s.me.level, s.me.team, s.mode, s.paused, s.phase === 'scores' || s.phase === 'final' ? [s.me.rank, s.me.score] : 0]);
    if (key === renderedKey) return;
    renderedKey = key;
    cancelAnimationFrame(rafId);
    ({ lobby: viewLobby, intro: viewIntro, question: viewQuestion, reveal: viewReveal, scores: viewScores, final: viewFinal }[s.phase] || viewLobby)();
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

  function viewIntro() {
    const r = state.round;
    const how = {
      culture: 'Lis ta question ici et choisis ta réponse.',
      zoom: 'Regarde la télé et choisis la bonne réponse.',
      images: 'Regarde la télé et choisis la bonne réponse.',
      blindtest: 'Écoute la télé et trouve le morceau.',
      buzzer: 'Buzze en premier, puis réponds à voix haute !',
    }[r.type];
    app.innerHTML = `<div class="center">
      <div class="big emoji">${esc(r.icon)}</div>
      <p class="sub">Manche ${r.index + 1} sur ${r.total}</p>
      <h1>${esc(r.label)}</h1>
      ${r.theme ? `<span class="tag">${esc(r.theme)}</span>` : ''}
      <p class="sub">${esc(how)}</p>
    </div>`;
  }

  function head() {
    const r = state.round;
    return `<div class="q-head"><span>${esc(r.icon)} ${esc(r.label)}</span><span>${state.question && state.question.difficulty ? `<span class="stars">${'★'.repeat(state.question.difficulty)}</span> ` : ''}Question ${r.question}/${r.count}</span></div>
      <div class="bar-time" id="time"><i></i></div>`;
  }

  function choicesHtml(q, cls) {
    const n = q.choices.length;
    // Plus de 4 choix : deux colonnes pour que tout tienne sans faire défiler.
    return `<div class="choices ${n > 4 ? 'cols2' : ''} ${cls}" id="choices">${q.choices.map((c, i) => {
      const classes = ['choice', 'choice-' + (i % 8)];
      if (q.myAnswer === i) classes.push('mine');
      if (q.correct === i) classes.push('good');
      return `<button type="button" class="${classes.join(' ')}" data-i="${i}"><span class="shape"></span><span>${esc(c)}</span></button>`;
    }).join('')}</div>`;
  }

  function viewQuestion() {
    const q = state.question;
    if (q.buzz) return viewBuzz();
    const answered = q.myAnswer !== null;
    app.innerHTML = `${head()}
      <p class="q-text">${esc(q.text)}</p>
      ${choicesHtml(q, answered ? 'locked' : '')}
      <div class="status" id="status">${answered ? '✅ Réponse enregistrée' : state.paused ? '⏸ Pause' : ''}</div>`;
    fitChoices();
    if (!answered) {
      $('#choices').addEventListener('click', async (e) => {
        const b = e.target.closest('.choice');
        if (!b || $('#choices').classList.contains('locked') || state.paused) return;
        $('#choices').classList.add('locked');
        b.classList.add('mine');
        Buzzer.vibrate(40);
        const r = await new Promise((res) => socket.timeout(5000).emit('answer', { choice: Number(b.dataset.i) }, (err, v) => res(err ? { ok: false } : v)));
        const st = $('#status');
        if (r && r.ok) { if (st) st.textContent = '✅ Réponse enregistrée'; }
        else if (r && r.reason === 'already') { if (st) st.textContent = '✅ Réponse déjà enregistrée'; }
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
      <div class="status" id="status">${esc(status)}</div>`;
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

  function viewReveal() {
    const q = state.question;
    let verdict;
    if (q.buzz) {
      if (q.points) verdict = `<div class="verdict ok"><span class="emoji">🎉</span><b>Bravo ! +${fmt(q.points)}</b></div>`;
      else verdict = `<div class="verdict none"><span class="emoji">🔔</span><b>${esc(q.answerLabel || '')}</b><small>C’était la bonne réponse</small></div>`;
      app.innerHTML = `${head()}<div class="center">${verdict}<p class="sub">Regarde la télé…</p></div>`;
      $('#time').classList.add('hidden');
      return;
    }
    if (q.myAnswer === null) verdict = '<div class="verdict none"><span class="emoji">⏰</span><b>Trop tard !</b><small>Tu n’as pas répondu à temps</small></div>';
    else if (q.myAnswer === q.correct) verdict = `<div class="verdict ok"><span class="emoji">🎉</span><b>Bravo ! +${fmt(q.points)}</b></div>`;
    else verdict = `<div class="verdict ko"><span class="emoji">😬</span><b>Raté !</b><small>La bonne réponse : ${esc(q.choices[q.correct])}</small></div>`;
    app.innerHTML = `${head()}${verdict}
      ${choicesHtml(q, 'locked revealed')}
      ${q.info ? `<p class="info">${Buzzer.infoHtml(q.info, q.infoType)}</p>` : ''}`;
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

  // ---------- Barre de temps et déverrouillage du buzzer ----------
  function timeLoop() {
    cancelAnimationFrame(rafId);
    const step = () => {
      if (!state || state.phase !== 'question') return;
      const bar = $('#time');
      const q = state.question;
      const total = state.questionMs || 20000;
      const rem = Buzzer.remainingMs(state);
      if (bar && rem != null) {
        bar.firstElementChild.style.transform = `scaleX(${Math.min(1, rem / total)})`;
        bar.classList.toggle('low', rem <= 5000);
      }
      const btn = $('#buzz');
      if (btn && q.buzz && !q.buzz.current && !q.buzz.excludedMe) {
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
