'use strict';
// Test de robustesse : des milliers d'actions aléatoires (joueurs, animateur, horloge) sur le moteur.
// Une erreur « métier » (new Error avec message) est normale ; un TypeError, un score invalide
// ou une exception dans une minuterie est un bug.
const path = require('path');
const { Game } = require('../game');
const content = require('../content');

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function fakeClock() {
  let now = 1_000_000; let seq = 0; const timers = new Map();
  return {
    now: () => now,
    timers: { setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; }, clearTimeout: (id) => timers.delete(id) },
    advance(ms) {
      const end = now + ms;
      for (let guard = 0; guard < 10000; guard++) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = end;
    },
  };
}
const DATA = path.join(__dirname, '..', 'data');
const LIB = {
  questions: content.loadQuestions(DATA), zoom: content.loadZoom(), images: [], defis: content.loadDefis(), bluff: content.loadBluff(),
  mystery: [{ id: 'm1', src: '/a.jpg', answer: 'La passoire' }, { id: 'm2', src: '/b.jpg', wide: '/b2.jpg', answer: 'Une râpe', decoys: ['Un tamis', 'Un bol'] }],
  blindtest: Array.from({ length: 12 }, (_, i) => ({ id: 't' + i, src: '/x/' + i, answer: `Artiste ${i} – Titre ${i}`, theme: '', level: 'adulte' })),
};
const TYPES = ['culture', 'zoom', 'blindtest', 'buzzer', 'bluff', 'bombe', 'famille', 'mystere'];
const LEVELS = ['enfant', 'ado', 'adulte'];

function run(seed, steps) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const clock = fakeClock();
  const game = new Game({ content: LIB, timers: clock.timers, now: clock.now, rnd: r });
  const ids = [];
  let n = 0;
  const log = [];
  const anyId = () => (r() < 0.05 ? 'nope' : pick(ids) || 'nope');
  const ops = {
    join: () => { if (ids.length < 9) ids.push(game.join({ name: 'J' + (++n), level: pick(LEVELS), avatar: '🦊' }).id); },
    kick: () => { if (r() < 0.15 && ids.length) { const i = Math.floor(r() * ids.length); game.kick(ids[i]); ids.splice(i, 1); } },
    disconnect: () => { if (r() < 0.2) game.disconnect(anyId()); },
    rejoin: () => { const p = game.players.get(anyId()); if (p) game.join({ token: p.token }); },
    config: () => game.setConfig({ rounds: Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({ type: pick(TYPES), count: 1 + Math.floor(r() * 3), theme: '' })), mode: pick(['solo', 'equipes']), autoAdvance: r() < 0.7, bonusesOn: r() < 0.85, answerTime: pick([5, 10, 20]) }),
    start: () => game.start(),
    next: () => game.next(),
    tick: () => clock.advance(pick([200, 1000, 3000, 8000, 20000, 60000])),
    answer: () => game.answer(anyId(), Math.floor(r() * 8)),
    answerAll: () => { for (const id of ids) if (r() < 0.8) game.answer(id, Math.floor(r() * 4)); },
    buzz: () => game.buzz(anyId()),
    judge: () => game.judge(r() < 0.5),
    pause: () => game.pause(),
    resume: () => game.resume(),
    joker: () => game.useJoker(anyId(), pick(['double', 'fifty', 'steal', 'x'])),
    bet: () => game.placeBet(anyId(), pick([0, 0.25, 0.5, 9, 'a'])),
    bluffW: () => game.bluffWrite(anyId(), pick(['Paris', 'un truc', '', 'x'.repeat(200)])),
    family: () => game.familyAnswer(anyId(), pick(['Les crêpes', 'Rome', ''])),
    gift: () => game.giveGift(anyId()),
    giftC: () => game.giftChoose(anyId(), pick(['keep', 'open'])),
    short: () => game.shortTime(anyId()),
    freeze: () => game.freeze(anyId()),
    gold: () => game.declareGold(),
    giveJ: () => game.giveJoker(anyId(), pick(['double', 'fifty', 'steal'])),
    cancel: () => { if (r() < 0.3) game.cancelQuestion(); },
    surprise: () => { if (r() < 0.2) game.surpriseBuzzer(2); },
    scoreAll: () => game.scoreAll(pick([100, -100, -5000])),
    score: () => game.updatePlayer(anyId(), { scoreDelta: pick([100, -100, -9999]) }),
    level: () => game.updatePlayer(anyId(), { level: pick(LEVELS) }),
    chalHost: () => game.hostChallenge(anyId()),
    chalAcc: () => game.acceptChallenge(anyId()),
    chalMode: () => game.chooseChallengeMode(anyId(), pick(['draw', 'mime'])),
    chalBuzz: () => game.challengeBuzz(anyId()),
    chalJudge: () => game.judgeChallenge(r() < 0.5),
    chalStop: () => { if (r() < 0.3) game.stopChallenge(); },
    skip: () => { if (r() < 0.1) game.skipRound(); },
    end: () => { if (r() < 0.03) game.endGame(); },
    lobby: () => { if (r() < 0.05) game.backToLobby(); },
    msg: () => game.setTvMessage(pick(['Pause !', ''])),
  };
  const names = Object.keys(ops);
  for (let i = 0; i < steps; i++) {
    const op = i < 4 ? 'join' : i === 5 ? 'start' : pick(names);
    log.push(op + '@' + game.phase);
    try { ops[op](); } catch (e) {
      if (e.constructor !== Error || op === 'tick' || op === 'next') throw Object.assign(e, { fuzz: `seed ${seed} étape ${i} : ${log.slice(-12).join(' ')}` });
    }
    try {
      game.tvView(); game.adminView();
      for (const id of ids) game.playerView(id);
      for (const p of game.players.values()) {
        if (!Number.isFinite(p.score) || p.score < 0) throw new TypeError(`score invalide ${p.score}`);
        for (const [k, v] of Object.entries(p.jokers)) if (!Number.isInteger(v) || v < 0) throw new TypeError(`joker ${k} = ${v}`);
      }
      if (game.phase === 'question' && !game.current) throw new TypeError('question sans contenu');
    } catch (e) { throw Object.assign(e, { fuzz: `seed ${seed} étape ${i} : ${log.slice(-12).join(' ')}` }); }
  }
  // Une partie ne doit jamais rester bloquée : en avançant, on finit par arriver au podium ou au salon.
  if (game.paused) game.resume();
  for (let i = 0; i < 400 && !['final', 'lobby'].includes(game.phase); i++) {
    try { if (game.current && game.current.buzz && game.current.buzz.current) game.judge(false); } catch (e) { if (e.constructor !== Error) throw e; }
    try { if (game.challenge && game.challenge.buzz && game.challenge.buzz.current) game.judgeChallenge(false); } catch (e) { if (e.constructor !== Error) throw e; }
    try { game.next(); clock.advance(1000); } catch (e) { throw Object.assign(e, { fuzz: `seed ${seed} fin de partie` }); }
  }
  if (!['final', 'lobby'].includes(game.phase)) throw Object.assign(new TypeError('partie bloquée en phase ' + game.phase), { fuzz: `seed ${seed}` });
}

// node test/fuzz.js [nombre de parties] [première graine] : pratique pour répartir sur plusieurs processus.
const SEEDS = Number(process.argv[2]) || 300;
const FIRST = Number(process.argv[3]) || 1;
let failed = 0;
const seen = new Set();
for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
  try { run(seed, 400); } catch (e) {
    failed++;
    const key = (e.stack || '').split('\n').slice(0, 3).join('|');
    if (!seen.has(key)) { seen.add(key); console.error(`✗ ${e.fuzz}\n  ${(e.stack || e).toString().split('\n').slice(0, 5).join('\n  ')}`); }
  }
}
console.log(failed ? `${failed}/${SEEDS} parties aléatoires en échec` : `${SEEDS} parties aléatoires sans erreur`);
process.exit(failed ? 1 : 0);
