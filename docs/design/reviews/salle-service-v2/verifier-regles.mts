/**
 * La règle de la maquette comparée au code du serveur (`unassigned-seating.ts`, en lecture seule),
 * aux instants complets.
 *   pnpm --filter @suppernote/api exec tsx ../../docs/design/reviews/salle-service-v2/verifier-regles.mts
 */
import assert from 'node:assert';
import { createRequire } from 'node:module';
const load = createRequire(import.meta.url);
const { hasSeatFor, isWindowBlocked, planUnassignedSeating } = load(
  '../../../../apps/api/src/modules/floor-plan/unassigned-seating.ts',
);
const S = load('./donnees.js');
const tables = S.PLANS[17].tables;
const seats = tables.map((t: any) => ({ ...t, sectionId: null }));
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 18, 0, 0, seconds));
const ids = (size: number, now: number, minutes: number) =>
  S.suggest(tables, S.reservationsAt(now), size, now, minutes).map((x: any) => x.table.id);

/** Le verdict du serveur pour un walk-in : conflit sur la table, puis blocage global. */
function server(tableId: string, size: number, now: number, minutes: number, options = {}) {
  const items = S.reservationsAt(now, options).map((r: any) => ({
    partySize: r.size,
    tableId: r.table ? r.table : null,
    start: at(r.start),
    end: at(r.end),
  }));
  const window = { start: at(now), end: at(now + minutes * 60) };
  const onTable = hasSeatFor(
    planUnassignedSeating(
      seats,
      items.filter((i: any) => i.tableId),
    ),
    seats.filter((t: any) => t.id === tableId),
    { ...window, partySize: size },
  );
  const fixed = { ...window, partySize: size, tableId };
  const blocked = isWindowBlocked(
    planUnassignedSeating(seats, [...items, fixed]),
    window.start,
    window.end,
  );
  return { onTable, blocked };
}

const H = S.hm('19:45');
assert.deepEqual(ids(4, H, 120), ['T14']);
assert.deepEqual(ids(4, H, 90), ['T14', 'T19']);
assert.deepEqual(ids(4, H + 1, 90), ['T14']);
assert.deepEqual(ids(5, H, 120), []);
assert.deepEqual(ids(7, H, 120), []);
assert.ok(ids(1, H, 120).includes('T14'));

/* Une durée entrante différente ne réécrit aucune réservation. */
assert.equal(S.reservationsAt(H).find((r: any) => r.id === 'bernard').end, S.hm('21:15') + 7200);

let compared = 0;
for (const now of [S.hm('18:45'), H, H + 1, S.hm('19:52'), S.hm('20:15')])
  for (const minutes of [90, 120])
    for (const size of [1, 2, 4, 5, 6, 7])
      for (const table of tables) {
        const list = S.reservationsAt(now);
        const mine = S.walkInVerdict(table, list, size, now, minutes);
        const theirs = server(table.id, size, now, minutes);
        /* Écart voulu : une table occupée le reste, même après la fin de son créneau. */
        if (mine.code !== 'occupied')
          assert.equal(mine.ok, theirs.onTable, `${table.id} ${now} ${size}`);
        compared++;
      }

assert.equal(server('T14', 4, H, 120).blocked, false, 'scénario principal sans blocage global');
assert.equal(server('T14', 4, H, 120, { blocked: true }).blocked, true, 'scène de refus global');
assert.equal(server('T14', 4, H, 90, { v1: true }).blocked, true, 'données de la V1');
console.log(`Règles : ok (${compared} verdicts comparés au code serveur)`);
