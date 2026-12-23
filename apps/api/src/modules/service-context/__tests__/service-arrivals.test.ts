import { describe, expect, it } from 'vitest';
import { resolveOperatingDay, restaurantWallTimeToInstant } from '../service-resolution';
import { computeServiceArrivals } from '../service-arrivals';
import type { IndicatorRow } from '../service-indicators';
import { fixtureByKey } from './fixtures';

const PARIS = 'Europe/Paris';

function local(date: string, time: string): Date {
  return restaurantWallTimeToInstant(date, time, PARIS);
}

function arrival(
  id: string,
  date: string,
  time: string,
  partySize: number,
  state = 'CONFIRMED',
): IndicatorRow {
  return { id, state, partySize, reservedAt: local(date, time), source: null };
}

describe('computeServiceArrivals', () => {
  const dinnerWindow = {
    serviceStart: local('2026-12-21', '19:00'),
    serviceEnd: local('2026-12-21', '23:00'),
  };

  it('fenêtres de 30 min [début, fin[ : 19h00 + 19h10 + 19h25 = 9 couverts, 19h30 au créneau suivant', () => {
    const arrivals = computeServiceArrivals({
      rows: [
        arrival('r1', '2026-12-21', '19:00', 2),
        arrival('r2', '2026-12-21', '19:10', 4),
        arrival('r3', '2026-12-21', '19:25', 3),
        arrival('r4', '2026-12-21', '19:30', 4),
        arrival('p1', '2026-12-21', '19:20', 2, 'PENDING'),
        arrival('x1', '2026-12-21', '19:05', 6, 'CANCELLED'),
      ],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '18:30'),
    });

    expect(arrivals.windowMinutes).toBe(30);
    expect(arrivals.windows).toHaveLength(2);
    expect(arrivals.windows[0]).toMatchObject({
      startLocal: '2026-12-21T19:00',
      endLocal: '2026-12-21T19:30',
      arrivals: 3,
      covers: 9,
      pendingArrivals: 1,
      pendingCovers: 2,
    });
    expect(arrivals.windows[1]).toMatchObject({
      startLocal: '2026-12-21T19:30',
      endLocal: '2026-12-21T20:00',
      arrivals: 1,
      covers: 4,
      pendingArrivals: 0,
      pendingCovers: 0,
    });
    expect(arrivals.windows[0]!.start.toISOString()).toBe('2026-12-21T18:00:00.000Z');
    expect(arrivals.windows[0]!.end.toISOString()).toBe('2026-12-21T18:30:00.000Z');
    expect(arrivals.firstWindow?.startLocal).toBe('2026-12-21T19:00');
    expect(arrivals.peak).toMatchObject({ covers: 9, tied: false });
    expect(arrivals.peak?.windows).toHaveLength(1);
    expect(arrivals.peak?.windows[0]).toMatchObject({
      startLocal: '2026-12-21T19:00',
      arrivals: 3,
      covers: 9,
    });
    // Les réservations annulées ne sont jamais comptées dans les arrivées.
    expect(arrivals.windows.reduce((sum, w) => sum + w.covers, 0)).toBe(13);
  });

  it('distingue nombre d’arrivées et couverts, et les réservations en attente du confirmé', () => {
    const arrivals = computeServiceArrivals({
      rows: [
        arrival('a', '2026-12-21', '19:00', 4),
        arrival('b', '2026-12-21', '19:05', 2),
        arrival('p', '2026-12-21', '19:10', 3, 'PENDING'),
      ],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '18:00'),
    });
    const window = arrivals.windows[0]!;
    expect(window.arrivals).toBe(2);
    expect(window.covers).toBe(6);
    expect(window.pendingArrivals).toBe(1);
    expect(window.pendingCovers).toBe(3);
    expect(arrivals.remaining).toEqual({
      arrivals: 2,
      covers: 6,
      pendingArrivals: 1,
      pendingCovers: 3,
    });
  });

  it('signale les créneaux ex æquo au pic', () => {
    const arrivals = computeServiceArrivals({
      rows: [
        arrival('a', '2026-12-21', '19:00', 2),
        arrival('b', '2026-12-21', '19:10', 4),
        arrival('c', '2026-12-21', '20:00', 3),
        arrival('d', '2026-12-21', '20:20', 3),
        arrival('e', '2026-12-21', '20:30', 2),
      ],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '18:00'),
    });
    expect(arrivals.peak).toMatchObject({ covers: 6, tied: true });
    expect(arrivals.peak?.windows.map((window) => window.startLocal)).toEqual([
      '2026-12-21T19:00',
      '2026-12-21T20:00',
    ]);
  });

  it('prochaine arrivée confirmée agrégée et distincte de la prochaine attente', () => {
    const arrivals = computeServiceArrivals({
      rows: [
        arrival('past', '2026-12-21', '19:00', 2),
        arrival('next-1', '2026-12-21', '19:30', 2),
        arrival('next-2', '2026-12-21', '19:30', 4),
        arrival('pending-next', '2026-12-21', '19:20', 3, 'PENDING'),
        arrival('seated', '2026-12-21', '19:35', 2, 'SEATED'),
      ],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '19:15'),
    });
    expect(arrivals.nextArrival).toMatchObject({
      localDateTime: '2026-12-21T19:30',
      arrivals: 2,
      covers: 6,
    });
    expect(arrivals.nextPendingArrival).toMatchObject({
      localDateTime: '2026-12-21T19:20',
      arrivals: 1,
      covers: 3,
    });
    // « remaining » : tout ce qui est encore attendu (CONFIRMED), même déjà en retard.
    expect(arrivals.remaining).toEqual({
      arrivals: 3,
      covers: 8,
      pendingArrivals: 1,
      pendingCovers: 3,
    });
  });

  it('horizon glissant de deux heures : seules les arrivées dans [now, now + 2 h[', () => {
    const arrivals = computeServiceArrivals({
      rows: [
        arrival('past', '2026-12-21', '19:00', 2),
        arrival('soon', '2026-12-21', '20:30', 4),
        arrival('limit', '2026-12-21', '21:29', 3),
        arrival('after', '2026-12-21', '21:31', 5),
        arrival('pending', '2026-12-21', '20:45', 2, 'PENDING'),
      ],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '19:30'),
    });
    expect(arrivals.nextTwoHours).toMatchObject({
      arrivals: 2,
      covers: 7,
      pendingArrivals: 1,
      pendingCovers: 2,
    });
    expect(arrivals.nextTwoHours.from.toISOString()).toBe(
      local('2026-12-21', '19:30').toISOString(),
    );
    expect(arrivals.nextTwoHours.to.toISOString()).toBe(local('2026-12-21', '21:30').toISOString());
  });

  it('gère les créneaux après minuit sans décalage de date', () => {
    const service = resolveOperatingDay({
      date: '2026-12-18',
      timeZone: PARIS,
      openingHours: fixtureByKey('apresMinuit').openingHours,
      closures: [],
      now: local('2026-12-18', '19:00'),
    }).services[0]!;
    const rows: IndicatorRow[] = [
      {
        id: 'a',
        state: 'CONFIRMED',
        partySize: 2,
        reservedAt: local('2026-12-18', '23:50'),
        source: null,
      },
      {
        id: 'b',
        state: 'CONFIRMED',
        partySize: 4,
        reservedAt: local('2026-12-19', '00:10'),
        source: null,
      },
      {
        id: 'c',
        state: 'CONFIRMED',
        partySize: 2,
        reservedAt: local('2026-12-19', '00:20'),
        source: null,
      },
      {
        id: 'd',
        state: 'CONFIRMED',
        partySize: 3,
        reservedAt: local('2026-12-19', '00:30'),
        source: null,
      },
      {
        id: 'e',
        state: 'CONFIRMED',
        partySize: 2,
        reservedAt: local('2026-12-19', '01:00'),
        source: null,
      },
    ];
    const arrivals = computeServiceArrivals({
      rows,
      serviceStart: service.start,
      serviceEnd: service.end,
      timeZone: PARIS,
      now: local('2026-12-19', '00:05'),
    });
    expect(arrivals.windows.map((window) => window.startLocal)).toEqual([
      '2026-12-18T23:30',
      '2026-12-19T00:00',
      '2026-12-19T00:30',
      '2026-12-19T01:00',
    ]);
    expect(arrivals.windows[1]).toMatchObject({
      endLocal: '2026-12-19T00:30',
      arrivals: 2,
      covers: 6,
    });
    expect(arrivals.nextArrival).toMatchObject({
      localDateTime: '2026-12-19T00:10',
      arrivals: 1,
      covers: 4,
    });
    expect(arrivals.remaining).toEqual({
      arrivals: 5,
      covers: 13,
      pendingArrivals: 0,
      pendingCovers: 0,
    });
    expect(arrivals.nextTwoHours).toMatchObject({ arrivals: 4, covers: 11 });
  });

  it('changement d’heure été : fenêtres continues autour du saut, aucune arrivée perdue', () => {
    const service = resolveOperatingDay({
      date: '2026-03-28',
      timeZone: PARIS,
      openingHours: fixtureByKey('transitionEte').openingHours,
      closures: [],
      now: local('2026-03-28', '18:00'),
    }).services[0]!;
    const arrivals = computeServiceArrivals({
      rows: [
        {
          id: 'a',
          state: 'CONFIRMED',
          partySize: 2,
          reservedAt: local('2026-03-29', '00:45'),
          source: null,
        },
        {
          id: 'b',
          state: 'CONFIRMED',
          partySize: 4,
          reservedAt: local('2026-03-29', '01:15'),
          source: null,
        },
        {
          id: 'c',
          state: 'CONFIRMED',
          partySize: 2,
          reservedAt: local('2026-03-29', '01:45'),
          source: null,
        },
      ],
      serviceStart: service.start,
      serviceEnd: service.end,
      timeZone: PARIS,
      now: local('2026-03-29', '00:00'),
    });
    // 01:45 CET = 00:45Z ; 01:15 est CET (00:15Z) car avant le saut de 02:00 → 03:00.
    expect(arrivals.windows.map((window) => window.startLocal)).toEqual([
      '2026-03-29T00:30',
      '2026-03-29T01:00',
      '2026-03-29T01:30',
    ]);
    expect(arrivals.windows.reduce((sum, window) => sum + window.covers, 0)).toBe(8);
    expect(arrivals.nextArrival?.localDateTime).toBe('2026-03-29T00:45');
    // 01:45 heure murale existe (CET) : 00:45Z, avant le saut, et reste dans le service.
    expect(service.start <= local('2026-03-29', '01:45')).toBe(true);
    expect(local('2026-03-29', '01:45') < service.end).toBe(true);
  });

  it('changement d’heure hiver : une arrivée à 02h30 (ambiguë) tombe dans la fenêtre réelle correspondante', () => {
    const service = resolveOperatingDay({
      date: '2026-10-24',
      timeZone: PARIS,
      openingHours: fixtureByKey('transitionHiver').openingHours,
      closures: [],
      now: local('2026-10-24', '21:00'),
    }).services[0]!;
    const arrivals = computeServiceArrivals({
      rows: [
        {
          id: 'a',
          state: 'CONFIRMED',
          partySize: 2,
          reservedAt: local('2026-10-25', '02:30'),
          source: null,
        },
        {
          id: 'b',
          state: 'CONFIRMED',
          partySize: 4,
          reservedAt: local('2026-10-25', '03:30'),
          source: null,
        },
      ],
      serviceStart: service.start,
      serviceEnd: service.end,
      timeZone: PARIS,
      now: local('2026-10-25', '02:00'),
    });
    expect(arrivals.windows).toHaveLength(2);
    expect(arrivals.windows[0]).toMatchObject({
      startLocal: '2026-10-25T02:30',
      arrivals: 1,
      covers: 2,
    });
    expect(arrivals.windows[0]!.start.toISOString()).toBe('2026-10-25T01:30:00.000Z');
    expect(arrivals.windows[1]).toMatchObject({
      startLocal: '2026-10-25T03:30',
      arrivals: 1,
      covers: 4,
    });
    expect(arrivals.windows[1]!.start.toISOString()).toBe('2026-10-25T02:30:00.000Z');
  });

  it('ignore les lignes hors service et gère un service sans arrivée', () => {
    const empty = computeServiceArrivals({
      rows: [],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '18:00'),
    });
    expect(empty.windows).toEqual([]);
    expect(empty.firstWindow).toBeNull();
    expect(empty.peak).toBeNull();
    expect(empty.nextArrival).toBeNull();
    expect(empty.nextPendingArrival).toBeNull();
    expect(empty.remaining).toEqual({
      arrivals: 0,
      covers: 0,
      pendingArrivals: 0,
      pendingCovers: 0,
    });

    const outside = computeServiceArrivals({
      rows: [
        {
          id: 'early',
          state: 'CONFIRMED',
          partySize: 4,
          reservedAt: local('2026-12-21', '18:30'),
          source: null,
        },
        {
          id: 'late',
          state: 'CONFIRMED',
          partySize: 4,
          reservedAt: local('2026-12-21', '23:30'),
          source: null,
        },
      ],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '18:00'),
    });
    expect(outside.windows).toEqual([]);
    expect(outside.remaining.arrivals).toBe(0);
  });

  it('un créneau avec seulement des réservations en attente n’est jamais un pic confirmé', () => {
    const arrivals = computeServiceArrivals({
      rows: [arrival('p', '2026-12-21', '19:30', 4, 'PENDING')],
      ...dinnerWindow,
      timeZone: PARIS,
      now: local('2026-12-21', '18:00'),
    });
    expect(arrivals.windows).toHaveLength(1);
    expect(arrivals.windows[0]).toMatchObject({
      arrivals: 0,
      covers: 0,
      pendingArrivals: 1,
      pendingCovers: 4,
    });
    expect(arrivals.peak).toBeNull();
    expect(arrivals.nextArrival).toBeNull();
    expect(arrivals.nextPendingArrival?.localDateTime).toBe('2026-12-21T19:30');
  });
});
