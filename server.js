'use strict';
/*
 * Buzzer — quiz familial : la télé affiche le jeu, les téléphones servent de manettes.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { Game, AVATARS, LEVELS, LEVEL_LABELS, LEVEL_ICONS } = require('./game');
const content = require('./content');
const { Deezer } = require('./deezer');

const PORT = parseInt(process.env.PORT, 10) || 8090;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

for (const sub of ['', 'questions', 'images', 'blindtest', 'fonds', 'mystere']) fs.mkdirSync(path.join(DATA_DIR, sub), { recursive: true });

// ---------- Réglages (code animateur) ----------
function loadSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { /* premier lancement */ }
  if (process.env.ADMIN_PIN) s.pin = String(process.env.ADMIN_PIN);
  if (!s.pin) {
    s.pin = String(crypto.randomInt(1000, 10000));
    console.log(`[buzzer] Code animateur généré : ${s.pin} (modifiable dans la page animateur ou via ADMIN_PIN)`);
  }
  delete s.wifi; // l'ancien QR code Wi-Fi a été retiré : on n'en garde pas le mot de passe
  return s;
}
const settings = loadSettings();
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch (e) { console.warn('[buzzer] réglages non enregistrés :', e.message); }
}
saveSettings();

// ---------- Contenu ----------
const library = { questions: [], zoom: [], images: [], blindtest: [], defis: [], bluff: [], mystery: [] };
const deezer = new Deezer({ dataDir: DATA_DIR });
let deezerTracks = [];

// Questions signalées par l'animateur (écartées du jeu) et questions déjà posées.
const FLAGGED_FILE = path.join(DATA_DIR, 'signalees.json');
const USED_FILE = path.join(DATA_DIR, 'deja-posees.json');
function readList(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } }
const flagged = new Set(readList(FLAGGED_FILE));

// Texte et réponse des questions signalées, pour que l'animateur puisse les relire et les rétablir.
let flaggedCache = null;
function flaggedList() {
  if (flaggedCache) return flaggedCache;
  const all = [...content.loadQuestions(DATA_DIR).map((q) => ({ id: q.id, text: q.q, answer: q.choices[q.answer], theme: q.theme })),
    ...content.loadBluff(DATA_DIR).map((q) => ({ id: q.id, text: q.q, answer: q.answer, theme: 'Bluff' })),
    ...content.loadZoom().map((z) => ({ id: z.id, text: `Zoom ${z.emoji}`, answer: z.answer, theme: 'Zoom' }))];
  const byId = new Map(all.map((x) => [x.id, x]));
  flaggedCache = [...flagged].map((id) => byId.get(id) || { id, text: id.startsWith('dz:') || id.startsWith('mp3:') ? 'Morceau de blind test' : 'Contenu retiré', answer: '', theme: '' });
  return flaggedCache;
}
function saveFlagged() {
  flaggedCache = null;
  try { fs.writeFileSync(FLAGGED_FILE, JSON.stringify([...flagged], null, 1)); } catch (e) { console.warn('[buzzer] signalement non enregistré :', e.message); }
}

function reloadContent() {
  flaggedCache = null;
  library.questions = content.loadQuestions(DATA_DIR);
  library.zoom = content.loadZoom();
  library.defis = content.loadDefis(DATA_DIR);
  library.bluff = content.loadBluff(DATA_DIR);
  library.mystery = content.loadMystery(DATA_DIR);
  library.images = content.loadImages(DATA_DIR);
  library.blindtest = [...content.loadLocalTracks(DATA_DIR), ...deezerTracks];
  for (const k of Object.keys(library)) library[k] = library[k].filter((x) => !flagged.has(x.id));
  console.log(`[buzzer] ${library.questions.length} questions, ${library.zoom.length} zooms, ${library.images.length} photos, ${library.blindtest.length} morceaux`);
}
reloadContent();

let deezerRun = 0;
function resolveDeezer() {
  deezerTracks = [];
  const run = ++deezerRun; // une nouvelle recherche remplace la précédente
  return deezer.resolveAll(content.loadPlaylist(), (t) => {
    if (run !== deezerRun) return;
    const item = {
      id: `dz:${t.deezerId}`,
      src: `/media/deezer/${t.deezerId}`,
      answer: `${t.artist} – ${t.title}`,
      theme: t.theme,
      level: t.level,
      deezer: true,
    };
    deezerTracks.push(item);
    if (!flagged.has(item.id)) library.blindtest.push(item);
    scheduleBroadcast();
  }).then(() => {
    if (run !== deezerRun) return;
    console.log(`[buzzer] Blind test : ${deezerTracks.length} morceaux Deezer prêts`);
    game.refreshDefaultRounds();
    scheduleBroadcast();
  });
}

const game = new Game({ content: library });
if (settings.background) game.background = settings.background;
if (settings.theme) { try { game.setTheme(settings.theme); } catch { /* ancienne valeur */ } }
// On retient les questions déjà posées d'une soirée à l'autre.
for (const id of readList(USED_FILE)) game.used.add(id);
let usedSaved = game.used.size;
game.onChange((ev) => {
  if (ev !== 'phase' || game.used.size === usedSaved) return;
  usedSaved = game.used.size;
  fs.writeFile(USED_FILE, JSON.stringify([...game.used]), () => {});
});

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '50kb' }));

const pub = path.join(__dirname, 'public');
app.get('/', (req, res) => res.sendFile(path.join(pub, 'index.html')));
for (const page of ['tv', 'play', 'admin']) {
  app.get(`/${page}`, (req, res) => res.sendFile(path.join(pub, page, 'index.html')));
}
// Raccourci facile à taper sur un téléphone.
app.get('/j', (req, res) => res.redirect('/play'));
// Pages, scripts et styles sont revérifiés à chaque ouverture : après une mise à jour, personne ne garde l'ancienne version.
const fresh = { maxAge: '1h', setHeaders: (res, file) => { if (/\.(html|js|css)$/.test(file)) res.set('Cache-Control', 'no-cache'); } };
app.use('/static', express.static(pub, fresh));
app.get('/static/socket.io.min.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules', 'socket.io', 'client-dist', 'socket.io.min.js')));

app.use('/media/images', express.static(path.join(DATA_DIR, 'images'), { maxAge: '1d', dotfiles: 'ignore' }));
app.use('/media/fonds', express.static(path.join(DATA_DIR, 'fonds'), { maxAge: '1d', dotfiles: 'ignore' }));
app.use('/media/mystere', express.static(path.join(DATA_DIR, 'mystere'), { maxAge: '1d', dotfiles: 'ignore' }));
// Photo mystère prise par l'animateur depuis son téléphone (déjà réduite par la page).
const MYSTERY_META = path.join(DATA_DIR, 'mystere', 'mystere.json');
function readMysteryMeta() { try { const m = JSON.parse(fs.readFileSync(MYSTERY_META, 'utf8')); return Array.isArray(m) ? m : []; } catch { return []; } }
// Le code est vérifié (et les essais limités) avant de recevoir la photo.
function requirePin(req, res, next) {
  const err = checkPin(clientIp(req.socket.remoteAddress, req.headers), String(req.get('x-pin') || ''));
  return err ? res.status(403).json({ error: err }) : next();
}
const uploads = new Map(); // derniers envois reçus : un envoi répété après une coupure n'est pas enregistré deux fois
app.post('/api/mystere', requirePin, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '30mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ error: 'Image manquante.' });
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[req.get('content-type')] || 'jpg';
  const file = `photo-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
  const clean = (h, max) => { try { return decodeURIComponent(String(req.get(h) || '')).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max); } catch { return ''; } };
  const answer = clean('x-answer', 60);
  // Fausses réponses proposées par l'animateur, séparées par des « ; » (jusqu'à 7).
  const decoys = [...new Set(clean('x-decoys', 400).split(';').map((d) => d.trim().slice(0, 45)).filter(Boolean))].slice(0, 7);
  const wideFor = clean('x-wide-for', 80);
  const uploadId = clean('x-upload-id', 60);
  if (uploadId && uploads.has(uploadId)) return res.json({ ok: true, file: uploads.get(uploadId), count: library.mystery.length });
  try {
    fs.writeFileSync(path.join(DATA_DIR, 'mystere', file), req.body);
    const meta = readMysteryMeta();
    const target = wideFor && meta.find((m) => m.file === wideFor);
    // Deuxième photo (plan large) rattachée à la première.
    if (target) target.wide = file;
    else meta.push({ file, answer, decoys, at: Date.now() });
    fs.writeFileSync(MYSTERY_META, JSON.stringify(meta, null, 1));
  } catch (e) {
    return res.status(500).json({ error: 'Photo non enregistrée : ' + e.message });
  }
  if (uploadId) uploads.set(uploadId, file);
  if (uploads.size > 200) uploads.delete(uploads.keys().next().value);
  library.mystery = content.loadMystery(DATA_DIR);
  game.changed('config');
  return res.json({ ok: true, file, count: library.mystery.length });
});
// Erreur pendant la réception (photo trop lourde, envoi coupé) : une réponse lisible par la page.
app.use('/api/mystere', (err, req, res, next) => {
  if (res.headersSent) return next(err);
  return res.status(err.status || 500).json({ error: err.status === 413 ? 'Photo trop lourde (30 Mo maximum).' : 'Photo mal reçue. Réessaie.' });
});
app.use('/media/blindtest', express.static(path.join(DATA_DIR, 'blindtest'), { maxAge: '1d', dotfiles: 'ignore' }));
app.get('/media/deezer/:id', async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).end();
  try {
    res.set('Cache-Control', 'no-store');
    res.redirect(302, await deezer.previewUrl(req.params.id));
  } catch (e) {
    res.status(502).json({ error: 'Extrait Deezer indisponible : ' + e.message });
  }
});

app.get('/api/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  if (!text) return res.status(400).end();
  try {
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b1020', light: '#ffffff' } });
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
  } catch {
    res.status(500).end();
  }
});

app.get('/api/meta', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    avatars: AVATARS,
    levels: LEVELS.map((id) => ({ id, label: LEVEL_LABELS[id], icon: LEVEL_ICONS[id] })),
    mode: game.mode,
    teams: game.mode === 'equipes' ? game.teams : [],
    phase: game.phase,
    theme: game.theme,
    background: game.background,
  });
});

// ---------- Temps réel ----------
const server = http.createServer(app);
const io = new Server(server, { serveClient: false, pingInterval: 10000, pingTimeout: 8000 });

function isAdminPin(pin) {
  if (typeof pin !== 'string' || !pin) return false;
  const a = Buffer.from(pin);
  const b = Buffer.from(settings.pin);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Adresse du visiteur. Derrière le proxy inversé du NAS, toutes les connexions viennent du proxy :
// la vraie adresse est la dernière ajoutée à X-Forwarded-For (ignorée si la connexion est directe depuis Internet).
function clientIp(address, headers) {
  const ip = String(address || '').replace(/^::ffff:/, '');
  const local = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(ip);
  const last = local && String((headers && headers['x-forwarded-for']) || '').split(',').pop().trim();
  return last || ip;
}

// Limite les essais de code animateur, par visiteur.
const WRONG_PIN = 'Code animateur incorrect.';
const pinFails = new Map();
function checkPin(ip, pin) {
  const f = pinFails.get(ip) || { n: 0, until: 0 };
  if (Date.now() < f.until) return 'Trop d’essais : réessaie dans une minute.';
  if (isAdminPin(pin)) { pinFails.delete(ip); return null; }
  if (pinFails.size > 5000) for (const [k, v] of pinFails) if (Date.now() > v.until) pinFails.delete(k);
  f.n++;
  if (f.n >= 5) { f.until = Date.now() + 60000; f.n = 0; }
  pinFails.set(ip, f);
  return WRONG_PIN;
}

function broadcast() {
  const tv = game.tvView();
  io.to('tv').emit('state', tv);
  const admin = game.adminView();
  admin.backgrounds = content.loadBackgrounds(DATA_DIR);
  admin.deezer = { online: deezer.online, tracks: deezerTracks.length };
  admin.flagged = flaggedList();
  io.to('admin').emit('state', admin);
  for (const [, s] of io.of('/').sockets) {
    if (s.data.role === 'player' && s.data.playerId) {
      const v = game.playerView(s.data.playerId);
      if (v) s.emit('state', v);
      else { s.emit('kicked'); s.data.playerId = null; }
    }
  }
}
const drawing = { id: null, ops: [] };
let pending = null;
function scheduleBroadcast() {
  if (pending) return;
  pending = setImmediate(() => { pending = null; broadcast(); });
}
game.onChange(scheduleBroadcast);

// Une soirée ne doit pas s'arrêter pour une erreur imprévue : on la note et le jeu continue.
process.on('uncaughtException', (e) => { console.error('[buzzer] erreur imprévue :', e && e.stack ? e.stack : e); });
process.on('unhandledRejection', (e) => { console.error('[buzzer] promesse rejetée :', e && e.stack ? e.stack : e); });

function reply(cb, fn) {
  try {
    const r = fn();
    if (typeof cb === 'function') cb({ ok: true, ...(r || {}) });
  } catch (e) {
    if (typeof cb === 'function') cb({ ok: false, error: e.message });
  }
}

const ADMIN_ACTIONS = {
  config: (d) => game.setConfig(d),
  start: () => game.start(),
  next: () => game.next(),
  pause: () => game.pause(),
  resume: () => game.resume(),
  skipRound: () => game.skipRound(),
  auto: (d) => game.setAutoAdvance(!!d.autoAdvance),
  background: (d) => {
    const v = String(d.value || '');
    if (v !== 'scene' && v !== 'none' && !content.loadBackgrounds(DATA_DIR).some((b) => b.src === v)) throw new Error('Image de fond introuvable.');
    game.setBackground(v);
    settings.background = v;
    saveSettings();
  },
  theme: (d) => { game.setTheme(d.theme); settings.theme = game.theme; saveSettings(); },
  flag: () => {
    const ids = game.currentIds();
    if (!ids.length) throw new Error('Aucune question affichée.');
    for (const id of ids) flagged.add(id);
    saveFlagged();
    for (const k of Object.keys(library)) library[k] = library[k].filter((x) => !flagged.has(x.id));
    scheduleBroadcast();
    return { count: ids.length };
  },
  unflag: (d) => {
    if (d.all) flagged.clear();
    else if (!flagged.delete(String(d.id))) throw new Error('Cette question n’est pas signalée.');
    saveFlagged();
    reloadContent();
    scheduleBroadcast();
  },
  judge: (d) => game.judge(!!d.ok),
  judgeYes: () => game.judge(true),
  judgeNo: () => game.judge(false),
  endGame: () => game.endGame(),
  lobby: () => game.backToLobby(),
  player: (d) => { game.updatePlayer(d.id, d); },
  // Pouvoirs de l'animateur
  scoreAll: (d) => game.scoreAll(d.delta),
  gold: () => ({ gold: game.declareGold() }),
  giveJoker: (d) => game.giveJoker(d.id, d.kind),
  gift: (d) => game.giveGift(d.id),
  shortTime: (d) => ({ short: game.shortTime(d.id) }),
  freeze: (d) => ({ freeze: game.freeze(d.id) }),
  cancelQuestion: () => game.cancelQuestion(),
  surprise: () => game.surpriseBuzzer(3),
  message: (d) => game.setTvMessage(d.text),
  challenge: (d) => game.hostChallenge(d.id),
  challengeJudge: (d) => game.judgeChallenge(!!d.ok),
  challengeStop: () => game.stopChallenge(),
  // Photos mystère déjà jouées : on les retire de la liste (les fichiers restent sur le NAS).
  mysteryClear: () => {
    try { fs.writeFileSync(MYSTERY_META, '[]'); } catch (e) { throw new Error('Impossible : ' + e.message); }
    library.mystery = [];
    game.changed('config');
  },
  kick: (d) => game.kick(d.id),
  reload: () => {
    deezerTracks = []; // sinon chaque morceau Deezer serait compté deux fois
    reloadContent();
    resolveDeezer().catch((e) => console.warn('[deezer]', e.message));
    scheduleBroadcast();
  },
  pin: (d) => {
    const p = String(d.pin || '');
    if (!/^\d{4,8}$/.test(p)) throw new Error('Le code doit faire 4 à 8 chiffres.');
    settings.pin = p;
    saveSettings();
  },
};

io.on('connection', (socket) => {
  const { role } = socket.handshake.auth || {};

  if (role === 'tv') {
    socket.data.role = 'tv';
    socket.join('tv');
    const tv = game.tvView();
      socket.emit('state', tv);
    socket.on('drawSync', (_, cb) => { if (typeof cb === 'function') cb(game.challenge && drawing.id === game.challenge.id ? { id: drawing.id, ops: drawing.ops } : { id: null, ops: [] }); });
    // Commandes clavier de la télé (télécommande du PC) : code animateur requis.
    socket.on('host', ({ pin, action } = {}, cb) => {
      const err = checkPin(clientIp(socket.handshake.address, socket.handshake.headers), pin);
      if (err) return typeof cb === 'function' && cb({ ok: false, error: err, badPin: true });
      if (!['next', 'pause', 'resume', 'start', 'judgeYes', 'judgeNo'].includes(action)) return typeof cb === 'function' && cb({ ok: false });
      return reply(cb, () => ADMIN_ACTIONS[action]());
    });
    return;
  }

  if (role === 'admin') {
    socket.data.role = 'admin-pending';
    socket.on('login', ({ pin } = {}, cb) => {
      const err = checkPin(clientIp(socket.handshake.address, socket.handshake.headers), pin);
      if (err) return typeof cb === 'function' && cb({ ok: false, error: err, badPin: err === WRONG_PIN });
      socket.data.role = 'admin';
      socket.join('admin');
      if (typeof cb === 'function') cb({ ok: true });
      scheduleBroadcast();
    });
    socket.on('action', ({ type, data } = {}, cb) => {
      if (socket.data.role !== 'admin') return typeof cb === 'function' && cb({ ok: false, error: 'Non connecté.' });
      const fn = ADMIN_ACTIONS[type];
      if (!fn) return typeof cb === 'function' && cb({ ok: false, error: 'Action inconnue.' });
      return reply(cb, () => fn(data || {}));
    });
    return;
  }

  // Joueur
  socket.data.role = 'player';
  socket.on('join', (data = {}, cb) => reply(cb, () => {
    // Double appui sur « Rejoindre » : on garde la place déjà prise par ce téléphone.
    const p = game.players.get(socket.data.playerId) || game.join(data || {});
    socket.data.playerId = p.id;
    scheduleBroadcast();
    return { token: p.token, id: p.id };
  }));
  socket.on('resume', ({ token } = {}, cb) => {
    const p = token && [...game.players.values()].find((x) => x.token === token);
    if (!p) return typeof cb === 'function' && cb({ ok: false, gone: true });
    game.join({ token });
    socket.data.playerId = p.id;
    if (typeof cb === 'function') cb({ ok: true, id: p.id });
    return scheduleBroadcast();
  });
  socket.on('answer', ({ choice } = {}, cb) => {
    const r = game.answer(socket.data.playerId, choice);
    if (typeof cb === 'function') cb(r);
  });
  socket.on('buzz', (_, cb) => {
    const r = game.buzz(socket.data.playerId);
    if (typeof cb === 'function') cb(r);
  });
  socket.on('joker', ({ kind } = {}, cb) => reply(cb, () => {
    if (!socket.data.playerId) throw new Error('Rejoins d’abord la partie.');
    game.useJoker(socket.data.playerId, String(kind || ''));
  }));
  socket.on('bet', ({ share } = {}, cb) => reply(cb, () => {
    if (!socket.data.playerId) throw new Error('Rejoins d’abord la partie.');
    game.placeBet(socket.data.playerId, share);
  }));
  socket.on('bluff', ({ text } = {}, cb) => reply(cb, () => game.bluffWrite(socket.data.playerId, text)));
  socket.on('family', ({ text } = {}, cb) => reply(cb, () => game.familyAnswer(socket.data.playerId, text)));
  socket.on('gift', ({ choice } = {}, cb) => reply(cb, () => game.giftChoose(socket.data.playerId, choice === 'open' ? 'open' : 'keep')));
  socket.on('challengeAccept', (_, cb) => reply(cb, () => game.acceptChallenge(socket.data.playerId)));
  socket.on('challengeMode', ({ mode } = {}, cb) => reply(cb, () => game.chooseChallengeMode(socket.data.playerId, mode)));
  socket.on('challengeBuzz', (_, cb) => { const r = game.challengeBuzz(socket.data.playerId); if (typeof cb === 'function') cb(r); });
  // Dessin en direct : le téléphone du dessinateur envoie ses traits, la télé les affiche.
  socket.on('draw', (d = {}) => {
    const c = game.challenge;
    if (!c || c.step !== 'play' || c.mode !== 'draw' || c.playerId !== socket.data.playerId) return;
    if (drawing.id !== c.id) { drawing.id = c.id; drawing.ops = []; }
    let op;
    if (d.clear) op = { clear: true };
    else if (Array.isArray(d.pts) && d.pts.length <= 200) {
      const pts = d.pts.filter((p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n) && n >= -0.1 && n <= 1.1)).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
      if (!pts.length) return;
      op = { pts, c: /^#[0-9a-f]{6}$/i.test(d.c) ? d.c : '#ffffff', w: Math.max(1, Math.min(40, Number(d.w) || 6)), n: !!d.n };
    } else return;
    if (op.clear) drawing.ops = [];
    else if (drawing.ops.length < 20000) drawing.ops.push(op);
    io.to('tv').emit('draw', { id: c.id, op });
  });
  socket.on('profile', (data = {}, cb) => reply(cb, () => {
    if (!socket.data.playerId) throw new Error('Rejoins d’abord la partie.');
    const patch = {};
    for (const k of ['name', 'avatar', 'level', 'team']) if (data[k] !== undefined) patch[k] = data[k];
    if (patch.team !== undefined && game.phase !== 'lobby') delete patch.team;
    game.updatePlayer(socket.data.playerId, patch);
  }));
  socket.on('leave', (_, cb) => reply(cb, () => {
    if (socket.data.playerId) game.kick(socket.data.playerId);
    socket.data.playerId = null;
  }));
  socket.on('disconnect', () => {
    const id = socket.data.playerId;
    if (!id) return;
    // Un même joueur peut avoir deux onglets : on ne le marque absent que s'il n'en reste aucun.
    const still = [...io.of('/').sockets.values()].some((s) => s !== socket && s.data.playerId === id);
    if (!still) game.disconnect(id);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`[buzzer] Prêt sur le port ${PORT} : ouvre http://<adresse-du-NAS>:${PORT}/tv sur la télé`);
    resolveDeezer().catch((e) => console.warn('[deezer]', e.message));
  });
}

module.exports = { app, server, io, game, library, settings };
