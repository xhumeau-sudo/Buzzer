/* Buzzer — outils communs aux écrans */
(function () {
  'use strict';

  const B = (window.Buzzer = {});

  B.$ = (sel, root = document) => root.querySelector(sel);
  B.$$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  B.esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    // Espaces insécables à la française : jamais de « ? » seul à la ligne.
    .replace(/ ([?!:;»])/g, '\u00a0$1').replace(/« /g, '«\u00a0');

  B.LEVELS = {
    enfant: { label: 'Enfant', plural: 'Enfants', icon: '🧸' },
    ado: { label: 'Ado', plural: 'Ados', icon: '🎧' },
    adulte: { label: 'Adulte', plural: 'Adultes', icon: '👔' },
  };
  B.INFO = {
    'saviez-vous': { icon: '💡', label: 'Le saviez-vous ?' },
    anecdote: { icon: '📖', label: 'Anecdote' },
    blague: { icon: '😄', label: 'Blague' },
  };
  B.infoHtml = (text, type) => {
    const t = B.INFO[type] || B.INFO['saviez-vous'];
    return `<span class="emoji">${t.icon}</span> <b>${t.label}</b> ${B.esc(text)}`;
  };
  B.THEMES = [
    { id: 'soiree', label: 'Soirée', bg: '#0b1020', accent: '#f5c24c' },
    { id: 'pro', label: 'Pro', bg: '#0e1116', accent: '#4c9aff' },
    { id: 'funky', label: 'Funky', bg: '#1a0b3b', accent: '#ffe600' },
    { id: 'noel', label: 'Noël', bg: '#0c2318', accent: '#f2c14e' },
    { id: 'amis', label: 'Entre amis', bg: '#1f1410', accent: '#ff8a3d' },
    { id: 'girly', label: 'Girly', bg: '#2b0a2a', accent: '#ff7ac8' },
  ];
  B.applyTheme = (id) => {
    const t = B.THEMES.find((x) => x.id === id) || B.THEMES[0];
    if (document.documentElement.dataset.theme === t.id) return;
    document.documentElement.dataset.theme = t.id;
    const m = document.querySelector('meta[name=theme-color]');
    if (m) m.content = t.bg;
  };
  // Fond d'écran : décor illustré de l'ambiance, image perso, ou fond uni.
  B.applyBackground = (value, theme) => {
    const root = document.documentElement;
    if (B.noBackground || !value || value === 'none') { delete root.dataset.bg; root.style.removeProperty('--bg-photo'); return; }
    const scene = value === 'scene';
    const url = scene ? `/static/shared/fonds/${B.THEMES.some((t) => t.id === theme) ? theme : 'soiree'}.svg` : value;
    root.dataset.bg = scene ? 'scene' : 'photo';
    root.style.setProperty('--bg-photo', `url("${url}")`);
  };
  B.LEVEL_ORDER = ['enfant', 'ado', 'adulte'];

  B.storage = {
    get(k) { try { return localStorage.getItem('buzzer.' + k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem('buzzer.' + k, v); } catch { /* navigation privée */ } },
    del(k) { try { localStorage.removeItem('buzzer.' + k); } catch { /* idem */ } },
  };

  // Horloge synchronisée avec le serveur (les minuteries restent justes même si l'heure du téléphone est fausse).
  let offset = 0;
  B.syncClock = (state) => { if (state && state.serverNow) offset = state.serverNow - Date.now(); if (state && state.theme) { B.applyTheme(state.theme); B.applyBackground(state.background, state.theme); } };
  B.now = () => Date.now() + offset;
  B.remainingMs = (state) => {
    if (!state) return null;
    if (state.paused) return state.pausedRemaining;
    if (!state.phaseEndsAt) return null;
    return Math.max(0, state.phaseEndsAt - B.now());
  };

  B.connect = (auth) => {
    // eslint-disable-next-line no-undef
    const socket = io({ auth, transports: ['websocket', 'polling'] });
    let banner = null;
    let lostTimer = null;
    const show = () => {
      if (banner) return;
      banner = document.createElement('div');
      banner.className = 'conn';
      banner.textContent = 'Connexion perdue… reconnexion';
      document.body.appendChild(banner);
    };
    socket.on('disconnect', () => { lostTimer = setTimeout(show, 1500); });
    socket.on('connect', () => {
      clearTimeout(lostTimer);
      if (banner) { banner.remove(); banner = null; }
    });
    // Au retour de l'appareil photo ou de la veille, le téléphone a coupé la connexion : on la reprend tout de suite.
    const wake = () => { if (document.visibilityState === 'visible' && !socket.connected) socket.connect(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return socket;
  };

  B.emit = (socket, ev, data) => new Promise((resolve) => {
    socket.timeout(8000).emit(ev, data, (err, res) => resolve(err ? { ok: false, error: 'Pas de réponse du serveur.' } : res || { ok: false }));
  });

  let toastTimer = null;
  B.toast = (msg, ms = 2600) => {
    let t = B.$('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), ms);
  };

  B.fmt = (n) => Number(n || 0).toLocaleString('fr-FR');

  // Petits sons générés (pas de fichiers à charger).
  let ctx = null;
  B.audioUnlock = () => {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    } catch { ctx = null; }
    return ctx;
  };
  B.beep = (freq = 660, dur = 0.12, type = 'sine', vol = 0.15, when = 0) => {
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  };
  B.sfx = {
    tick: () => B.beep(880, 0.06, 'square', 0.05),
    start: () => { B.beep(523, 0.12); B.beep(659, 0.12, 'sine', 0.15, 0.1); B.beep(784, 0.2, 'sine', 0.15, 0.2); },
    reveal: () => { B.beep(784, 0.15, 'triangle', 0.2); B.beep(1047, 0.3, 'triangle', 0.2, 0.12); },
    fanfare: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => B.beep(f, 0.22, 'triangle', 0.2, i * 0.14)),
    join: () => B.beep(1200, 0.08, 'sine', 0.08),
    gold: () => [1319, 1568, 2093].forEach((f, i) => B.beep(f, 0.18, 'triangle', 0.15, i * 0.09)),
    fire: () => { B.beep(196, 0.5, 'sawtooth', 0.12); [392, 523, 659, 784].forEach((f, i) => B.beep(f, 0.16, 'square', 0.08, 0.1 + i * 0.08)); },
    drumroll: () => { for (let i = 0; i < 16; i++) B.beep(140 + (i % 2) * 20, 0.06, 'triangle', 0.05 + i * 0.006, i * 0.11); },
    coins: () => [988, 1319, 988, 1319, 1568].forEach((f, i) => B.beep(f, 0.09, 'square', 0.06, i * 0.07)),
    whoosh: () => [300, 450, 650, 900].forEach((f, i) => B.beep(f, 0.08, 'sine', 0.06, i * 0.03)),
    sneak: () => [330, 311, 294, 277].forEach((f, i) => B.beep(f, 0.2, 'triangle', 0.12, i * 0.18)),
    down: () => [523, 440, 349, 262].forEach((f, i) => B.beep(f, 0.18, 'sawtooth', 0.08, i * 0.12)),
    freeze: () => [2093, 1760, 2349, 1976, 2637].forEach((f, i) => B.beep(f, 0.12, 'sine', 0.07, i * 0.06)),
    alarm: () => [0, 1, 2, 3].forEach((i) => { B.beep(880, 0.15, 'square', 0.1, i * 0.3); B.beep(660, 0.15, 'square', 0.1, i * 0.3 + 0.15); }),
  };

  B.vibrate = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch { /* non pris en charge */ } };
})();
