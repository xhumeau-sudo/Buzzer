'use strict';
/*
 * Chargement du contenu : questions et zoom embarqués, blind test (Deezer + MP3 locaux),
 * photos du dossier data/images. Les fichiers ajoutés dans data/ complètent ceux fournis.
 */
const fs = require('fs');
const path = require('path');
const { LEVELS } = require('./game');

const crypto = require('crypto');

const ROOT = __dirname;
// Identifiant stable (indépendant de l'ordre du fichier) : les questions signalées ou déjà posées le restent.
const hid = (prefix, text) => prefix + ':' + crypto.createHash('sha1').update(String(text).toLowerCase().trim()).digest('hex').slice(0, 12);
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.ogg', '.wav', '.aac', '.flac']);
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`[contenu] ${path.basename(file)} illisible : ${e.message}`);
    return fallback;
  }
}

function walk(dir, exts, base = dir) {
  let out = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('@')) continue; // @eaDir des NAS Synology
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walk(full, exts, base));
    else if (exts.has(path.extname(e.name).toLowerCase())) out.push(path.relative(base, full));
  }
  return out;
}

// « Tour_Eiffel (2).jpg » → « Tour Eiffel »
function labelFromFile(rel) {
  return path.basename(rel, path.extname(rel))
    .replace(/[_]+/g, ' ')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s+\d+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function themeFromFile(rel) {
  const dir = path.dirname(rel);
  return dir === '.' ? '' : dir.split(path.sep)[0];
}

function levelOf(v) {
  return LEVELS.includes(v) ? v : 'adulte';
}

// Anecdote affichée à la révélation. Préfixe facultatif : « blague: … », « anecdote: … » (sinon « le saviez-vous »).
function parseInfo(raw) {
  const text = raw ? String(raw).trim() : '';
  const m = text.match(/^(blague|anecdote|saviez-vous)\s*:\s*/i);
  if (!m) return { info: text, infoType: 'saviez-vous' };
  return { info: text.slice(m[0].length), infoType: m[1].toLowerCase() };
}

// Difficulté : 1 = facile, 2 = moyen, 3 = difficile (facile par défaut).
function parseDifficulty(v) {
  const n = { facile: 1, moyen: 2, difficile: 3, expert: 4 }[String(v || '').toLowerCase()] || parseInt(v, 10);
  return n >= 1 && n <= 4 ? n : 1;
}

function normalizeQuestion(raw, i, source) {
  // Format compact [thème, niveau, question, [choix…], anecdote] ou objet { theme, level, q, choices, answer, info }.
  let q;
  if (Array.isArray(raw)) {
    const [theme, level, text, choices, info, difficulty] = raw;
    q = { theme, level, q: text, choices, answer: 0, info, difficulty };
  } else if (raw && typeof raw === 'object') {
    q = { theme: raw.theme, level: raw.level, q: raw.q || raw.question, choices: raw.choices, answer: Number.isInteger(raw.answer) ? raw.answer : 0, info: raw.info, difficulty: raw.difficulty };
  } else return null;
  if (!q.q || !Array.isArray(q.choices) || q.choices.length < 2 || q.answer >= Math.min(q.choices.length, 8)) {
    console.warn(`[contenu] question ignorée (${source} n°${i + 1}) : format incorrect`);
    return null;
  }
  return {
    id: hid('q', q.q),
    theme: String(q.theme || 'Divers').trim(),
    level: levelOf(q.level),
    q: String(q.q).trim(),
    choices: q.choices.map((c) => String(c).trim()).slice(0, 8),
    answer: q.answer,
    ...parseInfo(q.info),
    difficulty: parseDifficulty(q.difficulty),
  };
}

function loadQuestions(dataDir) {
  const list = [];
  const builtin = readJson(path.join(ROOT, 'content', 'questions.json'), { questions: [] });
  builtin.questions.forEach((r, i) => { const q = normalizeQuestion(r, i, 'base'); if (q) list.push(q); });
  const extraDir = path.join(dataDir, 'questions');
  for (const rel of walk(extraDir, new Set(['.json']))) {
    const data = readJson(path.join(extraDir, rel), null);
    const arr = Array.isArray(data) ? data : data && Array.isArray(data.questions) ? data.questions : [];
    arr.forEach((r, i) => { const q = normalizeQuestion(r, i, `perso/${rel}`); if (q) list.push(q); });
  }
  return list;
}

function loadZoom() {
  const data = readJson(path.join(ROOT, 'content', 'zoom.json'), { items: [] });
  return data.items.map(([emoji, answer, level, theme], i) => ({ id: hid('zoom', answer), emoji, answer, level: levelOf(level), theme: theme || '' }));
}

function loadImages(dataDir) {
  const dir = path.join(dataDir, 'images');
  return walk(dir, IMAGE_EXT).map((rel) => ({
    id: `img:${rel}`,
    src: '/media/images/' + rel.split(path.sep).map(encodeURIComponent).join('/'),
    answer: labelFromFile(rel),
    theme: themeFromFile(rel),
    level: 'adulte',
  })).filter((x) => x.answer);
}

function loadBackgrounds(dataDir) {
  const dir = path.join(dataDir, 'fonds');
  return walk(dir, IMAGE_EXT).sort().map((rel) => ({
    name: labelFromFile(rel),
    src: '/media/fonds/' + rel.split(path.sep).map(encodeURIComponent).join('/'),
  }));
}

function loadLocalTracks(dataDir) {
  const dir = path.join(dataDir, 'blindtest');
  return walk(dir, AUDIO_EXT).map((rel) => {
    const label = labelFromFile(rel).replace(/\s+-\s+/, ' – ');
    return {
      id: `mp3:${rel}`,
      src: '/media/blindtest/' + rel.split(path.sep).map(encodeURIComponent).join('/'),
      answer: label,
      theme: themeFromFile(rel),
      level: 'adulte',
      local: true,
    };
  });
}

function loadPlaylist() {
  const data = readJson(path.join(ROOT, 'content', 'blindtest.json'), { tracks: [] });
  return data.tracks.map(([artist, title, level, theme]) => ({ artist, title, level: levelOf(level), theme: theme || '' }));
}

// Mots du défi « Dessine ou mime » : ceux fournis, plus ceux ajoutés dans data/defis.json.
function loadDefis(dataDir) {
  const out = [];
  const add = (obj, src) => {
    for (const level of ['enfant', 'ado', 'adulte']) {
      const list = Array.isArray(obj && obj[level]) ? obj[level] : [];
      list.forEach((w, i) => {
        const word = String(Array.isArray(w) ? w[0] : (w && w.word) || w || '').trim().slice(0, 60);
        if (!word) return;
        const cat = String(Array.isArray(w) ? w[1] || '' : (w && w.cat) || '').trim().slice(0, 30);
        out.push({ id: `defi-${src}-${level}-${i}`, level, word, cat });
      });
    }
  };
  add(readJson(path.join(__dirname, 'content', 'defis.json'), {}), 'base');
  if (dataDir) add(readJson(path.join(dataDir, 'defis.json'), {}), 'perso');
  return out;
}

// Questions de la manche Bluff : fournies, plus data/bluff.json.
function loadBluff(dataDir) {
  const out = [];
  const add = (obj, src) => {
    const list = Array.isArray(obj) ? obj : Array.isArray(obj && obj.questions) ? obj.questions : [];
    list.forEach((x, i) => {
      const q = String((x && x.q) || '').trim().slice(0, 200);
      const answer = String((x && x.answer) || '').trim().slice(0, 60);
      if (!q || !answer) return;
      out.push({ id: `bluff-${src}-${i}`, q, answer, theme: String(x.theme || '').slice(0, 40), info: String(x.info || '').slice(0, 300), infoType: 'saviez-vous', fakes: Array.isArray(x.fakes) ? x.fakes.map((f) => String(f).trim().slice(0, 60)).filter(Boolean).slice(0, 6) : [] });
    });
  };
  add(readJson(path.join(__dirname, 'content', 'bluff.json'), {}), 'base');
  if (dataDir) add(readJson(path.join(dataDir, 'bluff.json'), {}), 'perso');
  return out;
}

// Photos mystère prises par l'animateur (data/mystere, avec leur réponse dans mystere.json).
function loadMystery(dataDir) {
  const meta = readJson(path.join(dataDir, 'mystere', 'mystere.json'), []);
  return (Array.isArray(meta) ? meta : []).filter((m) => m && /^[\w-]+\.(jpe?g|png|webp)$/i.test(m.file) && fs.existsSync(path.join(dataDir, 'mystere', m.file)))
    .map((m) => ({
      id: 'myst-' + m.file,
      file: m.file,
      src: '/media/mystere/' + encodeURIComponent(m.file),
      wide: m.wide && /^[\w-]+\.(jpe?g|png|webp)$/i.test(m.wide) && fs.existsSync(path.join(dataDir, 'mystere', m.wide)) ? '/media/mystere/' + encodeURIComponent(m.wide) : null,
      answer: String(m.answer || '').slice(0, 60),
      decoys: Array.isArray(m.decoys) ? m.decoys.map((d) => String(d).slice(0, 45)).filter(Boolean).slice(0, 7) : [],
      at: m.at || 0,
    }));
}

module.exports = { loadBluff, loadMystery, loadDefis, loadBackgrounds, loadQuestions, loadZoom, loadImages, loadLocalTracks, loadPlaylist, labelFromFile, normalizeQuestion };
