'use strict';
// Joueurs simulés : rejoignent la partie et répondent tout seuls (pour les tests et les démonstrations).
const { io } = require('socket.io-client');
const URL = process.argv[2] || 'http://localhost:8090';
const N = { enfant: 4, ado: 6, adulte: 8 };
const NAMES = {
  enfant: ['Léa', 'Tom', 'Jade', 'Maximilien-Alex'],
  ado: ['Alexandre', 'Carla', 'Hugo', 'Inès', 'Noé', 'Manon'],
  adulte: ['Xavier', 'Barbara', 'Caroline', 'Stéphanie', 'Aksel', 'Anne-Marie', 'Yves', 'Jean-Christophe'],
};
const AV = ['🎅', '🤶', '🦌', '⛄', '🎄', '🌟', '🍪', '🎁', '🐧', '🦊', '🐻', '🐱', '🐶', '🦄', '🐸', '🐼', '🦁', '🐯'];
const fast = process.argv.includes('--fast');
let i = 0;
for (const level of Object.keys(N)) {
  for (let k = 0; k < N[level]; k++) {
    const name = NAMES[level][k];
    const avatar = AV[i++ % AV.length];
    const s = io(URL, { auth: { role: 'player' }, transports: ['websocket'] });
    let lastQ = null;
    s.on('connect', () => setTimeout(() => s.emit('join', { name, avatar, level }, () => {}), 100 + i * 60));
    s.on('state', (st) => {
      const q = st.question;
      if (st.phase !== 'question' || !q) return;
      if (q.buzz) {
        // Le buzzer se rejoue à chaque fois que la main est libre.
        if (q.buzz.current || q.buzz.excludedMe) return;
        const key = q.id + ':' + q.buzz.excluded.length;
        if (key === lastQ) return;
        lastQ = key;
        const wait = Math.max(0, q.buzz.unlockAt - st.serverNow) + 3000 + Math.random() * 6000;
        if (Math.random() < 0.6) setTimeout(() => s.emit('buzz', {}, () => {}), fast ? Math.max(3000, wait / 4) : wait);
        return;
      }
      if (q.id === lastQ) return;
      lastQ = q.id;
      // Une partie des joueurs ne répond pas, comme dans la vraie vie.
      if (Math.random() < 0.12) return;
      const delay = 800 + Math.random() * 9000;
      setTimeout(() => s.emit('answer', { choice: Math.floor(Math.random() * q.choices.length) }, () => {}), fast ? delay / 10 : delay);
    });
  }
}
console.log('bots prêts');
