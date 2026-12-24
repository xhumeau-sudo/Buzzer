'use strict';
/*
 * Moteur de jeu Buzzer : joueurs, équipes, manches, questions, scores.
 * Aucune dépendance réseau : le serveur s'abonne aux changements via onChange.
 */

const crypto = require('crypto');

const LEVELS = ['enfant', 'ado', 'adulte'];
const LEVEL_LABELS = { enfant: 'Enfants', ado: 'Ados', adulte: 'Adultes' };
const LEVEL_ICONS = { enfant: '🧸', ado: '🎧', adulte: '👔' };

// Nombre de choix proposés quand tout le monde voit le même média (blind test, images).
const CHOICES_BY_LEVEL = { enfant: 4, ado: 6, adulte: 8 };

const ROUND_TYPES = {
  culture: { label: 'Culture générale', icon: '🧠', duration: 20 },
  zoom: { label: 'Zoom mystère', icon: '🔍', duration: 20 },
  images: { label: 'Photos à deviner', icon: '🖼️', duration: 20 },
  blindtest: { label: 'Blind test', icon: '🎵', duration: 25 },
  buzzer: { label: 'Buzzer', icon: '🔴', duration: 30 },
  bluff: { label: 'Bluff', icon: '🃏', duration: 75 },
  bombe: { label: 'La bombe', icon: '💣', duration: 40 },
  famille: { label: 'Questions sur la famille', icon: '👨‍👩‍👧', duration: 20 },
  mystere: { label: 'Photo mystère', icon: '📷', duration: 30 },
};

// Manche Bluff : on invente une fausse réponse, puis on vote.
const BLUFF_WRITE_MS = 45000;
const BLUFF_VOTE_MS = 30000;
const BLUFF_TRUTH = 1000;
const BLUFF_FOOL = 500;
// Manche La bombe : mèche cachée, passer la bombe en répondant juste.
const BOMB_MIN_MS = 25000;
const BOMB_MAX_MS = 45000;
const BOMB_PASS = 200;
const BOMB_BOOM = 300;
// Manche famille : chacun répond en secret, puis « qui a répondu ça ? ».
const FAMILY_COLLECT_MS = 45000;
const FAMILY_PROMPTS = [
  'Ton plat préféré ?', 'Le métier de tes rêves quand tu étais petit ?', 'Ton film ou dessin animé préféré ?', 'Ta plus grande peur ?',
  'Le pays où tu rêves d’aller ?', 'Ton pire défaut ?', 'Ton animal préféré ?', 'Ton meilleur souvenir de Noël ?',
  'La chanson que tu chantes sous la douche ?', 'Ton super-pouvoir rêvé ?',
];

// Sources possibles d'une manche Buzzer.
const BUZZER_SOURCES = { blindtest: 'Musique', zoom: 'Zoom mystère', images: 'Photos' };
// Délai avant de pouvoir buzzer, par niveau (en secondes) : les plus jeunes partent avant.
const BUZZ_DELAYS = { enfant: 0, ado: 2, adulte: 4 };
// Difficulté par niveau : 1 facile, 2 moyen, 3 difficile, 'mix' mélangé, 'prog' de plus en plus dur.
const DIFFICULTIES = [1, 2, 3, 4]; // facile, moyen, difficile, expert
const DIFFICULTY_MODES = [1, 2, 3, 4, 'mix', 'prog'];
const DIFFICULTY_POINTS = { 1: 1, 2: 1.5, 3: 2, 4: 2.5 };
const ANSWER_TIMES = [5, 8, 10, 15, 20, 25, 30, 45, 60];
const THEMES = ['soiree', 'pro', 'funky', 'noel', 'amis', 'girly'];
const EXTRA_TIME = { blindtest: 5, buzzer: 10 };

// Bonus et jokers, chacun activable dans les réglages.
const BONUSES = {
  rules: { label: 'Vidéo des règles au lancement', icon: '🎬', hint: 'Une animation rappelle les règles sur la télé au début de la partie (on peut la passer)' },
  gold: { label: 'Question en or', icon: '⭐', hint: '1 ou 2 questions par manche valent double' },
  finale: { label: 'Finale à points triplés', icon: '🏁', hint: 'La dernière manche compte triple' },
  streak: { label: 'Série « en feu »', icon: '🔥', hint: '3 bonnes réponses d’affilée : +100, 5 : +250' },
  double: { label: 'Joker double mise', icon: '💰', hint: 'Avant la question : juste ×2, faux −300' },
  fifty: { label: 'Joker 50/50', icon: '✂️', hint: 'Retire la moitié des mauvaises propositions' },
  steal: { label: 'Joker vol', icon: '🦹', hint: 'Réponse juste : vole 200 pts au joueur juste devant' },
  remontada: { label: 'Remontada', icon: '🚀', hint: 'À mi-partie, les 3 derniers reçoivent un joker' },
  bet: { label: 'Pari final', icon: '🎲', hint: 'Avant la dernière question, chacun mise jusqu’à la moitié de ses points' },
  gift: { label: 'Cadeau surprise', icon: '🎁', hint: 'Une fois par manche, un joueur qui a bien répondu gagne +500 pts… ou tente la boîte mystère' },
  challenge: { label: 'Défi « Dessine ou mime »', icon: '🎨', hint: 'Un bonus gagné (série, question en or) peut être misé sur un défi : doublé si on devine, perdu sinon' },
};
const JOKERS = ['double', 'fifty', 'steal'];
// Cadeau surprise : on garde l'offre sûre, ou on ouvre la boîte mystère (jamais d'échange de score).
const GIFT_OFFER = 500;
const GIFT_DECIDE_MS = 15000;
const SHORT_TIME = 0.7; // chrono réduit de 30 %
const SHORT_COUNT = 3; // pendant 3 questions
const MYSTERY = [
  { key: 'jackpot', w: 2, icon: '💰', text: 'Jackpot : +1 000 pts !' },
  { key: 'plus300', w: 3, icon: '🪙', text: '+300 pts' },
  { key: 'minus500', w: 2, icon: '💀', text: 'Aïe : −500 pts' },
  { key: 'giveAll', w: 2, icon: '🎅', text: 'Tu offres 100 pts à chaque joueur' },
  { key: 'takeAll', w: 2, icon: '🤑', text: 'Tout le monde te donne 100 pts' },
  { key: 'party', w: 2, icon: '🎉', text: 'Fête ! Tout le monde gagne 200 pts' },
  { key: 'joker', w: 2, icon: '🃏', text: 'Un joker en plus' },
  { key: 'nothing', w: 2, icon: '🫥', text: 'Rien du tout… la boîte était vide' },
  { key: 'robLeader', w: 2, icon: '🦹', text: 'Tu prends 300 pts au premier du classement' },
  { key: 'charity', w: 1, icon: '🤝', text: 'Le dernier du classement gagne 500 pts' },
  { key: 'boost', w: 2, icon: '⚡', text: 'Si ta prochaine réponse est juste, ses points sont triplés !' },
  { key: 'short', w: 1, icon: '⏳', text: 'Chrono réduit de 30 % pendant 3 questions' },
];
const MYSTERY_MEMORY = 6; // un effet ne revient pas avant 6 autres boîtes, même d'une partie à l'autre
const DOUBLE_PENALTY = 300;
const STEAL_POINTS = 200;
const MAX_MULT = 4;
const STREAK_BONUS = { 3: 100, 5: 250 };
const BET_MS = 15000;
const BET_SHARES = [0, 0.1, 0.25, 0.5];
// Défi « Dessine ou mime ».
const CHALLENGE_TIMES = [30, 45, 60, 90];
const CHALLENGE_CHOOSE_MS = 20000;
const CHALLENGE_DONE_MS = 7000;
const CHALLENGE_FINDER = 300;
const CHALLENGE_HOST_STAKE = 300; // mise d'un défi lancé par l'animateur (rien à perdre)
const GOLD_STAKE = 200;

const TEAM_PRESETS = [
  { name: 'Rennes', color: '#e5484d' },
  { name: 'Lutins', color: '#30a46c' },
  { name: 'Flocons', color: '#3e8ef7' },
  { name: 'Étoiles', color: '#f5a524' },
];

const AVATARS = ['🎅', '🤶', '🦌', '⛄', '🎄', '🌟', '🍪', '🎁', '🐧', '🦊', '🐻', '🐱', '🐶', '🦄', '🐸', '🐼', '🦁', '🐯', '🐨', '🐙', '🦉', '🐢', '🚀', '⚽'];

const POINTS_BASE = 500;
const POINTS_SPEED = 500;
const REVEAL_MS = 8000;
const SCORES_MS = 10000;
const INTRO_MS = 5000;
const RULES_MS = 45000; // vidéo des règles au lancement (passable avec « Suivant »)
const MAX_NAME = 16;

function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function uid(n = 10) {
  const c = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += c[crypto.randomInt(c.length)];
  return s;
}

function cleanName(name) {
  return String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_NAME);
}

class Game {
  constructor({ content, timers = { setTimeout, clearTimeout }, now = () => Date.now(), rnd = Math.random } = {}) {
    this.content = content; // { questions, zoom, blindtest, images }
    this.timers = timers;
    this.now = now;
    this.rnd = rnd;
    this.recentBoxes = []; // derniers effets sortis de la boîte mystère
    this.listeners = [];
    this.players = new Map(); // id -> player
    this.mode = 'solo';
    this.teams = TEAM_PRESETS.slice(0, 2).map((t, i) => ({ id: 't' + i, ...t }));
    this.autoAdvance = true;
    this.choiceCounts = { ...CHOICES_BY_LEVEL };
    this.buzzDelays = { ...BUZZ_DELAYS };
    this.difficulty = { enfant: 'mix', ado: 'mix', adulte: 'mix' };
    this.theme = 'soiree'; // ambiance visuelle
    this.background = 'scene'; // 'scene' (décor de l'ambiance), 'none' (uni) ou adresse d'une image
    this.answerTime = 20; // secondes pour répondre à un QCM
    this.challengeTime = 60; // secondes pour faire deviner au défi « Dessine ou mime »
    this.familyPrompts = FAMILY_PROMPTS.slice(); // questions de la manche famille, modifiables par l'animateur
    this.themesOff = new Set(); // thèmes de culture générale écartés par l'animateur
    this.bonusConfig = Object.fromEntries(Object.keys(BONUSES).map((k) => [k, true]));
    this.bonusesOn = true; // interrupteur général : partie avec ou sans bonus
    this.rounds = this.defaultRounds();
    this.roundsChosen = false; // l'animateur a enregistré ses propres manches
    this.used = new Set();
    this.fx = []; // moments spéciaux à animer sur la télé (jokers, pouvoirs de l'animateur…)
    this.fxSeq = this.now(); // croissant même après un redémarrage du serveur (la télé reste ouverte)
    this.resetRun();
  }

  // Bonus en vigueur : tous coupés quand l'animateur joue « sans bonus » (la vidéo des règles reste à part).
  get bonuses() {
    if (this.bonusesOn) return this.bonusConfig;
    return Object.fromEntries(Object.keys(BONUSES).map((k) => [k, k === 'rules' ? this.bonusConfig.rules : false]));
  }

  // ---------- Abonnements ----------
  onChange(fn) { this.listeners.push(fn); }
  changed(event) { for (const fn of this.listeners) fn(event); }

  // Un moment spécial à animer en grand sur la télé. Chaque effet a un numéro croissant :
  // la télé ne joue que ceux qu'elle n'a pas encore vus.
  pushFx(kind, data = {}) {
    const p = data.playerId ? this.players.get(data.playerId) : null;
    const fx = { n: ++this.fxSeq, kind, at: this.now(), ...data };
    if (p) { fx.name = p.name; fx.avatar = p.avatar; }
    delete fx.playerId;
    this.fx.push(fx);
    if (this.fx.length > 8) this.fx.shift();
  }

  // ---------- Configuration ----------
  availability() {
    const c = this.content;
    return {
      culture: c.questions.length > 0,
      zoom: c.zoom.length >= 2,
      images: c.images.length >= 2,
      blindtest: c.blindtest.length >= 2,
      buzzer: c.blindtest.length >= 1 || c.zoom.length >= 1 || c.images.length >= 1,
      bluff: (c.bluff || []).length > 0,
      bombe: c.questions.length > 0,
      famille: true,
      mystere: (c.mystery || []).length > 0,
    };
  }

  themes() {
    const set = new Set(this.content.questions.map((q) => q.theme));
    return [...set].sort((a, b) => a.localeCompare(b, 'fr'));
  }

  defaultRounds() {
    const av = this.availability();
    const r = [{ type: 'culture', count: 8, theme: '' }];
    if (av.zoom) r.push({ type: 'zoom', count: 6, theme: '' });
    if (av.blindtest) r.push({ type: 'blindtest', count: 8, theme: '' });
    if (av.buzzer) r.push({ type: 'buzzer', count: 6, theme: '', source: av.blindtest ? 'blindtest' : 'zoom' });
    if (av.images) r.push({ type: 'images', count: 6, theme: '' });
    r.push({ type: 'culture', count: 8, theme: 'Noël' });
    return r;
  }

  // Le blind test arrive après le démarrage (recherche Deezer) : on complète alors les manches proposées par défaut.
  refreshDefaultRounds() {
    if (this.roundsChosen || this.phase !== 'lobby') return;
    this.rounds = this.defaultRounds();
    this.changed('config');
  }

  setConfig({ mode, teamCount, teamNames, rounds, autoAdvance, choiceCounts, buzzDelays, themesOff, difficulty, answerTime, bonuses, bonusesOn, challengeTime, familyPrompts } = {}) {
    if (this.phase !== 'lobby' && this.phase !== 'final') throw new Error('La configuration se change avant de lancer la partie.');
    if (mode === 'solo' || mode === 'equipes') this.mode = mode;
    if (Number.isInteger(teamCount) && teamCount >= 2 && teamCount <= 4) {
      this.teams = TEAM_PRESETS.slice(0, teamCount).map((t, i) => ({ id: 't' + i, ...t, name: (this.teams[i] && this.teams[i].name) || t.name }));
      for (const p of this.players.values()) if (!this.teams.some((t) => t.id === p.team)) p.team = this.smallestTeam();
    }
    if (Array.isArray(teamNames)) teamNames.forEach((n, i) => { const c = cleanName(n); if (c && this.teams[i]) this.teams[i].name = c; });
    if (typeof autoAdvance === 'boolean') this.autoAdvance = autoAdvance;
    if (choiceCounts && typeof choiceCounts === 'object') {
      for (const lv of LEVELS) {
        const n = parseInt(choiceCounts[lv], 10);
        if (n >= 2 && n <= 8) this.choiceCounts[lv] = n;
      }
    }
    if (difficulty && typeof difficulty === 'object') {
      for (const lv of LEVELS) {
        // Une difficulté, un mode (« mix », « prog ») ou plusieurs difficultés cochées.
        if (Array.isArray(difficulty[lv])) {
          const list = DIFFICULTIES.filter((d) => difficulty[lv].map(Number).includes(d));
          if (list.length) this.difficulty[lv] = list.length === 1 ? list[0] : list;
          continue;
        }
        const v = DIFFICULTY_MODES.find((m) => String(m) === String(difficulty[lv]));
        if (v) this.difficulty[lv] = v;
      }
    }
    if (ANSWER_TIMES.includes(Number(answerTime))) this.answerTime = Number(answerTime);
    if (CHALLENGE_TIMES.includes(Number(challengeTime))) this.challengeTime = Number(challengeTime);
    if (Array.isArray(familyPrompts)) {
      const list = familyPrompts.map((t) => String(t || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80)).filter(Boolean).slice(0, 30);
      this.familyPrompts = list.length ? list : FAMILY_PROMPTS.slice();
    }
    if (bonuses && typeof bonuses === 'object') for (const k of Object.keys(BONUSES)) if (typeof bonuses[k] === 'boolean') this.bonusConfig[k] = bonuses[k];
    if (typeof bonusesOn === 'boolean') this.bonusesOn = bonusesOn;
    if (Array.isArray(themesOff)) {
      const all = this.themes();
      const off = themesOff.filter((t) => all.includes(t));
      if (off.length >= all.length) throw new Error('Garde au moins un thème.');
      this.themesOff = new Set(off);
    }
    if (buzzDelays && typeof buzzDelays === 'object') {
      for (const lv of LEVELS) {
        const n = Number(buzzDelays[lv]);
        if (Number.isFinite(n) && n >= 0 && n <= 15) this.buzzDelays[lv] = n;
      }
    }
    if (Array.isArray(rounds)) {
      const av = this.availability();
      const clean = rounds
        .filter((r) => r && ROUND_TYPES[r.type] && av[r.type])
        .map((r) => {
          const out = { type: r.type, count: Math.max(1, Math.min(30, parseInt(r.count, 10) || 5)), theme: typeof r.theme === 'string' ? r.theme.slice(0, 40) : '' };
          if (r.type === 'buzzer') {
            const ok = Object.keys(BUZZER_SOURCES).filter((k) => this.content[k].length >= 1);
            out.source = ok.includes(r.source) ? r.source : ok[0];
          }
          return out;
        })
        .slice(0, 12);
      if (!clean.length) throw new Error('Il faut au moins une manche.');
      this.rounds = clean;
      this.roundsChosen = true;
    }
    if (this.mode === 'equipes') for (const p of this.players.values()) if (!p.team) p.team = this.smallestTeam();
    this.changed('config');
  }

  smallestTeam() {
    const counts = new Map(this.teams.map((t) => [t.id, 0]));
    for (const p of this.players.values()) if (counts.has(p.team)) counts.set(p.team, counts.get(p.team) + 1);
    let best = this.teams[0].id;
    for (const [id, n] of counts) if (n < counts.get(best)) best = id;
    return best;
  }

  // ---------- Joueurs ----------
  join({ token, name, avatar, level, team }) {
    let p = token && [...this.players.values()].find((x) => x.token === token);
    if (p) {
      p.connected = true;
      this.changed('players');
      return p;
    }
    const n = cleanName(name);
    if (!n) throw new Error('Choisis un prénom.');
    if ([...this.players.values()].some((x) => x.name.toLowerCase() === n.toLowerCase())) throw new Error('Ce prénom est déjà pris : ajoute une initiale.');
    if (this.players.size >= 40) throw new Error('La partie est complète (40 joueurs).');
    p = {
      id: uid(8),
      token: uid(24),
      name: n,
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[this.players.size % AVATARS.length],
      level: LEVELS.includes(level) ? level : 'adulte',
      team: null,
      score: 0,
      connected: true,
      joinedAt: this.now(),
    };
    this.resetPlayerRun(p);
    if (this.mode === 'equipes') p.team = this.teams.some((t) => t.id === team) ? team : this.smallestTeam();
    this.players.set(p.id, p);
    this.changed('players');
    return p;
  }

  disconnect(id) {
    const p = this.players.get(id);
    if (!p) return;
    p.connected = false;
    this.passBombFrom(id);
    this.changed('players');
    this.checkAllAnswered();
    this.checkAllCollected();
  }

  updatePlayer(id, patch = {}) {
    const p = this.players.get(id);
    if (!p) throw new Error('Joueur introuvable.');
    if (patch.name !== undefined) {
      const n = cleanName(patch.name);
      if (!n) throw new Error('Prénom vide.');
      if ([...this.players.values()].some((x) => x.id !== id && x.name.toLowerCase() === n.toLowerCase())) throw new Error('Ce prénom est déjà pris.');
      p.name = n;
    }
    if (patch.avatar !== undefined && AVATARS.includes(patch.avatar)) p.avatar = patch.avatar;
    if (patch.level !== undefined && LEVELS.includes(patch.level)) {
      if (this.phase === 'question') throw new Error('Change le niveau entre deux questions.');
      p.level = patch.level;
    }
    if (patch.team !== undefined && this.teams.some((t) => t.id === patch.team)) p.team = patch.team;
    if (Number.isFinite(patch.scoreDelta) && Math.round(patch.scoreDelta)) {
      p.score = Math.max(0, p.score + Math.round(patch.scoreDelta));
      this.pushFx('score', { playerId: id, delta: Math.round(patch.scoreDelta) });
    }
    this.changed('players');
    return p;
  }

  kick(id) {
    this.players.delete(id);
    const q = this.current;
    if (q) delete q.answers[id];
    this.passBombFrom(id);
    // Il avait la main au buzzer : le chrono repart pour les autres.
    if (q && q.buzz && q.buzz.current === id && this.phase === 'question') this.resumeAfterBuzz();
    const c = this.challenge;
    if (c && c.step !== 'done') {
      if (c.playerId === id) this.stopChallenge();
      else if (c.buzz.current === id) this.resumeChallenge();
    }
    this.changed('players');
    this.checkAllAnswered();
    this.checkAllCollected();
  }

  activePlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  // État de jeu d'un joueur remis à zéro à chaque partie : série, jokers, mise.
  resetPlayerRun(p) {
    p.streak = 0;
    p.jokers = Object.fromEntries(JOKERS.map((j) => [j, 1]));
    p.armedDouble = false;
    p.bet = 0;
    p.gift = null;
    p.shortLeft = 0;
    p.boostNext = false;
  }

  // ---------- Cadeau surprise ----------
  giveGift(playerId) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    if (this.phase === 'lobby' || this.phase === 'final') throw new Error('Pas de partie en cours.');
    if (p.gift) throw new Error(`${p.name} a déjà un cadeau à ouvrir.`);
    if (this.phase === 'question') throw new Error('Offre le cadeau entre deux questions (il masquerait la question du joueur).');
    const gift = { id: uid(6), offer: GIFT_OFFER, until: this.now() + GIFT_DECIDE_MS };
    p.gift = gift;
    // Sans réponse, on garde l'offre sûre (le joueur peut avoir quitté la partie entre-temps).
    this.timers.setTimeout(() => { if (p.gift === gift && this.players.get(playerId) === p) this.giftChoose(playerId, 'keep'); }, GIFT_DECIDE_MS);
    // En enchaînement automatique, on laisse au joueur le temps de choisir avant la question suivante.
    if (['reveal', 'scores', 'intro'].includes(this.phase) && this.phaseEndsAt && !this.paused && this.phaseEndsAt < gift.until + 500) {
      this.clearTimer();
      this.phaseEndsAt = gift.until + 500;
      this.timer = this.timers.setTimeout(() => this.next(), this.phaseEndsAt - this.now());
    }
    this.pushFx('gift', { playerId, offer: GIFT_OFFER });
    this.changed('gift');
  }

  giftChoose(playerId, choice) {
    const p = this.players.get(playerId);
    if (!p || !p.gift) throw new Error('Pas de cadeau à ouvrir.');
    const gift = p.gift;
    p.gift = null;
    if (choice !== 'open') {
      p.score += gift.offer;
      this.pushFx('giftKeep', { playerId, offer: gift.offer });
      this.changed('gift');
      return { kept: gift.offer };
    }
    const pool = MYSTERY.filter((x) => !this.recentBoxes.includes(x.key));
    let r = this.rnd() * pool.reduce((t, x) => t + x.w, 0);
    const m = pool.find((x) => (r -= x.w) < 0) || pool[0];
    this.recentBoxes = [...this.recentBoxes, m.key].slice(-MYSTERY_MEMORY);
    const others = this.activePlayers().filter((x) => x.id !== p.id);
    let detail = '';
    switch (m.key) {
      case 'jackpot': p.score += 1000; break;
      case 'plus300': p.score += 300; break;
      case 'minus500': p.score = Math.max(0, p.score - 500); break;
      case 'giveAll': for (const o of others) { const g = Math.min(100, p.score); p.score -= g; o.score += g; } break;
      case 'takeAll': for (const o of others) { const g = Math.min(100, o.score); o.score -= g; p.score += g; } break;
      case 'party': for (const o of this.activePlayers()) o.score += 200; break;
      case 'joker': {
        const kind = JOKERS.find((j) => this.bonuses[j] && !p.jokers[j]) || JOKERS.find((j) => this.bonuses[j]) || 'fifty';
        p.jokers[kind] = (p.jokers[kind] || 0) + 1;
        detail = { double: '💰 Double mise', fifty: '✂️ 50/50', steal: '🦹 Vol' }[kind];
        break;
      }
      case 'robLeader': {
        const top = this.activePlayers().slice().sort((a, b) => b.score - a.score)[0];
        if (top && top.id !== p.id) { const g = Math.min(300, top.score); top.score -= g; p.score += g; detail = `à ${top.name}`; } else { p.score += 300; detail = 'Tu étais déjà premier : +300 pts'; }
        break;
      }
      case 'charity': {
        const last = this.activePlayers().slice().sort((a, b) => a.score - b.score)[0];
        if (last) { last.score += 500; detail = `${last.name} en profite`; }
        break;
      }
      case 'boost': p.boostNext = true; break;
      case 'short': p.shortLeft = SHORT_COUNT; break;
      default: break;
    }
    this.pushFx('giftOpen', { playerId, outcome: m.key, icon: m.icon, text: m.text, detail });
    this.changed('gift');
    return { outcome: m.key, text: m.text, detail };
  }

  shortTime(playerId) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    p.shortLeft = p.shortLeft ? 0 : SHORT_COUNT;
    if (p.shortLeft) this.pushFx('short', { playerId });
    this.changed('players');
    return p.shortLeft ? 'on' : 'off';
  }

  // Durée de réponse d'un joueur sur une question (réduite s'il a le chrono raccourci).
  myDuration(q, playerId) {
    return q.short && q.short.has(playerId) ? Math.round(q.duration * SHORT_TIME) : q.duration;
  }

  // ---------- Manche Bluff ----------
  static norm(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  bluffWrite(playerId, text) {
    const q = this.current;
    const p = this.players.get(playerId);
    if (!p || !q || q.type !== 'bluff' || this.phase !== 'question' || q.step !== 'write' || this.paused) throw new Error('Ce n’est pas le moment d’écrire.');
    if (q.frozen.has(playerId)) throw new Error('Tu es gelé pour cette question.');
    const t = String(text || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
    if (!t) throw new Error('Écris une réponse.');
    if (Game.norm(t) === Game.norm(q.truth)) throw new Error('C’est la vraie réponse ! Invente une fausse réponse.');
    q.fakes[playerId] = t;
    this.changed('answer');
    this.checkAllAnswered();
  }

  // Les fausses réponses (identiques regroupées) et la vraie, mélangées.
  bluffStartVote() {
    const q = this.current;
    const groups = new Map();
    for (const [id, t] of Object.entries(q.fakes)) {
      const k = Game.norm(t);
      if (!groups.has(k)) groups.set(k, { text: t, authors: [] });
      groups.get(k).authors.push(id);
    }
    const opts = [...groups.values()].map((g) => ({ text: g.text, authors: g.authors, truth: false }));
    // Avec peu d'inventions, on ajoute des leurres du jeu pour que le vote reste intéressant.
    // D'abord les fausses réponses prévues pour cette question (crédibles), sinon des réponses d'autres questions.
    const decoys = [...shuffle((this.content.bluff || []).filter((b) => b.answer !== q.truth).map((b) => b.answer), this.rnd), ...shuffle((q.gameFakes || []).filter((f) => Game.norm(f) !== Game.norm(q.truth)), this.rnd)];
    while (opts.length < 3 && decoys.length) {
      const d = decoys.pop();
      if (!opts.some((o) => Game.norm(o.text) === Game.norm(d))) opts.push({ text: d, authors: [], truth: false });
    }
    opts.push({ text: q.truth, authors: [], truth: true });
    q.options = shuffle(opts, this.rnd);
    q.step = 'vote';
    for (const v of Object.values(q.variants)) { v.choices = q.options.map((o) => o.text); v.correct = q.options.findIndex((o) => o.truth); }
    this.setPhase('question', BLUFF_VOTE_MS);
    q.startedAt = this.now();
    q.duration = BLUFF_VOTE_MS;
  }

  // Fermeture forcée pendant l'écriture : on prépare quand même les propositions pour la révélation.
  bluffStartVoteSilently(q) {
    const saved = [this.phase, this.phaseEndsAt, this.timer];
    this.bluffStartVote();
    this.clearTimer();
    [this.phase, this.phaseEndsAt] = saved;
  }

  bluffCanVote(playerId) {
    const q = this.current;
    return !!q && q.options.some((o) => !o.authors.includes(playerId));
  }

  bluffVote(playerId, choice) {
    const q = this.current;
    if (q.step !== 'vote') return { ok: false, reason: 'closed' };
    if (q.votes[playerId] !== undefined) return { ok: false, reason: 'already' };
    if (q.frozen.has(playerId)) return { ok: false, reason: 'frozen' };
    const o = q.options[choice];
    if (!Number.isInteger(choice) || !o) return { ok: false, reason: 'invalid' };
    if (o.authors.includes(playerId)) return { ok: false, reason: 'own' };
    q.votes[playerId] = choice;
    this.changed('answer');
    this.checkAllAnswered();
    return { ok: true };
  }

  // Points du bluff : trouver la vérité, et piéger les autres avec son invention.
  bluffScore(q) {
    const mult = (id) => this.multiplier(q, id);
    const fooled = {};
    for (const [id, choice] of Object.entries(q.votes)) {
      const o = q.options[choice];
      const p = this.players.get(id);
      if (!p || !o) continue;
      if (o.truth) {
        const pts = Math.round(BLUFF_TRUTH * mult(id));
        q.answers[id] = { choice, correct: true, points: pts, base: BLUFF_TRUTH, ms: 0, level: p.level };
        p.score += pts;
      } else {
        q.answers[id] = { choice, correct: false, points: 0, base: 0, ms: 0, level: p.level };
        for (const a of o.authors) fooled[a] = (fooled[a] || []).concat(id);
      }
    }
    for (const [authorId, victims] of Object.entries(fooled)) {
      const p = this.players.get(authorId);
      if (!p) continue;
      const pts = BLUFF_FOOL * victims.length;
      p.score += pts;
      const a = q.answers[authorId] || (q.answers[authorId] = { choice: null, correct: false, points: 0, base: 0, ms: 0, level: p.level });
      a.points += pts;
      a.fooled = victims.length;
      // Piéger quelqu'un compte comme une bonne réponse pour la série.
      a.correct = a.correct || victims.length > 0;
    }
    q.fooled = fooled;
  }

  // ---------- Manche La bombe ----------
  bombQuestion(holder) {
    const level = holder.level;
    let x = null;
    for (const d of this.difficultyOrder(level)) {
      x = this.pickFresh(this.content.questions, (y) => this.levelFits(y, level, d) && y.difficulty === d && !this.themesOff.has(y.theme));
      if (x) break;
    }
    if (!x) x = this.pick(this.content.questions, (y) => y.level === level) || this.pick(this.content.questions, () => true);
    if (!x) return null;
    // Toujours 4 propositions : la bombe va vite.
    const wrong = shuffle(x.choices.map((_, i) => i).filter((i) => i !== x.answer), this.rnd).slice(0, Math.min(3, this.choiceCounts[level] - 1));
    const order = shuffle([x.answer, ...wrong], this.rnd);
    return { id: uid(6), qid: x.id, text: x.q, theme: x.theme, choices: order.map((i) => x.choices[i]), correct: order.indexOf(x.answer) };
  }

  // Le porteur part, se déconnecte ou est gelé : la bombe saute chez un autre joueur présent.
  passBombFrom(playerId) {
    const q = this.current;
    if (!q || q.type !== 'bombe' || this.phase !== 'question' || q.holder !== playerId) return;
    const pool = this.activePlayers().filter((x) => x.id !== playerId && !q.frozen.has(x.id));
    if (!pool.length) return;
    const next = pool[Math.floor(this.rnd() * pool.length)];
    q.holder = next.id;
    q.sub = this.bombQuestion(next);
  }

  bombAnswer(playerId, choice) {
    const q = this.current;
    if (q.holder !== playerId) return { ok: false, reason: 'invalid' };
    if (q.frozen.has(playerId)) return { ok: false, reason: 'frozen' };
    const sub = q.sub;
    if (!sub || !Number.isInteger(choice) || choice < 0 || choice >= sub.choices.length) return { ok: false, reason: 'invalid' };
    const p = this.players.get(playerId);
    if (choice === sub.correct) {
      p.score += BOMB_PASS;
      const others = this.activePlayers().filter((x) => x.id !== playerId && !q.frozen.has(x.id));
      const pool = others.length > 1 ? others.filter((x) => x.id !== (q.passes.length ? q.passes[q.passes.length - 1].from : null)) : others;
      const next = pool[Math.floor(this.rnd() * pool.length)] || p;
      q.passes.push({ from: playerId, to: next.id });
      q.answers[playerId] = { choice: null, correct: true, points: ((q.answers[playerId] && q.answers[playerId].points) || 0) + BOMB_PASS, ms: 0, level: p.level };
      q.holder = next.id;
      q.sub = this.bombQuestion(next);
      this.changed('bomb');
      return { ok: true, correct: true };
    }
    // Mauvaise réponse : on garde la bombe, avec une nouvelle question.
    q.misses = (q.misses || 0) + 1;
    q.sub = this.bombQuestion(p);
    this.changed('bomb');
    return { ok: true, correct: false };
  }

  bombExplode() {
    const q = this.current;
    const p = this.players.get(q.holder);
    if (p) {
      const loss = Math.min(p.score, BOMB_BOOM);
      p.score -= loss;
      q.exploded = { id: p.id, name: p.name, avatar: p.avatar, loss };
      const a = q.answers[p.id] || (q.answers[p.id] = { choice: null, correct: false, points: 0, ms: 0, level: p.level });
      a.correct = false;
      a.points -= loss;
    }
    return this.closeQuestion();
  }

  // ---------- Manche famille ----------
  familyCollect() {
    const prompts = shuffle(this.familyPrompts, this.rnd);
    const active = this.activePlayers();
    this.family = { prompts: {}, answers: [] };
    active.forEach((p, i) => { this.family.prompts[p.id] = prompts[i % prompts.length]; });
    this.current = null;
    this.setPhase('collect', FAMILY_COLLECT_MS);
  }

  familyAnswer(playerId, text) {
    const p = this.players.get(playerId);
    const fam = this.family;
    if (!p || !fam || this.phase !== 'collect') throw new Error('Ce n’est pas le moment.');
    const t = String(text || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
    if (!t) throw new Error('Écris ta réponse.');
    if (!fam.prompts[playerId]) fam.prompts[playerId] = this.familyPrompts[Math.floor(this.rnd() * this.familyPrompts.length)];
    fam.answers = fam.answers.filter((a) => a.playerId !== playerId);
    fam.answers.push({ playerId, name: p.name, prompt: fam.prompts[playerId], text: t, used: false });
    this.changed('collect');
    this.checkAllCollected();
  }

  // Tous les joueurs présents ont répondu en secret : on passe aux questions.
  checkAllCollected() {
    const fam = this.family;
    if (this.phase !== 'collect' || !fam || this.paused) return;
    const active = this.activePlayers();
    if (active.length && active.every((x) => fam.answers.some((a) => a.playerId === x.id))) {
      this.clearTimer();
      this.phaseEndsAt = this.now() + 1200;
      this.timer = this.timers.setTimeout(() => this.next(), 1200);
      this.changed('phase');
    }
  }

  // ---------- Pouvoirs de l'animateur ----------
  // Donner ou retirer des points à tout le monde d'un coup.
  scoreAll(delta) {
    const d = Math.round(Number(delta));
    if (!Number.isFinite(d) || !d) throw new Error('Montant invalide.');
    for (const p of this.players.values()) p.score = Math.max(0, p.score + d);
    this.pushFx('scoreAll', { delta: d });
    this.changed('players');
  }

  // « Celle-ci vaut double ! » : sur la question en cours (points recalculés) ou sur la prochaine.
  declareGold() {
    if (this.phase === 'lobby' || this.phase === 'final') throw new Error('Pas de partie en cours.');
    const q = this.current;
    if (q && this.phase === 'question' && !q.gold) {
      q.gold = true;
      for (const [id, a] of Object.entries(q.answers)) {
        if (!a.base) continue;
        const p = this.players.get(id);
        const pts = Math.round(a.base * this.multiplier(q, id));
        if (p) p.score += pts - a.points;
        a.points = pts;
      }
      this.pushFx('gold', { when: 'now' });
      this.changed('gold');
      return 'now';
    }
    this.forceGold = !this.forceGold;
    if (this.forceGold) this.pushFx('gold', { when: 'next' });
    this.changed('gold');
    return this.forceGold ? 'next' : 'off';
  }

  giveJoker(playerId, kind) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    if (!JOKERS.includes(kind)) throw new Error('Joker inconnu.');
    p.jokers[kind] = (p.jokers[kind] || 0) + 1;
    this.pushFx('giveJoker', { playerId, joker: kind });
    this.changed('joker');
  }

  // Gèle un joueur pour la question en cours (s'il n'a pas répondu) ou la prochaine.
  freeze(playerId) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    const q = this.current;
    if (q && this.phase === 'question' && !q.answers[playerId]) {
      if (q.frozen.has(playerId)) q.frozen.delete(playerId); else { q.frozen.add(playerId); this.passBombFrom(playerId); this.pushFx('freeze', { playerId, when: 'now' }); }
      this.changed('players');
      this.checkAllAnswered();
      return q.frozen.has(playerId) ? 'now' : 'off';
    }
    if (this.freezeNext.has(playerId)) this.freezeNext.delete(playerId); else { this.freezeNext.add(playerId); this.pushFx('freeze', { playerId, when: 'next' }); }
    this.changed('players');
    return this.freezeNext.has(playerId) ? 'next' : 'off';
  }

  // Question contestée : on remet les scores et les séries d'avant, et on rend les jokers joués dessus.
  cancelQuestion() {
    const q = this.current;
    if (!q || !['question', 'reveal'].includes(this.phase)) throw new Error('Aucune question à annuler.');
    if (q.cancelled) throw new Error('Question déjà annulée.');
    q.cancelled = true;
    for (const p of this.players.values()) {
      if (q.scoresBefore[p.id] !== undefined) p.score = q.scoresBefore[p.id];
      if (q.streaksBefore[p.id] !== undefined) p.streak = q.streaksBefore[p.id];
      if (q.doubles.has(p.id)) p.jokers.double++;
      if (q.fifty[p.id]) p.jokers.fifty++;
      if (q.steals.has(p.id)) p.jokers.steal++;
      p.challengeStake = 0; // le bonus à miser venait de cette question
    }
    this.pendingChallenge = null;
    q.answers = {};
    q.extras = {};
    q.events = [];
    if (q.buzz) q.buzz.current = null;
    if (!q.closed) { q.closed = true; this.history.push({ round: this.roundIndex, index: this.questionIndex, type: q.type }); }
    this.paused = false;
    this.pushFx('cancel');
    this.setPhase('reveal', 4000);
  }

  // Manche Buzzer éclair glissée juste après la manche en cours.
  surpriseBuzzer(count = 3) {
    if (this.phase === 'lobby' || this.phase === 'final') throw new Error('Pas de partie en cours.');
    const ok = Object.keys(BUZZER_SOURCES).filter((k) => this.content[k].length >= 1);
    if (!ok.length) throw new Error('Pas de contenu pour un buzzer.');
    if (this.rounds.length >= 16) throw new Error('Trop de manches.');
    this.rounds.splice(this.roundIndex + 1, 0, { type: 'buzzer', count: Math.max(1, Math.min(10, count)), theme: '', source: ok.includes('blindtest') ? 'blindtest' : ok[0], surprise: true });
    this.pushFx('surprise');
    this.changed('config');
  }

  // Message affiché en grand sur la télé (« Pause dessert ! 🍰 »), jusqu'à ce que l'animateur le retire.
  setTvMessage(text) {
    const t = String(text || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 120);
    this.tvMessage = t ? { text: t, at: this.now() } : null;
    this.changed('message');
  }

  // ---------- Défi « Dessine ou mime » ----------
  // Le joueur accepte de miser son bonus : le défi se lance à la fin de l'écran en cours.
  acceptChallenge(playerId) {
    const p = this.players.get(playerId);
    if (!p || !p.challengeStake) throw new Error('Pas de défi à tenter.');
    if (!['reveal', 'scores'].includes(this.phase) || this.challenge) throw new Error('Trop tard pour ce défi.');
    if (this.pendingChallenge && this.pendingChallenge.playerId !== playerId) throw new Error('Un autre joueur tente déjà un défi.');
    this.pendingChallenge = { playerId, stake: p.challengeStake, fromBonus: true };
    this.changed('challenge');
    // En mode manuel, rien ne presse ; en automatique, on enchaîne vite.
    if (this.autoAdvance && !this.paused) {
      this.clearTimer();
      this.phaseEndsAt = this.now() + 2500;
      this.timer = this.timers.setTimeout(() => this.next(), 2500);
    }
  }

  // L'animateur lance un défi pour le joueur de son choix, entre deux questions.
  hostChallenge(playerId) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    if (!['intro', 'reveal', 'scores'].includes(this.phase) || this.challenge) throw new Error('Lance le défi entre deux questions.');
    this.launchChallenge({ playerId, stake: CHALLENGE_HOST_STAKE, fromBonus: false });
  }

  pickWord(level) {
    const list = (this.content.defis || []).filter((w) => w.level === level);
    const w = this.pick(list, () => true) || this.pick(this.content.defis || [], () => true);
    return w || { id: 'x', word: 'Un bonhomme de neige', cat: 'Objet' };
  }

  launchChallenge({ playerId, stake, fromBonus }) {
    const p = this.players.get(playerId);
    this.pendingChallenge = null;
    if (!p) return this.next();
    p.challengeStake = 0;
    const w = this.pickWord(p.level);
    this.challengeReturn = this.phase;
    this.pushFx('challenge', { playerId, stake, fromBonus });
    this.challenge = { id: uid(6), playerId, stake, fromBonus, word: w.word, category: w.cat || '', mode: null, step: 'choose', buzz: { current: null, excluded: [] }, result: null };
    this.setPhase('challenge', CHALLENGE_CHOOSE_MS);
    return undefined;
  }

  chooseChallengeMode(playerId, mode) {
    const c = this.challenge;
    if (!c || this.phase !== 'challenge' || c.step !== 'choose' || c.playerId !== playerId) throw new Error('Pas de défi en attente.');
    if (!['draw', 'mime'].includes(mode)) throw new Error('Choisis dessin ou mime.');
    c.mode = mode;
    c.step = 'play';
    this.setPhase('challenge', this.challengeTime * 1000);
    c.startedAt = this.now();
    c.duration = this.challengeTime * 1000;
  }

  challengeBuzz(playerId) {
    const c = this.challenge;
    if (!c || this.phase !== 'challenge' || c.step !== 'play' || this.paused) return { ok: false, reason: 'closed' };
    if (playerId === c.playerId) return { ok: false, reason: 'invalid' };
    if (!this.players.get(playerId)) return { ok: false, reason: 'invalid' };
    if (c.buzz.current) return { ok: false, reason: 'taken' };
    if (c.buzz.excluded.includes(playerId)) return { ok: false, reason: 'excluded' };
    c.buzz.current = playerId;
    c.buzz.frozenRemaining = this.phaseEndsAt ? Math.max(0, this.phaseEndsAt - this.now()) : 0;
    this.clearTimer();
    this.phaseEndsAt = null;
    this.changed('buzz');
    return { ok: true };
  }

  judgeChallenge(ok) {
    const c = this.challenge;
    if (!c || c.step !== 'play' || !c.buzz.current) throw new Error('Personne n’a buzzé.');
    const id = c.buzz.current;
    c.buzz.current = null;
    if (ok) return this.finishChallenge(true, id);
    c.buzz.excluded.push(id);
    this.resumeChallenge();
    return undefined;
  }

  // Plus personne ne propose de réponse : le chrono du défi repart où il s'était arrêté.
  resumeChallenge() {
    const c = this.challenge;
    c.buzz.current = null;
    const rem = c.buzz.frozenRemaining || 0;
    this.clearTimer();
    this.paused = false;
    this.phaseEndsAt = this.now() + rem;
    this.timer = this.timers.setTimeout(() => this.next(), rem);
    this.changed('buzz');
  }

  // Fin du défi : trouvé (le joueur double sa mise, celui qui a trouvé gagne aussi) ou raté.
  finishChallenge(found, finderId = null) {
    const c = this.challenge;
    if (!c || c.step === 'done') return;
    const drawer = this.players.get(c.playerId);
    const finder = finderId && this.players.get(finderId);
    let drawerPts = 0;
    if (found) drawerPts = c.stake;
    else if (c.fromBonus && drawer) drawerPts = -Math.min(drawer.score, c.stake);
    if (drawer) drawer.score += drawerPts;
    if (finder) finder.score += CHALLENGE_FINDER;
    c.step = 'done';
    c.buzz.current = null;
    c.result = { found, drawerPts, finder: finder ? { id: finder.id, name: finder.name, avatar: finder.avatar, points: CHALLENGE_FINDER } : null };
    this.paused = false;
    this.setPhase('challenge', CHALLENGE_DONE_MS);
  }

  stopChallenge() {
    const c = this.challenge;
    if (!c) throw new Error('Aucun défi en cours.');
    if (c.step !== 'done') {
      c.step = 'done';
      c.result = { found: false, drawerPts: 0, finder: null, stopped: true };
      this.paused = false;
      this.setPhase('challenge', 3000);
      return;
    }
    this.challengeNext();
  }

  challengeNext() {
    const c = this.challenge;
    if (!c) return undefined;
    if (c.step === 'choose') return this.chooseChallengeMode(c.playerId, 'draw');
    if (c.step === 'play') return this.finishChallenge(false);
    // Défi terminé : on reprend la partie là où elle en était.
    this.challenge = null;
    this.phase = this.challengeReturn || 'scores';
    return this.next();
  }

  challengeView(viewer) {
    const c = this.challenge;
    if (!c) return null;
    const p = this.players.get(c.playerId);
    const cur = c.buzz.current && this.players.get(c.buzz.current);
    const sees = viewer === 'admin' || viewer === c.playerId || c.step === 'done';
    return {
      id: c.id,
      playerId: c.playerId,
      name: p ? p.name : '?',
      avatar: p ? p.avatar : '❓',
      level: p ? p.level : 'adulte',
      step: c.step,
      mode: c.mode,
      stake: c.stake,
      fromBonus: c.fromBonus,
      category: c.category,
      word: sees ? c.word : null,
      mine: viewer === c.playerId,
      buzz: { current: cur ? { id: cur.id, name: cur.name, avatar: cur.avatar } : null, excluded: c.buzz.excluded.slice(), excludedMe: c.buzz.excluded.includes(viewer), mineBuzz: c.buzz.current === viewer },
      result: c.result,
      duration: c.duration || null,
    };
  }

  // ---------- Jokers ----------
  // Double mise : s'arme hors question, et s'applique à la prochaine question à choix.
  armDouble(playerId) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    if (!this.bonuses.double) throw new Error('La double mise n’est pas activée.');
    if (this.phase === 'question' || this.phase === 'final') throw new Error('La double mise s’active avant de voir la question.');
    if (p.armedDouble) { p.armedDouble = false; p.jokers.double++; this.changed('joker'); return; }
    if (!p.jokers.double) throw new Error('Tu as déjà utilisé ta double mise.');
    p.jokers.double--;
    p.armedDouble = true;
    this.pushFx('double', { playerId });
    this.changed('joker');
  }

  useJoker(playerId, kind) {
    const p = this.players.get(playerId);
    const q = this.current;
    if (!p) throw new Error('Joueur introuvable.');
    if (kind === 'double') return this.armDouble(playerId);
    if (!['fifty', 'steal'].includes(kind) || !this.bonuses[kind]) throw new Error('Ce joker n’est pas activé.');
    if (!q || this.phase !== 'question' || this.paused) throw new Error('Attends la prochaine question.');
    if (!p.jokers[kind]) throw new Error('Tu as déjà utilisé ce joker.');
    if (q.answers[playerId]) throw new Error('Tu as déjà répondu.');
    if (kind === 'fifty') {
      if (['buzzer', 'bombe', 'bluff'].includes(q.type)) throw new Error('Pas de 50/50 dans cette manche.');
      if (q.fifty[playerId]) throw new Error('Déjà utilisé sur cette question.');
      const v = q.variants[p.level] || q.variants[Object.keys(q.variants)[0]];
      const wrong = shuffle(v.choices.map((_, i) => i).filter((i) => i !== v.correct), this.rnd);
      const n = Math.min(Math.ceil(wrong.length / 2), wrong.length - 1);
      if (n < 1) throw new Error('Il n’y a pas assez de propositions.');
      q.fifty[playerId] = wrong.slice(0, n).sort((a, b) => a - b);
    } else {
      if (q.steals.has(playerId)) throw new Error('Déjà utilisé sur cette question.');
      if (q.buzz && q.buzz.excluded.includes(playerId)) throw new Error('Trop tard pour cette question.');
      q.steals.add(playerId);
    }
    p.jokers[kind]--;
    this.pushFx(kind, { playerId });
    this.changed('joker');
    return undefined;
  }

  placeBet(playerId, share) {
    const p = this.players.get(playerId);
    if (!p) throw new Error('Joueur introuvable.');
    if (this.phase !== 'bet' || this.paused) throw new Error('Les paris sont fermés.');
    const sh = Number(share);
    if (!BET_SHARES.includes(sh)) throw new Error('Mise impossible.');
    p.bet = Math.round(p.score * sh);
    p.betShare = sh;
    this.changed('bet');
  }

  // La prochaine question est-elle la toute dernière de la partie ?
  nextIsLastQuestion() {
    const round = this.rounds[this.roundIndex];
    return round && this.roundIndex === this.rounds.length - 1 && this.questionIndex + 2 >= round.count;
  }

  isFinaleRound() {
    return this.bonuses.finale && this.rounds.length > 1 && this.roundIndex === this.rounds.length - 1;
  }

  // À mi-partie, les 3 derniers reçoivent un joker de plus pour revenir dans la course.
  remontada() {
    if (!this.bonuses.remontada || this.remontadaDone || this.rounds.length < 2) return;
    if (this.roundIndex !== Math.floor(this.rounds.length / 2)) return;
    const active = this.activePlayers();
    if (active.length < 4) return;
    this.remontadaDone = true;
    const last = active.slice().sort((a, b) => a.score - b.score || b.joinedAt - a.joinedAt).slice(0, 3);
    const given = [];
    for (const p of last) {
      const kind = JOKERS.find((j) => this.bonuses[j] && !p.jokers[j]) || JOKERS.find((j) => this.bonuses[j]);
      if (!kind) return;
      p.jokers[kind]++;
      given.push({ id: p.id, name: p.name, avatar: p.avatar, joker: kind });
    }
    this.announce = { type: 'remontada', players: given };
  }

  // Effets appliqués à la fermeture d'une question : double mise ratée, vol, séries, pari final.
  settle(q) {
    const extras = {};
    const events = [];
    const add = (id, icon, label, pts) => { (extras[id] = extras[id] || []).push({ icon, label, pts }); };
    const players = [...this.players.values()];
    for (const p of players) {
      const a = q.answers[p.id];
      const correct = !!(a && a.correct);
      const st = this.stats[p.id] || (this.stats[p.id] = { run: 0, best: 0, correct: 0, answered: 0, ms: 0, timed: 0, fooled: 0, buzz: 0 });
      if (a && q.author !== p.id) {
        st.answered++;
        if (correct) {
          st.correct++; st.run++; st.best = Math.max(st.best, st.run);
          if (q.type === 'buzzer') st.buzz++;
          else if (a.ms > 0) { st.ms += a.ms; st.timed++; }
        } else st.run = 0;
      }
      if (a && a.fooled) st.fooled += a.fooled;
      if (q.doubles.has(p.id) && !correct) {
        const loss = Math.min(p.score, DOUBLE_PENALTY);
        p.score -= loss;
        add(p.id, '💰', 'Double mise perdue', -loss);
      }
      if (this.bonuses.streak) {
        const took = q.frozen.has(p.id) || q.author === p.id ? false : q.type === 'buzzer' || q.type === 'bombe' ? !!a : p.connected || !!a;
        if (correct) p.streak++;
        else if (took) p.streak = 0;
        const bonus = correct ? STREAK_BONUS[p.streak] || (p.streak > 5 && p.streak % 5 === 0 ? STREAK_BONUS[5] : 0) : 0;
        if (bonus) {
          if (this.bonuses.challenge) p.challengeStake = Math.max(p.challengeStake || 0, bonus);
          p.score += bonus;
          add(p.id, '🔥', `Série de ${p.streak}`, bonus);
          events.push({ type: 'fire', id: p.id, name: p.name, avatar: p.avatar, streak: p.streak, points: bonus });
        }
      }
    }
    // Une bonne réponse à une question en or ouvre aussi le droit à un défi.
    if (q.gold && this.bonuses.challenge) for (const [id, a] of Object.entries(q.answers)) { const p = this.players.get(id); if (p && a.correct) p.challengeStake = Math.max(p.challengeStake || 0, GOLD_STAKE); }
    // Les vols se règlent dans l'ordre des réponses, sur le classement du moment.
    for (const id of q.steals) {
      const p = this.players.get(id);
      const a = q.answers[id];
      if (!p || !a || !a.correct) { if (p) add(id, '🦹', 'Vol raté', 0); continue; }
      // « Juste devant » : d'après le classement au début de la question.
      const before = (x) => (q.scoresBefore[x.id] !== undefined ? q.scoresBefore[x.id] : x.score);
      const ahead = players.filter((x) => x.id !== id && before(x) > before(p) && x.score > 0).sort((x, y) => before(x) - before(y))[0];
      if (!ahead) { add(id, '🦹', 'Personne devant toi', 0); continue; }
      const take = Math.min(STEAL_POINTS, ahead.score);
      ahead.score -= take;
      p.score += take;
      add(id, '🦹', `Volé à ${ahead.name}`, take);
      add(ahead.id, '🦹', `Volé par ${p.name}`, -take);
      events.push({ type: 'steal', id, name: p.name, avatar: p.avatar, victim: ahead.name, victimAvatar: ahead.avatar, points: take });
    }
    if (q.bet) {
      for (const p of players) {
        if (!p.bet) continue;
        const a = q.answers[p.id];
        const delta = a && a.correct ? p.bet : -Math.min(p.score, p.bet);
        p.score += delta;
        add(p.id, '🎲', delta > 0 ? 'Pari gagné' : 'Pari perdu', delta);
        events.push({ type: 'bet', id: p.id, name: p.name, avatar: p.avatar, points: delta });
        p.bet = 0;
      }
    }
    q.extras = extras;
    q.events = events;
  }

  // Multiplicateur commun d'une question (or, finale) pour un joueur (double mise).
  multiplier(q, playerId) {
    // Les effets se cumulent, mais sans dépasser ×4 pour ne pas tout jouer sur une question.
    return Math.min(MAX_MULT, (q.gold ? 2 : 1) * (q.finale ? 3 : 1) * (q.doubles.has(playerId) ? 2 : 1) * (q.boosts && q.boosts.has(playerId) ? 3 : 1));
  }

  // ---------- Déroulement ----------
  resetRun() {
    this.clearTimer();
    this.rounds = this.rounds.filter((r) => !r.surprise); // les buzzers surprise ne valent que pour leur partie
    this.phase = 'lobby'; // lobby | intro | question | reveal | scores | final
    this.roundIndex = -1;
    this.questionIndex = -1;
    this.current = null;
    this.paused = false;
    this.pausedRemaining = null;
    this.phaseEndsAt = null;
    this.history = [];
    this.announce = null;
    this.goldIdx = new Set();
    this.remontadaDone = false;
    this.forceGold = false;
    this.freezeNext = new Set();
    this.tvMessage = null;
    this.challenge = null;
    this.pendingChallenge = null;
    this.stats = {}; // par joueur : séries, rapidité, précision… pour le palmarès de fin
    this.awards = [];
  }

  start() {
    if (this.phase !== 'lobby') throw new Error('La partie est déjà lancée.');
    if (this.activePlayers().length === 0) throw new Error('Aucun joueur connecté.');
    for (const p of this.players.values()) { p.score = 0; this.resetPlayerRun(p); }
    this.remontadaDone = false;
    this.roundIndex = -1;
    if (this.bonuses.rules) return this.setPhase('rules', RULES_MS);
    return this.nextRound();
  }

  backToLobby() {
    this.resetRun();
    for (const p of this.players.values()) { p.score = 0; this.resetPlayerRun(p); }
    this.changed('phase');
  }

  nextRound() {
    this.roundIndex++;
    if (this.roundIndex >= this.rounds.length) return this.finish();
    this.questionIndex = -1;
    this.current = null;
    this.announce = null;
    // Questions en or : 1 par manche, 2 à partir de 8 questions (jamais au buzzer, déjà très disputé).
    const round = this.rounds[this.roundIndex];
    this.goldIdx = new Set();
    if (this.bonuses.gold && !['buzzer', 'bombe'].includes(round.type)) {
      const n = round.count >= 8 ? 2 : 1;
      const idx = shuffle(Array.from({ length: round.count }, (_, i) => i), this.rnd).slice(0, n);
      idx.forEach((i) => this.goldIdx.add(i));
    }
    this.giftDone = false;
    this.giftAt = Math.floor(this.rnd() * Math.max(1, round.count - 1));
    this.family = null; // réponses de la manche famille, collectées au début de la manche
    this.remontada();
    this.setPhase('intro', INTRO_MS + (this.announce || this.isFinaleRound() ? 2500 : 0));
  }

  // Palmarès de fin de soirée : un prix par exploit, seulement s'il a un vrai gagnant.
  computeAwards() {
    const rows = [...this.players.values()].map((p) => ({ p, st: this.stats[p.id] })).filter((r) => r.st);
    const out = [];
    const prize = (icon, title, list, value, label) => {
      const best = list.slice().sort((a, b) => value(b) - value(a) || b.p.score - a.p.score)[0];
      if (best) out.push({ icon, title, name: best.p.name, avatar: best.p.avatar, detail: label(best) });
    };
    prize('🔥', 'Plus longue série', rows.filter((r) => r.st.best >= 3), (r) => r.st.best, (r) => `${r.st.best} bonnes réponses d’affilée`);
    prize('⚡', 'Le plus rapide', rows.filter((r) => r.st.timed >= 3), (r) => -r.st.ms / r.st.timed, (r) => `${(r.st.ms / r.st.timed / 1000).toFixed(1).replace('.', ',')} s en moyenne`);
    prize('🎯', 'Le plus précis', rows.filter((r) => r.st.answered >= 5), (r) => r.st.correct / r.st.answered, (r) => `${Math.round((100 * r.st.correct) / r.st.answered)} % de bonnes réponses`);
    prize('🎭', 'Roi du bluff', rows.filter((r) => r.st.fooled >= 1), (r) => r.st.fooled, (r) => `${r.st.fooled} joueur${r.st.fooled > 1 ? 's' : ''} piégé${r.st.fooled > 1 ? 's' : ''}`);
    prize('🔔', 'As du buzzer', rows.filter((r) => r.st.buzz >= 2), (r) => r.st.buzz, (r) => `${r.st.buzz} buzz gagnants`);
    return out;
  }

  finish() {
    this.closeExtras();
    this.awards = this.computeAwards();
    this.current = null;
    this.setPhase('final', null);
  }

  // Fin de manche ou de partie : un cadeau pas encore ouvert est gardé, un défi en cours s'arrête.
  closeExtras() {
    for (const p of this.players.values()) { if (p.gift) this.giftChoose(p.id, 'keep'); p.challengeStake = 0; }
    this.challenge = null;
    this.pendingChallenge = null;
  }

  // Avance d'une étape (bouton « Suivant » de l'animateur ou fin de minuterie).
  next() {
    if (this.paused) return;
    switch (this.phase) {
      case 'rules': return this.nextRound();
      case 'intro': return this.nextQuestion();
      case 'bet': return this.nextQuestion();
      case 'collect': return this.nextQuestion();
      case 'question':
        if (this.current && this.current.buzz && this.current.buzz.current) return undefined; // on attend le verdict
        if (this.current && this.current.type === 'bluff' && this.current.step === 'write') return this.bluffStartVote();
        if (this.current && this.current.type === 'bombe') return this.bombExplode();
        return this.closeQuestion();
      case 'challenge': return this.challengeNext();
      case 'reveal': {
        if (this.pendingChallenge) return this.launchChallenge(this.pendingChallenge);
        const round = this.rounds[this.roundIndex];
        const famDone = round.type === 'famille' && this.family && !this.family.answers.some((a) => !a.used);
        const last = this.questionIndex + 1 >= round.count || !this.current || this.current.lastAvailable || famDone;
        if (last) return this.setPhase('scores', SCORES_MS);
        return this.nextQuestion();
      }
      case 'scores':
        if (this.pendingChallenge) return this.launchChallenge(this.pendingChallenge);
        return this.nextRound();
      default: return undefined;
    }
  }

  skipRound() {
    if (this.phase === 'lobby' || this.phase === 'final') return;
    this.paused = false;
    if (this.phase === 'rules') { this.next(); return; } // aucune manche commencée : on passe juste la vidéo
    this.clearTimer();
    this.closeExtras();
    this.setPhase('scores', SCORES_MS);
  }

  endGame() {
    if (this.phase === 'lobby') return;
    this.paused = false;
    this.finish();
  }

  nextQuestion() {
    // Un cadeau pas encore ouvert ne doit pas masquer la question : on garde l'offre sûre.
    for (const p of this.players.values()) if (p.gift) this.giftChoose(p.id, 'keep');
    const round = this.rounds[this.roundIndex];
    // Pari final : juste avant la toute dernière question, chacun mise une part de ses points.
    if (this.bonuses.bet && this.phase !== 'bet' && this.nextIsLastQuestion() && this.activePlayers().some((p) => p.score > 0)) {
      this.current = null;
      for (const p of this.players.values()) { p.bet = 0; p.betShare = 0; }
      return this.setPhase('bet', BET_MS);
    }
    // Manche famille : on commence par recueillir les réponses secrètes de chacun.
    if (round.type === 'famille' && !this.family) return this.familyCollect();
    const betting = this.phase === 'bet';
    for (const p of this.players.values()) p.challengeStake = 0; // les défis non tentés expirent
    this.questionIndex++;
    const q = this.buildQuestion(round);
    if (!q) {
      // Plus rien de disponible pour cette manche : on passe aux scores.
      this.questionIndex--;
      return this.setPhase('scores', SCORES_MS);
    }
    q.gold = this.goldIdx.has(this.questionIndex) || this.forceGold;
    this.forceGold = false;
    q.frozen = new Set(this.freezeNext);
    this.freezeNext = new Set();
    q.streaksBefore = Object.fromEntries([...this.players.values()].map((p) => [p.id, p.streak || 0]));
    q.finale = this.isFinaleRound();
    q.bet = betting;
    q.fifty = {};
    q.steals = new Set();
    q.doubles = new Set();
    q.scoresBefore = Object.fromEntries([...this.players.values()].map((p) => [p.id, p.score]));
    // La double mise armée s'applique à la prochaine question à choix (pas au buzzer).
    if (q.type !== 'buzzer' && q.type !== 'bombe') {
      for (const p of this.players.values()) if (p.armedDouble) { p.armedDouble = false; q.doubles.add(p.id); }
    }
    // Effets de la boîte mystère : question qui compte double, chrono réduit.
    q.boosts = new Set();
    q.short = new Set();
    if (!['buzzer', 'bombe', 'bluff'].includes(q.type)) {
      for (const p of this.players.values()) {
        if (p.boostNext) { p.boostNext = false; q.boosts.add(p.id); }
        if (p.shortLeft > 0) { p.shortLeft--; q.short.add(p.id); }
      }
    }
    this.current = q;
    let ms = (this.answerTime + (EXTRA_TIME[round.type] || 0)) * 1000;
    if (q.type === 'bluff') ms = BLUFF_WRITE_MS;
    if (q.type === 'bombe') ms = q.fuse;
    this.setPhase('question', ms);
    q.startedAt = this.now();
    q.duration = this.phaseEndsAt - q.startedAt;
    if (q.type === 'bombe') q.subStartedAt = q.startedAt;
  }

  // Une fois par manche (à partir d'une question tirée au sort), un joueur qui a bien répondu reçoit un cadeau.
  maybeGift(q) {
    if (!this.bonuses.gift || this.giftDone || this.questionIndex < this.giftAt) return;
    const good = Object.entries(q.answers).filter(([id, a]) => a.correct && this.players.get(id) && !this.players.get(id).gift).map(([id]) => id);
    if (!good.length) return;
    this.giftDone = true;
    this.giveGift(good[Math.floor(this.rnd() * good.length)]);
  }

  closeQuestion() {
    const q = this.current;
    if (!q || q.closed) return;
    q.closed = true;
    if (q.type === 'bluff') {
      if (q.step === 'write') this.bluffStartVoteSilently(q);
      this.bluffScore(q);
    }
    this.settle(q);
    // Les joueurs qui n'ont pas répondu ne gagnent rien.
    this.history.push({ round: this.roundIndex, index: this.questionIndex, type: q.type });
    // Un peu plus de temps quand il y a une anecdote à lire.
    const hasInfo = Object.values(q.variants).some((v) => v.info);
    this.setPhase('reveal', REVEAL_MS + (hasInfo ? 4000 : 0));
    this.maybeGift(q);
  }

  levelsInPlay() {
    const present = new Set(this.activePlayers().map((p) => p.level));
    const lv = LEVELS.filter((l) => present.has(l));
    return lv.length ? lv : ['adulte'];
  }

  // Comme pick, mais sans jamais reposer une question déjà vue (renvoie null si le stock est épuisé).
  pickFresh(list, filter) {
    const pool = list.filter((x) => !this.used.has(x.id) && filter(x));
    if (!pool.length) return null;
    const x = pool[Math.floor(this.rnd() * pool.length)];
    this.used.add(x.id);
    return x;
  }

  // Ordre de préférence des difficultés pour un niveau : la difficulté voulue d'abord, puis les plus proches.
  difficultyOrder(level, round) {
    const mode = this.difficulty[level];
    if (mode === 'mix') return [...shuffle([1, 2, 3], this.rnd), 4];
    // Plusieurs difficultés cochées : on tire parmi elles, puis les plus proches si le stock est épuisé.
    if (Array.isArray(mode)) {
      const first = shuffle(mode.slice(), this.rnd);
      const gap = (d) => Math.min(...mode.map((m) => Math.abs(m - d)));
      // L'expert ne sert de repli qu'en dernier : il ne s'invite pas si l'animateur ne l'a pas coché.
      const rest = DIFFICULTIES.filter((d) => !mode.includes(d)).sort((a, b) => (a === 4) - (b === 4) || gap(a) - gap(b));
      return [...first, ...rest];
    }
    let target = mode;
    if (mode === 'prog') {
      const done = this.rounds.slice(0, this.roundIndex).reduce((n, r) => n + r.count, 0) + this.questionIndex;
      const total = this.rounds.reduce((n, r) => n + r.count, 0) || 1;
      target = Math.min(3, 1 + Math.floor((done / total) * 3));
    }
    if (target === 4) return [4, 3, 2, 1];
    return [...[1, 2, 3].sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || b - a), 4];
  }

  // Les questions Expert sont écrites pour les adultes : les ados les partagent quand l'animateur coche « Expert ».
  levelFits(x, level, d) {
    return x.level === level || (d === 4 && level === 'ado' && x.level === 'adulte');
  }

  pick(list, filter) {
    let pool = list.filter((x) => !this.used.has(x.id) && filter(x));
    if (!pool.length) {
      // Tout a été joué : on autorise les répétitions plutôt que de bloquer.
      const all = list.filter(filter);
      if (!all.length) return null;
      for (const x of all) this.used.delete(x.id);
      pool = all;
    }
    const x = pool[Math.floor(this.rnd() * pool.length)];
    this.used.add(x.id);
    return x;
  }

  buildQuestion(round) {
    const levels = this.levelsInPlay();
    const base = { id: uid(6), type: round.type, answers: {}, closed: false, lastAvailable: false };

    if (round.type === 'bluff') {
      const item = this.pick(this.content.bluff || [], (x) => !round.theme || x.theme === round.theme) || this.pick(this.content.bluff || [], () => true);
      if (!item) return null;
      const variants = {};
      for (const level of levels) variants[level] = { qid: item.id, theme: item.theme || '', text: item.q, choices: [], correct: null, info: item.info || '', infoType: item.infoType || 'saviez-vous' };
      return { ...base, step: 'write', truth: item.answer, gameFakes: item.fakes || [], fakes: {}, options: [], votes: {}, answerLabel: item.answer, variants };
    }

    if (round.type === 'bombe') {
      const present = this.activePlayers();
      if (!present.length) return null;
      const free = present.filter((p) => !this.freezeNext.has(p.id)); // un joueur gelé ne pourrait pas la passer
      const active = free.length ? free : present;
      const holder = active[Math.floor(this.rnd() * active.length)];
      const fuse = BOMB_MIN_MS + Math.floor(this.rnd() * (BOMB_MAX_MS - BOMB_MIN_MS));
      const q = { ...base, holder: holder.id, fuse, passes: [], exploded: null, variants: { adulte: { qid: 'bombe', theme: '', text: 'La bombe', choices: [], correct: null, info: '' } } };
      q.sub = this.bombQuestion(holder);
      return q;
    }

    if (round.type === 'famille') {
      const fam = this.family;
      const left = fam ? fam.answers.filter((a) => !a.used) : [];
      if (!left.length) return null;
      const a = left[Math.floor(this.rnd() * left.length)];
      a.used = true;
      const author = this.players.get(a.playerId);
      const others = shuffle([...this.players.values()].filter((p) => p.id !== a.playerId), this.rnd);
      const variants = {};
      for (const level of levels) {
        const n = Math.max(2, Math.min(this.choiceCounts[level], others.length + 1));
        const names = shuffle([author ? author.name : a.name, ...others.slice(0, n - 1).map((p) => p.name)], this.rnd);
        variants[level] = { qid: 'fam-' + a.playerId, theme: 'Famille', text: `Qui a répondu « ${a.text} » à « ${a.prompt} » ?`, choices: names, correct: names.indexOf(author ? author.name : a.name), info: '' };
      }
      return { ...base, author: a.playerId, variants };
    }

    if (round.type === 'mystere') {
      const item = this.pick(this.content.mystery || [], () => true);
      if (!item) return null;
      const variants = {};
      // Gros plan d'abord, puis le plan large (s'il y en a un) à mi-temps.
      const media = { kind: 'photo2', src: item.src, wide: item.wide || null };
      const decoys = (item.decoys || []).filter((d) => d && d.toLowerCase() !== String(item.answer || '').toLowerCase());
      if (item.answer && decoys.length) {
        // L'animateur a proposé des réponses : tout le monde choisit sur son téléphone.
        // Les mêmes propositions pour tout le monde, dans le même ordre que sur la télé.
        const choices = shuffle([item.answer, ...decoys.slice(0, 7)], this.rnd);
        for (const level of levels) {
          variants[level] = { qid: item.id, theme: '', text: 'Qu’est-ce que c’est ? Photo de l’animateur', choices, correct: choices.indexOf(item.answer), info: '' };
        }
        return { ...base, media, answerLabel: item.answer, variants };
      }
      for (const level of levels) variants[level] = { qid: item.id, theme: '', text: 'Qu’est-ce que c’est ? Photo de l’animateur', choices: [], correct: null, info: '' };
      return { ...base, type: 'buzzer', source: 'mystere', media, answerLabel: item.answer || 'Photo mystère', variants, buzz: { current: null, at: null, excluded: [] } };
    }

    if (round.type === 'culture') {
      const variants = {};
      for (const level of levels) {
        // Un thème choisi pour la manche l'emporte ; sinon on respecte les thèmes écartés.
        const allowed = (x) => (round.theme ? x.theme === round.theme : !this.themesOff.has(x.theme));
        let q = null;
        for (const d of this.difficultyOrder(level, round)) {
          q = this.pickFresh(this.content.questions, (x) => this.levelFits(x, level, d) && allowed(x) && x.difficulty === d);
          if (q) break;
        }
        if (!q) q = this.pick(this.content.questions, (x) => x.level === level && allowed(x));
        // Repli : même niveau dans les thèmes autorisés, puis niveau voisin.
        if (!q && round.theme) q = this.pick(this.content.questions, (x) => x.level === level && !this.themesOff.has(x.theme));
        if (!q) q = this.pick(this.content.questions, allowed);
        if (!q) continue;
        // Autant de propositions que le niveau en demande (dans la limite de celles écrites).
        const wrong = shuffle(q.choices.map((_, i) => i).filter((i) => i !== q.answer), this.rnd);
        const order = shuffle([q.answer, ...wrong.slice(0, Math.max(1, this.choiceCounts[level] - 1))], this.rnd);
        variants[level] = {
          qid: q.id,
          theme: q.theme,
          text: q.q,
          choices: order.map((i) => q.choices[i]),
          correct: order.indexOf(q.answer),
          info: q.info || '',
          infoType: q.infoType || 'saviez-vous',
          difficulty: q.difficulty || 1,
        };
      }
      if (!Object.keys(variants).length) return null;
      return { ...base, variants };
    }

    if (round.type === 'buzzer') {
      const source = round.source || 'blindtest';
      const item = this.pick(this.content[source], (x) => !round.theme || x.theme === round.theme)
        || this.pick(this.content[source], () => true);
      if (!item) return null;
      const variants = {};
      for (const level of levels) variants[level] = { qid: item.id, theme: item.theme || '', text: this.promptFor(source), choices: [], correct: null, info: '' };
      return {
        ...base,
        source,
        media: { kind: source, emoji: item.emoji, src: item.src, start: item.start },
        answerLabel: item.answer,
        variants,
        buzz: { current: null, at: null, excluded: [] },
      };
    }

    const list = this.content[round.type];
    const filter = (x) => !round.theme || x.theme === round.theme;
    const item = this.pick(list, filter);
    if (!item) return null;
    const others = shuffle(list.filter((x) => x.id !== item.id && x.answer !== item.answer), this.rnd);
    const variants = {};
    for (const level of levels) {
      const n = Math.min(this.choiceCounts[level], others.length + 1);
      const wrong = this.pickDistractors(item, others, level, n - 1);
      const choices = shuffle([item.answer, ...wrong], this.rnd);
      variants[level] = { qid: item.id, theme: item.theme || '', text: this.promptFor(round.type), choices, correct: choices.indexOf(item.answer), info: '' };
    }
    return { ...base, media: { kind: round.type, emoji: item.emoji, src: item.src, start: item.start }, answerLabel: item.answer, variants };
  }

  // Pour les plus jeunes, on prend des leurres « faciles » (niveau adulte de préférence, donc éloignés).
  pickDistractors(item, others, level, n) {
    const uniq = [];
    const seen = new Set([item.answer]);
    const ordered = level === 'enfant' && item.level
      ? others.slice().sort((a, b) => (a.level === item.level) - (b.level === item.level))
      : others;
    for (const o of ordered) {
      if (uniq.length >= n) break;
      if (seen.has(o.answer)) continue;
      seen.add(o.answer);
      uniq.push(o.answer);
    }
    return uniq;
  }

  promptFor(type) {
    if (type === 'blindtest') return 'Quel est ce morceau ?';
    if (type === 'images') return 'Qu’est-ce que c’est ?';
    return 'Qu’est-ce qui se cache derrière le flou ?';
  }

  answer(playerId, choice) {
    const p = this.players.get(playerId);
    const q = this.current;
    if (!p || !q || this.phase !== 'question' || this.paused) return { ok: false, reason: 'closed' };
    if (q.type === 'buzzer') return { ok: false, reason: 'invalid' };
    if (q.type === 'bombe') return this.bombAnswer(playerId, choice);
    if (q.type === 'bluff') return this.bluffVote(playerId, choice);
    if (q.type === 'famille' && q.author === playerId) return { ok: false, reason: 'author' };
    if (q.answers[playerId]) return { ok: false, reason: 'already' };
    if (q.frozen.has(playerId)) return { ok: false, reason: 'frozen' };
    const v = q.variants[p.level] || q.variants[Object.keys(q.variants)[0]];
    if (!Number.isInteger(choice) || choice < 0 || choice >= v.choices.length) return { ok: false, reason: 'invalid' };
    if (q.fifty[playerId] && q.fifty[playerId].includes(choice)) return { ok: false, reason: 'invalid' };
    const elapsed = Math.max(0, this.now() - q.startedAt);
    const dur = this.myDuration(q, playerId);
    if (elapsed > dur + 300) return { ok: false, reason: 'late' };
    const remaining = Math.max(0, dur - elapsed);
    const correct = choice === v.correct;
    // Une question plus difficile rapporte plus.
    const base = correct ? (POINTS_BASE + POINTS_SPEED * (remaining / dur)) * (DIFFICULTY_POINTS[v.difficulty] || 1) : 0;
    const points = Math.round(base * this.multiplier(q, playerId));
    q.answers[playerId] = { choice, correct, points, base, ms: elapsed, level: p.level };
    p.score += points;
    this.changed('answer');
    this.checkAllAnswered();
    return { ok: true };
  }

  checkAllAnswered() {
    const q = this.current;
    if (this.phase !== 'question' || !q || this.paused) return;
    let active = this.activePlayers().filter((p) => !q.frozen.has(p.id));
    if (q.type === 'bombe') return;
    if (q.type === 'famille') active = active.filter((p) => p.id !== q.author);
    if (q.type === 'bluff') {
      const done = q.step === 'write' ? (p) => q.fakes[p.id] : (p) => q.votes[p.id] !== undefined || !this.bluffCanVote(p.id);
      if (active.length && active.every(done)) {
        this.clearTimer();
        this.phaseEndsAt = this.now() + 1000;
        this.timer = this.timers.setTimeout(() => this.next(), 1000);
        this.changed('phase');
      }
      return;
    }
    if (q.type === 'buzzer') {
      if (!q.buzz.current && active.length && active.every((p) => q.buzz.excluded.includes(p.id))) {
        this.clearTimer();
        this.phaseEndsAt = this.now() + 800;
        this.timer = this.timers.setTimeout(() => this.closeQuestion(), 800);
        this.changed('phase');
      }
      return;
    }
    if (active.length && active.every((p) => q.answers[p.id])) {
      // Petite respiration avant la révélation, pour le suspense.
      this.clearTimer();
      this.phaseEndsAt = this.now() + 1200;
      this.timer = this.timers.setTimeout(() => this.closeQuestion(), 1200);
      this.changed('phase');
    }
  }

  // Ambiance visuelle : modifiable à tout moment, même en cours de partie.
  setTheme(theme) {
    if (!THEMES.includes(theme)) throw new Error('Ambiance inconnue.');
    this.theme = theme;
    this.changed('config');
  }

  setBackground(value) {
    this.background = value;
    this.changed('config');
  }

  setAutoAdvance(on) {
    this.autoAdvance = !!on;
    // Si on repasse en automatique pendant un écran figé, on relance l'enchaînement.
    if (this.autoAdvance && !this.paused && !this.phaseEndsAt && ['reveal', 'scores'].includes(this.phase)) {
      const ms = this.phase === 'reveal' ? REVEAL_MS : SCORES_MS;
      this.phaseEndsAt = this.now() + ms;
      this.timer = this.timers.setTimeout(() => this.next(), ms);
    }
    this.changed('config');
  }

  // Identifiants des questions affichées (pour les signaler).
  currentIds() {
    const q = this.current;
    if (!q) return [];
    return [...new Set(Object.values(q.variants).map((v) => v.qid))];
  }

  // ---------- Manche Buzzer ----------
  buzzUnlockAt(level) {
    const q = this.current;
    return q.startedAt + (this.buzzDelays[level] || 0) * 1000;
  }

  buzz(playerId) {
    const p = this.players.get(playerId);
    const q = this.current;
    if (!p || !q || q.type !== 'buzzer' || this.phase !== 'question' || this.paused) return { ok: false, reason: 'closed' };
    if (q.buzz.current) return { ok: false, reason: 'taken' };
    if (q.buzz.excluded.includes(playerId)) return { ok: false, reason: 'excluded' };
    if (q.frozen.has(playerId)) return { ok: false, reason: 'frozen' };
    if (this.now() < this.buzzUnlockAt(p.level)) return { ok: false, reason: 'early' };
    q.buzz.current = playerId;
    q.buzz.at = this.now();
    // On fige le chrono pendant que le joueur répond.
    q.buzz.frozenRemaining = this.phaseEndsAt ? Math.max(0, this.phaseEndsAt - this.now()) : 0;
    this.clearTimer();
    this.phaseEndsAt = null;
    this.changed('buzz');
    return { ok: true };
  }

  judge(ok) {
    const q = this.current;
    if (!q || q.type !== 'buzzer' || this.phase !== 'question' || !q.buzz.current) throw new Error('Personne n’a buzzé.');
    const id = q.buzz.current;
    const p = this.players.get(id);
    const remaining = q.buzz.frozenRemaining || 0;
    this.paused = false; // le verdict relance la partie
    if (ok) {
      q.buzz.current = null;
      const base = POINTS_BASE + POINTS_SPEED * (remaining / q.duration);
      const points = Math.round(base * this.multiplier(q, id));
      q.answers[id] = { choice: null, correct: true, points, base, ms: q.buzz.at - q.startedAt, level: p ? p.level : 'adulte' };
      if (p) p.score += points;
      return this.closeQuestion();
    }
    q.answers[id] = { choice: null, correct: false, points: 0, ms: q.buzz.at - q.startedAt, level: p ? p.level : 'adulte' };
    q.buzz.excluded.push(id);
    this.resumeAfterBuzz();
    this.checkAllAnswered();
    return undefined;
  }

  // Le chrono repart là où il s'était arrêté ; le temps passé à répondre ne compte pas.
  resumeAfterBuzz() {
    const q = this.current;
    const remaining = q.buzz.frozenRemaining || 0;
    q.buzz.current = null;
    this.clearTimer();
    this.paused = false;
    q.startedAt += this.now() - q.buzz.at;
    this.phaseEndsAt = this.now() + remaining;
    this.timer = this.timers.setTimeout(() => this.next(), remaining);
    this.changed('buzz');
  }

  pause() {
    if (this.paused || !['rules', 'intro', 'bet', 'collect', 'question', 'reveal', 'scores', 'challenge'].includes(this.phase)) return;
    if (this.phase === 'challenge' && this.challenge && this.challenge.buzz.current) { this.paused = true; this.changed('phase'); return; }
    this.paused = true;
    const q = this.current;
    if (this.phase === 'question' && q && q.buzz && q.buzz.current) { this.changed('phase'); return; } // chrono déjà figé : l'animateur tranche d'abord
    this.pausedRemaining = this.phaseEndsAt ? Math.max(0, this.phaseEndsAt - this.now()) : null;
    this.clearTimer();
    this.changed('phase');
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    const rem = this.pausedRemaining;
    this.pausedRemaining = null;
    const b = this.phase === 'question' && this.current ? this.current.buzz : this.phase === 'challenge' && this.challenge ? this.challenge.buzz : null;
    if (b && b.current) { this.changed('phase'); return; } // le verdict relancera le chrono
    if (this.phase === 'question' && this.current) {
      // On décale le départ pour que les points de vitesse restent justes.
      const elapsedBefore = this.current.duration - (rem || 0);
      this.current.startedAt = this.now() - elapsedBefore;
    }
    if (rem !== null && (this.autoAdvance || ['question', 'intro', 'rules', 'bet', 'challenge', 'collect'].includes(this.phase))) {
      this.phaseEndsAt = this.now() + rem;
      this.timer = this.timers.setTimeout(() => this.next(), rem);
    } else {
      this.phaseEndsAt = null;
    }
    this.changed('phase');
  }

  setPhase(phase, ms) {
    this.clearTimer();
    this.phase = phase;
    this.pausedRemaining = null;
    // La question et l'intro avancent toujours seules ; le reste suit le mode automatique.
    const timed = ms && (['question', 'intro', 'rules', 'bet', 'challenge', 'collect'].includes(phase) || this.autoAdvance);
    this.phaseEndsAt = timed ? this.now() + ms : null;
    if (timed) this.timer = this.timers.setTimeout(() => this.next(), ms);
    this.changed('phase');
  }

  clearTimer() {
    if (this.timer) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  // ---------- Classements ----------
  ranking() {
    const players = [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, level: p.level, team: p.team, score: p.score, connected: p.connected, streak: p.streak || 0 }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'fr'));
    let rank = 0;
    let prev = null;
    players.forEach((p, i) => { if (p.score !== prev) { rank = i + 1; prev = p.score; } p.rank = rank; });
    let teams = [];
    if (this.mode === 'equipes') {
      teams = this.teams.map((t) => {
        const members = players.filter((p) => p.team === t.id);
        // Moyenne des membres : une équipe nombreuse n'est pas avantagée.
        const score = members.length ? Math.round(members.reduce((s, p) => s + p.score, 0) / members.length) : 0;
        return { ...t, score, members: members.length };
      }).sort((a, b) => b.score - a.score);
    }
    return { players, teams };
  }

  // ---------- Vues ----------
  mini(id) {
    const p = this.players.get(id);
    return p ? { id: p.id, name: p.name, avatar: p.avatar } : null;
  }

  // Détails propres aux manches Bluff, Bombe et Famille (sans rien dévoiler avant l'heure).
  specialView(q, viewer) {
    const reveal = this.phase === 'reveal';
    if (q.type === 'bluff') {
      const out = { step: q.step, writers: Object.keys(q.fakes), voters: Object.keys(q.votes), truth: reveal ? q.truth : null };
      if (q.step === 'vote' || reveal) {
        out.options = q.options.map((o, i) => ({
          text: o.text,
          mine: viewer ? o.authors.includes(viewer) : false,
          truth: reveal ? o.truth : undefined,
          authors: reveal ? o.authors.map((id) => this.mini(id)).filter(Boolean) : undefined,
          voters: reveal ? Object.entries(q.votes).filter(([, c]) => c === i).map(([id]) => this.mini(id)).filter(Boolean) : undefined,
        }));
      }
      if (viewer) { out.myFake = q.fakes[viewer] || null; out.myVote = q.votes[viewer] !== undefined ? q.votes[viewer] : null; out.fooled = reveal && q.fooled ? (q.fooled[viewer] || []).length : 0; out.canVote = this.bluffCanVote(viewer); }
      return out;
    }
    if (q.type === 'bombe') {
      const out = { holder: this.mini(q.holder), passes: q.passes.length, exploded: q.exploded, chain: q.passes.slice(-6).map((x) => this.mini(x.to)).filter(Boolean) };
      if (q.sub) out.sub = { id: q.sub.id, text: q.sub.text, theme: q.sub.theme, choices: q.sub.choices };
      if (viewer) out.mine = q.holder === viewer;
      return out;
    }
    if (q.type === 'famille') return { author: reveal ? this.mini(q.author) : null, isAuthor: viewer ? q.author === viewer : false };
    return null;
  }

  collectView(viewer) {
    if (this.phase !== 'collect' || !this.family) return null;
    const fam = this.family;
    const out = { answered: fam.answers.map((a) => a.playerId), total: this.activePlayers().length };
    if (viewer) {
      out.prompt = fam.prompts[viewer] || this.familyPrompts[0];
      const mine = fam.answers.find((a) => a.playerId === viewer);
      out.myAnswer = mine ? mine.text : null;
    }
    return out;
  }

  timing() {
    return {
      phaseEndsAt: this.phaseEndsAt,
      rulesMs: RULES_MS,
      serverNow: this.now(),
      paused: this.paused,
      pausedRemaining: this.pausedRemaining,
      questionMs: this.current ? this.current.duration || null : null,
    };
  }

  roundInfo() {
    const r = this.rounds[this.roundIndex];
    if (!r) return null;
    return {
      index: this.roundIndex,
      total: this.rounds.length,
      type: r.type,
      label: ROUND_TYPES[r.type].label,
      icon: ROUND_TYPES[r.type].icon,
      theme: r.theme,
      count: r.count,
      question: this.questionIndex + 1,
    };
  }

  questionResults() {
    const q = this.current;
    if (!q) return [];
    return Object.entries(q.answers)
      .map(([id, a]) => {
        const p = this.players.get(id);
        return p ? { id, name: p.name, avatar: p.avatar, level: a.level, correct: a.correct, points: a.points, ms: a.ms } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.points - a.points || a.ms - b.ms);
  }

  // Vue publique pour la télé : jamais la bonne réponse avant la révélation.
  tvView() {
    const q = this.current;
    const reveal = this.phase === 'reveal';
    let question = null;
    if (q && (this.phase === 'question' || reveal)) {
      question = {
        id: q.id,
        type: q.type,
        media: q.media || null,
        answerLabel: reveal ? q.answerLabel || null : null,
        variants: Object.fromEntries(Object.entries(q.variants).map(([lv, v]) => [lv, {
          theme: v.theme,
          text: v.text,
          choices: v.choices,
          correct: reveal ? v.correct : null,
          info: reveal ? v.info : '',
          infoType: v.infoType || 'saviez-vous',
          difficulty: v.difficulty || 0,
        }])),
        answered: Object.keys(q.answers),
        results: reveal ? this.questionResults() : null,
        buzz: q.buzz ? this.buzzView(q) : null,
        gold: !!q.gold,
        finale: !!q.finale,
        bet: !!q.bet,
        jokers: { doubles: q.doubles.size, fifty: Object.keys(q.fifty).length, steals: q.steals.size },
        events: reveal ? q.events || [] : [],
        cancelled: !!q.cancelled,
        frozen: [...q.frozen],
        special: this.specialView(q),
      };
    }
    const betting = this.phase === 'bet' ? [...this.players.values()].filter((p) => p.connected).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, bet: p.bet, share: p.betShare || 0 })) : null;
    return {
      phase: this.phase,
      bonuses: { ...this.bonuses },
      announce: this.phase === 'intro' ? this.announce : null,
      finaleRound: this.isFinaleRound(),
      betting,
      tvMessage: this.tvMessage,
      fx: this.fx,
      collect: this.collectView(),
      challenge: this.challengeView(),
      challengeTime: this.challengeTime,
      theme: this.theme,
      background: this.background,
      mode: this.mode,
      round: this.roundInfo(),
      rounds: this.rounds.map((r) => ({ ...r, label: ROUND_TYPES[r.type].label, icon: ROUND_TYPES[r.type].icon })),
      question,
      ranking: this.ranking(),
      awards: this.phase === 'final' ? this.awards : [],
      teams: this.teams,
      autoAdvance: this.autoAdvance,
      choiceCounts: this.choiceCounts,
      buzzDelays: this.buzzDelays,
      themesOff: [...this.themesOff],
      difficulty: this.difficulty,
      answerTime: this.answerTime,
      ...this.timing(),
    };
  }

  buzzView(q) {
    const cur = q.buzz.current && this.players.get(q.buzz.current);
    return {
      current: cur ? { id: cur.id, name: cur.name, avatar: cur.avatar } : null,
      excluded: q.buzz.excluded.slice(),
      source: q.source,
    };
  }

  playerView(id) {
    const p = this.players.get(id);
    if (!p) return null;
    const q = this.current;
    const reveal = this.phase === 'reveal';
    let question = null;
    if (q && (this.phase === 'question' || reveal)) {
      const v = q.variants[p.level] || q.variants[Object.keys(q.variants)[0]];
      const a = q.answers[id];
      question = {
        id: q.id,
        type: q.type,
        text: v.text,
        theme: v.theme,
        choices: v.choices,
        myAnswer: a ? a.choice : null,
        correct: reveal ? v.correct : null,
        points: reveal && a ? a.points : null,
        info: reveal ? v.info : '',
        infoType: v.infoType || 'saviez-vous',
        difficulty: v.difficulty || 0,
        answerLabel: reveal ? q.answerLabel || null : null,
        gold: !!q.gold,
        finale: !!q.finale,
        bet: !!q.bet,
        doubled: q.doubles.has(id),
        removed: q.fifty[id] || [],
        stealing: q.steals.has(id),
        extras: reveal ? (q.extras && q.extras[id]) || [] : [],
        events: reveal ? q.events || [] : [],
        cancelled: !!q.cancelled,
        frozenMe: q.frozen.has(id),
        shortMe: !!(q.short && q.short.has(id)),
        boostMe: !!(q.boosts && q.boosts.has(id)),
        special: this.specialView(q, id),
      };
      if (q.buzz) {
        question.buzz = {
          ...this.buzzView(q),
          unlockAt: this.buzzUnlockAt(p.level),
          excludedMe: q.buzz.excluded.includes(id),
          mine: q.buzz.current === id,
        };
        if (reveal && a) question.points = a.points;
      }
    }
    const ranking = this.ranking();
    const me = ranking.players.find((x) => x.id === id);
    return {
      phase: this.phase,
      theme: this.theme,
      background: this.background,
      mode: this.mode,
      me: { id: p.id, name: p.name, avatar: p.avatar, level: p.level, team: p.team, score: p.score, rank: me ? me.rank : null, of: ranking.players.length, streak: p.streak || 0, jokers: { ...p.jokers }, armedDouble: !!p.armedDouble, bet: p.bet || 0, betShare: p.betShare || 0, gift: p.gift ? { id: p.gift.id, offer: p.gift.offer, until: p.gift.until } : null, shortLeft: p.shortLeft || 0, boostNext: !!p.boostNext },
      bonuses: { ...this.bonuses },
      announce: this.phase === 'intro' ? this.announce : null,
      finaleRound: this.isFinaleRound(),
      challenge: this.challengeView(id),
      collect: this.collectView(id),
      challengeOffer: p.challengeStake && ['reveal', 'scores'].includes(this.phase) && !this.challenge ? { stake: p.challengeStake, pending: !!(this.pendingChallenge && this.pendingChallenge.playerId === id) } : null,
      nextIsBuzzer: !!(this.rounds[this.roundIndex + (this.phase === 'scores' ? 1 : 0)] && this.rounds[this.roundIndex + (this.phase === 'scores' ? 1 : 0)].type === 'buzzer'),
      teams: this.teams,
      team: ranking.teams.find((t) => t.id === p.team) || null,
      round: this.roundInfo(),
      question,
      ...this.timing(),
      ...this.myTiming(q, id),
    };
  }

  // Chrono raccourci : le téléphone du joueur affiche une fin plus tôt.
  myTiming(q, id) {
    if (!q || this.phase !== 'question' || !q.short || !q.short.has(id)) return {};
    const cut = q.duration - this.myDuration(q, id);
    return {
      phaseEndsAt: this.phaseEndsAt ? this.phaseEndsAt - cut : null,
      pausedRemaining: this.pausedRemaining != null ? Math.max(0, this.pausedRemaining - cut) : null,
      questionMs: this.myDuration(q, id),
    };
  }

  adminView() {
    const q = this.current;
    return {
      ...this.tvView(),
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, level: p.level, team: p.team, score: p.score, connected: p.connected, answered: !!(q && q.answers[p.id]), streak: p.streak || 0, jokers: { ...p.jokers }, armedDouble: !!p.armedDouble, gift: !!p.gift, shortLeft: p.shortLeft || 0 })),
      availability: this.availability(),
      themes: this.themes(),
      counts: {
        mystery: (this.content.mystery || []).length,
        bluff: (this.content.bluff || []).length,
        questions: this.content.questions.length,
        zoom: this.content.zoom.length,
        images: this.content.images.length,
        blindtest: this.content.blindtest.length,
        difficulty: Object.fromEntries(LEVELS.map((lv) => [lv, DIFFICULTIES.map((d) => this.content.questions.filter((x) => this.levelFits(x, lv, d) && x.difficulty === d).length)])),
        mediaThemes: {
          images: [...new Set(this.content.images.map((x) => x.theme).filter(Boolean))],
          blindtest: [...new Set(this.content.blindtest.map((x) => x.theme).filter(Boolean))],
        },
      },
      roundTypes: ROUND_TYPES,
      bonusTypes: BONUSES,
      bonusConfig: { ...this.bonusConfig },
      bonusesOn: this.bonusesOn,
      challenge: this.challengeView('admin'),
      forceGold: this.forceGold,
      familyPrompts: this.familyPrompts,
      freezeNext: [...this.freezeNext],
      pendingChallenge: this.pendingChallenge,
      // L'animateur voit la bonne réponse pendant la question.
      solution: q && this.phase === 'question' ? (q.type === 'bombe' ? (q.sub ? q.sub.choices[q.sub.correct] : '') : q.answerLabel || Object.fromEntries(Object.entries(q.variants).map(([lv, v]) => [lv, v.choices[v.correct]]))) : null,
    };
  }
}

module.exports = { Game, BONUSES, JOKERS, BET_SHARES, LEVELS, LEVEL_LABELS, LEVEL_ICONS, ROUND_TYPES, BUZZER_SOURCES, BUZZ_DELAYS, THEMES, AVATARS, TEAM_PRESETS, CHOICES_BY_LEVEL, shuffle, cleanName };
