import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  resolveConfirmationConditions,
  type ConfirmationConditions,
} from '../../reservations/reservation-confirmation-conditions';
import { computeServiceIndicators } from '../../service-context/service-indicators';
import { SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS } from '../service-book-memory.constants';
import {
  ServiceBookMemoryCaptureService,
  parseServiceBookRestaurantAllowlist,
  runDueServiceBookCaptures,
} from '../service-book-memory.capture';
import { runServiceBookMemoryJob } from '../service-book-memory.runner';
import {
  FakeServiceBookPrisma,
  LATE_NIGHT_HOURS,
  PARIS,
  RESTAURANT_ID,
  TWO_SERVICES_HOURS,
  reservationFixture,
  restaurantFixture,
  serviceFor,
} from './fixtures';

const FRIDAY = '2026-12-25';
// Jeudi 24 décembre 2026 16:00 à Paris = 15:00Z (J−1 pour vendredi 25).
const T_J_MINUS_1 = new Date('2026-12-24T15:00:00.000Z');
// Vendredi 25 décembre 2026 17:00 à Paris = 16:00Z (H−2 du service de 19:00).
const T_H_MINUS_2 = new Date('2026-12-25T16:00:00.000Z');

function makeCapture(
  fake: FakeServiceBookPrisma,
  clock: () => Date,
  events: string[] = [],
  warnings: Array<{ event: string; details: Record<string, unknown> }> = [],
) {
  return new ServiceBookMemoryCaptureService(fake as never, {
    clock,
    recordCollection: (outcome) => events.push(outcome),
    onWarning: (event, details) => warnings.push({ event, details }),
  });
}

function localReservation(overrides: Record<string, unknown> = {}) {
  return reservationFixture({
    restaurantId: RESTAURANT_ID,
    reservedAt: new Date('2026-12-25T18:00:00.000Z'),
    partySize: 2,
    state: 'CONFIRMED',
    source: null,
    isTest: false,
    customerName: 'Client Secret',
    customerPhone: '+33600000000',
    ...overrides,
  });
}

describe('service-book-memory capture', () => {
  it('recette 1 : 6 confirmés / 3 en attente à T, relevé immuable même après rejeu, 8 / 0 au relevé suivant', async () => {
    const restaurant = restaurantFixture();
    const service = serviceFor(FRIDAY, restaurant);
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [
        localReservation({ id: 'r1', partySize: 4 }),
        localReservation({
          id: 'r2',
          partySize: 2,
          reservedAt: new Date('2026-12-25T18:30:00.000Z'),
        }),
        localReservation({
          id: 'r3',
          partySize: 3,
          state: 'PENDING',
          reservedAt: new Date('2026-12-25T19:00:00.000Z'),
        }),
        localReservation({ id: 'test', partySize: 10, isTest: true }),
        localReservation({ id: 'cancelled', partySize: 8, state: 'CANCELLED' }),
        localReservation({ id: 'walkin', partySize: 2, state: 'SEATED', source: 'WALK_IN' }),
        localReservation({ id: 'other-restaurant', restaurantId: 'other', partySize: 9 }),
        localReservation({
          id: 'outside-window',
          partySize: 7,
          reservedAt: new Date('2026-12-25T23:00:00.000Z'),
        }),
      ],
    });
    const events: string[] = [];
    const capture = makeCapture(fake, () => T_J_MINUS_1, events);

    const first = await capture.captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(first).toMatchObject({
      outcome: 'captured',
      late: false,
      delaySeconds: 0,
      plannedAt: '2026-12-24T15:00:00.000Z',
      measuredAt: '2026-12-24T15:00:00.000Z',
      configurationChangedOnService: false,
    });
    expect(fake.lastTransactionOptions).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(fake.snapshots).toHaveLength(1);
    const stored = fake.snapshots[0]!;
    expect(stored).toMatchObject({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: 'svc:2026-12-25:0',
      deadline: 'J_MINUS_1',
      definitionVersion: 1,
      confirmedReservations: 2,
      confirmedCovers: 6,
      pendingReservations: 1,
      pendingCovers: 3,
      delaySeconds: 0,
    });
    expect(stored.comparisonParams).toMatchObject({
      weekday: 5,
      openingTime: '19:00',
      closingTime: '23:00',
      crossesMidnight: false,
      durationMinutes: 240,
      timezone: PARIS,
    });
    expect(JSON.stringify(stored)).not.toContain('Client Secret');
    expect(JSON.stringify(stored)).not.toContain('33600000000');
    expect(events).toEqual(['success']);

    // Après T : la première est annulée, la seconde passe à 5, la demande de 3 est confirmée.
    fake.reservations = fake.reservations.map((row) => {
      if (row.id === 'r1') return { ...row, state: 'CANCELLED' };
      if (row.id === 'r2') return { ...row, partySize: 5 };
      if (row.id === 'r3') return { ...row, state: 'CONFIRMED' };
      return row;
    });
    const replay = await makeCapture(
      fake,
      () => new Date(T_J_MINUS_1.getTime() + 60_000),
      events,
    ).captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(replay.outcome).toBe('duplicate');
    expect(fake.snapshots).toHaveLength(1);
    expect(fake.snapshots[0]).toMatchObject({ confirmedCovers: 6, pendingCovers: 3 });
    expect(events).toEqual(['success', 'duplicate']);

    const clock = () => T_H_MINUS_2;
    const nextCapture = makeCapture(fake, clock, events);
    const next = await nextCapture.captureObservation({
      restaurant,
      service,
      deadline: 'H_MINUS_2',
    });
    expect(next).toMatchObject({
      outcome: 'captured',
      plannedAt: '2026-12-25T16:00:00.000Z',
      measuredAt: '2026-12-25T16:00:00.000Z',
    });
    expect(fake.snapshots).toHaveLength(2);
    expect(fake.snapshots[1]).toMatchObject({
      deadline: 'H_MINUS_2',
      confirmedReservations: 2,
      confirmedCovers: 8,
      pendingReservations: 0,
      pendingCovers: 0,
    });
  });

  it('recette 2 : demande créée après T et réservation déplacée après T n’altèrent pas le relevé initial', async () => {
    const restaurant = restaurantFixture();
    const service = serviceFor(FRIDAY, restaurant);
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [
        localReservation({ id: 'r1', partySize: 4 }),
        localReservation({ id: 'r2', partySize: 2 }),
      ],
    });
    const capture = makeCapture(fake, () => T_J_MINUS_1);
    const first = await capture.captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(first.outcome).toBe('captured');
    expect(fake.snapshots[0]).toMatchObject({ confirmedCovers: 6, pendingCovers: 0 });

    // Après T : création d'une demande, déplacement d'une réservation d'un autre jour, etc.
    fake.reservations = [
      { ...fake.reservations[0], state: 'CANCELLED' },
      { ...fake.reservations[1], partySize: 5 },
      localReservation({
        id: 'created-after-t',
        partySize: 3,
        reservedAt: new Date('2026-12-25T19:30:00.000Z'),
      }),
      localReservation({
        id: 'moved-after-t',
        partySize: 2,
        reservedAt: new Date('2026-12-25T20:30:00.000Z'),
      }),
    ];
    const nextCapture = makeCapture(fake, () => T_H_MINUS_2);
    const next = await nextCapture.captureObservation({
      restaurant,
      service,
      deadline: 'H_MINUS_2',
    });
    expect(next.outcome).toBe('captured');
    expect(fake.snapshots[0]).toMatchObject({ confirmedCovers: 6, pendingCovers: 0 });
    expect(fake.snapshots[1]).toMatchObject({ confirmedCovers: 10, pendingCovers: 0 });
  });

  it('deux exécutions concurrentes : un seul relevé, l’autre est un doublon', async () => {
    const restaurant = restaurantFixture();
    const service = serviceFor(FRIDAY, restaurant);
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [
        localReservation({ id: 'r1', partySize: 4 }),
        localReservation({ id: 'r2', partySize: 2 }),
      ],
    });
    const events: string[] = [];
    const capture = makeCapture(fake, () => T_J_MINUS_1, events);
    const results = await Promise.all([
      capture.captureObservation({ restaurant, service, deadline: 'J_MINUS_1' }),
      capture.captureObservation({ restaurant, service, deadline: 'J_MINUS_1' }),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual(['captured', 'duplicate']);
    expect(fake.snapshots).toHaveLength(1);
    expect(fake.snapshots[0]).toMatchObject({ confirmedCovers: 6 });
    expect(events.filter((event) => event === 'success')).toHaveLength(1);
    expect(events.filter((event) => event === 'duplicate')).toHaveLength(1);
  });

  it('retard acceptable, mesure trop tardive, et mesure pas encore due', async () => {
    const restaurant = restaurantFixture();
    const service = serviceFor(FRIDAY, restaurant);
    const planned = T_J_MINUS_1;

    const earlyFake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    const early = await makeCapture(
      earlyFake,
      () => new Date(planned.getTime() - 1000),
    ).captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(early.outcome).toBe('not_due');
    expect(earlyFake.snapshots).toHaveLength(0);

    const lateEvents: string[] = [];
    const lateFake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    const lateClock = new Date(planned.getTime() + 240_000);
    const late = await makeCapture(lateFake, () => lateClock, lateEvents).captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(late).toMatchObject({
      outcome: 'captured',
      late: true,
      delaySeconds: 240,
      measuredAt: lateClock.toISOString(),
      plannedAt: planned.toISOString(),
    });
    expect(lateFake.snapshots[0]).toMatchObject({ delaySeconds: 240, measuredAt: lateClock });
    expect(lateEvents).toEqual(['success', 'late']);

    const missedEvents: string[] = [];
    const missedFake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    const tooLateClock = new Date(
      planned.getTime() + (SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS + 1) * 1000,
    );
    const missed = await makeCapture(
      missedFake,
      () => tooLateClock,
      missedEvents,
    ).captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(missed).toMatchObject({
      outcome: 'missed',
      reason: 'TOLERANCE_EXCEEDED',
      plannedAt: planned.toISOString(),
      attemptedAt: tooLateClock.toISOString(),
    });
    expect(missedFake.snapshots).toHaveLength(0);
    expect(missedEvents).toEqual(['missed']);
  });

  it('processus dû : retard acceptable capturé, trou récent marqué manqué sans zéro artificiel', async () => {
    const restaurant = restaurantFixture();
    const lateFake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    const lateClock = new Date(T_J_MINUS_1.getTime() + 240_000);
    const lateCapture = makeCapture(lateFake, () => lateClock);
    const lateSummary = await lateCapture.captureDueForRestaurant(restaurant);
    expect(lateSummary).toMatchObject({ due: 1, captured: 1, late: 1, missed: 0 });
    expect(lateFake.snapshots).toHaveLength(1);

    const missedFake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    const missedClock = new Date(
      T_J_MINUS_1.getTime() + (SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS + 30) * 1000,
    );
    const missedEvents: string[] = [];
    const missedCapture = makeCapture(missedFake, () => missedClock, missedEvents);
    const missedSummary = await missedCapture.captureDueForRestaurant(restaurant);
    expect(missedSummary).toMatchObject({ due: 0, captured: 0, missed: 1 });
    expect(missedFake.snapshots).toHaveLength(0);
    expect(missedEvents).toEqual(['missed']);
  });

  it('panne puis reprise : erreur technique, aucun relevé partiel, la tentative suivante réussit', async () => {
    const restaurant = restaurantFixture();
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    fake.failReservationReads = 1;
    const events: string[] = [];
    const warnings: Array<{ event: string; details: Record<string, unknown> }> = [];
    const capture = makeCapture(fake, () => T_J_MINUS_1, events, warnings);
    const failed = await capture.captureDueForRestaurant(restaurant);
    expect(failed).toMatchObject({ due: 1, captured: 0, error: 1 });
    expect(fake.snapshots).toHaveLength(0);
    expect(events).toEqual(['error']);
    expect(warnings.length).toBe(1);

    const recovered = await capture.captureDueForRestaurant(restaurant);
    expect(recovered).toMatchObject({ due: 1, captured: 1, error: 0 });
    expect(fake.snapshots).toHaveLength(1);
    expect(fake.snapshots[0]).toMatchObject({ confirmedCovers: 4 });
  });

  it('service ouvert sans réservation = zéro valable ; service fermé ou horaires absents = aucun relevé', async () => {
    const openRestaurant = restaurantFixture();
    const openFake = new FakeServiceBookPrisma({ restaurants: [openRestaurant], reservations: [] });
    const openCapture = makeCapture(openFake, () => T_J_MINUS_1);
    const openSummary = await openCapture.captureDueForRestaurant(openRestaurant);
    expect(openSummary).toMatchObject({ due: 1, captured: 1, missed: 0 });
    expect(openFake.snapshots).toHaveLength(1);
    expect(openFake.snapshots[0]).toMatchObject({
      confirmedReservations: 0,
      confirmedCovers: 0,
      pendingReservations: 0,
      pendingCovers: 0,
    });

    const closedRestaurant = restaurantFixture({
      closures: [{ startDate: FRIDAY, endDate: FRIDAY, label: 'Fermé' }],
    });
    const closedFake = new FakeServiceBookPrisma({
      restaurants: [closedRestaurant],
      reservations: [],
    });
    const closedCapture = makeCapture(closedFake, () => T_J_MINUS_1);
    const closedSummary = await closedCapture.captureDueForRestaurant(closedRestaurant);
    expect(closedSummary).toMatchObject({
      openServicesScanned: 0,
      due: 0,
      captured: 0,
      missed: 0,
    });
    expect(closedFake.snapshots).toHaveLength(0);
    expect(closedFake.reservationReadCount).toBe(0);

    const missingHoursRestaurant = restaurantFixture({ openingHours: {} });
    const missingFake = new FakeServiceBookPrisma({
      restaurants: [missingHoursRestaurant],
      reservations: [],
    });
    const missingSummary = await makeCapture(
      missingFake,
      () => T_J_MINUS_1,
    ).captureDueForRestaurant(missingHoursRestaurant);
    expect(missingSummary).toMatchObject({ due: 0, captured: 0 });
    expect(missingFake.snapshots).toHaveLength(0);
    expect(missingFake.reservationReadCount).toBe(0);
  });

  it('service reconfiguré entre deux échéances : le premier relevé reste intact, le second porte la nouvelle empreinte', async () => {
    const restaurant = restaurantFixture();
    const serviceJMinus2 = serviceFor(FRIDAY, restaurant);
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [localReservation({ partySize: 4 })],
    });
    const jMinus2Clock = new Date('2026-12-23T15:00:00.000Z');
    const first = await makeCapture(fake, () => jMinus2Clock).captureObservation({
      restaurant,
      service: serviceJMinus2,
      deadline: 'J_MINUS_2',
    });
    expect(first.outcome).toBe('captured');
    const oldFingerprint = fake.snapshots[0]!.comparisonFingerprint;

    const updatedRestaurant = restaurantFixture({
      openingHours: { fri: { open: '19:00', close: '22:30' } },
    });
    fake.restaurants = [updatedRestaurant];
    const serviceJMinus1 = serviceFor(FRIDAY, updatedRestaurant);
    const second = await makeCapture(fake, () => T_J_MINUS_1).captureObservation({
      restaurant: updatedRestaurant,
      service: serviceJMinus1,
      deadline: 'J_MINUS_1',
    });
    expect(second).toMatchObject({ outcome: 'captured', configurationChangedOnService: true });
    expect(fake.snapshots).toHaveLength(2);
    expect(fake.snapshots[0]!.comparisonFingerprint).toBe(oldFingerprint);
    expect(fake.snapshots[0]!.comparisonParams).toMatchObject({ closingTime: '23:00' });
    expect(fake.snapshots[1]!.comparisonFingerprint).not.toBe(oldFingerprint);
    expect(fake.snapshots[1]!.comparisonParams).toMatchObject({ closingTime: '22:30' });
  });

  it('statuts comptés : confirmés + en attente séparés, tests/annulations/expirations/walk-ins exclus', async () => {
    const restaurant = restaurantFixture();
    const service = serviceFor(FRIDAY, restaurant);
    const states = [
      ['CONFIRMED', 2, false, null],
      ['SEATED', 3, false, null],
      ['HONORED', 1, false, null],
      ['PENDING', 4, false, null],
      ['CANCELLED', 5, false, null],
      ['NO_SHOW', 6, false, null],
      ['FAILED', 7, false, null],
      ['EXPIRED', 8, false, null],
      ['CONFIRMED', 9, true, null],
      ['SEATED', 10, false, 'WALK_IN'],
    ] as const;
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: states.map(([state, partySize, isTest, source], index) =>
        localReservation({
          id: `state-${index}`,
          state,
          partySize,
          isTest,
          source,
        }),
      ),
    });
    const result = await makeCapture(fake, () => T_J_MINUS_1).captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(result.outcome).toBe('captured');
    expect(fake.snapshots[0]).toMatchObject({
      confirmedReservations: 3,
      confirmedCovers: 6,
      pendingReservations: 1,
      pendingCovers: 4,
    });
  });

  it('double condition validation humaine + empreinte : la réservation reste en attente, jamais confirmée', () => {
    const now = T_J_MINUS_1;
    const conditions: ConfirmationConditions = resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
      payments: [],
      now,
    });
    expect(conditions.awaitingGuarantee).toBe(true);
    expect(conditions.requiresManualValidation).toBe(true);
    // L'empreinte bloque d'abord : la validation manuelle n'est pas encore actionnable.
    expect(conditions.awaitingManualValidation).toBe(false);
    const indicators = computeServiceIndicators({
      rows: [
        {
          id: 'pending-double',
          reservedAt: new Date('2026-12-25T18:00:00.000Z'),
          partySize: 3,
          state: 'PENDING',
          source: null,
        },
      ],
      conditions: new Map([['pending-double', conditions]]),
    });
    expect(indicators.totals.confirmedForService).toEqual({ reservations: 0, covers: 0 });
    expect(indicators.totals.pending).toEqual({ reservations: 1, covers: 3 });
    expect(indicators.categories.awaitingCardGuarantee).toEqual({ reservations: 1, covers: 3 });
  });

  it('borne les fenêtres : service après minuit et bornes [début, fin[', async () => {
    const restaurant = restaurantFixture({ openingHours: LATE_NIGHT_HOURS });
    const service = serviceFor(FRIDAY, restaurant);
    expect(service.end.toISOString()).toBe('2026-12-26T01:00:00.000Z');
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [
        localReservation({
          id: 'before',
          partySize: 4,
          reservedAt: new Date('2026-12-25T16:59:00.000Z'),
        }),
        localReservation({
          id: 'start',
          partySize: 2,
          reservedAt: new Date('2026-12-25T17:00:00.000Z'),
        }),
        localReservation({
          id: 'after-midnight',
          partySize: 3,
          reservedAt: new Date('2026-12-26T00:30:00.000Z'),
        }),
        localReservation({
          id: 'end',
          partySize: 5,
          reservedAt: new Date('2026-12-26T01:00:00.000Z'),
        }),
      ],
    });
    const result = await makeCapture(fake, () => T_J_MINUS_1).captureObservation({
      restaurant,
      service,
      deadline: 'J_MINUS_1',
    });
    expect(result.outcome).toBe('captured');
    expect(fake.snapshots[0]).toMatchObject({
      confirmedReservations: 2,
      confirmedCovers: 5,
      pendingCovers: 0,
    });
  });

  it('isole les restaurants, respecte la liste blanche et ne lit que les observations dues', async () => {
    const restaurantA = restaurantFixture({ id: 'org_a' });
    const restaurantB = restaurantFixture({ id: 'org_b', name: 'B' });
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurantA, restaurantB],
      reservations: [
        localReservation({ id: 'a1', restaurantId: 'org_a', partySize: 4 }),
        localReservation({ id: 'b1', restaurantId: 'org_b', partySize: 9 }),
      ],
    });
    const events: string[] = [];
    const summaryA = await runDueServiceBookCaptures({
      prisma: fake as never,
      clock: () => T_J_MINUS_1,
      restaurantIds: ['org_a'],
      recordCollection: (outcome) => events.push(outcome),
    });
    expect(summaryA).toMatchObject({ restaurants: 1, due: 1, captured: 1 });
    expect(fake.snapshots).toHaveLength(1);
    expect(fake.snapshots[0]).toMatchObject({ restaurantId: 'org_a', confirmedCovers: 4 });
    expect(fake.reservationReadCount).toBe(1);

    // Deuxième tick dans la même fenêtre : A reste immuable (doublon), B est capturé.
    const secondEvents: string[] = [];
    const summaryAll = await runDueServiceBookCaptures({
      prisma: fake as never,
      clock: () => T_J_MINUS_1,
      restaurantIds: ['org_a', 'org_b'],
      recordCollection: (outcome) => secondEvents.push(outcome),
    });
    expect(summaryAll).toMatchObject({
      restaurants: 2,
      captured: 1,
      duplicate: 1,
    });
    expect(fake.snapshots).toHaveLength(2);
    expect(fake.snapshots.find((row) => row.restaurantId === 'org_b')).toMatchObject({
      confirmedCovers: 9,
    });
    // A n'a pas été relu (doublon avant lecture), B a été lu une fois.
    expect(fake.reservationReadCount).toBe(2);
    expect(secondEvents).toEqual(['duplicate', 'success']);
  });

  it('plusieurs services par jour : chaque service a son relevé, son empreinte et ses réservations', async () => {
    const restaurant = restaurantFixture({ openingHours: TWO_SERVICES_HOURS });
    const fake = new FakeServiceBookPrisma({
      restaurants: [restaurant],
      reservations: [
        localReservation({
          id: 'lunch',
          partySize: 2,
          reservedAt: new Date('2026-12-25T11:30:00.000Z'), // 12:30 Paris
        }),
        localReservation({
          id: 'dinner',
          partySize: 4,
          reservedAt: new Date('2026-12-25T18:30:00.000Z'), // 19:30 Paris
        }),
      ],
    });
    const summary = await makeCapture(fake, () => T_J_MINUS_1).captureDueForRestaurant(restaurant);
    expect(summary).toMatchObject({ openServicesScanned: 2, due: 2, captured: 2 });
    expect(fake.snapshots).toHaveLength(2);
    expect(fake.snapshots.map((row) => row.serviceId).sort()).toEqual([
      'svc:2026-12-25:0',
      'svc:2026-12-25:1',
    ]);
    expect(fake.snapshots.map((row) => row.confirmedCovers).sort()).toEqual([2, 4]);
    expect(fake.snapshots[0]!.comparisonFingerprint).not.toBe(
      fake.snapshots[1]!.comparisonFingerprint,
    );
    expect(fake.reservationReadCount).toBe(2);
  });

  it('liste blanche et activation explicite du worker', async () => {
    expect(parseServiceBookRestaurantAllowlist(undefined)).toBeNull();
    expect(parseServiceBookRestaurantAllowlist(' , ')).toBeNull();
    expect(parseServiceBookRestaurantAllowlist('org_a, ,org_b')).toEqual(['org_a', 'org_b']);

    const restaurant = restaurantFixture();
    const fake = new FakeServiceBookPrisma({ restaurants: [restaurant], reservations: [] });
    const disabled = await runServiceBookMemoryJob({
      prisma: fake as never,
      enabled: false,
      clock: () => T_J_MINUS_1,
    });
    expect(disabled).toEqual({ skipped: true, reason: 'DISABLED' });
    expect(fake.snapshots).toHaveLength(0);

    const enabled = await runServiceBookMemoryJob({
      prisma: fake as never,
      enabled: true,
      restaurantIdsRaw: RESTAURANT_ID,
      withdrawnRestaurantIdsRaw: '',
      clock: () => T_J_MINUS_1,
    });
    expect(enabled).toMatchObject({ skipped: false, captured: 1 });
  });
});
