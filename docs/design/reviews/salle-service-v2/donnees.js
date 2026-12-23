/**
 * Service fictif « Carmelo », vendredi 18 décembre 2026. Aucune donnée réelle.
 * Instants : secondes depuis minuit, heure du restaurant (Europe/Paris), jamais arrondis.
 * `walkInVerdict` recopie la règle de chevauchement du serveur : intervalle [début, fin[.
 */
(function (root) {
  const hm = (text) => Number(text.slice(0, 2)) * 3600 + Number(text.slice(3, 5)) * 60;
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (s) => `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}`;
  /** « 22 h », « 21 h 45 » : la forme longue des fiches. */
  const hour = (s) => {
    const m = Math.floor(s / 60) % 60;
    return `${Math.floor(s / 3600)} h${m ? ` ${pad(m)}` : ''}`;
  };
  const span = (minutes) =>
    minutes % 60 ? `${Math.floor(minutes / 60)} h ${pad(minutes % 60)}` : `${minutes / 60} h`;

  /* Géométrie relevée sur la capture de référence du 21/12 (1440 px), à quelques unités près. */
  const rect = (id, x, y, capacity, extra = {}) => ({
    id,
    x,
    y,
    w: 201,
    h: 98,
    capacity,
    minCapacity: 1,
    shape: 'rect',
    ...extra,
  });
  const round = (id, x, y, capacity) =>
    rect(id, x, y, capacity, { w: 108, h: 108, shape: 'round' });
  const SALLE_17 = {
    tables: [
      rect('T1', 46, 14, 6, { minCapacity: 3 }),
      rect('T2', 260, 14, 4),
      rect('T5', 474, 14, 4),
      rect('T4', 688, 14, 4),
      rect('T7', 903, 14, 4),
      rect('T17', 98, 122, 6, { w: 98, h: 203, minCapacity: 3 }),
      round('T14', 373, 177, 4),
      round('T3', 640, 177, 4),
      rect('T6', 903, 124, 4),
      rect('T9', 899, 234, 4),
      round('T15', 373, 333, 4),
      round('T21', 634, 321, 4),
      rect('T8', 899, 344, 2),
      rect('T19', 46, 455, 4),
      rect('T11', 326, 453, 4),
      rect('T18', 541, 453, 4),
      round('T16', 899, 489, 4),
    ],
  };
  const SALLE_2 = { tables: [round('T4', 120, 90, 4), round('T6', 460, 90, 6)] };
  const SALLE_40 = {
    tables: Array.from({ length: 40 }, (_, i) =>
      i % 3
        ? rect(`T${i + 1}`, 30 + (i % 8) * 166, 30 + Math.floor(i / 8) * 166, 4, { w: 130, h: 92 })
        : round(`T${i + 1}`, 42 + (i % 8) * 166, 22 + Math.floor(i / 8) * 166, i % 2 ? 2 : 4),
    ),
  };

  const r = (id, name, table, at, size, extra = {}) => ({
    id,
    name,
    table,
    start: hm(at),
    size,
    state: 'CONFIRMED',
    ...extra,
  });
  const sat = (at) => ({ seatedAt: hm(at) });
  const RESERVATIONS = [
    r('martin', 'Claire Martin', 'T2', '19:00', 4, sat('19:02')),
    r('nguyen', 'Paul Nguyen', 'T5', '19:00', 2, sat('19:05')),
    r('roux', 'Julie Roux', 'T7', '18:15', 4, sat('18:20')),
    r('girard', 'Marc Girard', 'T3', '19:15', 3, sat('19:18')),
    r('petit', 'Inès Petit', 'T9', '19:30', 2, sat('19:31')),
    r('fabre', 'Hugo Fabre', 'T11', '19:00', 4, sat('19:04')),
    r('leroy', 'Sophie Leroy', 'T1', '19:30', 6, sat('19:28')),
    r('faure', 'Nadia Faure', 'T8', '19:15', 2, sat('19:16')),
    r('masson', 'Louis Masson', 'T21', '19:00', 4, sat('19:03')),
    r('perrin', 'Eva Perrin', 'T15', '18:30', 4, sat('18:32')),
    r('dubois', 'Karim Dubois', 'T18', '19:30', 4, { delay: { minutes: 20, at: hm('19:41') } }),
    r('benali', 'Famille Benali', 'T4', '20:15', 4, { card: true }),
    r('morel', 'Anne Morel', 'T6', '20:00', 2),
    r('lefevre', 'Groupe Lefèvre', 'T17', '20:00', 6, { vip: true }),
    /* 4 personnes à 20 h 30 : T15 peut les absorber, donc aucun blocage global. */
    r('moreau', 'Julien Moreau', null, '20:30', 4),
    r('colin', 'Théo Colin', 'T16', '20:30', 4, { state: 'PENDING' }),
    r('caron', 'Léa Caron', 'T14', '22:00', 2),
    r('bernard', 'Famille Bernard', 'T19', '21:15', 4),
  ];
  /* 5 personnes à 20 h sans table ne tiennent nulle part : le serveur bloque toute la salle. */
  const BLOCKING = { start: hm('20:00'), size: 5 };
  const WAITING = [
    { id: 'adam', name: 'Famille Adam', size: 4, since: hm('19:30') },
    { id: 'simon', name: 'Nora Simon', size: 2, since: hm('19:38') },
  ];

  const open = (res) => res.state === 'CONFIRMED' || res.state === 'PENDING';
  const seatedOn = (list, tableId) =>
    list.find((res) => res.table === tableId && res.state === 'SEATED');
  /** Prochaine réservation pas encore installée dont le créneau n'est pas fini. */
  const nextOn = (list, tableId, now) =>
    list
      .filter((res) => res.table === tableId && open(res) && res.end > now)
      .sort((a, b) => a.start - b.start)[0];

  /**
   * Peut-on installer `size` personnes maintenant pour `minutes` ? Le blocage global, lui, n'est
   * connu que du serveur. Plus strict que lui sur un point : une table occupée le reste.
   */
  function walkInVerdict(table, list, size, now, minutes, ignoreId) {
    const others = list.filter((res) => res.id !== ignoreId);
    const end = now + minutes * 60;
    const seated = seatedOn(others, table.id);
    if (seated) return { ok: false, code: 'occupied', res: seated, end };
    if (table.capacity < size) return { ok: false, code: 'small', end };
    if (table.minCapacity > size) return { ok: false, code: 'min', end };
    const next = nextOn(others, table.id, now);
    if (next && next.start < end)
      return { ok: false, code: next.start <= now ? 'late' : 'booked', res: next, end };
    return { ok: true, code: 'ok', res: next || null, end };
  }

  /** La table la mieux ajustée d'abord, puis celle qui reste libre le plus longtemps. */
  const suggest = (tables, list, size, now, minutes, ignoreId) =>
    tables
      .map((table) => ({
        table,
        verdict: walkInVerdict(table, list, size, now, minutes, ignoreId),
      }))
      .filter((item) => item.verdict.ok)
      .sort(
        (a, b) =>
          a.table.capacity - b.table.capacity ||
          (b.verdict.res?.start ?? 1e9) - (a.verdict.res?.start ?? 1e9),
      );

  /**
   * État des réservations à `now`, avant les gestes faits à l'écran. `booked` est la durée déjà
   * écrite sur chaque réservation : changer la durée d'un groupe entrant ne la réécrit pas.
   * `v1` rejoue les données de la V1 (créneaux de 90 min, 5 personnes à 20 h sans table).
   */
  const reservationsAt = (now, { blocked = false, v1 = false } = {}) =>
    RESERVATIONS.map((res) => {
      const base = res.id === 'moreau' && (blocked || v1) ? { ...res, ...BLOCKING } : res;
      const dated = { ...base, end: base.start + (v1 ? 90 : 120) * 60 };
      return dated.seatedAt !== undefined && dated.seatedAt <= now
        ? { ...dated, state: 'SEATED' }
        : {
            ...dated,
            seatedAt: undefined,
            delay: dated.delay && dated.delay.at <= now ? dated.delay : undefined,
          };
    });

  const api = {
    hm,
    clock,
    hour,
    span,
    PLANS: { 17: SALLE_17, 2: SALLE_2, 40: SALLE_40 },
    WAITING,
    open,
    seatedOn,
    nextOn,
    walkInVerdict,
    suggest,
    reservationsAt,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SALLE = api;
})(typeof window === 'undefined' ? globalThis : window);
