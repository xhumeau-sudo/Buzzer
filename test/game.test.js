'use strict';
// Tests du moteur de jeu, avec une horloge simulée (aucune attente réelle).
const assert = require('assert');
const path = require('path');
const { Game } = require('../game');
const content = require('../content');

function fakeClock() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    timers: {
      setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
      clearTimeout: (id) => timers.delete(id),
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

const DATA = path.join(__dirname, '..', 'data');
function lib(extra = {}) {
  return {
    questions: content.loadQuestions(DATA),
    zoom: content.loadZoom(),
    images: [],
    defis: content.loadDefis(),
    bluff: content.loadBluff(),
    mystery: [{ id: 'myst-a', src: '/media/mystere/a.jpg', answer: 'La passoire' }],
    blindtest: Array.from({ length: 12 }, (_, i) => ({ id: 't' + i, src: '/x/' + i, answer: `Artiste ${i} – Titre ${i}`, theme: '', level: 'adulte' })),
    ...extra,
  };
}
function make(opts = {}) {
  const clock = fakeClock();
  const game = new Game({ content: lib(opts.content), timers: clock.timers, now: clock.now });
  game.difficulty = { enfant: 1, ado: 1, adulte: 1 }; // les tests de points supposent des questions faciles
  // Les bonus sont testés à part : ici on les coupe pour garder des points prévisibles.
  for (const k of Object.keys(game.bonuses)) game.bonuses[k] = !!(opts.bonuses && opts.bonuses.includes(k));
  return { game, clock };
}

let count = 0;
function test(name, fn) {
  try { fn(); count++; console.log('  ✓ ' + name); } catch (e) { console.error('  ✗ ' + name); throw e; }
}

console.log('Moteur de jeu');

test('contenu : les questions fournies sont valides', () => {
  const qs = content.loadQuestions(DATA);
  assert.ok(qs.length >= 150);
  const need = { enfant: 4, ado: 6, adulte: 8 };
  const seen = new Set();
  for (const q of qs) {
    assert.ok(q.choices.length >= need[q.level], `${q.q} : pas assez de choix pour ${q.level}`);
    assert.strictEqual(new Set(q.choices.map((c) => c.toLowerCase())).size, q.choices.length, `choix en double : ${q.q}`);
    assert.ok(!seen.has(q.q), `question en double : ${q.q}`);
    seen.add(q.q);
    assert.ok(q.q.length <= 120, `question trop longue pour la télé : ${q.q}`);
    for (const c of q.choices) assert.ok(c.length <= 45, `choix trop long : ${c}`);
  }
  for (const lv of ['enfant', 'ado', 'adulte']) assert.ok(qs.filter((q) => q.level === lv).length >= 40);
});

test('joueurs : prénoms uniques, reprise par jeton, équipes équilibrées', () => {
  const { game } = make();
  const a = game.join({ name: ' Léa ', level: 'enfant' });
  assert.strictEqual(a.name, 'Léa');
  assert.throws(() => game.join({ name: 'léa', level: 'ado' }), /déjà pris/);
  assert.throws(() => game.join({ name: '   ' }), /prénom/);
  game.disconnect(a.id);
  assert.strictEqual(game.players.get(a.id).connected, false);
  const again = game.join({ token: a.token });
  assert.strictEqual(again.id, a.id);
  assert.strictEqual(again.connected, true);
  game.setConfig({ mode: 'equipes', teamCount: 3 });
  for (let i = 0; i < 8; i++) game.join({ name: 'J' + i, level: 'adulte' });
  const sizes = game.teams.map((t) => [...game.players.values()].filter((p) => p.team === t.id).length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, 'équipes déséquilibrées : ' + sizes);
});

test('culture : une question par niveau, 4/6/8 propositions, jamais la réponse avant la révélation', () => {
  const { game, clock } = make();
  const kid = game.join({ name: 'Kid', level: 'enfant' });
  const teen = game.join({ name: 'Teen', level: 'ado' });
  const adult = game.join({ name: 'Adult', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 2, theme: '' }] });
  game.start();
  assert.strictEqual(game.phase, 'intro');
  clock.advance(5000);
  assert.strictEqual(game.phase, 'question');
  const tv = game.tvView();
  assert.deepStrictEqual(Object.keys(tv.question.variants).sort(), ['ado', 'adulte', 'enfant']);
  assert.strictEqual(tv.question.variants.enfant.choices.length, 4);
  assert.strictEqual(tv.question.variants.ado.choices.length, 6);
  assert.strictEqual(tv.question.variants.adulte.choices.length, 8);
  for (const v of Object.values(tv.question.variants)) assert.strictEqual(v.correct, null);
  assert.strictEqual(game.playerView(kid.id).question.correct, null);
  assert.strictEqual(game.playerView(kid.id).question.choices.length, 4);

  // Réponse rapide et juste : proche de 1000 points ; réponse fausse : 0.
  clock.advance(1000);
  const good = game.current.variants.enfant.correct;
  assert.ok(game.answer(kid.id, good).ok);
  assert.strictEqual(game.answer(kid.id, good).reason, 'already');
  assert.ok(game.players.get(kid.id).score > 950 && game.players.get(kid.id).score <= 1000);
  const wrong = (game.current.variants.ado.correct + 1) % 6;
  game.answer(teen.id, wrong);
  assert.strictEqual(game.players.get(teen.id).score, 0);
  assert.strictEqual(game.answer(adult.id, 99).reason, 'invalid');

  // Réponse tardive : au moins 500 points.
  clock.advance(18000);
  game.answer(adult.id, game.current.variants.adulte.correct);
  const s = game.players.get(adult.id).score;
  assert.ok(s >= 500 && s < 560, 'score tardif : ' + s);

  // Tout le monde a répondu : révélation anticipée.
  clock.advance(1300);
  assert.strictEqual(game.phase, 'reveal');
  assert.strictEqual(game.tvView().question.variants.enfant.correct, good);
  assert.strictEqual(game.answer(kid.id, 0).reason, 'closed');
  clock.advance(12000);
  assert.strictEqual(game.phase, 'question');
  clock.advance(20000); // personne ne répond
  assert.strictEqual(game.phase, 'reveal');
  clock.advance(12000);
  assert.strictEqual(game.phase, 'scores');
  clock.advance(10000);
  assert.strictEqual(game.phase, 'final');
  assert.strictEqual(game.ranking().players[0].name, 'Kid');
});

test('thème : les questions suivent le thème demandé', () => {
  const { game, clock } = make();
  game.join({ name: 'A', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 5, theme: 'Noël' }], autoAdvance: false });
  game.start();
  clock.advance(5000);
  for (let i = 0; i < 5; i++) {
    assert.strictEqual(game.current.variants.adulte.theme, 'Noël');
    game.next(); // révélation
    game.next(); // suite
  }
  assert.strictEqual(game.phase, 'scores');
});

test('thèmes écartés par l’animateur : jamais tirés en « tous les thèmes »', () => {
  const { game, clock } = make();
  game.join({ name: 'A', level: 'adulte' });
  const keep = ['Sport', 'Musique'];
  game.setConfig({ rounds: [{ type: 'culture', count: 20, theme: '' }], autoAdvance: false, themesOff: game.themes().filter((t) => !keep.includes(t)) });
  assert.throws(() => game.setConfig({ themesOff: game.themes() }), /au moins un thème/);
  game.start();
  clock.advance(5000);
  for (let i = 0; i < 20; i++) {
    assert.ok(keep.includes(game.current.variants.adulte.theme), 'thème écarté tiré : ' + game.current.variants.adulte.theme);
    game.next(); game.next();
  }
});

test('difficulté : réglable par niveau, points ×1,5 et ×2, repli sur la plus proche', () => {
  const { game, clock } = make();
  const k = game.join({ name: 'K', level: 'enfant' });
  const a = game.join({ name: 'A', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 30, theme: '' }], autoAdvance: false, difficulty: { enfant: 2, adulte: 3 }, answerTime: 10 });
  game.rounds[0].count = 10000; // assez pour épuiser le stock « difficile »
  assert.strictEqual(game.difficulty.ado, 1, 'un niveau non précisé garde son réglage');
  game.start();
  clock.advance(5000);
  assert.strictEqual(game.current.duration, 10000);
  assert.strictEqual(game.current.variants.enfant.difficulty, 2);
  assert.strictEqual(game.current.variants.adulte.difficulty, 3);
  assert.strictEqual(game.tvView().questionMs, 10000);
  game.answer(k.id, game.current.variants.enfant.correct);
  game.answer(a.id, game.current.variants.adulte.correct);
  assert.strictEqual(game.players.get(k.id).score, 1500);
  assert.strictEqual(game.players.get(a.id).score, 2000);
  // Quand le stock « difficile » est épuisé, on passe au moyen avant de répéter.
  const hard = game.content.questions.filter((q) => q.level === 'adulte' && q.difficulty === 3).length;
  const seen = [3];
  for (let i = 1; i <= hard; i++) { game.next(); game.next(); seen.push(game.current.variants.adulte.difficulty); }
  assert.ok(seen.slice(0, hard).every((d) => d === 3));
  assert.strictEqual(seen[hard], 2);
});

test('difficulté progressive : facile au début, difficile à la fin', () => {
  const { game, clock } = make();
  game.join({ name: 'A', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 9, theme: '' }], autoAdvance: false, difficulty: { adulte: 'prog' } });
  game.start();
  clock.advance(5000);
  const seen = [];
  for (let i = 0; i < 9; i++) { seen.push(game.current.variants.adulte.difficulty); game.next(); game.next(); }
  assert.deepStrictEqual(seen, [1, 1, 1, 2, 2, 2, 3, 3, 3]);
});

test('ambiance : modifiable en cours de partie, valeur inconnue refusée', () => {
  const { game } = make();
  const p = game.join({ name: 'A' });
  game.start();
  game.setTheme('noel');
  assert.strictEqual(game.tvView().theme, 'noel');
  assert.strictEqual(game.playerView(p.id).theme, 'noel');
  assert.throws(() => game.setTheme('disco'), /inconnue/);
});

test('pas de répétition tant que le stock n’est pas épuisé', () => {
  const { game, clock } = make();
  game.join({ name: 'A', level: 'enfant' });
  game.setConfig({ rounds: [{ type: 'culture', count: 30, theme: '' }], autoAdvance: false });
  game.start();
  clock.advance(5000);
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    const id = game.current.variants.enfant.qid;
    assert.ok(!seen.has(id), 'question répétée');
    seen.add(id);
    game.next(); game.next();
  }
});

test('pause : le chrono se fige et les points de vitesse restent justes', () => {
  const { game, clock } = make();
  const a = game.join({ name: 'A', level: 'enfant' });
  game.join({ name: 'B', level: 'enfant' });
  game.setConfig({ rounds: [{ type: 'culture', count: 1, theme: '' }] });
  game.start();
  clock.advance(5000);
  clock.advance(2000);
  game.pause();
  assert.strictEqual(game.answer(a.id, 0).reason, 'closed');
  clock.advance(60000);
  assert.strictEqual(game.phase, 'question');
  game.resume();
  game.answer(a.id, game.current.variants.enfant.correct);
  const s = game.players.get(a.id).score;
  assert.ok(s >= 945 && s <= 955, 'score après pause : ' + s); // 2 s écoulées sur 20
  clock.advance(18000);
  assert.strictEqual(game.phase, 'reveal');
});

test('blind test : même morceau pour tous, propositions selon le niveau', () => {
  const { game, clock } = make();
  const k = game.join({ name: 'K', level: 'enfant' });
  const a = game.join({ name: 'A', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'blindtest', count: 1, theme: '' }] });
  game.start();
  clock.advance(5000);
  const tv = game.tvView();
  assert.strictEqual(tv.question.media.kind, 'blindtest');
  assert.strictEqual(tv.question.answerLabel, null);
  assert.strictEqual(game.playerView(k.id).question.choices.length, 4);
  assert.strictEqual(game.playerView(a.id).question.choices.length, 8);
  for (const id of [k.id, a.id]) {
    const v = game.playerView(id).question;
    assert.strictEqual(new Set(v.choices).size, v.choices.length);
    assert.ok(v.choices.includes(game.current.answerLabel));
  }
});

test('buzzer : délais par niveau, verdicts, exclusion et chrono figé', () => {
  const { game, clock } = make();
  const kid = game.join({ name: 'Kid', level: 'enfant' });
  const ad1 = game.join({ name: 'Ad1', level: 'adulte' });
  const ad2 = game.join({ name: 'Ad2', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'buzzer', count: 2, source: 'zoom' }] });
  game.start();
  clock.advance(5000);
  assert.strictEqual(game.current.type, 'buzzer');
  assert.strictEqual(game.buzz(ad1.id).reason, 'early'); // adultes : 4 s d'attente
  clock.advance(4100);
  assert.ok(game.buzz(ad1.id).ok);
  assert.strictEqual(game.buzz(kid.id).reason, 'taken');
  // Le chrono est figé pendant la réponse.
  clock.advance(120000);
  assert.strictEqual(game.phase, 'question');
  assert.strictEqual(game.playerView(ad1.id).question.buzz.mine, true);
  game.judge(false);
  assert.strictEqual(game.buzz(ad1.id).reason, 'excluded');
  assert.strictEqual(game.players.get(ad1.id).score, 0);
  assert.ok(game.buzz(kid.id).ok);
  game.judge(true);
  assert.strictEqual(game.phase, 'reveal');
  const s = game.players.get(kid.id).score;
  assert.ok(s > 900 && s <= 1000, 'score buzzer : ' + s); // ~4 s écoulées sur 30
  assert.strictEqual(game.tvView().question.answerLabel, game.current.answerLabel);
  clock.advance(8000);
  // Deuxième question : tout le monde se trompe → révélation.
  clock.advance(4100);
  for (const p of [kid, ad1, ad2]) { assert.ok(game.buzz(p.id).ok); game.judge(false); }
  clock.advance(900);
  assert.strictEqual(game.phase, 'reveal');
  assert.throws(() => game.judge(true), /Personne/);
});

test('équipes : le score est la moyenne des membres', () => {
  const { game } = make();
  game.setConfig({ mode: 'equipes', teamCount: 2 });
  const a = game.join({ name: 'A', team: 't0' });
  const b = game.join({ name: 'B', team: 't0' });
  const c = game.join({ name: 'C', team: 't1' });
  game.updatePlayer(a.id, { scoreDelta: 1000 });
  game.updatePlayer(b.id, { scoreDelta: 0 });
  game.updatePlayer(c.id, { scoreDelta: 700 });
  const r = game.ranking();
  assert.strictEqual(r.teams[0].id, 't1');
  assert.strictEqual(r.teams[1].score, 500);
});

test('animateur : passer la manche, terminer, nouvelle partie, mode manuel', () => {
  const { game, clock } = make();
  const a = game.join({ name: 'A' });
  game.setConfig({ rounds: [{ type: 'culture', count: 3 }, { type: 'zoom', count: 2 }], autoAdvance: false });
  assert.throws(() => game.setConfig({ rounds: [] }), /au moins une manche/);
  game.start();
  clock.advance(5000);
  game.next();
  assert.strictEqual(game.phase, 'reveal');
  clock.advance(600000);
  assert.strictEqual(game.phase, 'reveal', 'en manuel, la révélation attend l’animateur');
  game.skipRound();
  assert.strictEqual(game.phase, 'scores');
  game.next();
  assert.strictEqual(game.roundIndex, 1);
  assert.throws(() => game.setConfig({ mode: 'equipes' }), /avant de lancer/);
  game.endGame();
  assert.strictEqual(game.phase, 'final');
  game.updatePlayer(a.id, { scoreDelta: 300 });
  game.backToLobby();
  assert.strictEqual(game.phase, 'lobby');
  assert.strictEqual(game.players.get(a.id).score, 0);
  assert.strictEqual(clock.pending(), 0, 'aucune minuterie ne doit rester');
});

test('un joueur qui se déconnecte ne bloque pas la question', () => {
  const { game, clock } = make();
  const a = game.join({ name: 'A', level: 'enfant' });
  const b = game.join({ name: 'B', level: 'enfant' });
  game.setConfig({ rounds: [{ type: 'culture', count: 1 }] });
  game.start();
  clock.advance(5000);
  game.answer(a.id, 0);
  game.disconnect(b.id);
  clock.advance(1300);
  assert.strictEqual(game.phase, 'reveal');
});

// Répond juste (ou faux) pour un joueur sur la question en cours.
function reply(game, id, good) {
  const p = game.players.get(id);
  const v = game.current.variants[p.level];
  const removed = game.current.fifty[id] || [];
  const wrong = v.choices.map((_, i) => i).find((i) => i !== v.correct && !removed.includes(i));
  return game.answer(id, good ? v.correct : wrong);
}
// Avance l'horloge jusqu'à la phase voulue (au dixième de seconde près).
function until(game, clock, phase, max = 120000) {
  for (let t = 0; t < max && game.phase !== phase; t += 100) clock.advance(100);
  assert.strictEqual(game.phase, phase);
}

test('bonus : question en or ×2 et finale ×3', () => {
  const { game, clock } = make({ bonuses: ['gold', 'finale'] });
  const a = game.join({ name: 'A', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 3 }, { type: 'culture', count: 1 }] });
  game.start();
  assert.strictEqual(game.goldIdx.size, 1, 'une question en or dans une manche de 3');
  const goldAt = [...game.goldIdx][0];
  clock.advance(5000);
  const pts = [];
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(game.current.gold, i === goldAt);
    const before = game.players.get(a.id).score;
    reply(game, a.id, true);
    pts.push(game.players.get(a.id).score - before);
    clock.advance(1300);
    if (i < 2) until(game, clock, 'question');
  }
  assert.ok(pts[goldAt] > 1950, 'question en or : ' + pts);
  assert.ok(pts.filter((x, i) => i !== goldAt).every((x) => x > 975 && x <= 1000), 'autres : ' + pts);
  until(game, clock, 'question');
  assert.ok(game.current.finale);
  const before = game.players.get(a.id).score;
  reply(game, a.id, true);
  const got = game.players.get(a.id).score - before;
  assert.ok(got > 2900 && got <= 6000, 'finale ×3 : ' + got);
});

test('bonus : série en feu (+100 à 3, +250 à 5), remise à zéro sur une erreur', () => {
  const { game, clock } = make({ bonuses: ['streak'] });
  const a = game.join({ name: 'Léa', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 7 }] });
  game.start();
  clock.advance(5000);
  const extra = [];
  for (let i = 0; i < 7; i++) {
    reply(game, a.id, i !== 5);
    clock.advance(1300);
    extra.push((game.current.extras[a.id] || []).reduce((n, e) => n + e.pts, 0));
    if (i === 2) assert.strictEqual(game.current.events[0].type, 'fire');
    if (i < 6) until(game, clock, 'question');
  }
  assert.deepStrictEqual(extra, [0, 0, 100, 0, 250, 0, 0]);
  assert.strictEqual(game.players.get(a.id).streak, 1);
});

test('jokers : double mise, 50/50 et vol', () => {
  const { game, clock } = make({ bonuses: ['double', 'fifty', 'steal'] });
  const a = game.join({ name: 'A', level: 'adulte' });
  const b = game.join({ name: 'B', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 4 }] });
  game.start();
  // Double mise armée pendant l'annonce : réponse juste ×2.
  game.useJoker(a.id, 'double');
  game.useJoker(a.id, 'double'); // second appui : on se ravise
  assert.strictEqual(game.players.get(a.id).armedDouble, false);
  game.useJoker(a.id, 'double');
  clock.advance(5000);
  assert.ok(game.current.doubles.has(a.id));
  assert.throws(() => game.useJoker(b.id, 'double'), /avant de voir/);
  reply(game, a.id, true);
  reply(game, b.id, false);
  assert.ok(game.players.get(a.id).score > 1950);
  clock.advance(1300);
  until(game, clock, 'question');
  // 50/50 : la moitié des mauvaises réponses disparaît, et on ne peut plus les choisir.
  game.useJoker(b.id, 'fifty');
  const removed = game.current.fifty[b.id];
  const v = game.current.variants.adulte;
  assert.strictEqual(removed.length, Math.min(Math.ceil((v.choices.length - 1) / 2), v.choices.length - 2));
  assert.ok(!removed.includes(v.correct));
  assert.strictEqual(game.answer(b.id, removed[0]).ok, false);
  assert.throws(() => game.useJoker(b.id, 'fifty'), /déjà utilisé/);
  // Vol : B répond juste et prend 200 points à A, juste devant lui.
  game.useJoker(b.id, 'steal');
  reply(game, b.id, true);
  reply(game, a.id, false);
  const sa = game.players.get(a.id).score;
  const sbBefore = game.players.get(b.id).score;
  clock.advance(1300);
  assert.strictEqual(game.players.get(a.id).score, sa - 200);
  assert.strictEqual(game.players.get(b.id).score, sbBefore + 200);
  assert.strictEqual(game.current.events[0].type, 'steal');
  // Double mise ratée : −300 (B a encore la sienne).
  game.useJoker(b.id, 'double');
  until(game, clock, 'question');
  assert.ok(game.current.doubles.has(b.id));
  const sb = game.players.get(b.id).score;
  reply(game, b.id, false);
  reply(game, a.id, false);
  clock.advance(1300);
  assert.strictEqual(game.players.get(b.id).score, sb - 300);
});

test('bonus : remontada à mi-partie et pari final', () => {
  const { game, clock } = make({ bonuses: ['remontada', 'bet', 'double'] });
  const ps = ['A', 'B', 'C', 'D'].map((n) => game.join({ name: n, level: 'adulte' }));
  game.setConfig({ rounds: [{ type: 'culture', count: 1 }, { type: 'culture', count: 2 }] });
  game.start();
  clock.advance(5000);
  reply(game, ps[0].id, true);
  for (const p of ps.slice(1)) reply(game, p.id, false);
  clock.advance(1300);
  until(game, clock, 'intro');
  assert.strictEqual(game.announce.type, 'remontada');
  assert.deepStrictEqual(game.announce.players.map((p) => p.name).sort(), ['B', 'C', 'D']);
  assert.strictEqual(game.players.get(ps[1].id).jokers.double, 2);
  until(game, clock, 'question');
  for (const p of ps) reply(game, p.id, p === ps[1]);
  clock.advance(1300);
  until(game, clock, 'bet');
  assert.throws(() => game.placeBet(ps[0].id, 0.8), /impossible/);
  game.placeBet(ps[0].id, 0.5);
  game.placeBet(ps[1].id, 0.5);
  const s0 = game.players.get(ps[0].id).score;
  const s1 = game.players.get(ps[1].id).score;
  until(game, clock, 'question');
  assert.ok(game.current.bet);
  reply(game, ps[0].id, false);
  reply(game, ps[1].id, true);
  reply(game, ps[2].id, false);
  reply(game, ps[3].id, false);
  clock.advance(1300);
  assert.strictEqual(game.players.get(ps[0].id).score, s0 - Math.round(s0 * 0.5));
  assert.ok(game.players.get(ps[1].id).score > s1 + Math.round(s1 * 0.5));
});

test('animateur : points à tous, question en or décrétée, gel, annulation, buzzer surprise, message', () => {
  const { game, clock } = make();
  const a = game.join({ name: 'A', level: 'adulte' });
  const b = game.join({ name: 'B', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 3 }] });
  game.start();
  game.scoreAll(100);
  assert.strictEqual(game.players.get(b.id).score, 100);
  until(game, clock, 'question');
  reply(game, a.id, true);
  const before = game.players.get(a.id).score;
  assert.strictEqual(game.declareGold(), 'now');
  assert.ok(game.players.get(a.id).score - 100 > (before - 100) * 1.9, 'points recalculés');
  // Gel : B ne peut plus répondre, et la question se termine sans lui.
  assert.strictEqual(game.freeze(b.id), 'now');
  assert.strictEqual(reply(game, b.id, true).reason, 'frozen');
  clock.advance(1300);
  assert.strictEqual(game.phase, 'reveal');
  // Annulation : retour aux scores d'avant la question.
  game.cancelQuestion();
  assert.strictEqual(game.players.get(a.id).score, 100);
  assert.ok(game.current.cancelled);
  game.surpriseBuzzer(3);
  assert.strictEqual(game.rounds[1].type, 'buzzer');
  game.setTvMessage('Pause dessert ! 🍰');
  assert.strictEqual(game.tvView().tvMessage.text, 'Pause dessert ! 🍰');
  game.setTvMessage('');
  assert.strictEqual(game.tvMessage, null);
  game.giveJoker(b.id, 'steal');
  assert.strictEqual(game.players.get(b.id).jokers.steal, 2);
});

test('défi « Dessine ou mime » : bonus misé, trouvé ou raté, puis la partie reprend', () => {
  const { game, clock } = make({ bonuses: ['streak', 'challenge'] });
  const a = game.join({ name: 'Léa', level: 'enfant' });
  const b = game.join({ name: 'Tom', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 5 }] });
  game.start();
  until(game, clock, 'question');
  for (let i = 0; i < 3; i++) {
    reply(game, a.id, true);
    reply(game, b.id, false);
    clock.advance(1300);
    if (i < 2) until(game, clock, 'question');
  }
  assert.strictEqual(game.players.get(a.id).challengeStake, 100);
  assert.ok(game.playerView(a.id).challengeOffer);
  game.acceptChallenge(a.id);
  until(game, clock, 'challenge');
  const view = game.challengeView(a.id);
  assert.ok(view.word && view.mine);
  assert.strictEqual(game.challengeView(b.id).word, null, 'les autres ne voient pas le mot');
  game.chooseChallengeMode(a.id, 'draw');
  assert.strictEqual(game.challenge.step, 'play');
  assert.strictEqual(game.challengeBuzz(a.id).ok, false);
  assert.ok(game.challengeBuzz(b.id).ok);
  const sa = game.players.get(a.id).score;
  const sb = game.players.get(b.id).score;
  game.judgeChallenge(true);
  assert.strictEqual(game.players.get(a.id).score, sa + 100, 'bonus doublé');
  assert.strictEqual(game.players.get(b.id).score, sb + 300);
  clock.advance(7000);
  assert.strictEqual(game.phase, 'question', 'la partie reprend');
  assert.strictEqual(game.questionIndex, 3);
  // Défi lancé par l'animateur, raté : rien à perdre.
  clock.advance(60000);
  game.hostChallenge(b.id);
  clock.advance(20000);
  assert.strictEqual(game.challenge.mode, 'draw', 'dessin par défaut');
  const s2 = game.players.get(b.id).score;
  clock.advance(60000);
  assert.strictEqual(game.challenge.step, 'done');
  assert.strictEqual(game.players.get(b.id).score, s2);
});

test('manche Bluff : inventions, vote, points pour la vérité et pour chaque piégé', () => {
  const { game, clock } = make();
  const [a, b, c] = ['A', 'B', 'C'].map((n) => game.join({ name: n, level: 'adulte' }));
  game.setConfig({ rounds: [{ type: 'bluff', count: 1 }] });
  game.start();
  until(game, clock, 'question');
  const q = game.current;
  assert.throws(() => game.bluffWrite(a.id, q.truth.toUpperCase()), /vraie réponse/);
  game.bluffWrite(a.id, 'Une invention de A');
  game.bluffWrite(b.id, 'Une invention de B');
  game.bluffWrite(c.id, 'une invention de b !'); // identique à celle de B : regroupée
  clock.advance(1100);
  assert.strictEqual(q.step, 'vote');
  const idx = (t) => q.options.findIndex((o) => o.text === t);
  const truth = q.options.findIndex((o) => o.truth);
  assert.strictEqual(game.answer(a.id, idx('Une invention de A')).reason, 'own');
  game.answer(a.id, idx('Une invention de B'));
  game.answer(b.id, truth);
  game.answer(c.id, idx('Une invention de A'));
  clock.advance(1100);
  assert.strictEqual(game.phase, 'reveal');
  assert.strictEqual(game.players.get(b.id).score, 1000 + 500, 'B : vérité + a piégé A');
  assert.strictEqual(game.players.get(c.id).score, 500, 'C coauteur piège A aussi');
  assert.strictEqual(game.players.get(a.id).score, 500, 'A a piégé C');
});

test('manche La bombe : passer la bombe en répondant juste, explosion à la fin de la mèche', () => {
  const { game, clock } = make();
  const ps = ['A', 'B', 'C'].map((n) => game.join({ name: n, level: 'ado' }));
  game.setConfig({ rounds: [{ type: 'bombe', count: 1 }] });
  game.start();
  until(game, clock, 'question');
  const q = game.current;
  const first = q.holder;
  const notHolder = ps.find((p) => p.id !== first);
  assert.strictEqual(game.answer(notHolder.id, 0).ok, false);
  game.answer(first, (q.sub.correct + 1) % q.sub.choices.length);
  assert.strictEqual(q.holder, first, 'mauvaise réponse : on garde la bombe');
  game.answer(first, q.sub.correct);
  assert.notStrictEqual(q.holder, first);
  assert.strictEqual(game.players.get(first).score, 200);
  const victim = q.holder;
  game.players.get(victim).score = 1000;
  clock.advance(q.fuse);
  assert.strictEqual(game.phase, 'reveal');
  assert.strictEqual(q.exploded.id, victim);
  assert.strictEqual(game.players.get(victim).score, 700);
});

test('manche famille : réponses secrètes puis « qui a répondu ça ? »', () => {
  const { game, clock } = make();
  const ps = ['Papa', 'Maman', 'Léo'].map((n) => game.join({ name: n, level: 'adulte' }));
  game.setConfig({ rounds: [{ type: 'famille', count: 5 }], familyPrompts: ['Ton plat préféré ?'] });
  game.start();
  until(game, clock, 'collect');
  assert.strictEqual(game.collectView(ps[0].id).prompt, 'Ton plat préféré ?');
  game.familyAnswer(ps[0].id, 'Les lasagnes');
  game.familyAnswer(ps[1].id, 'La raclette');
  game.familyAnswer(ps[2].id, 'Les frites');
  clock.advance(1300);
  assert.strictEqual(game.phase, 'question');
  const q = game.current;
  assert.match(q.variants.adulte.text, /Qui a répondu « .+ » à « Ton plat préféré \? »/);
  assert.strictEqual(game.answer(q.author, 0).reason, 'author');
  const v = q.variants.adulte;
  assert.strictEqual(v.choices[v.correct], game.players.get(q.author).name);
  let n = 1;
  for (let t = 0; t < 400 && game.phase !== 'scores'; t++) { const id = game.current && game.current.id; clock.advance(500); if (game.phase === 'question' && game.current.id !== id) n++; }
  assert.strictEqual(n, 3, 'autant de questions que de réponses recueillies');
});

test('manche photo mystère : la photo de l’animateur se joue au buzzer', () => {
  const { game, clock } = make();
  const a = game.join({ name: 'A', level: 'adulte' });
  assert.ok(game.availability().mystere);
  game.setConfig({ rounds: [{ type: 'mystere', count: 1 }] });
  game.start();
  until(game, clock, 'question');
  assert.strictEqual(game.current.media.src, '/media/mystere/a.jpg');
  clock.advance(5000);
  assert.ok(game.buzz(a.id).ok);
  game.judge(true);
  assert.strictEqual(game.phase, 'reveal');
  assert.strictEqual(game.tvView().question.answerLabel, 'La passoire');
});

test('vidéo des règles au lancement, passable, et animations des moments spéciaux', () => {
  const { game, clock } = make({ bonuses: ['rules', 'double', 'fifty'] });
  const a = game.join({ name: 'Léa', level: 'enfant' });
  game.join({ name: 'Tom', level: 'adulte' });
  game.start();
  assert.strictEqual(game.phase, 'rules');
  game.next(); // « Passer »
  assert.strictEqual(game.phase, 'intro');
  const { game: g2, clock: c2 } = make({ bonuses: ['rules'] });
  g2.join({ name: 'Zoé', level: 'ado' });
  g2.start();
  c2.advance(45000);
  assert.strictEqual(g2.phase, 'intro');
  // Les jokers et pouvoirs de l'animateur sont annoncés à la télé, avec le prénom.
  game.useJoker(a.id, 'double');
  clock.advance(5000);
  assert.strictEqual(game.phase, 'question');
  game.useJoker(a.id, 'fifty');
  game.scoreAll(100);
  const fx = game.tvView().fx;
  assert.deepStrictEqual(fx.map((f) => f.kind), ['double', 'fifty', 'scoreAll']);
  assert.strictEqual(fx[0].name, 'Léa');
  assert.ok(fx[1].n > fx[0].n);
});

test('cadeau surprise : garder 500 pts, boîte mystère, chrono réduit 3 questions, interrupteur des bonus', () => {
  const { game, clock } = make({ bonuses: ['gift'] });
  const a = game.join({ name: 'Léa', level: 'adulte' });
  const b = game.join({ name: 'Tom', level: 'adulte' });
  game.start();
  clock.advance(5000);
  assert.strictEqual(game.phase, 'question');
  assert.throws(() => game.giveGift(a.id), /entre deux questions/);
  game.next();
  assert.strictEqual(game.phase, 'reveal');
  game.giveGift(a.id);
  assert.throws(() => game.giveGift(a.id), /déjà un cadeau/);
  assert.strictEqual(game.playerView(a.id).me.gift.offer, 500);
  const before = a.score;
  game.giftChoose(a.id, 'keep');
  assert.strictEqual(a.score, before + 500);
  // Sans réponse, on garde l'offre au bout de 20 s.
  game.giveGift(b.id);
  const bScore = b.score;
  clock.advance(15000);
  assert.strictEqual(b.score, bScore + 500);
  assert.strictEqual(b.gift, null);
  // Boîte mystère : tirage « chrono réduit » (le dernier de la liste).
  game.rnd = () => 0.999;
  game.giveGift(a.id);
  const r = game.giftChoose(a.id, 'open');
  assert.strictEqual(r.outcome, 'short');
  assert.strictEqual(a.shortLeft, 3);
  assert.deepStrictEqual(game.tvView().fx.slice(-1)[0].kind, 'giftOpen');
  // Les 3 questions suivantes : 30 % de temps en moins, puis retour à la normale.
  let shortCount = 0;
  for (let i = 0; i < 6 && game.phase !== 'final'; i++) {
    while (game.phase !== 'question' && game.phase !== 'final') game.next();
    if (game.phase === 'final') break;
    const q = game.current;
    if (q.short && q.short.has(a.id)) {
      shortCount++;
      const v = game.playerView(a.id);
      assert.ok(v.questionMs < q.duration);
      clock.advance(Math.round(q.duration * 0.8));
      assert.strictEqual(game.answer(a.id, 0).reason, 'late');
    }
    game.next();
  }
  assert.strictEqual(shortCount, 3);
  // Interrupteur général : sans bonus, tout est coupé, et les choix reviennent quand on le rallume.
  game.backToLobby();
  game.setConfig({ bonusesOn: false });
  assert.strictEqual(game.bonuses.gift, false);
  game.setConfig({ bonusesOn: true });
  assert.strictEqual(game.bonuses.gift, true);
});

test('photo mystère : gros plan + plan large, avec les fausses réponses de l’animateur', () => {
  const { game, clock } = make({ content: { mystery: [{ id: 'myst-b', src: '/media/mystere/b.jpg', wide: '/media/mystere/b2.jpg', answer: 'Une râpe', decoys: ['Un tamis', 'Une passoire', 'Un entonnoir'] }] } });
  const a = game.join({ name: 'Léa', level: 'enfant' });
  game.setConfig({ rounds: [{ type: 'mystere', count: 1 }] });
  game.start();
  clock.advance(5000);
  const q = game.current;
  assert.strictEqual(q.buzz, undefined);
  assert.deepStrictEqual(q.media, { kind: 'photo2', src: '/media/mystere/b.jpg', wide: '/media/mystere/b2.jpg' });
  const v = game.playerView(a.id).question;
  assert.strictEqual(v.choices.length, 4);
  assert.ok(v.choices.includes('Une râpe'));
  assert.ok(game.answer(a.id, v.choices.indexOf('Une râpe')).ok);
  assert.ok(a.score > 0);
});

test('difficultés : plusieurs cochées à la fois, et niveau expert', () => {
  const extra = Array.from({ length: 6 }, (_, i) => ({ id: 'exp' + i, theme: 'Histoire', level: 'adulte', q: 'Question expert ' + i + ' ?', choices: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], answer: 0, info: '', difficulty: 4 }));
  const base = lib().questions;
  const { game, clock } = make({ content: { questions: [...base, ...extra] } });
  const a = game.join({ name: 'Léa', level: 'adulte' });
  game.setConfig({ rounds: [{ type: 'culture', count: 12, theme: '' }], autoAdvance: false, difficulty: { adulte: [2, 3] } });
  assert.deepStrictEqual(game.difficulty.adulte, [2, 3]);
  game.start();
  clock.advance(5000);
  const seen = new Set();
  for (let i = 0; i < 12; i++) { seen.add(game.current.variants.adulte.difficulty); game.next(); game.next(); }
  assert.deepStrictEqual([...seen].sort(), [2, 3]);
  game.backToLobby();
  game.setConfig({ rounds: [{ type: 'culture', count: 2, theme: '' }], difficulty: { adulte: [4] } });
  assert.strictEqual(game.difficulty.adulte, 4);
  game.start();
  clock.advance(5000);
  assert.strictEqual(game.current.variants.adulte.difficulty, 4);
  const v = game.current.variants.adulte;
  game.answer(a.id, v.correct);
  assert.ok(a.score >= 1250 && a.score <= 2500, 'expert rapporte ×2,5');
});

test('expert pour les ados et palmarès de fin', () => {
  const { game, clock } = make();
  const a = game.join({ name: 'Ado', level: 'ado' });
  const b = game.join({ name: 'Bob', level: 'ado' });
  game.setConfig({ rounds: [{ type: 'culture', count: 6, theme: '' }], autoAdvance: false, difficulty: { ado: [4] }, bonuses: { rules: false, gift: false, bet: false } });
  game.start();
  clock.advance(5000);
  for (let i = 0; i < 6; i++) {
    const v = game.current.variants.ado;
    assert.strictEqual(v.difficulty, 4, 'les ados reçoivent des questions Expert');
    assert.strictEqual(v.choices.length, 6, 'avec le nombre de propositions des ados');
    clock.advance(1000);
    game.answer(a.id, v.correct);
    game.answer(b.id, (v.correct + 1) % v.choices.length);
    game.next(); game.next();
    if (game.phase === 'scores') game.next();
    if (game.phase === 'intro') clock.advance(8000);
  }
  while (game.phase !== 'final') game.next();
  const awards = game.tvView().awards;
  const serie = awards.find((x) => x.title === 'Plus longue série');
  assert.ok(serie && serie.name === 'Ado' && /6/.test(serie.detail), 'la série de 6 revient à Ado');
  assert.ok(awards.find((x) => x.title === 'Le plus précis').name === 'Ado');
  assert.ok(awards.every((x) => x.name !== 'Bob'), 'aucun prix sans exploit');
});

console.log('Contrôle du 21 décembre : pannes corrigées');

const buzzGame = (n = 2) => {
  const { game, clock } = make();
  const ps = Array.from({ length: n }, (_, i) => game.join({ name: 'P' + i, level: 'enfant' }));
  game.setConfig({ rounds: [{ type: 'buzzer', count: 2, source: 'zoom' }] });
  game.start();
  until(game, clock, 'question');
  return { game, clock, ps };
};

test('buzzer : le joueur qui a buzzé quitte la partie, la question continue', () => {
  const { game, clock, ps } = buzzGame(3);
  clock.advance(1000);
  assert.ok(game.buzz(ps[0].id).ok);
  game.kick(ps[0].id);
  assert.strictEqual(game.current.buzz.current, null, 'plus personne n’a la main');
  assert.ok(game.buzz(ps[1].id).ok, 'les autres peuvent buzzer');
  game.judge(false);
  clock.advance(60000);
  assert.ok(game.questionIndex > 0 || game.phase !== 'question', 'le chrono est reparti');
});

test('buzzer : le verdict rendu pendant une pause ne bloque pas la partie', () => {
  for (const ok of [true, false]) {
    const { game, clock, ps } = buzzGame(2);
    clock.advance(1000);
    game.buzz(ps[0].id);
    game.pause();
    clock.advance(60000);
    game.judge(ok);
    game.resume();
    assert.ok(game.phaseEndsAt, 'le chrono est de nouveau visible');
    clock.advance(60000);
    assert.ok(game.phase !== 'question' || game.questionIndex > 0, 'la partie avance après un verdict ' + ok);
  }
});

test('buzzer : pause puis reprise pendant qu’un joueur répond, le verdict reste possible et le chrono juste', () => {
  const { game, clock, ps } = buzzGame(2);
  clock.advance(1000);
  game.buzz(ps[0].id);
  game.pause();
  clock.advance(5000);
  game.resume();
  game.judge(true);
  assert.ok(Math.abs(game.current.answers[ps[0].id].ms - 1000) < 5, 'temps de réaction : ' + game.current.answers[ps[0].id].ms);
});

test('défi : passer la manche ou terminer referme le défi, on peut en relancer un', () => {
  const { game, clock } = make({ bonuses: ['challenge'] });
  const [a, b] = ['A', 'B'].map((n) => game.join({ name: n, level: 'adulte' }));
  game.setConfig({ rounds: [{ type: 'culture', count: 1 }, { type: 'culture', count: 1 }] });
  game.start();
  until(game, clock, 'intro');
  game.hostChallenge(a.id);
  game.skipRound();
  assert.strictEqual(game.challenge, null);
  game.hostChallenge(b.id);
  assert.strictEqual(game.phase, 'challenge');
  game.endGame();
  assert.strictEqual(game.challenge, null);
});

test('défi : le joueur qui propose une réponse, ou celui qui dessine, quitte la partie', () => {
  const { game, clock } = make({ bonuses: ['challenge'] });
  const [a, b] = ['A', 'B', 'C'].map((n) => game.join({ name: n, level: 'adulte' }));
  game.start();
  until(game, clock, 'intro');
  game.hostChallenge(a.id);
  game.chooseChallengeMode(a.id, 'mime');
  assert.ok(game.challengeBuzz(b.id).ok);
  game.kick(b.id);
  assert.strictEqual(game.challenge.buzz.current, null);
  assert.ok(game.phaseEndsAt, 'le chrono du défi repart');
  game.kick(a.id);
  assert.strictEqual(game.challenge.step, 'done');
});

test('bombe : elle change de mains si son porteur part ou est gelé', () => {
  for (const act of ['kick', 'disconnect', 'freeze']) {
    const { game, clock } = make();
    ['A', 'B', 'C'].forEach((n) => game.join({ name: n, level: 'ado' }));
    game.setConfig({ rounds: [{ type: 'bombe', count: 1 }] });
    game.start();
    until(game, clock, 'question');
    const h = game.current.holder;
    game[act](h);
    assert.notStrictEqual(game.current.holder, h, act);
    assert.ok(game.players.get(game.current.holder).connected);
  }
  // Un joueur gelé d'avance ne reçoit pas la bombe.
  for (let i = 0; i < 12; i++) {
    const { game, clock } = make();
    const [a] = ['A', 'B'].map((n) => game.join({ name: n, level: 'ado' }));
    game.setConfig({ rounds: [{ type: 'bombe', count: 1 }] });
    game.start();
    game.freeze(a.id);
    until(game, clock, 'question');
    assert.notStrictEqual(game.current.holder, a.id);
  }
});

test('buzzer surprise : la manche ajoutée disparaît à la partie suivante', () => {
  const { game, clock } = make();
  game.join({ name: 'A', level: 'adulte' });
  const n = game.rounds.length;
  game.start();
  until(game, clock, 'intro');
  game.surpriseBuzzer(3);
  assert.strictEqual(game.rounds.length, n + 1);
  game.endGame();
  game.backToLobby();
  assert.strictEqual(game.rounds.length, n);
});

test('cadeau : pas de points qui tombent après l’affichage du podium', () => {
  const { game, clock } = make({ bonuses: ['gift'] });
  const a = game.join({ name: 'A', level: 'adulte' });
  game.start();
  until(game, clock, 'intro');
  game.giveGift(a.id);
  game.endGame();
  const s = game.players.get(a.id).score;
  assert.strictEqual(s, 500, 'le cadeau est réglé avant le podium');
  clock.advance(20000);
  assert.strictEqual(game.players.get(a.id).score, s);
});

test('boîte mystère : tous les effets sortent, sans répétition proche, et le chrono réduit reste rare', () => {
  const { game, clock } = make({ bonuses: ['gift'] });
  const a = game.join({ name: 'A', level: 'adulte' });
  game.join({ name: 'B', level: 'adulte' });
  game.start();
  until(game, clock, 'intro');
  const seen = [];
  for (let i = 0; i < 6000; i++) {
    game.giveGift(a.id);
    seen.push(game.giftChoose(a.id, 'open').outcome);
  }
  assert.strictEqual(new Set(seen).size, 12);
  seen.forEach((k, i) => assert.ok(!seen.slice(Math.max(0, i - 6), i).includes(k), `${k} revient trop vite`));
  const share = seen.filter((k) => k === 'short').length / seen.length;
  assert.ok(share > 0.02 && share < 0.075, `chrono réduit : ${share}`);
  if (process.env.SHOW) console.log(Object.entries(seen.reduce((o, k) => ({ ...o, [k]: (o[k] || 0) + 1 }), {})).map(([k, n]) => `${k} ${(n / 60).toFixed(1)}%`).join(', '));
  // Un effet récent reste écarté à la partie suivante.
  game.backToLobby();
  assert.deepStrictEqual(game.recentBoxes, seen.slice(-6));
});

test('boîte mystère : la prochaine bonne réponse compte triple, une seule fois', () => {
  const { game, clock } = make({ bonuses: ['gift'] });
  const a = game.join({ name: 'A', level: 'adulte' });
  game.start();
  until(game, clock, 'intro');
  a.boostNext = true;
  until(game, clock, 'question');
  assert.strictEqual(game.multiplier(game.current, a.id), 3);
  assert.strictEqual(a.boostNext, false);
  game.next();
  until(game, clock, 'question');
  assert.strictEqual(game.multiplier(game.current, a.id), 1);
});

test('famille : un joueur déconnecté ne fait pas attendre les autres', () => {
  const { game, clock } = make();
  const [a, b] = ['A', 'B'].map((n) => game.join({ name: n, level: 'adulte' }));
  game.setConfig({ rounds: [{ type: 'famille', count: 2 }] });
  game.start();
  until(game, clock, 'collect');
  game.familyAnswer(a.id, 'Les crêpes');
  game.disconnect(b.id);
  clock.advance(1300);
  assert.strictEqual(game.phase, 'question');
});

test('vidéo des règles : la pause fonctionne', () => {
  const { game, clock } = make({ bonuses: ['rules'] });
  game.join({ name: 'A', level: 'adulte' });
  game.start();
  assert.strictEqual(game.phase, 'rules');
  clock.advance(10000);
  game.pause();
  clock.advance(120000);
  assert.strictEqual(game.phase, 'rules');
  game.resume();
  clock.advance(36000);
  assert.strictEqual(game.phase, 'intro');
});

test('blind test arrivé après le démarrage : il entre dans les manches proposées, sans toucher aux réglages choisis', () => {
  const tracks = lib().blindtest;
  const { game } = make({ content: { blindtest: [] } });
  assert.ok(!game.rounds.some((r) => r.type === 'blindtest'));
  game.content.blindtest = tracks;
  game.refreshDefaultRounds();
  assert.ok(game.rounds.some((r) => r.type === 'blindtest'));
  game.setConfig({ rounds: [{ type: 'culture', count: 3 }] });
  game.refreshDefaultRounds();
  assert.strictEqual(game.rounds.length, 1);
});

console.log(`${count} tests réussis`);
