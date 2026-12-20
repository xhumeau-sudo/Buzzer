/* Buzzer — écran télé */
(function () {
  'use strict';
  const { $, esc, LEVELS, LEVEL_ORDER, fmt } = Buzzer;

  const stage = $('#stage');
  const audio = $('#audio');
  const socket = Buzzer.connect({ role: 'tv' });

  let state = null;
  let renderedKey = '';
  let rafId = null;
  let lastTick = null;
  let soundOk = false;
  let currentAudioSrc = null;

  const joinUrl = location.origin + '/play';
  const qrSrc = (text) => '/api/qr?text=' + encodeURIComponent(text);

  // ---------- Son : le navigateur exige un clic avant de jouer de l'audio ----------
  function askSound() {
    if (soundOk) return;
    $('#sound').classList.remove('hidden');
  }
  $('#soundBtn').addEventListener('click', () => {
    Buzzer.audioUnlock();
    audio.muted = true;
    audio.play().catch(() => {}).finally(() => { audio.pause(); audio.muted = false; });
    soundOk = true;
    $('#sound').classList.add('hidden');
    try { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); } catch { /* facultatif */ }
    syncAudio();
  });
  askSound();

  // ---------- Curseur masqué quand la souris ne bouge pas ----------
  let idleTimer = null;
  document.addEventListener('mousemove', () => {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => document.body.classList.add('idle'), 2500);
  });

  // ---------- Pilotage au clavier (télécommande du PC) ----------
  let pendingAction = null;
  async function host(action) {
    const pin = Buzzer.storage.get('tvpin');
    if (!pin) return askPin(action);
    const r = await Buzzer.emit(socket, 'host', { pin, action });
    if (!r.ok && r.badPin) { Buzzer.storage.del('tvpin'); askPin(action, r.error); }
    else if (!r.ok && r.error) Buzzer.toast(r.error);
    return undefined;
  }
  function askPin(action, error) {
    pendingAction = action;
    $('#pinBox').classList.remove('hidden');
    $('#pinInput').value = '';
    $('#pinInput').focus();
    if (error) Buzzer.toast(error);
  }
  $('#pinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    Buzzer.storage.set('tvpin', $('#pinInput').value.trim());
    $('#pinBox').classList.add('hidden');
    if (pendingAction) host(pendingAction);
    pendingAction = null;
  });
  $('#pinCancel').addEventListener('click', () => { $('#pinBox').classList.add('hidden'); pendingAction = null; });

  document.addEventListener('keydown', (e) => {
    if (!$('#pinBox').classList.contains('hidden')) { if (e.key === 'Escape') $('#pinCancel').click(); return; }
    if (!state) return;
    const k = e.key.toLowerCase();
    if ([' ', 'enter', 'arrowright', 'pagedown', 'mediatracknext'].includes(k)) {
      e.preventDefault();
      host(state.phase === 'lobby' ? 'start' : 'next');
    } else if (k === 'p' || k === 'mediaplaypause') {
      host(state.paused ? 'resume' : 'pause');
    } else if (k === 's' && state.phase === 'lobby') {
      host('start');
    } else if (k === 'o' || k === 'n') {
      // Verdict de la manche Buzzer : O = bonne réponse, N = mauvaise.
      if (state.question && state.question.buzz && state.question.buzz.current) host(k === 'o' ? 'judgeYes' : 'judgeNo');
    } else if (k === '?' || k === 'h') {
      $('#keys').classList.toggle('hidden');
    }
  });

  // ---------- Réception de l'état ----------
  socket.on('state', (s) => {
    const prev = state;
    Buzzer.syncClock(s);
    state = s;
    $('#pause').classList.toggle('hidden', !s.paused);
    soundCues(prev, s);
    fxCues(prev, s);
    syncMessage();
    render();
    syncAudio();
  });

  function soundCues(prev, s) {
    if (!prev) return;
    if (s.phase !== prev.phase) {
      if (s.phase === 'question') Buzzer.sfx.start();
      if (s.phase === 'question' && s.question && s.question.gold) setTimeout(() => Buzzer.sfx.gold(), 450);
      if (s.phase === 'reveal') Buzzer.sfx.reveal();
      if (s.phase === 'final') Buzzer.sfx.fanfare();
    }
    if (s.phase === 'lobby' && s.ranking.players.length > prev.ranking.players.length) Buzzer.sfx.join();
    const pb = prev.question && prev.question.buzz;
    const nb = s.question && s.question.buzz;
    if (nb && nb.current && !(pb && pb.current)) { Buzzer.beep(220, 0.35, 'sawtooth', 0.2); }
  }

  // ---------- Grandes animations plein écran pour les moments spéciaux ----------
  // Effets envoyés par le serveur (jokers, pouvoirs de l'animateur, défi) + moments repérés ici
  // (question en or, buzz, série en feu, nouveau leader…). Joués l'un après l'autre, sans bloquer le jeu.
  const JOKER_NAMES = { double: '💰 Double mise', fifty: '✂️ 50/50', steal: '🦹 Vol' };
  let fxSeen = null;
  let fxQueue = [];
  let fxBusy = false;
  let lastLeader = null;

  function splash(o) {
    // Pas plus de 4 effets en attente : on garde les plus récents pour rester dans le rythme.
    fxQueue.push(o);
    if (fxQueue.length > 4) fxQueue = fxQueue.slice(-4);
    if (!fxBusy) nextSplash();
  }
  function nextSplash() {
    const o = fxQueue.shift();
    if (!o) { fxBusy = false; return; }
    fxBusy = true;
    // Pendant une question, on ne masque pas l'écran : simple bandeau en haut (sauf buzz, où le chrono est figé).
    const mini = state && state.phase === 'question' && o.style !== 'buzz';
    const ms = mini ? Math.min(o.ms || 2600, 2200) : o.ms || 2600;
    const el = document.createElement('div');
    el.className = `fx fx-${o.style || 'gold'} ${o.cls || ''} ${mini ? 'mini' : ''}`;
    el.style.setProperty('--fxms', ms + 'ms');
    const bits = (o.bits || '✨').split(' ');
    let parts = '';
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const d = 28 + Math.random() * 22;
      parts += `<i class="emoji" style="--dx:${(Math.cos(a) * d).toFixed(1)}vw;--dy:${(Math.sin(a) * d).toFixed(1)}vh;--r:${Math.round(Math.random() * 720 - 360)}deg;animation-delay:${(0.15 + Math.random() * 0.25).toFixed(2)}s">${esc(bits[i % bits.length])}</i>`;
    }
    el.innerHTML = `<div class="fx-rays"></div><div class="fx-parts">${parts}</div>
      <div class="fx-card"><div class="fx-emoji emoji">${esc(o.emoji || '⭐')}${o.avatar ? `<span class="fx-av emoji">${esc(o.avatar)}</span>` : ''}</div>
      <div class="fx-title">${esc(o.title || '')}</div>${o.sub ? `<div class="fx-sub">${esc(o.sub)}</div>` : ''}</div>`;
    document.body.appendChild(el);
    if (o.shake && !mini) { document.body.classList.remove('shaking'); void document.body.offsetWidth; document.body.classList.add('shaking'); }
    if (o.sound) try { o.sound(); } catch { /* son facultatif */ }
    setTimeout(() => { el.remove(); document.body.classList.remove('shaking'); nextSplash(); }, ms);
  }

  function fxFromServer(f) {
    const who = f.name || '';
    const sign = (d) => (d > 0 ? '+' : '−') + fmt(Math.abs(d));
    switch (f.kind) {
      case 'double': return { style: 'gold', emoji: '💰', avatar: f.avatar, title: `${who} double la mise !`, sub: 'Bonne réponse : ×2 · Mauvaise : −300', bits: '💰 🪙 ✨', sound: Buzzer.sfx.coins };
      case 'fifty': return { style: 'blue', emoji: '✂️', avatar: f.avatar, title: `${who} joue le 50/50 !`, sub: 'La moitié des mauvaises réponses disparaît', bits: '✂️ ✨', sound: Buzzer.sfx.whoosh, ms: 2000 };
      case 'steal': return { style: 'purple', emoji: '🦹', avatar: f.avatar, title: `${who} prépare un vol…`, sub: 'Bonne réponse = 200 pts volés au joueur juste devant', bits: '🦹 💸 👀', sound: Buzzer.sfx.sneak };
      case 'gold': return { style: 'gold', emoji: '⭐', title: f.when === 'next' ? 'La prochaine question vaudra double !' : 'Cette question vaut double !', sub: 'Décision de l’animateur', bits: '⭐ ✨ 🌟', sound: Buzzer.sfx.gold };
      case 'scoreAll': return { style: f.delta > 0 ? 'green' : 'red', emoji: f.delta > 0 ? '🎁' : '😈', title: `${sign(f.delta)} pts pour tout le monde !`, sub: f.delta > 0 ? 'Cadeau de l’animateur' : 'L’animateur est sans pitié', bits: f.delta > 0 ? '🎁 ✨ 🎉' : '😈 💀', sound: f.delta > 0 ? Buzzer.sfx.coins : Buzzer.sfx.down };
      case 'score': return { style: f.delta > 0 ? 'green' : 'red', emoji: f.delta > 0 ? '🎁' : '😈', avatar: f.avatar, title: `${sign(f.delta)} pts pour ${who} !`, sub: 'Décision de l’animateur', bits: f.delta > 0 ? '🪙 ✨' : '💀 😈', sound: f.delta > 0 ? Buzzer.sfx.coins : Buzzer.sfx.down, ms: 2200 };
      case 'giveJoker': return { style: 'green', emoji: '🃏', avatar: f.avatar, title: `${who} reçoit un joker !`, sub: JOKER_NAMES[f.joker] || '', bits: '🃏 ✨ 🎁', sound: Buzzer.sfx.gold };
      case 'freeze': return { style: 'ice', emoji: '❄️', avatar: f.avatar, title: `${who} est gelé${f.when === 'next' ? ' à la prochaine question' : ' !'}`, sub: 'Impossible de répondre…', bits: '❄️ 🧊 ❄️', sound: Buzzer.sfx.freeze };
      case 'cancel': return { style: 'red', emoji: '🚫', title: 'Question annulée !', sub: 'Les points reviennent comme avant', bits: '🚫', sound: Buzzer.sfx.down, ms: 2000 };
      case 'surprise': return { style: 'red', emoji: '🚨', title: 'Manche buzzer surprise !', sub: 'Elle arrive juste après cette manche', bits: '🚨 🔔 ⚡', sound: Buzzer.sfx.alarm, shake: true };
      case 'challenge': return { style: 'purple', emoji: '🎨', avatar: f.avatar, title: `Défi de ${who} !`, sub: f.fromBonus ? `${who} mise ${fmt(f.stake)} pts : dessin ou mime ?` : 'Dessin ou mime ? À vous de deviner !', bits: '🎨 ✏️ 🎭', sound: Buzzer.sfx.fanfare, ms: 3000 };
      case 'gift': return { style: 'gold', emoji: '🎁', avatar: f.avatar, title: `Cadeau surprise pour ${who} !`, sub: `+${fmt(f.offer)} pts… ou la boîte mystère ? À toi de choisir sur ton téléphone`, bits: '🎁 ✨ ❓', sound: Buzzer.sfx.gold, ms: 3200 };
      case 'giftKeep': return { style: 'green', emoji: '💰', avatar: f.avatar, title: `${who} garde ses ${fmt(f.offer)} pts`, sub: 'La prudence paie !', bits: '🪙 💰', sound: Buzzer.sfx.coins, ms: 2200 };
      case 'giftOpen': return [
        { style: 'purple', emoji: '🎁', avatar: f.avatar, title: `${who} ouvre la boîte mystère…`, bits: '❓ ❔ ✨', sound: Buzzer.sfx.drumroll, ms: 2200, cls: 'suspense' },
        { style: ['minus500', 'giveAll', 'short', 'nothing'].includes(f.outcome) ? 'red' : 'gold', emoji: f.icon || '🎉', avatar: f.avatar, title: f.text, sub: `Boîte mystère de ${who}${f.detail ? ' · ' + f.detail : ''}`, bits: ['minus500', 'short', 'nothing'].includes(f.outcome) ? '💀 😱' : '🎉 ✨ 🪙', sound: ['minus500', 'giveAll', 'short', 'nothing'].includes(f.outcome) ? Buzzer.sfx.down : Buzzer.sfx.fanfare, ms: 3000 },
      ];
      case 'short': return { style: 'red', emoji: '⏳', avatar: f.avatar, title: `Chrono réduit pour ${who} !`, sub: '30 % de temps en moins pendant 3 questions', bits: '⏳ ⌛', sound: Buzzer.sfx.down, ms: 2400 };
      default: return null;
    }
  }

  function fxCues(prev, s) {
    // Effets du serveur : au premier état reçu, on ne rejoue pas l'historique.
    const list = s.fx || [];
    const maxN = list.reduce((m, f) => Math.max(m, f.n), 0);
    if (fxSeen === null) fxSeen = maxN;
    for (const f of list) {
      if (f.n <= fxSeen) continue;
      const o = fxFromServer(f);
      if (Array.isArray(o)) o.forEach(splash); else if (o) splash(o);
    }
    fxSeen = Math.max(fxSeen, maxN);
    if (!prev) { if (s.phase === 'scores' && s.ranking.players[0]) lastLeader = s.ranking.players[0].id; return; }

    const q = s.question;
    const phaseChanged = s.phase !== prev.phase || (s.round && prev.round && s.round.question !== prev.round.question);
    if (s.phase === 'intro' && prev.phase !== 'intro') {
      if (s.finaleRound) splash({ style: 'red', emoji: '🏁', title: 'Manche finale !', sub: 'Tous les points sont triplés', bits: '🏁 🔥 ✨', sound: Buzzer.sfx.fanfare, ms: 2800 });
      if (s.announce && s.announce.type === 'remontada') splash({ style: 'green', emoji: '🚀', title: 'Remontada !', sub: `${s.announce.players.map((p) => p.name).join(', ')} reçoivent un joker`, bits: '🚀 🃏 ✨', sound: Buzzer.sfx.fanfare, ms: 3000 });
      if (s.round && (s.rounds[s.round.index] || {}).surprise) splash({ style: 'red', emoji: '🚨', title: 'Buzzer surprise !', sub: 'Le plus rapide répond à voix haute', bits: '🚨 🔔 ⚡', sound: Buzzer.sfx.alarm, shake: true });
    }
    if (s.phase === 'question' && phaseChanged && q && q.gold) splash({ style: 'gold', emoji: '⭐', title: 'Question en or !', sub: 'Elle rapporte le double de points', bits: '⭐ 🌟 ✨', ms: 2200 });
    if (s.phase === 'bet' && prev.phase !== 'bet') splash({ style: 'purple', emoji: '🎲', title: 'Pari final !', sub: 'Misez jusqu’à la moitié de vos points', bits: '🎲 💰 🪙', sound: Buzzer.sfx.coins });
    // Quelqu'un buzze : flash rouge avec son avatar.
    const pb = prev.question && prev.question.buzz;
    const nb = q && q.buzz;
    if (nb && nb.current && !(pb && pb.current && pb.current.id === nb.current.id)) splash({ style: 'buzz', emoji: '🔔', avatar: nb.current.avatar, title: `${nb.current.name} a buzzé !`, bits: '⚡ 🔔', ms: 1400 });
    const pc = prev.challenge && prev.challenge.buzz;
    const nc = s.challenge && s.challenge.buzz;
    if (nc && nc.current && !(pc && pc.current && pc.current.id === nc.current.id)) splash({ style: 'buzz', emoji: '🔔', avatar: nc.current.avatar, title: `${nc.current.name} a une idée !`, bits: '💡 ⚡', ms: 1400, sound: () => Buzzer.beep(220, 0.35, 'sawtooth', 0.2) });
    if (s.phase === 'challenge' && s.challenge && s.challenge.step === 'done' && !(prev.challenge && prev.challenge.step === 'done')) {
      const r = s.challenge.result || {};
      if (r.found) splash({ style: 'green', emoji: '🎉', avatar: r.finder.avatar, title: `${r.finder.name} a trouvé !`, sub: `C’était : ${s.challenge.word}`, bits: '🎉 🎊 ✨', sound: Buzzer.sfx.fanfare, ms: 2800 });
      else if (!r.stopped) splash({ style: 'red', emoji: '⌛', title: 'Temps écoulé !', sub: `C’était : ${s.challenge.word}`, bits: '⌛ 😱', sound: Buzzer.sfx.down, ms: 2400 });
    }
    if (s.phase === 'reveal' && prev.phase !== 'reveal' && q && !q.cancelled) {
      const ev = q.events || [];
      const fire = ev.filter((e) => e.type === 'fire').sort((a, b) => b.streak - a.streak)[0];
      if (fire) splash({ style: 'fire', emoji: '🔥', avatar: fire.avatar, title: `${fire.name} est en feu !`, sub: `${fire.streak} bonnes réponses d’affilée · +${fmt(fire.points)}`, bits: '🔥 🔥 ✨', ms: 2800 });
      const steal = ev.find((e) => e.type === 'steal');
      if (steal) splash({ style: 'purple', emoji: '🦹', avatar: steal.avatar, title: `${steal.name} vole ${fmt(steal.points)} pts !`, sub: `à ${steal.victim}`, bits: '💸 🦹 💰', sound: Buzzer.sfx.sneak, ms: 2400 });
      const res = q.results || [];
      const good = res.filter((r) => r.correct);
      if (!q.buzz && q.type !== 'bombe' && res.length >= 3 && good.length === 1) splash({ style: 'gold', emoji: '🎯', avatar: good[0].avatar, title: `${good[0].name} est le seul à trouver !`, sub: `+${fmt(good[0].points)} pts`, bits: '🎯 ✨ 👏', sound: Buzzer.sfx.gold, ms: 2200 });
      if (q.type === 'bombe' && q.special && q.special.exploded) splash({ style: 'boom', emoji: '💥', avatar: q.special.exploded.avatar, title: 'BOUM !', sub: `${q.special.exploded.name} avait la bombe`, bits: '💥 🔥 💣', shake: true, ms: 2200, sound: () => { Buzzer.beep(60, 0.9, 'sawtooth', 0.35); Buzzer.beep(90, 0.6, 'square', 0.2, 0.05); } });
    }
    if (s.phase === 'scores' && prev.phase !== 'scores') {
      const top = s.ranking.players[0];
      if (top && top.score > 0 && lastLeader && lastLeader !== top.id) splash({ style: 'gold', emoji: '👑', avatar: top.avatar, title: `${top.name} prend la tête !`, sub: `${fmt(top.score)} pts`, bits: '👑 ✨ 🏆', sound: Buzzer.sfx.fanfare, ms: 2800 });
      if (top && top.score > 0) lastLeader = top.id;
    }
    if (s.phase === 'lobby') lastLeader = null;
  }

  // ---------- Rendu ----------
  function keyOf(s) {
    // On ne reconstruit l'écran que si son contenu change (le chrono, lui, est animé à part).
    const q = s.question;
    return JSON.stringify([
      s.phase, s.round && s.round.index, s.round && s.round.question, q && q.id,
      s.phase === 'lobby' ? [s.ranking.players.map((p) => [p.id, p.name, p.avatar, p.level, p.team, p.connected]), s.mode, s.teams, s.rounds, s.wifi] : null,
      q ? [q.answered, q.buzz, q.jokers] : null,
      s.phase === 'bet' ? s.betting : null,
      s.announce,
      s.challenge && [s.challenge.id, s.challenge.step, s.challenge.mode, s.challenge.buzz, s.challenge.result],
      q ? [q.cancelled, q.frozen, q.gold, q.special] : null,
      s.phase === 'collect' ? s.collect : null,
    ]);
  }

  function render() {
    const k = keyOf(state);
    if (k === renderedKey) return;
    const sameQuestion = state.question && renderedKey && JSON.parse(renderedKey)[3] === state.question.id && JSON.parse(renderedKey)[0] === state.phase;
    renderedKey = k;
    if (sameQuestion && state.phase === 'question' && !['bluff', 'bombe'].includes(state.question.type)) { updateQuestionLive(); return; }
    const screens = { lobby: renderLobby, rules: renderRules, intro: renderIntro, bet: renderBet, collect: renderCollect, challenge: renderChallenge, question: renderQuestion, reveal: renderQuestion, scores: renderScores, final: renderFinal };
    stage.innerHTML = '';
    const el = document.createElement('section');
    el.className = 'screen';
    stage.appendChild(el);
    (screens[state.phase] || renderLobby)(el);
    fitTexts();
    if (state.phase === 'reveal') showEvents(state.question.events || []);
    loop();
  }

  // ---------- Bonus : animations sur la télé ----------
  function bonusPills() {
    const q = state.question;
    if (!q) return '';
    return `${q.gold ? '<span class="pill gold-pill">⭐ Question en or ×2</span>' : ''}${q.finale ? '<span class="pill finale-pill">🏁 Points ×3</span>' : ''}${q.bet ? '<span class="pill finale-pill">🎲 Question du pari</span>' : ''}`;
  }

  // « Léa est en feu ! », vols, paris : une bannière animée par événement, l'une après l'autre.
  function showEvents(events) {
    const box = document.createElement('div');
    box.className = 'events';
    const fire = events.filter((e) => e.type === 'fire');
    const steals = events.filter((e) => e.type === 'steal');
    const bets = events.filter((e) => e.type === 'bet');
    const items = [];
    for (const e of fire) items.push(`<div class="event fire"><span class="emoji flames">🔥</span><div><b>${esc(e.name)} est en feu !</b><small>${e.streak} bonnes réponses d’affilée · +${fmt(e.points)}</small></div><span class="emoji">${esc(e.avatar)}</span></div>`);
    for (const e of steals) items.push(`<div class="event steal"><span class="emoji">🦹</span><div><b>${esc(e.name)} vole ${fmt(e.points)} pts</b><small>à ${esc(e.victim)} ${esc(e.victimAvatar)}</small></div><span class="emoji">${esc(e.avatar)}</span></div>`);
    if (bets.length) {
      const won = bets.filter((e) => e.points > 0);
      items.push(`<div class="event bet"><span class="emoji">🎲</span><div><b>Pari final</b><small>${won.length ? `Gagné : ${won.map((e) => `${esc(e.name)} +${fmt(e.points)}`).join(' · ')}` : 'Personne n’a gagné son pari'}${bets.length > won.length ? ` · Perdu : ${bets.filter((e) => e.points <= 0).map((e) => esc(e.name)).join(', ')}` : ''}</small></div></div>`);
    }
    if (!items.length) return;
    items.slice(0, 4).forEach((html, i) => {
      const d = document.createElement('div');
      d.innerHTML = html;
      const el = d.firstElementChild;
      el.style.animationDelay = (0.4 + i * 0.9) + 's';
      box.appendChild(el);
    });
    stage.appendChild(box);
    if (fire.length) setTimeout(() => Buzzer.sfx.fire(), 400);
  }

  // ---------- Manches Bluff, Bombe, Famille ----------
  function faces(ids) {
    const byId = new Map(state.ranking.players.map((p) => [p.id, p]));
    return ids.map((id) => byId.get(id)).filter(Boolean).map((p) => `<span class="emoji" title="${esc(p.name)}">${esc(p.avatar)}</span>`).join('');
  }

  function renderCollect(el) {
    const c = state.collect || { answered: [], total: 0 };
    el.innerHTML = `${topbar(`<span class="pill">${c.answered.length}/${c.total} ont répondu</span>${timerHtml()}`)}
      <div class="center"><div class="round-icon emoji">🤫</div><h1 class="round-title">Répondez en secret</h1>
      <div class="round-count">Chacun a reçu une question sur son téléphone. Ensuite… il faudra deviner qui a répondu quoi !</div>
      <div class="answered big-faces">${faces(c.answered)}</div></div>`;
  }

  function renderBluff(el, head, reveal) {
    const q = state.question;
    const b = q.special || {};
    const v = q.variants[Object.keys(q.variants)[0]];
    if (b.step === 'write' && !reveal) {
      el.innerHTML = `${head}<div class="q-wrap"><div class="center bluff">
        <div class="pill">🃏 Inventez une fausse réponse sur votre téléphone</div>
        <h1 class="bluff-q">${esc(v.text)}</h1>
        <div class="answered"><span class="lbl">${b.writers.length} invention${b.writers.length > 1 ? 's' : ''}</span>${faces(b.writers)}</div></div></div>`;
      return;
    }
    const opts = b.options || [];
    el.innerHTML = `${head}<div class="q-wrap"><h1 class="bluff-q small">${esc(v.text)}</h1>
      <div class="bluff-opts ${opts.length > 6 ? 'many' : ''}">${opts.map((o) => `<div class="bopt ${reveal && o.truth ? 'truth' : ''}">
        <b>${esc(o.text)}</b>
        ${reveal ? `<small>${o.truth ? '✅ La vraie réponse' : `🃏 Inventé par ${o.authors.length ? o.authors.map((a) => esc(a.avatar) + ' ' + esc(a.name)).join(', ') : 'le jeu'}`}</small>
          <span class="voters">${o.voters.map((x) => `<span class="emoji" title="${esc(x.name)}">${esc(x.avatar)}</span>`).join('')}</span>` : ''}
      </div>`).join('')}</div>
      ${reveal ? (v.info ? `<div class="info">${Buzzer.infoHtml(v.info, v.infoType)}</div>` : '') : `<div class="answered"><span class="lbl">${b.voters.length} vote${b.voters.length > 1 ? 's' : ''}</span>${faces(b.voters)}</div>`}</div>`;
  }

  let bombTick = null;
  function renderBomb(el, reveal) {
    const q = state.question;
    const b = q.special || {};
    clearInterval(bombTick);
    if (reveal) {
      const x = b.exploded;
      el.innerHTML = `${topbar()}<div class="center"><div class="round-icon emoji boom">💥</div>
        <h1 class="round-title">${x ? `Boum ! Chez ${esc(x.name)} ${esc(x.avatar)}` : 'La bombe est désamorcée'}</h1>
        <div class="round-count">${x && x.loss ? `${esc(x.name)} perd ${fmt(x.loss)} points · ` : ''}${b.passes} passe${b.passes > 1 ? 's' : ''} réussie${b.passes > 1 ? 's' : ''}</div></div>`;
      Buzzer.beep(80, 0.8, 'sawtooth', 0.3);
      return;
    }
    const h = b.holder || {};
    const sub = b.sub || { choices: [] };
    el.innerHTML = `${topbar(`<span class="pill">💣 ${b.passes} passe${b.passes > 1 ? 's' : ''}</span>`)}
      <div class="bomb-stage">
        <div class="bomb-holder"><div class="emoji bomb-big">💣</div><div class="emoji holder-av">${esc(h.avatar || '')}</div><h1>${esc(h.name || '')} a la bombe !</h1>
          <div class="chain">${(b.chain || []).map((p) => `<span class="emoji" title="${esc(p.name)}">${esc(p.avatar)}</span>`).join('<span class="arrow">→</span>')}</div></div>
        <div class="bomb-q"><div class="theme">${esc(sub.theme || '')}</div><h2>${esc(sub.text || '')}</h2>
          <div class="answers two">${sub.choices.map((c, i) => `<div class="ans choice-${i % 8}"><span class="shape"></span><span>${esc(c)}</span></div>`).join('')}</div></div>
      </div>`;
    // Tic-tac de plus en plus inquiétant (la mèche reste secrète).
    let n = 0;
    bombTick = setInterval(() => { if (state.phase !== 'question' || !state.question || state.question.type !== 'bombe') { clearInterval(bombTick); return; } if (!state.paused) Buzzer.beep(n++ % 2 ? 900 : 700, 0.05, 'square', 0.06); }, 500);
  }

  // ---------- Message de l'animateur ----------
  function syncMessage() {
    let box = $('#tvmsg');
    const m = state.tvMessage;
    if (!m) { if (box) box.remove(); return; }
    if (box && box.dataset.at === String(m.at)) return;
    if (!box) { box = document.createElement('div'); box.id = 'tvmsg'; box.className = 'tvmsg'; document.body.appendChild(box); }
    box.dataset.at = String(m.at);
    box.innerHTML = `<div class="tvmsg-in"><span class="emoji">📢</span><b>${esc(m.text)}</b></div>`;
    Buzzer.sfx.reveal();
  }

  // ---------- Défi « Dessine ou mime » ----------
  let drawId = null;
  let drawOps = [];
  function renderChallenge(el) {
    const c = state.challenge;
    if (!c) return;
    const stake = c.fromBonus ? `mise ${fmt(c.stake)} pts` : `${fmt(c.stake)} pts à gagner`;
    const head = topbar(`<span class="pill">🎨 Défi de ${esc(c.name)} · ${stake}</span>${c.step !== 'done' && !(c.buzz && c.buzz.current) ? timerHtml() : ''}`);
    if (c.step === 'choose') {
      el.innerHTML = `${head}<div class="center"><div class="round-icon emoji">${esc(c.avatar)}</div><h1 class="round-title">Défi de ${esc(c.name)} !</h1>
        <div class="round-count">${esc(c.name)} découvre son mot secret et choisit : ✏️ dessin ou 🎭 mime</div>
        <div class="round-theme">${esc(c.category || '')}</div></div>`;
      return;
    }
    if (c.step === 'done') {
      const r = c.result || {};
      el.innerHTML = `${head}<div class="center"><div class="round-icon emoji">${r.found ? '🎉' : r.stopped ? '✋' : '⌛'}</div>
        <h1 class="round-title">${r.stopped ? 'Défi arrêté' : r.found ? `${esc(r.finder.name)} a trouvé !` : 'Personne n’a trouvé…'}</h1>
        <div class="round-theme">C’était : ${esc(c.word || '')}</div>
        ${r.found ? `<div class="round-count">${esc(c.name)} +${fmt(r.drawerPts)} · ${esc(r.finder.name)} +${fmt(r.finder.points)}</div>` : r.drawerPts ? `<div class="round-count">${esc(c.name)} perd ${fmt(-r.drawerPts)} pts</div>` : ''}</div>`;
      if (r.found) confetti();
      return;
    }
    const b = c.buzz || {};
    const side = b.current
      ? `<div class="buzzed"><div class="emoji">${esc(b.current.avatar)}</div><div class="nm">${esc(b.current.name)}</div><div class="media-hint">propose une réponse…</div></div>`
      : `<h2 class="media-prompt">${c.mode === 'draw' ? `${esc(c.name)} dessine !` : `Regardez ${esc(c.name)} !`}</h2><div class="media-hint">Vous avez trouvé ? Buzzez sur votre téléphone et répondez à voix haute.${c.category ? ` Catégorie : <b>${esc(c.category)}</b>` : ''}</div>`;
    const ex = (b.excluded || []).map((id) => state.ranking.players.find((p) => p.id === id)).filter(Boolean);
    el.innerHTML = `${head}<div class="q-wrap"><div class="media-q">
      <div class="media-box board-box">${c.mode === 'draw' ? '<canvas id="board"></canvas>' : `<div class="mime emoji">🎭<span>${esc(c.avatar)}</span></div>`}</div>
      <div class="media-side">${side}${ex.length ? `<div class="answered"><span class="lbl">Déjà raté :</span>${ex.map((p) => `<span class="emoji">${esc(p.avatar)}</span>`).join('')}</div>` : ''}</div>
    </div></div>`;
    if (c.mode === 'draw') {
      if (drawId !== c.id) {
        drawId = c.id; drawOps = [];
        socket.emit('drawSync', {}, (r) => { if (r && r.id === c.id) { drawOps = r.ops; paintAll(); } });
      }
      paintAll();
    }
  }
  function boardCtx() {
    const cv = $('#board');
    if (!cv) return null;
    const box = cv.parentElement.getBoundingClientRect();
    // Même rapport que la feuille du téléphone (4:3).
    const w = Math.min(box.width, box.height * 4 / 3);
    const h = w * 3 / 4;
    if (cv.width !== Math.round(w)) { cv.width = Math.round(w); cv.height = Math.round(h); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
    const g = cv.getContext('2d');
    g.lineCap = 'round'; g.lineJoin = 'round';
    return { cv, g };
  }
  function paintOp(ctx, op) {
    const { cv, g } = ctx;
    if (op.clear) { g.clearRect(0, 0, cv.width, cv.height); return; }
    const k = cv.width / 360; // épaisseur proportionnelle à la taille de la feuille
    g.strokeStyle = op.c; g.fillStyle = op.c; g.lineWidth = op.w * k;
    const p = op.pts;
    if (p.length === 1) { g.beginPath(); g.arc(p[0][0] * cv.width, p[0][1] * cv.height, op.w * k / 2, 0, Math.PI * 2); g.fill(); return; }
    g.beginPath(); g.moveTo(p[0][0] * cv.width, p[0][1] * cv.height);
    for (let i = 1; i < p.length; i++) g.lineTo(p[i][0] * cv.width, p[i][1] * cv.height);
    g.stroke();
  }
  function paintAll() {
    const ctx = boardCtx();
    if (!ctx) return;
    ctx.g.clearRect(0, 0, ctx.cv.width, ctx.cv.height);
    for (const op of drawOps) paintOp(ctx, op);
  }
  socket.on('draw', ({ id, op } = {}) => {
    if (id !== drawId) { drawId = id; drawOps = []; }
    if (op.clear) drawOps = []; else drawOps.push(op);
    const ctx = boardCtx();
    if (ctx) paintOp(ctx, op);
  });

  function renderBet(el) {
    const list = (state.betting || []).slice().sort((a, b) => b.bet - a.bet || a.name.localeCompare(b.name, 'fr'));
    el.innerHTML = `${topbar(`<span class="pill">Avant la dernière question</span>${timerHtml()}`)}
      <div class="center">
        <div class="round-icon emoji">🎲</div>
        <h1 class="round-title">Pari final</h1>
        <div class="round-count">Misez sur votre téléphone : on gagne sa mise si on répond juste, on la perd sinon !</div>
        <div class="bet-grid">${list.map((p) => `<div class="chip ${p.share ? 'betting' : ''}"><span class="emoji">${esc(p.avatar)}</span><span class="name">${esc(p.name)}</span><b>${p.share ? fmt(p.bet) : '—'}</b></div>`).join('')}</div>
      </div>`;
  }

  function topbar(right = '') {
    const r = state.round;
    return `<header class="topbar">
      <span class="brand">Buzzer</span>
      ${r ? `<span class="pill">${esc(r.icon)} Manche ${r.index + 1}/${r.total} · ${esc(r.label)}</span>` : ''}
      ${r && r.theme ? `<span class="pill">${esc(r.theme)}</span>` : ''}
      <span class="spacer"></span>${right}
    </header>`;
  }

  function chip(p) {
    const lv = LEVELS[p.level] || LEVELS.adulte;
    return `<div class="chip ${p.connected ? '' : 'off'}"><span class="emoji">${esc(p.avatar)}</span><span class="name">${esc(p.name)}</span><span class="lv emoji" title="${esc(lv.label)}">${lv.icon}</span></div>`;
  }

  function renderLobby(el) {
    const players = state.ranking.players.slice().sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const n = players.filter((p) => p.connected).length;
    let list;
    if (state.mode === 'equipes') {
      list = `<div class="teams-cols" style="grid-template-columns:repeat(${state.teams.length},1fr)">${state.teams.map((t) => `
        <div class="team-col ${players.filter((p) => p.team === t.id).length > 6 || state.teams.length > 3 ? 'many' : ''} ${players.filter((p) => p.team === t.id).length > 10 ? 'huge' : ''}" style="--tc:${esc(t.color)}"><h3>${esc(t.name)} <span class="muted">· ${players.filter((p) => p.team === t.id).length}</span></h3>
        <div class="members">${players.filter((p) => p.team === t.id).map(chip).join('')}</div></div>`).join('')}</div>`;
    } else {
      list = players.length ? `<div class="players-grid ${players.length > 24 ? 'many' : ''}">${players.map(chip).join('')}</div>` : '<div class="empty-hint">Scannez le QR code pour rejoindre la partie 📱</div>';
    }
    const wifi = state.wifi ? `<div class="wifi-row"><div class="qr"><img alt="" src="${qrSrc(state.wifi.qr)}"></div>
      <div><b>1. D’abord le Wi-Fi</b><span>${esc(state.wifi.ssid)}</span></div></div>` : '';
    el.innerHTML = `${topbar(`<span class="pill">${n} joueur${n > 1 ? 's' : ''}</span>`)}
      <div class="lobby">
        <div class="join-card ${state.wifi ? 'with-wifi' : ''}">
          ${wifi}
          <h2>${state.wifi ? '2. Puis rejoindre la partie' : 'Rejoindre la partie'}</h2>
          <div class="qr main"><img alt="QR code pour rejoindre" src="${qrSrc(joinUrl)}"></div>
          <div class="join-url">${esc(location.host)}/j</div>
          <div class="wifi-row admin-row"><div class="qr"><img alt="QR code de la page animateur" src="${qrSrc(location.origin + '/admin')}"></div>
            <div><b>🎤 Animateur</b><span>${esc(location.host)}/admin</span></div></div>
        </div>
        <div class="lobby-main">
          <h1 class="lobby-title brand">Le grand quiz</h1>
          <p class="lobby-sub">Prends ton téléphone, choisis ton avatar et ton niveau !</p>
          ${list}
          <div class="rounds-row">${state.rounds.map((r, i) => `<span class="pill">${i + 1}. ${esc(r.icon)} ${esc(r.label)}${r.theme ? ' · ' + esc(r.theme) : ''}</span>`).join('')}</div>
          <div class="waiting">En attente de l’animateur…</div>
        </div>
      </div>`;
  }

  // ---------- Vidéo des règles au lancement ----------
  // Une suite de scènes animées qui défilent toutes seules ; Espace / « Suivant » / le bouton la passent.
  function rulesScenes() {
    const b = state.bonuses || {};
    const types = new Set(state.rounds.map((r) => r.type));
    const av = state.ranking.players.map((p) => p.avatar);
    const scenes = [];
    scenes.push(`<div class="rs-emoji emoji wave">👋</div><h1>Bienvenue dans le grand quiz !</h1><p>Petit rappel des règles avant de commencer</p>
      <div class="rs-parade">${av.slice(0, 16).map((a, i) => `<span class="emoji" style="animation-delay:${i * 0.12}s">${esc(a)}</span>`).join('')}</div>`);
    scenes.push(`<div class="rs-row"><div class="rs-phone"><div class="rs-screen"><b>Quelle est la capitale de l’Italie ?</b>
        <div class="rs-btns"><i class="choice-0">Rome</i><i class="choice-1">Milan</i><i class="choice-2">Naples</i><i class="choice-3">Turin</i></div></div><span class="rs-finger emoji">👆</span></div>
      <div class="rs-txt"><h1>Ton téléphone est ta manette</h1><p>La question s’affiche sur la télé et sur ton téléphone : touche la bonne réponse avant la fin du chrono !</p></div></div>`);
    scenes.push(`<h1>Chacun sa question, à son niveau</h1><div class="rs-cards">
      <div class="rs-card" style="--d:0s"><div class="emoji">${LEVELS.enfant.icon}</div><b>${esc(LEVELS.enfant.plural)}</b><small>4 réponses au choix</small></div>
      <div class="rs-card" style="--d:.3s"><div class="emoji">${LEVELS.ado.icon}</div><b>${esc(LEVELS.ado.plural)}</b><small>6 réponses au choix</small></div>
      <div class="rs-card" style="--d:.6s"><div class="emoji">${LEVELS.adulte.icon}</div><b>${esc(LEVELS.adulte.plural)}</b><small>8 réponses au choix</small></div></div>
      <p>Petits et grands jouent ensemble, à armes égales.</p>`);
    scenes.push(`<div class="rs-row"><div class="rs-clock"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44"/><circle class="bar" cx="50" cy="50" r="44"/></svg><span class="emoji">⏱️</span></div>
      <div class="rs-txt"><h1>Juste et rapide = plus de points</h1><p>Une bonne réponse rapporte <b class="gold">500 à 1 000 points</b> : plus tu réponds vite, plus tu gagnes. Les questions difficiles (★★★) rapportent encore plus. Une mauvaise réponse ne fait rien perdre.</p></div></div>`);
    scenes.push(`<h1>Au programme ce soir</h1><div class="rs-rounds">${state.rounds.map((r, i) => `<span class="pill" style="animation-delay:${0.3 + i * 0.25}s">${i + 1}. ${esc(r.icon)} ${esc(r.label)}${r.theme ? ' · ' + esc(r.theme) : ''}</span>`).join('')}</div>`);
    if (types.has('buzzer') || types.has('mystere')) {
      scenes.push(`<div class="rs-emoji emoji buzz">🔴</div><h1>Les manches buzzer</h1><p>Appuie sur ton buzzer le premier, puis réponds <b>à voix haute</b> : l’animateur valide.<br>Les plus jeunes ont une petite longueur d’avance !</p>`);
    }
    const jk = [['double', '💰', 'Double mise', 'Avant la question : juste ×2, faux −300'], ['fifty', '✂️', '50/50', 'Retire la moitié des mauvaises réponses'], ['steal', '🦹', 'Vol', 'Réponse juste : 200 pts pris au joueur devant toi']].filter(([k]) => b[k]);
    if (jk.length) {
      scenes.push(`<h1>Tes jokers 🃏</h1><div class="rs-cards">${jk.map(([, e, t, h], i) => `<div class="rs-card flip" style="--d:${i * 0.35}s"><div class="emoji">${e}</div><b>${t}</b><small>${h}</small></div>`).join('')}</div><p>Un de chaque pour toute la partie : ils sont sur ton téléphone.</p>`);
    }
    const bo = [['gold', '⭐', 'Question en or', 'Elle vaut double'], ['streak', '🔥', 'Série en feu', '3 bonnes d’affilée : +100 · 5 : +250'], ['finale', '🏁', 'Manche finale', 'Tous les points triplés'], ['bet', '🎲', 'Pari final', 'Misez avant la dernière question'], ['remontada', '🚀', 'Remontada', 'Les 3 derniers reçoivent un joker à mi-partie'], ['gift', '🎁', 'Cadeau surprise', '+500 pts… ou la boîte mystère ?']].filter(([k]) => b[k]);
    if (bo.length) {
      scenes.push(`<h1>Les bonus à surveiller</h1><div class="rs-cards many">${bo.map(([, e, t, h], i) => `<div class="rs-card" style="--d:${i * 0.25}s"><div class="emoji">${e}</div><b>${t}</b><small>${h}</small></div>`).join('')}</div>`);
    }
    if (b.challenge) {
      scenes.push(`<div class="rs-row"><div class="rs-emoji emoji draw">🎨</div><div class="rs-txt"><h1>Défi « Dessine ou mime »</h1><p>Tu as gagné un bonus ? Mise-le : dessine sur ton téléphone ou mime un mot secret. Les autres buzzent pour deviner.<br><b class="gold">Trouvé : bonus doublé !</b> Sinon, il est perdu.</p></div></div>`);
    }
    scenes.push(`<div class="rs-emoji emoji go">🚀</div><h1 class="rs-go">Que le meilleur gagne !</h1><p>Prêts ? C’est parti !</p>`);
    return scenes;
  }
  let rulesCount = 0;
  function renderRules(el) {
    const scenes = rulesScenes();
    rulesCount = scenes.length;
    el.innerHTML = `${topbar('<span class="pill">🎬 Les règles</span>')}<div class="rules">
      ${scenes.map((h, i) => `<div class="rscene" data-i="${i}">${h}</div>`).join('')}
      <div class="rs-dots">${scenes.map((_, i) => `<i data-i="${i}"></i>`).join('')}</div>
      <button type="button" class="rs-skip" id="rsSkip">Passer ⏭</button><div class="rs-hint">Espace ou « Suivant » sur la page animateur pour passer</div></div>`;
    $('#rsSkip').addEventListener('click', () => host('next'));
    lastScene = -1;
  }
  let lastScene = -1;
  function tickRules() {
    const total = state.rulesMs || 45000;
    const rem = Buzzer.remainingMs(state);
    const elapsed = rem == null ? 0 : Math.max(0, total - rem);
    const i = Math.min(rulesCount - 1, Math.floor(elapsed / (total / rulesCount)));
    if (i === lastScene) return;
    lastScene = i;
    for (const sc of stage.querySelectorAll('.rscene, .rs-dots i')) sc.classList.toggle('on', Number(sc.dataset.i) === i);
    if (i === rulesCount - 1) { Buzzer.sfx.fanfare(); confetti(); } else Buzzer.sfx.whoosh();
  }

  function renderIntro(el) {
    const r = state.round;
    const src = r.type === 'buzzer' && state.rounds[r.index] && state.rounds[r.index].source;
    const howto = {
      culture: 'Chacun a une question à son niveau',
      zoom: 'Devinez ce qui se cache derrière le flou',
      images: 'La photo se dévoile petit à petit',
      blindtest: 'Écoutez bien… et trouvez le morceau',
      buzzer: 'Le premier qui buzze répond à voix haute !',
      bluff: 'Inventez une fausse réponse, puis trouvez la vraie !',
      bombe: 'Réponds juste pour passer la bombe avant qu’elle explose',
      famille: 'Répondez en secret, puis devinez qui a répondu quoi',
      mystere: 'L’animateur a pris un objet en très gros plan : qui le reconnaît ?',
    }[r.type];
    el.innerHTML = `${topbar()}
      <div class="center">
        <div class="round-num">Manche ${r.index + 1} sur ${r.total}</div>
        <div class="round-icon emoji">${esc(r.icon)}</div>
        <h1 class="round-title">${esc(r.label)}</h1>
        ${r.theme ? `<div class="round-theme">Thème : ${esc(r.theme)}</div>` : ''}
        <div class="round-count">${r.count} question${r.count > 1 ? 's' : ''} · ${esc(howto)}${src ? ` (${{ blindtest: 'musique', zoom: 'zoom', images: 'photos' }[src]})` : ''}</div>
        ${state.finaleRound ? '<div class="finale-banner">🏁 Manche finale : tous les points sont triplés !</div>' : ''}
        ${state.announce && state.announce.type === 'remontada' ? `<div class="remontada">🚀 <b>Remontada !</b> ${state.announce.players.map((p) => `<span class="emoji">${esc(p.avatar)}</span> ${esc(p.name)}`).join(' · ')} <span class="muted">reçoivent un joker</span></div>` : ''}
      </div>`;
  }

  function timerHtml() {
    return `<div class="timer" id="timer"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44"/><circle class="bar" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg><span></span></div>`;
  }

  function answeredHtml() {
    const q = state.question;
    if (state.phase !== 'question') return resultsHtml();
    const byId = new Map(state.ranking.players.map((p) => [p.id, p]));
    if (q.buzz) {
      const ex = q.buzz.excluded.map((id) => byId.get(id)).filter(Boolean);
      return `<div class="answered">${ex.length ? `<span class="lbl">Déjà raté :</span>${ex.map((p) => `<span class="emoji" title="${esc(p.name)}">${esc(p.avatar)}</span>`).join('')}` : q.buzz.current ? '' : '<span class="lbl">Appuyez sur votre buzzer !</span>'}</div>`;
    }
    const total = state.ranking.players.filter((p) => p.connected).length;
    const j = q.jokers || {};
    const used = [j.doubles ? `💰 ×${j.doubles}` : '', j.fifty ? `✂️ ×${j.fifty}` : '', j.steals ? `🦹 ×${j.steals}` : ''].filter(Boolean).join(' ');
    const frozen = (q.frozen || []).map((id) => byId.get(id)).filter(Boolean);
    return `<div class="answered">${frozen.length ? `<span class="lbl jk">❄️ ${frozen.map((p) => esc(p.name)).join(', ')}</span>` : ''}${used ? `<span class="lbl jk">Jokers : ${used}</span>` : ''}<span class="lbl">${q.answered.length}/${total} ont répondu</span>${q.answered.map((id) => byId.get(id)).filter(Boolean).map((p) => `<span class="emoji" title="${esc(p.name)}">${esc(p.avatar)}</span>`).join('')}</div>`;
  }

  function resultsHtml() {
    const res = (state.question.results || []).filter((r) => r.correct);
    const total = (state.question.results || []).length;
    if (state.question.buzz) {
      return `<div class="results">${res.length ? `<span class="lbl">Trouvé par</span>${res.map((r) => `<span class="res first"><span class="emoji">${esc(r.avatar)}</span>${esc(r.name)} <b>+${fmt(r.points)}</b></span>`).join('')}` : '<span class="lbl">Personne n’a trouvé…</span>'}</div>`;
    }
    if (!res.length) return `<div class="results"><span class="lbl">Personne n’a trouvé ${total ? '😅' : ''}</span></div>`;
    return `<div class="results"><span class="lbl">${res.length} bonne${res.length > 1 ? 's' : ''} réponse${res.length > 1 ? 's' : ''} :</span>${res.slice(0, 8).map((r, i) => `<span class="res ${i === 0 ? 'first' : ''}"><span class="emoji">${esc(r.avatar)}</span>${esc(r.name)} <b>+${fmt(r.points)}</b></span>`).join('')}${res.length > 8 ? `<span class="lbl">+${res.length - 8}</span>` : ''}</div>`;
  }

  function renderQuestion(el) {
    const q = state.question;
    const r = state.round;
    const reveal = state.phase === 'reveal';
    if (reveal && q.cancelled) {
      el.innerHTML = `${topbar()}<div class="center"><div class="round-icon emoji">🚫</div><h1 class="round-title">Question annulée</h1><div class="round-count">Les points sont remis comme avant la question.</div></div>`;
      return;
    }
    const head = topbar(`${bonusPills()}<span class="pill">Question ${r.question}/${r.count}</span>${reveal ? '' : timerHtml()}`);
    if (q.media) return renderMediaQuestion(el, head, reveal);
    if (q.type === 'bluff') return renderBluff(el, head, reveal);
    if (q.type === 'bombe') return renderBomb(el, reveal);

    const levels = LEVEL_ORDER.filter((lv) => q.variants[lv]);
    const cols = levels.map((lv) => {
      const v = q.variants[lv];
      const two = v.choices.length > 4 || levels.length === 1;
      return `<div class="col ${reveal ? 'revealed' : ''}" data-n="${v.choices.length}">
        <div class="col-head"><span class="emoji">${LEVELS[lv].icon}</span>${esc(LEVELS[lv].plural)}<span class="stars" title="Difficulté">${'★'.repeat(v.difficulty || 0)}</span><span class="theme">${esc(v.theme)}</span></div>
        <h2 class="q-text fit">${esc(v.text)}</h2>
        <div class="answers ${two ? 'two' : ''}">${v.choices.map((c, i) => `<div class="ans choice-${i % 8} ${reveal && i === v.correct ? 'good' : ''}"><span class="shape"></span><span class="fit-a">${esc(c)}</span>${reveal && i === v.correct ? '<span class="tick">✅</span>' : ''}</div>`).join('')}</div>
        ${reveal && v.info ? `<div class="info">${Buzzer.infoHtml(v.info, v.infoType)}</div>` : ''}
      </div>`;
    }).join('');
    el.innerHTML = `${head}<div class="q-wrap"><div class="cols" style="grid-template-columns:repeat(${levels.length},1fr)">${cols}</div><div id="live">${answeredHtml()}</div></div>`;
  }

  function mediaHtml(q, reveal) {
    const m = q.media;
    if (m.kind === 'zoom') return `<div class="zoom-emoji emoji" id="zoomEl">${esc(m.emoji)}</div>`;
    if (m.kind === 'images') return `<img id="zoomEl" alt="" src="${esc(m.src)}">`;
    if (m.kind === 'photo2') return `<img class="photo2" alt="" src="${esc(m.src)}">${m.wide ? `<img class="photo2 wide ${reveal ? 'on' : ''}" id="photoWide" alt="" src="${esc(m.wide)}"><div class="photo-tag" id="photoTag">${reveal ? '🔎 Plan large' : '🔍 Très gros plan'}</div>` : ''}`;
    return `<div class="eq ${reveal || (q.buzz && q.buzz.current) ? 'stopped' : ''}" id="eq"><i></i><i></i><i></i><i></i><i></i></div><div class="audio-error hidden" id="audioErr"></div>`;
  }

  function renderMediaQuestion(el, head, reveal) {
    const q = state.question;
    const v = q.variants[Object.keys(q.variants)[0]];
    const buzz = q.buzz;
    let side;
    if (reveal) {
      side = `<div class="answer-label">${esc(q.answerLabel || '')}</div>`;
    } else if (buzz && buzz.current) {
      side = `<div class="buzzed"><div class="emoji">${esc(buzz.current.avatar)}</div><div class="nm">${esc(buzz.current.name)}</div><div class="media-hint">a buzzé ! Réponds à voix haute…</div></div>`;
    } else {
      const counts = state.choiceCounts || {};
      const all = Object.values(q.variants).sort((x, y) => y.choices.length - x.choices.length)[0];
      const opts = q.media.kind === 'photo2' && all.choices.length ? `<div class="photo-opts">${all.choices.map((c, i) => `<span class="ans choice-${i % 8}"><span class="shape"></span>${esc(c)}</span>`).join('')}</div>` : '';
      side = `<h2 class="media-prompt">${esc(v.text)}</h2>${opts}<div class="media-hint">${buzz ? 'Buzzez sur votre téléphone ! Les plus jeunes peuvent buzzer en premier.' : `Réponds sur ton téléphone : ${LEVEL_ORDER.filter((lv) => q.variants[lv]).map((lv) => `${LEVELS[lv].icon} ${counts[lv] || ''} choix`).join(' · ')}`}</div>`;
    }
    el.innerHTML = `${head}<div class="q-wrap"><div class="media-q">
      <div class="media-box ${reveal ? 'revealed' : ''}" id="mediaBox">${mediaHtml(q, reveal)}</div>
      <div class="media-side">${side}<div id="live">${answeredHtml()}</div></div>
    </div></div>`;
  }

  function updateQuestionLive() {
    const live = $('#live');
    if (!live) return render();
    // Changement de buzz : on reconstruit le panneau de droite (qui a buzzé).
    if (state.question.buzz) {
      renderedKey = '';
      const el = $('.screen');
      el.innerHTML = '';
      renderQuestion(el);
      fitTexts();
      renderedKey = keyOf(state);
      return undefined;
    }
    live.innerHTML = answeredHtml();
    return undefined;
  }

  function row(p, i, max, team) {
    const pct = max ? Math.max(4, Math.round((p.score / max) * 100)) : 4;
    return `<div class="row ${team ? 'team-row' : ''} ${p.rank === 1 ? 'top1' : ''}" style="animation-delay:${i * 70}ms;${team ? `--tc:${esc(p.color)}` : ''}">
      <span class="fill" style="width:${pct}%;animation-delay:${i * 70}ms"></span>
      <span class="rk">${p.rank || i + 1}</span>
      <span class="emoji">${team ? '👥' : esc(p.avatar)}</span>
      <span class="nm">${esc(p.name)}${team ? ` <span class="muted">(${p.members})</span>` : ''}${!team && p.streak >= 3 ? ` <span class="emoji flames" title="Série de ${p.streak}">🔥${p.streak}</span>` : ''}</span>
      <span class="sc">${fmt(p.score)}</span></div>`;
  }

  function renderScores(el) {
    const { players, teams } = state.ranking;
    const withTeams = state.mode === 'equipes' && teams.length;
    const max = players.length ? players[0].score : 0;
    const shown = players.slice(0, withTeams ? 9 : 10);
    const tmax = teams.length ? teams[0].score : 0;
    const last = state.round && state.round.index + 1 >= state.round.total;
    el.innerHTML = `${topbar(`<span class="pill">${last ? 'Avant le podium…' : 'Classement'}</span>`)}
      <div class="board ${withTeams ? 'with-teams' : ''}">
        ${withTeams ? `<div><h2>Équipes</h2><div class="rows">${teams.map((t, i) => row({ ...t, rank: i + 1 }, i, tmax, true)).join('')}</div></div>` : ''}
        <div><h2>${withTeams ? 'Joueurs' : 'Classement'}</h2><div class="rows">${shown.map((p, i) => row(p, i, max)).join('')}</div>
        ${players.length > shown.length ? `<p class="muted" style="font-size:1.6rem">… et ${players.length - shown.length} autre${players.length - shown.length > 1 ? 's' : ''}</p>` : ''}</div>
      </div>`;
  }

  function renderFinal(el) {
    const { players, teams } = state.ranking;
    const top = players.slice(0, 3);
    const steps = top.map((p, i) => `<div class="step p${i + 1}"><div class="emoji">${esc(p.avatar)}</div><div class="nm">${esc(p.name)}</div><div class="sc">${fmt(p.score)} pts</div><div class="block">${i + 1}</div></div>`).join('');
    const teamLine = state.mode === 'equipes' && teams.length
      ? `<div class="final-teams">🏆 Équipe gagnante : <b style="color:${esc(teams[0].color)}">${esc(teams[0].name)}</b> (${fmt(teams[0].score)} pts de moyenne)</div>` : '';
    const awards = (state.awards || []).map((a, i) => `<div class="award" style="animation-delay:${1200 + i * 500}ms"><span class="ic">${a.icon}</span><div><small>${esc(a.title)}</small><b>${esc(a.avatar)} ${esc(a.name)}</b><em>${esc(a.detail)}</em></div></div>`).join('');
    el.innerHTML = `${topbar()}<h1 class="final-title brand">Bravo à tous !</h1>${teamLine}<div class="podium">${steps}</div>${awards ? `<div class="awards">${awards}</div>` : ''}`;
    confetti();
  }

  function confetti() {
    const box = document.createElement('div');
    box.className = 'confetti';
    const colors = ['#f5c24c', '#e5484d', '#3e8ef7', '#30a46c', '#ffffff'];
    for (let i = 0; i < 120; i++) {
      const c = document.createElement('i');
      c.style.left = Math.random() * 100 + 'vw';
      c.style.background = colors[i % colors.length];
      c.style.animationDuration = 3 + Math.random() * 3 + 's';
      c.style.animationDelay = Math.random() * 2.5 + 's';
      box.appendChild(c);
    }
    stage.appendChild(box);
  }

  // Réduit la police des textes trop longs pour qu'ils ne soient jamais coupés.
  function fitTexts() {
    for (const col of stage.querySelectorAll('.col')) {
      const q = col.querySelector('.q-text');
      const n = Number(col.dataset.n) || 4;
      const levels = stage.querySelectorAll('.col').length;
      let qs = levels === 1 ? 4.2 : levels === 2 ? 3.4 : 2.8;
      let as = levels === 1 ? 2.6 : levels === 2 ? 2.2 : n > 4 ? 1.75 : 2;
      col.style.setProperty('--qsize', qs + 'rem');
      col.style.setProperty('--asize', as + 'rem');
      let guard = 0;
      while (col.scrollHeight > col.clientHeight + 1 && guard++ < 25) {
        qs = Math.max(1.6, qs * 0.93);
        as = Math.max(1.15, as * 0.95);
        col.style.setProperty('--qsize', qs + 'rem');
        col.style.setProperty('--asize', as + 'rem');
        if (qs === 1.6 && as === 1.15) break;
      }
      if (q) q.title = q.textContent;
    }
  }
  window.addEventListener('resize', () => { renderedKey = ''; if (state) render(); });

  // ---------- Animation : chrono, flou progressif ----------
  function loop() {
    cancelAnimationFrame(rafId);
    const step = () => {
      if (!state) return;
      const rem = Buzzer.remainingMs(state);
      const q = state.question;
      if (state.phase === 'rules') tickRules();
      const timer = $('#timer');
      if (timer && (state.phase === 'bet' || state.phase === 'challenge')) {
        const c = state.challenge;
        const total = state.phase === 'bet' ? 15000 : c && c.step === 'play' ? c.duration || 60000 : 20000;
        const ratio = rem == null ? 1 : Math.min(1, rem / total);
        timer.querySelector('.bar').setAttribute('stroke-dashoffset', String(276.5 * (1 - ratio)));
        timer.querySelector('span').textContent = rem == null ? '' : Math.ceil(rem / 1000);
      }
      if (timer && state.phase === 'question' && q) {
        const total = state.questionMs || 20000;
        const frozen = q.buzz && q.buzz.current;
        const ratio = rem == null ? 1 : Math.min(1, rem / total);
        const secs = rem == null ? '' : Math.ceil(rem / 1000);
        timer.querySelector('.bar').setAttribute('stroke-dashoffset', String(276.5 * (1 - ratio)));
        timer.querySelector('span').textContent = frozen ? '⏸' : secs;
        timer.classList.toggle('low', !frozen && rem != null && rem <= 5000);
        if (!frozen && !state.paused && rem != null && rem <= 5000 && secs !== lastTick && secs > 0) { lastTick = secs; Buzzer.sfx.tick(); }
        const wide = $('#photoWide');
        if (wide && !frozen && ratio < 0.5 && !wide.classList.contains('on')) {
          // Mi-temps : le plan large arrive comme indice.
          wide.classList.add('on');
          const t = $('#photoTag'); if (t) t.textContent = '🔎 Indice : plan large';
          Buzzer.sfx.whoosh();
        }
        const z = $('#zoomEl');
        if (z && !(frozen)) {
          // Le flou diminue avec le temps : plus on attend, plus c'est facile (mais moins on gagne).
          const blur = z.tagName === 'IMG' ? 40 * ratio : 30 * ratio;
          const scale = z.tagName === 'IMG' ? 1 + 1.5 * ratio : 1 + 2.5 * ratio;
          z.style.filter = `blur(${blur.toFixed(1)}px)`;
          z.style.transform = `scale(${scale.toFixed(3)})`;
        }
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  // ---------- Audio du blind test ----------
  function syncAudio() {
    if (!state) return;
    const q = state.question;
    const isAudio = q && q.media && q.media.kind === 'blindtest';
    const shouldPlay = isAudio && state.phase === 'question' && !state.paused && !(q.buzz && q.buzz.current);
    const keepDuringReveal = isAudio && state.phase === 'reveal';
    if (!isAudio) {
      if (!audio.paused) audio.pause();
      currentAudioSrc = null;
      return;
    }
    if (currentAudioSrc !== q.media.src) {
      currentAudioSrc = q.media.src;
      audio.src = q.media.src;
      audio.currentTime = 0;
      audio.dataset.seeked = '';
      audio.load();
    }
    if (!soundOk) { askSound(); return; }
    if (shouldPlay || keepDuringReveal) {
      if (audio.paused) audio.play().catch(() => showAudioError('Le son est bloqué : clique une fois sur la page.'));
    } else if (!audio.paused) {
      audio.pause();
    }
  }
  audio.addEventListener('loadedmetadata', () => {
    // MP3 perso : on démarre vers le refrain plutôt qu'au tout début.
    if (currentAudioSrc && currentAudioSrc.startsWith('/media/blindtest/') && !audio.dataset.seeked && audio.duration > 60) {
      audio.dataset.seeked = '1';
      audio.currentTime = audio.duration * (0.25 + Math.random() * 0.2);
    }
  });
  audio.addEventListener('error', () => showAudioError('Extrait introuvable (Internet coupé ?). L’animateur peut passer la question.'));
  function showAudioError(msg) {
    const e = $('#audioErr');
    if (e) { e.textContent = '⚠️ ' + msg; e.classList.remove('hidden'); }
  }
})();
