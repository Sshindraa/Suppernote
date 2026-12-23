import { describe, expect, it } from 'vitest';
import type { Reservation } from '@/types/api';
import type { ServiceContextResponse } from '../service-context';
import {
  buildServiceSheetModel,
  buildServiceSheetProjection,
  isSameMinute,
  findServiceSheetRequest,
} from '../service-sheet';
import {
  baseContext,
  iso,
  makeArrivals,
  makeIndicators,
  makeService,
  makeWindow,
} from './fixtures';
import { reservationDecision } from './decision-fixtures';

const FRIDAY = '2026-12-21';

function referenceContext(
  windows: number[] = [4, 6, 4, 2, 8, 6, 2, 2],
  overrides: { generatedAt?: string; windowsEmpty?: boolean } = {},
): ServiceContextResponse {
  const labels = ['19:00', '19:30', '20:00', '20:30', '21:00', '21:30', '22:00', '22:30'];
  const arrivalWindows = windows.map((covers, index) =>
    makeWindow(`${FRIDAY}T${labels[index]}`, covers, {
      arrivals: covers > 0 ? Math.max(1, Math.ceil(covers / 2)) : 0,
    }),
  );
  const pendingWindow = makeWindow(`${FRIDAY}T20:00`, 4, {
    arrivals: 2,
    pendingArrivals: 1,
    pendingCovers: 8,
  });
  const merged = arrivalWindows.map((window, index) =>
    index === 2 ? { ...window, pendingArrivals: 1, pendingCovers: 8 } : window,
  );
  const peakCovers = Math.max(...windows);
  const dinner = makeService({
    id: `svc:${FRIDAY}:1`,
    index: 1,
    operatingDate: FRIDAY,
    startLocal: `${FRIDAY}T19:00`,
    endLocal: `${FRIDAY}T23:00`,
    status: 'IN_PROGRESS',
    lastBookingTime: '22:30',
    indicators: makeIndicators({
      confirmedForService: windows.reduce((a, b) => a + b, 0),
      awaitingHumanValidation: 8,
    }),
    arrivals: makeArrivals(overrides.windowsEmpty ? [] : merged, {
      peak:
        peakCovers > 0
          ? {
              covers: peakCovers,
              windows: merged
                .filter((window) => window.covers === peakCovers)
                .map((window) => ({
                  start: window.start,
                  end: window.end,
                  startLocal: window.startLocal,
                  endLocal: window.endLocal,
                  arrivals: window.arrivals,
                  covers: window.covers,
                })),
              tied: false,
            }
          : null,
      nextArrival: {
        at: iso(`${FRIDAY}T20:00`),
        localDateTime: `${FRIDAY}T20:00`,
        arrivals: 1,
        covers: 2,
      },
      remaining: {
        arrivals: 10,
        covers: windows.reduce((a, b) => a + b, 0),
        pendingArrivals: 1,
        pendingCovers: 8,
      },
    }),
  });
  return baseContext({
    generatedAt: iso(overrides.generatedAt ?? `${FRIDAY}T20:15`),
    civilDate: FRIDAY,
    civilTime: '20:15',
    operatingDate: FRIDAY,
    consultedDate: FRIDAY,
    operationalContext: 'SERVICE_IN_PROGRESS',
    services: [dinner],
    currentService: dinner,
    nextService: null,
    previousService: null,
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: dinner.id },
    service: dinner,
  });
}

function makeReservation(
  id: string,
  timeLocal: string,
  partySize: number,
  options: {
    state?: string;
    name?: string;
    delayMinutes?: number;
    isTest?: boolean;
    source?: string;
  } = {},
): Reservation {
  const state = options.state ?? 'CONFIRMED';
  return {
    id,
    restaurantId: 'rest-1',
    reservedAt: iso(`${FRIDAY}T${timeLocal}`),
    partySize,
    customerName: options.name ?? `Client ${id}`,
    customerPhone: null,
    status: state as Reservation['status'],
    state: state as Reservation['state'],
    estimatedRevenue: null,
    tableId: null,
    reportedDelay: options.delayMinutes
      ? {
          minutes: options.delayMinutes,
          reportedAt: iso(`${FRIDAY}T19:55`),
          expectedAt: iso(`${FRIDAY}T${timeLocal}`),
        }
      : null,
    ...(options.isTest ? { isTest: true } : {}),
    ...(options.source ? { source: options.source } : {}),
  } as Reservation;
}

function referenceReservations(): Reservation[] {
  return [
    makeReservation('g-1900a', '19:00', 2),
    makeReservation('g-1900b', '19:05', 2),
    makeReservation('g-1930a', '19:30', 2),
    makeReservation('g-1930b', '19:35', 2),
    makeReservation('g-1930c', '19:45', 2),
    makeReservation('g-2000a', '20:00', 2),
    makeReservation('g-2000b', '20:05', 2),
    makeReservation('g-2030a', '20:30', 2),
    makeReservation('g-2100a', '21:00', 2),
    makeReservation('g-2100b', '21:05', 2),
    makeReservation('g-2100c', '21:10', 2),
    makeReservation('g-2100d', '21:15', 2),
    makeReservation('g-2130a', '21:30', 2),
    makeReservation('g-2130b', '21:35', 2),
    makeReservation('g-2130c', '21:45', 2),
    makeReservation('g-2200a', '22:00', 2),
    makeReservation('g-2230a', '22:30', 2),
    makeReservation('res-request', '20:00', 8, { state: 'PENDING', name: 'Camille Demande' }),
  ];
}

function requestFor(context: ServiceContextResponse, overrides: Record<string, unknown> = {}) {
  const decision = reservationDecision({
    serviceAt: iso(`${FRIDAY}T20:00`),
    ...overrides,
  });
  const request = findServiceSheetRequest(decision, context);
  if (!request) throw new Error('request expected');
  return { decision, request };
}

describe('service-sheet — groupes, détail et noms autorisés', () => {
  it('associe les groupes aux demi-heures, garde les tailles et n’expose les noms que si autorisé', () => {
    const context = referenceContext();
    const rows = referenceReservations();
    const withNames = buildServiceSheetModel(
      context,
      { status: 'ready', rows },
      { allowGuestNames: true },
    );
    const detail20 = withNames.detailsByKey.get(`svc:${FRIDAY}:1:2`)!;
    expect(detail20.startLabel).toBe('20 h');
    expect(detail20.endLabel).toBe('20 h 30');
    expect(detail20.groupsStatus).toBe('complete');
    expect(detail20.confirmedGroups.map((group) => group.timeLabel)).toEqual(['20 h', '20 h 05']);
    expect(detail20.confirmedGroups.map((group) => group.partySize)).toEqual([2, 2]);
    expect(detail20.confirmedGroups.map((group) => group.name)).toEqual([
      'Client g-2000a',
      'Client g-2000b',
    ]);
    expect(detail20.pendingGroups).toHaveLength(1);
    expect(detail20.pendingGroups[0]).toMatchObject({ partySize: 8, name: 'Camille Demande' });
    expect(detail20.missingConfirmedCovers).toBe(0);

    const withoutNames = buildServiceSheetModel(context, { status: 'ready', rows });
    expect(
      withoutNames.detailsByKey
        .get(`svc:${FRIDAY}:1:2`)!
        .confirmedGroups.every((group) => group.name === null),
    ).toBe(true);
    expect(JSON.stringify(withoutNames)).not.toContain('Camille');
  });

  it('signale un détail partiel ou indisponible sans inventer les groupes manquants', () => {
    const context = referenceContext();
    const rows = referenceReservations().filter((row) => row.id !== 'g-2000b');
    const partial = buildServiceSheetModel(context, { status: 'ready', rows });
    const detail = partial.detailsByKey.get(`svc:${FRIDAY}:1:2`)!;
    expect(detail.groupsStatus).toBe('partial');
    expect(detail.confirmedGroups).toHaveLength(1);
    expect(detail.missingConfirmedCovers).toBe(2);

    const unavailable = buildServiceSheetModel(context, {
      status: 'error',
      rows: null,
      error: 'Indisponible',
    });
    const missing = unavailable.detailsByKey.get(`svc:${FRIDAY}:1:2`)!;
    expect(missing.groupsStatus).toBe('unavailable');
    expect(missing.confirmedGroups).toEqual([]);
    expect(missing.missingConfirmedCovers).toBe(4);
  });

  it('exclut tests, annulations et passages spontanés du détail', () => {
    const context = referenceContext([2, 0, 0, 0, 0, 0, 0, 0]);
    const rows = [
      makeReservation('kept', '19:00', 2),
      makeReservation('cancelled', '19:00', 4, { state: 'CANCELLED' }),
      makeReservation('test', '19:00', 6, { isTest: true }),
      makeReservation('walkin', '19:00', 3, { state: 'SEATED', source: 'WALK_IN' }),
    ];
    const model = buildServiceSheetModel(context, { status: 'ready', rows });
    const detail = model.detailsByKey.get(`svc:${FRIDAY}:1:0`)!;
    expect(detail.confirmedGroups.map((group) => group.id)).toEqual(['kept']);
    expect(detail.groupsStatus).toBe('complete');
  });

  it('retard annoncé conservé sur le groupe', () => {
    const context = referenceContext([2, 0, 0, 0, 0, 0, 0, 0]);
    const rows = [makeReservation('delayed', '19:00', 2, { delayMinutes: 20 })];
    const model = buildServiceSheetModel(
      context,
      { status: 'ready', rows },
      { allowGuestNames: true },
    );
    const detail = model.detailsByKey.get(`svc:${FRIDAY}:1:0`)!;
    expect(detail.confirmedGroups[0]?.reportedDelay).toMatchObject({ minutes: 20 });
  });
});

describe('service-sheet — projection et comparaison d’horaire', () => {
  it('recette de référence à 20 h : 42 couverts, pic 12, 10 simultanés à 20 h, 14 sur l’heure', () => {
    const context = referenceContext();
    const rows = referenceReservations();
    const { request } = requestFor(context);
    expect(request).toMatchObject({
      decisionId: 'reservations:manual_validation:res-1',
      partySize: 8,
      originalTimeLabel: '20 h',
      originalSlotIndex: 2,
      coversBefore: 34,
    });
    const projection = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(projection).toMatchObject({
      coversBefore: 34,
      coversAfter: 42,
      windowBefore: 4,
      windowAfter: 12,
      compareSlotIndex: 2,
      isAlternative: false,
      compareTimeLabel: '20 h',
      compareSlotLabel: '20 h',
      peak: { covers: 12, times: ['20 h'], changed: true },
      sameMinuteCovers: 10,
      hour: {
        startLabel: '20 h',
        endLabel: '21 h',
        coversBefore: 6,
        coversAfter: 14,
      },
      detailComplete: true,
      timeline: { serviceId: `svc:${FRIDAY}:1`, slotIndex: 2, covers: 8 },
    });
    expect(projection.alternatives.map((slot) => slot.label)).toEqual([
      '20 h 30',
      '21 h',
      '21 h 30',
      '22 h',
      '22 h 30',
    ]);
  });

  it('comparaison à 20 h 30 : 42 couverts, pic 10, 10 simultanés à 20 h 30, heure toujours à 14, origine préservée', () => {
    const context = referenceContext();
    const rows = referenceReservations();
    const { request } = requestFor(context);
    const projection = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      compareSlotIndex: 3,
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(projection).toMatchObject({
      coversBefore: 34,
      coversAfter: 42,
      windowBefore: 2,
      windowAfter: 10,
      originalSlotIndex: 2,
      compareSlotIndex: 3,
      isAlternative: true,
      originalTimeLabel: '20 h',
      compareTimeLabel: '20 h 30',
      compareSlotLabel: '20 h 30',
      peak: { covers: 10, times: ['20 h 30'], changed: true },
      sameMinuteCovers: 10,
      hour: {
        startLabel: '20 h',
        endLabel: '21 h',
        coversBefore: 6,
        coversAfter: 14,
      },
      timeline: { serviceId: `svc:${FRIDAY}:1`, slotIndex: 3, covers: 8 },
    });
  });

  it('retour au carnet actuel : la projection initiale est identique sans état résiduel', () => {
    const context = referenceContext();
    const rows = referenceReservations();
    const { request } = requestFor(context);
    const initial = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      nowMs: Date.parse(context.generatedAt),
    })!;
    const alternative = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      compareSlotIndex: 3,
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(alternative.compareSlotIndex).toBe(3);
    const back = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      compareSlotIndex: null,
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(back).toEqual(initial);
  });

  it('rejoue 12, 68 et 180 couverts sans déduire de capacité', () => {
    for (const total of [12, 68, 180]) {
      const base = Array.from(
        { length: 8 },
        (_, index) => Math.floor(total / 8) + (index < total % 8 ? 1 : 0),
      );
      const context = referenceContext(base);
      const rows = referenceReservations();
      const { request } = requestFor(context);
      const projection = buildServiceSheetProjection({
        request,
        context,
        reservations: { status: 'ready', rows },
        nowMs: Date.parse(context.generatedAt),
      })!;
      expect(projection.coversBefore).toBe(total);
      expect(projection.coversAfter).toBe(total + 8);
      expect(projection.peak?.covers).toBe(Math.max(...base, base[2] + 8));
      expect(projection).not.toHaveProperty('available');
      expect(projection).not.toHaveProperty('capacity');
      expect(projection).not.toHaveProperty('occupancy');
    }
  });

  it('dîner vide : pas de pic inventé, demande encore consultable, simultané limité à la demande', () => {
    const context = referenceContext([0, 0, 0, 0, 0, 0, 0, 0], { windowsEmpty: true });
    const rows = [makeReservation('res-request', '20:00', 8, { state: 'PENDING' })];
    const { request } = requestFor(context);
    const projection = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(projection.coversBefore).toBe(0);
    expect(projection.coversAfter).toBe(8);
    expect(projection.peak).toBeNull();
    expect(projection.windowBefore).toBe(0);
    expect(projection.windowAfter).toBe(8);
    expect(projection.sameMinuteCovers).toBe(8);
    expect(projection.hour).toMatchObject({ coversBefore: 0, coversAfter: 8 });
  });

  it('« à la même minute » regroupe la minute réelle, la demi-heure garde tout le monde', () => {
    const context = referenceContext([0, 0, 4, 0, 0, 0, 0, 0]);
    const rows = [
      {
        ...makeReservation('s35', '20:00', 2),
        reservedAt: new Date(Date.parse(iso(`${FRIDAY}T20:00`)) + 35_000).toISOString(),
      },
      makeReservation('s60', '20:01', 2),
      makeReservation('res-request', '20:00', 8, { state: 'PENDING' }),
    ];
    const { request } = requestFor(context);
    const projection = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'ready', rows },
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(projection.sameMinuteCovers).toBe(10);
    expect(projection.windowAfter).toBe(12);
  });

  it('ne fusionne pas les deux 02 h 30 du changement d’heure', () => {
    const summer = Date.parse('2026-10-25T02:30:00+02:00');
    const winter = Date.parse('2026-10-25T02:30:00+01:00');
    expect(isSameMinute(summer, summer + 35_000)).toBe(true);
    expect(isSameMinute(summer, winter)).toBe(false);
  });

  it('service terminé : aucune alternative future, la projection d’origine reste calculable', () => {
    const context = referenceContext();
    const lateContext = { ...context, generatedAt: iso(`${FRIDAY}T23:30`) };
    const rows = referenceReservations();
    const { request } = requestFor(lateContext);
    const projection = buildServiceSheetProjection({
      request,
      context: lateContext,
      reservations: { status: 'ready', rows },
      nowMs: Date.parse(lateContext.generatedAt),
    })!;
    expect(projection.alternatives).toEqual([]);
    expect(projection.coversAfter).toBe(42);
  });

  it('détail indisponible : le simultané n’est pas inventé quand la fenêtre contient des couverts', () => {
    const context = referenceContext();
    const { request } = requestFor(context);
    const projection = buildServiceSheetProjection({
      request,
      context,
      reservations: { status: 'error', rows: null, error: 'Erreur' },
      nowMs: Date.parse(context.generatedAt),
    })!;
    expect(projection.detailComplete).toBe(false);
    expect(projection.sameMinuteCovers).toBeNull();
    expect(projection.peak).toEqual({ covers: 12, times: ['20 h'], changed: true });
    expect(projection.hour).toMatchObject({ coversBefore: 6, coversAfter: 14 });
  });

  it('refuse une décision hors service ou sans heure, sans inventer de projection', () => {
    const context = referenceContext();
    expect(
      findServiceSheetRequest(reservationDecision({ serviceAt: iso(`${FRIDAY}T10:00`) }), context),
    ).toBeNull();
    expect(findServiceSheetRequest(reservationDecision({ serviceAt: null }), context)).toBeNull();
  });
});

describe('service-sheet — créneau effectif', () => {
  it('range une table déplacée à 20 h 30 à son créneau, et ne la compte qu’une fois', () => {
    const moved = { ...makeReservation('moved', '20:00', 2), startsAt: iso(`${FRIDAY}T20:30`) };
    const model = buildServiceSheetModel(referenceContext(), {
      status: 'ready',
      rows: [moved, makeReservation('second', '20:15', 2)],
      error: null,
    });
    const placed = [...model.detailsByKey.values()].flatMap((detail) =>
      detail.confirmedGroups.map((group) => [group.id, detail.startLabel, group.timeLabel]),
    );
    expect(placed).toEqual([
      ['second', '20 h', '20 h 15'],
      ['moved', '20 h 30', '20 h 30'],
    ]);
  });
});
