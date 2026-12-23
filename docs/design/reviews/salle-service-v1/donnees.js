/**
 * Service fictif « Carmelo », vendredi 18 décembre 2026, et règles reprises de l'application.
 * Partagé par le prototype, la recette et la capture de l'écran actuel. Aucune donnée réelle.
 * Heures : heure du restaurant (Europe/Paris), en minutes depuis minuit.
 */
(function (root) {
  const hm = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
  const clock = (minutes) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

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
    width: 1233,
    height: 629,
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
  const SALLE_2 = {
    width: 700,
    height: 300,
    tables: [round('T4', 120, 90, 4), round('T6', 460, 90, 6)],
  };
  const SALLE_40 = {
    width: 1360,
    height: 830,
    tables: Array.from({ length: 40 }, (_, i) =>
      i % 3
        ? rect(`T${i + 1}`, 30 + (i % 8) * 166, 30 + Math.floor(i / 8) * 166, 4, { w: 130, h: 92 })
        : round(`T${i + 1}`, 42 + (i % 8) * 166, 22 + Math.floor(i / 8) * 166, i % 2 ? 2 : 4),
    ),
  };

  /** Durée d'un repas simulée. Le serveur prend 120 min si le restaurant n'a rien réglé. */
  const MEAL = 90;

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
    r('moreau', 'Julien Moreau', null, '20:00', 5),
    r('colin', 'Théo Colin', 'T16', '20:30', 4, { state: 'PENDING' }),
    r('caron', 'Léa Caron', 'T14', '22:00', 2),
    r('bernard', 'Famille Bernard', 'T19', '21:15', 4),
  ];
  const WAITING = [
    { id: 'adam', name: 'Famille Adam', size: 4, since: hm('19:30') },
    { id: 'simon', name: 'Nora Simon', size: 2, since: hm('19:38') },
  ];

  /* ── Règles ─────────────────────────────────────────────────────────────── */

  const open = (res) => res.state === 'CONFIRMED' || res.state === 'PENDING';
  const seatedOn = (list, tableId) =>
    list.find((res) => res.table === tableId && res.state === 'SEATED');
  const nextOn = (list, tableId, now) =>
    list
      .filter((res) => res.table === tableId && open(res) && res.start + MEAL > now)
      .sort((a, b) => a.start - b.start)[0];

  /**
   * Peut-on installer `size` personnes maintenant ? Copie simplifiée de
   * `assertTableAvailableForSeating` : capacité, minimum, table libre, aucun créneau qui chevauche
   * le repas. Le blocage global de capacité du serveur n'est pas simulé.
   */
  function walkInVerdict(table, list, size, now, ignoreId) {
    const others = list.filter((res) => res.id !== ignoreId);
    const seated = seatedOn(others, table.id);
    if (seated) return { ok: false, short: 'Occupée', why: `Occupée par ${seated.name}` };
    if (table.capacity < size)
      return { ok: false, short: 'Trop petite', why: `${table.capacity} places seulement` };
    if (table.minCapacity > size)
      return {
        ok: false,
        short: `Dès ${table.minCapacity} pers.`,
        why: `Réservée aux groupes d’au moins ${table.minCapacity}`,
      };
    const next = nextOn(others, table.id, now);
    if (next && next.start <= now)
      return {
        ok: false,
        short: `Attendue ${clock(next.start)}`,
        why: `${next.name} est attendu depuis ${clock(next.start)}`,
      };
    if (next && next.start < now + MEAL)
      return {
        ok: false,
        short: `Promise ${clock(next.start)}`,
        why: `Promise à ${next.name} à ${clock(next.start)}`,
      };
    return {
      ok: true,
      short: next ? `Jusqu’à ${clock(next.start)}` : 'Libre ce soir',
      why: next
        ? `Libre jusqu’à ${clock(next.start)} (${next.name})`
        : 'Aucune réservation ensuite',
      until: next ? next.start : Infinity,
    };
  }

  /** Tables possibles, la mieux ajustée d'abord puis celle qui reste libre le plus longtemps. */
  const suggest = (tables, list, size, now, ignoreId) =>
    tables
      .map((table) => ({ table, verdict: walkInVerdict(table, list, size, now, ignoreId) }))
      .filter((item) => item.verdict.ok)
      .sort(
        (a, b) => a.table.capacity - b.table.capacity || b.verdict.until - a.verdict.until || 0,
      );

  /** État des réservations à l'heure `now`, avant les gestes faits à l'écran. */
  const reservationsAt = (now) =>
    RESERVATIONS.map((res) =>
      res.seatedAt !== undefined && res.seatedAt <= now
        ? { ...res, state: 'SEATED' }
        : {
            ...res,
            seatedAt: undefined,
            delay: res.delay && res.delay.at <= now ? res.delay : undefined,
          },
    );

  const api = {
    hm,
    clock,
    MEAL,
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
