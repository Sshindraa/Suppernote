/** Contrôle des règles du prototype : `node docs/design/reviews/salle-service-v1/verifier-regles.cjs` */
const assert = require('node:assert');
const s = require('./donnees.js');

const now = s.hm('19:45');
const list = s.reservationsAt(now);
const { tables } = s.PLANS[17];
const verdict = (id, size = 4) =>
  s.walkInVerdict(
    tables.find((t) => t.id === id),
    list,
    size,
    now,
  );

assert.equal(tables.length, 17);
assert.equal(
  tables.reduce((n, t) => n + t.capacity, 0),
  70,
);
assert.equal(verdict('T4').short, 'Promise 20:15'); // libre à l'œil, promise
assert.equal(verdict('T14').ok, true);
assert.equal(verdict('T19').ok, true); // la réservation commence quand le repas finit
assert.deepEqual(
  s.suggest(tables, list, 4, now).map((i) => i.table.id),
  ['T14', 'T19'],
);
assert.equal(s.suggest(tables, list, 8, now).length, 0);
assert.equal(verdict('T1', 2).ok, false); // occupée
assert.equal(s.reservationsAt(s.hm('18:45')).filter((r) => r.state === 'SEATED').length, 2);
// eslint-disable-next-line no-console
console.log('Règles : ok');
