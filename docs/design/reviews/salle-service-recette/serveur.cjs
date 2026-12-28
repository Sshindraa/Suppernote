/**
 * Serveur fictif pour essayer la vraie page Salle : tout est en mémoire, aucune base, aucun envoi.
 * Les refus recopient ceux de `floor-plan.service.ts` et `table-allocation.service.ts`.
 *
 *   node serveur.cjs            le service est recalé sur l'heure de votre montre
 *   HEURE=19:45 node serveur.cjs   heure de service fixe (captures : l'horloge du navigateur suit)
 *
 * Pilotage, dans un autre onglet : /scene/service|petite|dense|minuit|complet, /role/lecture|patron,
 * /collegue/T14 (un collègue y installe 2 personnes), /panne/oui|non, /perdu (la prochaine
 * installation est enregistrée mais la réponse se perd), /jumeau (la prochaine installation se perd
 * et un autre appareil installe au même moment un groupe identique).
 */
const http = require('node:http');
const V2 = require('../salle-service-v2/donnees.js');

const PORT = Number(process.env.PORT || 4911);
const SITE = 'e2e-demo-restaurant';
const MEAL = 120;
const MIN = 60_000;
const S1945 = V2.hm('19:45');

let clockOffset = 0;
let state;
const now = () => Date.now() + clockOffset;
const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(ms);
const parisMidnight = (day) => {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const shown = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(utc);
  return utc - Number(shown) * 60 * MIN;
};

const room = (id, name, width, height, tables, extra = {}) => ({
  id,
  name,
  isDefault: true,
  isActive: true,
  width,
  height,
  sections: [{ id: 's', name: 'Salle', position: 0, tables: [] }],
  tables: tables.map((t) => ({
    id: t.id,
    name: t.id,
    capacity: t.capacity,
    minCapacity: t.minCapacity,
    isActive: true,
    sectionId: 's',
    positionX: t.x,
    positionY: t.y,
    width: t.w,
    height: t.h,
    rotation: 0,
    shape: t.shape,
  })),
  walls: [],
  ...extra,
});
const zone = (id, name, x, y, width, height) => ({ id, name, x, y, width, height, rotation: 0 });
const ROOMS = {
  service: () => room('p', 'Salle', 1130, 640, V2.PLANS[17].tables),
  petite: () =>
    room('p', 'Petite salle', 640, 420, [
      { ...V2.PLANS[2].tables[0], x: 60, y: 60 },
      { ...V2.PLANS[2].tables[1], x: 420, y: 60, id: 'T6' },
      { ...V2.PLANS[17].tables[1], id: 'T2', x: 60, y: 260, w: 170, h: 90 },
      { ...V2.PLANS[17].tables[1], id: 'T5', x: 400, y: 260, w: 170, h: 90 },
    ]),
  dense: () =>
    room(
      'p',
      'Salle, terrasse et étage',
      2140,
      1000,
      [
        ...V2.PLANS[40].tables,
        ...V2.PLANS[40].tables.slice(0, 15).map((t, i) => ({
          ...t,
          id: `E${i + 1}`,
          x: 1440 + (i % 4) * 166,
          y: 30 + Math.floor(i / 4) * 166,
        })),
      ],
      {
        zones: [
          zone('z1', 'Salle', 6, 0, 1330, 500),
          zone('z2', 'Terrasse', 6, 510, 1330, 340),
          zone('z3', 'Étage', 1420, 0, 690, 690),
        ],
      },
    ),
};
ROOMS.minuit = ROOMS.service;
ROOMS.complet = ROOMS.service;

const booking = (r, at) => ({
  id: r.id,
  tableId: r.table,
  startsAt: at(r.start),
  endsAt: at(r.end),
  seatedAt: r.state === 'SEATED' ? at(r.seatedAt) : null,
  partySize: r.size,
  customerName: r.name,
  state: r.state,
  isVip: Boolean(r.vip),
  reportedDelay: null,
});
const LATE = (id, name, table, from, size, seated = true) => ({
  id,
  name,
  table,
  size,
  start: from,
  end: from + MEAL * 60,
  state: seated ? 'SEATED' : 'CONFIRMED',
  seatedAt: seated ? from + 120 : undefined,
});

function load(scene) {
  const anchor = scene === 'minuit' ? 24 * 3600 + 20 * 60 : S1945;
  if (process.env.HEURE) {
    const [h, m] = (scene === 'minuit' ? '00:20' : process.env.HEURE).split(':').map(Number);
    const day = scene === 'minuit' ? dayOf(Date.now() + 24 * 60 * MIN) : dayOf(Date.now());
    clockOffset = parisMidnight(day) + (h * 60 + m) * MIN - Date.now();
  }
  const t0 = Math.floor(now() / MIN) * MIN;
  const at = (seconds) => t0 + (seconds - anchor) * 1000;
  const plan = ROOMS[scene]();
  let list;
  if (scene === 'minuit') {
    const h = (text) => V2.hm(text);
    list = [
      LATE('m1', 'Claire Martin', 'T2', h('22:30'), 4),
      LATE('m2', 'Paul Nguyen', 'T5', h('21:45'), 2),
      LATE('m3', 'Julie Roux', 'T7', h('23:00'), 4),
      LATE('m4', 'Sophie Leroy', 'T1', h('22:00'), 6),
      LATE('m5', 'Théo Colin', 'T16', h('23:45'), 4, false),
    ];
  } else {
    list = V2.reservationsAt(S1945).filter(
      (r) => !r.table || plan.tables.some((t) => t.id === r.table),
    );
    if (scene === 'petite')
      list = list
        .filter((r) => r.table && r.table !== 'T6')
        .concat([
          LATE('p1', 'Alexandrine de Montgolfier-Lavigne', 'T6', V2.hm('17:30'), 5),
          { ...LATE('p2', 'Nora Simon', 'T6', V2.hm('19:45') + 600, 4, false) },
        ]);
    if (scene === 'complet')
      // Cinq personnes sans table à 20 h : le serveur bloque alors tout passage.
      list.push({
        id: 'bloc',
        name: 'Groupe Vidal',
        table: null,
        start: V2.hm('20:00'),
        end: V2.hm('22:00'),
        size: 12,
        state: 'CONFIRMED',
      });
    if (scene === 'dense')
      list = list.concat(
        ['T23', 'T26', 'T29', 'T35', 'T38', 'E2', 'E3', 'E6', 'E9'].map((t, i) =>
          LATE(`d${i}`, `Client ${t}`, t, V2.hm('18:45') + i * 300, 2),
        ),
      );
  }
  state = {
    scene,
    plan,
    list: list.map((r) => booking(r, at)),
    role: 'OWNER',
    down: false,
    lose: false,
    twin: false,
    keys: new Map(),
  };
}

const ACTIVE = ['PENDING', 'CONFIRMED', 'SEATED'];
const overlaps = (r, from, to) => r.startsAt < to && r.endsAt > from;
const refuse = (status, error, code) => Object.assign(new Error(error), { status, code });
const tableOf = (id) => state.plan.tables.find((t) => t.id === id);
function blockedGlobally(from, to, ignoreId, taking) {
  const busy = state.list
    .filter((r) => r.tableId && r.id !== ignoreId && ACTIVE.includes(r.state))
    .concat(taking);
  const placed = [...busy];
  return state.list
    .filter((r) => !r.tableId && r.id !== ignoreId && ['PENDING', 'CONFIRMED'].includes(r.state))
    .some((r) => {
      const table = [...state.plan.tables]
        .sort((a, b) => a.capacity - b.capacity)
        .find(
          (t) =>
            t.capacity >= r.partySize &&
            t.minCapacity <= r.partySize &&
            !placed.some((p) => p.tableId === t.id && overlaps(p, r.startsAt, r.endsAt)),
        );
      if (table) placed.push({ ...r, tableId: table.id });
      return !table && overlaps(r, from, to);
    });
}
function assertFree({ tableId, partySize, from, to, ignoreId, seatingNow }) {
  if (blockedGlobally(from, to, ignoreId, { tableId, startsAt: from, endsAt: to }))
    throw refuse(409, 'Le créneau est bloqué globalement');
  const table = tableOf(tableId);
  if (!table) throw refuse(404, 'Table introuvable');
  if (table.capacity < partySize) throw refuse(400, 'Capacité insuffisante');
  if (table.minCapacity > partySize) throw refuse(400, 'Party size below table minimum');
  const others = state.list.filter((r) => r.tableId === tableId && r.id !== ignoreId);
  if (seatingNow && others.some((r) => r.state === 'SEATED'))
    throw refuse(409, 'Cette table est encore occupée. Libérez-la d’abord.', 'TABLE_OCCUPIED');
  if (others.some((r) => ACTIVE.includes(r.state) && overlaps(r, from, to)))
    throw refuse(409, 'Table non disponible sur ce créneau');
}
function seatWalkIn({ tableId, partySize, customerName, idempotencyKey }) {
  const from = now();
  const to = from + MEAL * MIN;
  assertFree({ tableId, partySize, from, to, seatingNow: true });
  // Comme le vrai serveur : la disponibilité passe avant la clé, un second envoi est donc refusé.
  if (state.keys.has(idempotencyKey)) return state.keys.get(idempotencyKey);
  const id = `sr-${state.list.length}-${from}`;
  state.list.push({
    id,
    tableId,
    partySize,
    startsAt: from,
    endsAt: to,
    seatedAt: from,
    customerName: customerName || 'Sans réservation',
    state: 'SEATED',
    isVip: false,
    reportedDelay: null,
    walkIn: true,
  });
  state.keys.set(idempotencyKey, id);
  return id;
}
const shown = (r) => ({
  ...r,
  tableName: r.tableId,
  sectionName: 'Salle',
  startsAt: new Date(r.startsAt).toISOString(),
  endsAt: new Date(r.endsAt).toISOString(),
  seatedAt: r.seatedAt ? new Date(r.seatedAt).toISOString() : null,
});

function write(method, path, body) {
  const [, id, action] = path.match(/floor-plan\/(?:reservations|walk-ins)\/([^/]+)\/?(.*)$/) || [];
  const found = state.list.find((r) => r.id === (id || path.match(/reservations\/([^/]+)\//)?.[1]));
  if (method === 'POST' && path.endsWith('/walk-ins')) return [201, { id: seatWalkIn(body) }];
  if (!found) throw refuse(404, 'Réservation introuvable');
  if (method === 'DELETE' && path.includes('/walk-ins/')) {
    if (!found.walkIn || found.state !== 'SEATED' || now() - found.startsAt > 2 * MIN)
      throw refuse(409, 'Cette installation ne peut plus être annulée : libérez la table.');
    state.list = state.list.filter((r) => r !== found);
    return [204];
  }
  if (action === 'state') {
    if (body.state === 'SEATED') {
      if (
        state.list.some((r) => r !== found && r.tableId === found.tableId && r.state === 'SEATED')
      )
        throw refuse(409, 'Cette table est encore occupée. Libérez-la d’abord.', 'TABLE_OCCUPIED');
      found.seatedAt = now();
    }
    found.state = body.state;
    return [204];
  }
  if (action === 'assign-table') {
    assertFree({
      tableId: body.tableId,
      partySize: found.partySize,
      from: found.startsAt,
      to: found.endsAt,
      ignoreId: found.id,
      seatingNow: found.state === 'SEATED',
    });
    found.tableId = body.tableId;
    return [204];
  }
  if (path.endsWith('/no-show')) {
    found.state = 'NO_SHOW';
    return [200, shown(found)];
  }
  throw refuse(501, 'Action non simulée dans cette démonstration.');
}

function read(url) {
  const path = url.pathname;
  const site = {
    id: SITE,
    name: 'La Cantine du Coin (fictif)',
    siteStatus: 'ACTIVE',
    isPrimary: true,
    role: state.role,
    timezone: 'Europe/Paris',
  };
  if (path.endsWith('/restaurants/sites')) return { activeSiteId: SITE, sites: [site] };
  if (path.endsWith(`/restaurants/${SITE}`))
    return { ...site, exposureSettings: { capacitySpecials: { serviceDurationMinutes: MEAL } } };
  if (path.endsWith('/entitlements')) return { restaurantId: SITE, capabilities: {} };
  if (path.endsWith('/floor-plans'))
    return [
      {
        id: 'p',
        name: state.plan.name,
        isDefault: true,
        isActive: true,
        tableCount: state.plan.tables.length,
      },
      { id: 'p2', name: 'Salon privé', isDefault: false, isActive: true, tableCount: 2 },
    ];
  if (path.endsWith('/suggest-table')) {
    const r = state.list.find((item) => path.includes(`/${item.id}/`));
    const suggestions = state.plan.tables
      .filter((t) => {
        if (t.id === r.tableId) return false;
        try {
          assertFree({
            tableId: t.id,
            partySize: r.partySize,
            from: r.startsAt,
            to: r.endsAt,
            ignoreId: r.id,
          });
          return true;
        } catch {
          return false;
        }
      })
      .sort((a, b) => a.capacity - b.capacity)
      .slice(0, 3)
      .map((t) => ({
        tableId: t.id,
        name: t.name,
        capacity: t.capacity,
        sectionId: 's',
        score: 1,
        reasons: [],
      }));
    return {
      tableId: suggestions[0]?.tableId ?? null,
      reason: suggestions.length ? '' : 'Aucune table disponible',
      suggestions,
    };
  }
  if (path.endsWith('/floor-plan/reservations')) {
    const date = url.searchParams.get('date');
    const start = parisMidnight(date);
    const carry = url.searchParams.has('carrySeated') && date === dayOf(now());
    return state.list
      .filter((r) => {
        if (!ACTIVE.includes(r.state)) return false;
        if (dayOf(r.startsAt) === date) return true;
        const recent = carry && r.startsAt < start && r.startsAt >= start - 12 * 60 * MIN;
        return recent && (r.state === 'SEATED' || (r.state === 'CONFIRMED' && r.endsAt > now()));
      })
      .sort((a, b) => a.startsAt - b.startsAt)
      .map(shown);
  }
  if (path.endsWith('/floor-plans/p2'))
    return room(
      'p2',
      'Salon privé',
      640,
      420,
      ROOMS.petite()
        .tables.slice(0, 2)
        .map((t, i) => ({
          ...t,
          id: `S${i + 1}`,
          x: t.positionX,
          y: t.positionY,
          w: t.width,
          h: t.height,
        })),
      { isDefault: false },
    );
  if (/\/floor-plans\/[^/]+$/.test(path) || path.endsWith('/floor-plan')) return state.plan;
  if (path.endsWith('/waiting-list')) return [];
  if (path.includes('/service-copilot')) return { recoveries: [] };
  return null;
}

function pilot(path) {
  const [, action, value] = path.split('/');
  if (action === 'scene' && ROOMS[value]) load(value);
  else if (action === 'role') state.role = value === 'lecture' ? 'READ_ONLY' : 'OWNER';
  else if (action === 'collegue')
    seatWalkIn({
      tableId: value,
      partySize: 2,
      customerName: 'Collègue',
      idempotencyKey: `c${now()}`,
    });
  else if (action === 'panne') state.down = value === 'oui';
  else if (action === 'perdu') state.lose = true;
  else if (action === 'jumeau') state.twin = true;
  else if (action === 'etat') return { now: now(), list: state.list };
  else return null;
  return {
    ok: true,
    scene: state.scene,
    now: now(),
    table: 'http://127.0.0.1:3010/dashboard/floor-plan',
  };
}

load('service');
http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const send = (status, json) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(json === undefined ? undefined : JSON.stringify(json));
      };
      try {
        const piloted = pilot(url.pathname);
        if (piloted) return send(200, piloted);
        if (state.down) return send(503, { error: 'Service momentanément indisponible' });
        if (req.method === 'GET') {
          const json = read(url);
          return json ? send(200, json) : send(404, { error: 'Non simulé' });
        }
        if (state.role === 'READ_ONLY') return send(403, { error: 'Accès refusé' });
        if (state.twin && url.pathname.endsWith('/walk-ins')) {
          state.twin = false;
          seatWalkIn({ ...JSON.parse(raw), idempotencyKey: `autre-${now()}` });
          return req.socket.destroy();
        }
        const [status, json] = write(req.method, url.pathname, raw ? JSON.parse(raw) : {});
        if (state.lose) {
          state.lose = false;
          return req.socket.destroy();
        }
        return send(status, json);
      } catch (err) {
        return send(err.status || 500, { error: err.message, code: err.code });
      }
    });
  })
  // eslint-disable-next-line no-console
  .listen(PORT, '127.0.0.1', () => console.log(`Serveur fictif : http://127.0.0.1:${PORT}`));
