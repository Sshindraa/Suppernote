import { describe, expect, it } from 'vitest';
import {
  ServiceBookMemoryReadService,
  computeServiceBookMedian,
} from '../service-book-memory.read';
import {
  FakeServiceBookPrisma,
  RESTAURANT_ID,
  TWO_SERVICES_HOURS,
  fridayBefore,
  restaurantFixture,
  snapshotFixture,
} from './fixtures';

const FRIDAY = '2026-12-25';
const SERVICE_ID = 'svc:2026-12-25:0';
const FINGERPRINT = 'fp-friday-dinner';
const T_J_MINUS_1 = new Date('2026-12-24T15:05:00.000Z');

function seedTarget(fake: FakeServiceBookPrisma, overrides: Record<string, unknown> = {}) {
  fake.snapshots.push(
    snapshotFixture({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
      plannedAt: new Date('2026-12-24T15:00:00.000Z'),
      confirmedCovers: 20,
      ...overrides,
    } as never),
  );
}

function seedComparables(
  fake: FakeServiceBookPrisma,
  args: {
    count: number;
    deadline?: 'J_MINUS_2' | 'J_MINUS_1' | 'H_MINUS_2';
    covers?: (week: number) => number;
    fingerprint?: string;
    definitionVersion?: number;
    restaurantId?: string;
    serviceId?: (date: string) => string;
  },
) {
  for (let week = 1; week <= args.count; week += 1) {
    const operatingDate = fridayBefore(FRIDAY, week);
    fake.snapshots.push(
      snapshotFixture({
        restaurantId: args.restaurantId ?? RESTAURANT_ID,
        operatingDate,
        serviceId: args.serviceId ? args.serviceId(operatingDate) : `svc:${operatingDate}:0`,
        deadline: args.deadline ?? 'J_MINUS_1',
        comparisonFingerprint: args.fingerprint ?? FINGERPRINT,
        definitionVersion: args.definitionVersion ?? 1,
        confirmedCovers: args.covers ? args.covers(week) : 10 + week,
      }),
    );
  }
}

describe('service-book-memory read', () => {
  it('médiane paire et impaire', () => {
    expect(computeServiceBookMedian([])).toBeNull();
    expect(computeServiceBookMedian([10, 12, 14])).toBe(12);
    expect(computeServiceBookMedian([10, 12, 14, 16])).toBe(13);
    expect(computeServiceBookMedian([24, 10, 16, 12, 22, 14, 20, 18])).toBe(17);
  });

  it('cible absente : motif explicite, jamais zéro ni comparaison avec le carnet en direct', async () => {
    const restaurant = restaurantFixture();
    const fake = new FakeServiceBookPrisma({ restaurants: [restaurant] });
    const service = new ServiceBookMemoryReadService(fake as never);

    const missing = await service.compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
      now: T_J_MINUS_1,
    });
    expect(missing).toMatchObject({
      status: 'MESURE_MANQUANTE',
      missingReason: 'COLLECTE_ABSENTE',
      target: null,
      comparables: { count: 0, values: [], medianConfirmedCovers: null, gapConfirmedCovers: null },
      progression: [],
    });

    const notDue = await service.compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
      now: new Date('2026-12-24T14:00:00.000Z'),
    });
    expect(notDue.missingReason).toBe('MESURE_PAS_ENCORE_DUE');

    const closedFake = new FakeServiceBookPrisma({
      restaurants: [
        restaurantFixture({
          closures: [{ startDate: FRIDAY, endDate: FRIDAY, label: 'Fermé' }],
        }),
      ],
    });
    const closed = await new ServiceBookMemoryReadService(closedFake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
      now: T_J_MINUS_1,
    });
    expect(closed.missingReason).toBe('SERVICE_FERME');

    const noHoursFake = new FakeServiceBookPrisma({
      restaurants: [restaurantFixture({ openingHours: {} })],
    });
    const noHours = await new ServiceBookMemoryReadService(noHoursFake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
      now: T_J_MINUS_1,
    });
    expect(noHours.missingReason).toBe('HORAIRES_INDISPONIBLES');

    const twoServicesFake = new FakeServiceBookPrisma({
      restaurants: [restaurantFixture({ openingHours: TWO_SERVICES_HOURS })],
    });
    const moved = await new ServiceBookMemoryReadService(twoServicesFake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: 'svc:2026-12-25:9',
      deadline: 'J_MINUS_1',
      now: T_J_MINUS_1,
    });
    expect(moved.missingReason).toBe('SERVICE_DEPLACE');

    const noRestaurantFake = new FakeServiceBookPrisma({ restaurants: [] });
    const noRestaurant = await new ServiceBookMemoryReadService(noRestaurantFake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
      now: T_J_MINUS_1,
    });
    expect(noRestaurant.missingReason).toBe('RESTAURANT_INTROUVABLE');
  });

  it('un relevé à zéro est un zéro valable, distinct d’une mesure manquante', async () => {
    const fake = new FakeServiceBookPrisma();
    seedTarget(fake, { confirmedReservations: 0, confirmedCovers: 0, pendingCovers: 0 });
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
    });
    expect(result.status).toBe('HISTORIQUE_INSUFFISANT');
    expect(result.missingReason).toBeNull();
    expect(result.target).toMatchObject({
      confirmedReservations: 0,
      confirmedCovers: 0,
      pendingReservations: 0,
      pendingCovers: 0,
    });
    expect(result.comparables.count).toBe(0);
  });

  it('seuils 0, 3, 4 et 7 comparables : insuffisant puis constat descriptif sans progression', async () => {
    for (const [count, expectedStatus] of [
      [0, 'HISTORIQUE_INSUFFISANT'],
      [3, 'HISTORIQUE_INSUFFISANT'],
      [4, 'CONSTAT_DESCRIPTIF'],
      [7, 'CONSTAT_DESCRIPTIF'],
    ] as const) {
      const fake = new FakeServiceBookPrisma();
      seedTarget(fake);
      seedComparables(fake, { count });
      const result = await new ServiceBookMemoryReadService(fake as never).compare({
        restaurantId: RESTAURANT_ID,
        operatingDate: FRIDAY,
        serviceId: SERVICE_ID,
        deadline: 'J_MINUS_1',
      });
      expect(result.status).toBe(expectedStatus);
      expect(result.comparables.count).toBe(count);
      expect(result.progression).toEqual([]);
    }
  });

  it('huit comparables : médiane paire, écart, dispersion et 8 plus récentes sur 12 semaines', async () => {
    const fake = new FakeServiceBookPrisma();
    seedTarget(fake, { confirmedCovers: 20 });
    const covers = [10, 12, 14, 16, 18, 20, 22, 24, 100, 200];
    seedComparables(fake, { count: 10, covers: (week) => covers[week - 1] ?? 0 });
    // Une occurrence hors fenêtre de 12 semaines (13 semaines avant) doit être ignorée.
    const oldDate = fridayBefore(FRIDAY, 13);
    fake.snapshots.push(
      snapshotFixture({
        restaurantId: RESTAURANT_ID,
        operatingDate: oldDate,
        serviceId: `svc:${oldDate}:0`,
        deadline: 'J_MINUS_1',
        comparisonFingerprint: FINGERPRINT,
        confirmedCovers: 999,
      }),
    );
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
    });
    expect(result.status).toBe('COMPARAISON_COMPLETE');
    expect(result.comparables).toMatchObject({
      count: 8,
      windowWeeks: 12,
      maxOccurrences: 8,
      medianConfirmedCovers: 17,
      gapConfirmedCovers: 3,
      minConfirmedCovers: 10,
      maxConfirmedCovers: 24,
    });
    expect(result.comparables.values.map((value) => value.operatingDate)).toEqual(
      Array.from({ length: 8 }, (_, index) => fridayBefore(FRIDAY, index + 1)),
    );
    expect(result.reference).toMatchObject({
      plannedAt: '2026-12-24T15:00:00.000Z',
      measuredAt: '2026-12-25T10:00:00.000Z',
    });
  });

  it('exclut une autre empreinte, une autre échéance, une autre version et un autre restaurant', async () => {
    const fake = new FakeServiceBookPrisma();
    seedTarget(fake);
    seedComparables(fake, { count: 5, fingerprint: 'other-hours' });
    seedComparables(fake, { count: 2, fingerprint: FINGERPRINT });
    seedComparables(fake, { count: 5, fingerprint: FINGERPRINT, deadline: 'H_MINUS_2' });
    seedComparables(fake, { count: 5, fingerprint: FINGERPRINT, definitionVersion: 2 });
    seedComparables(fake, { count: 5, fingerprint: FINGERPRINT, restaurantId: 'other-restaurant' });
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
    });
    expect(result.status).toBe('HISTORIQUE_INSUFFISANT');
    expect(result.comparables.count).toBe(2);
  });

  it('même position de service avec horaires incompatibles : l’index ne suffit pas', async () => {
    const fake = new FakeServiceBookPrisma();
    // Cible à 19h–22h30 (empreinte B), 5 vendredis à 19h–23h (empreinte A), même serviceId.
    seedTarget(fake, { comparisonFingerprint: 'fp-19-22h30' });
    seedComparables(fake, { count: 5, fingerprint: 'fp-19-23h' });
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
    });
    expect(result.status).toBe('HISTORIQUE_INSUFFISANT');
    expect(result.comparables.count).toBe(0);
  });

  it('progression seulement à partir de 8 comparables, calculée sur paires complètes, service par service', async () => {
    const fake = new FakeServiceBookPrisma();
    seedTarget(fake, { deadline: 'H_MINUS_2', confirmedCovers: 30 });
    seedComparables(fake, {
      count: 8,
      deadline: 'H_MINUS_2',
      covers: (week) => 28 + week * 2, // 30,32,…,44
    });
    // Paires complètes J−1 → H−2 pour les semaines 1 à 4 uniquement : deltas 4, 6, 10, 20.
    const jMinus1Covers: Record<number, number> = { 1: 26, 2: 26, 3: 24, 4: 16 };
    for (const week of [1, 2, 3, 4]) {
      const date = fridayBefore(FRIDAY, week);
      fake.snapshots.push(
        snapshotFixture({
          restaurantId: RESTAURANT_ID,
          operatingDate: date,
          serviceId: `svc:${date}:0`,
          deadline: 'J_MINUS_1',
          comparisonFingerprint: FINGERPRINT,
          confirmedCovers: jMinus1Covers[week]!,
        }),
      );
    }
    // Paires J−2 sans J−1 correspondant (semaine 6) : ignorées.
    const date6 = fridayBefore(FRIDAY, 6);
    fake.snapshots.push(
      snapshotFixture({
        restaurantId: RESTAURANT_ID,
        operatingDate: date6,
        serviceId: `svc:${date6}:0`,
        deadline: 'J_MINUS_2',
        comparisonFingerprint: FINGERPRINT,
        confirmedCovers: 10,
      }),
    );
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'H_MINUS_2',
    });
    expect(result.status).toBe('COMPARAISON_COMPLETE');
    expect(result.progression).toHaveLength(1);
    const progression = result.progression[0]!;
    expect(progression.fromDeadline).toBe('J_MINUS_1');
    expect(progression.toDeadline).toBe('H_MINUS_2');
    expect(progression.sampleSize).toBe(4);
    expect(progression.deltas.map((delta) => delta.deltaConfirmedCovers)).toEqual([4, 6, 10, 20]);
    expect(progression.medianDeltaConfirmedCovers).toBe(8);
    expect(progression.deltas.map((delta) => delta.operatingDate)).toEqual([
      fridayBefore(FRIDAY, 1),
      fridayBefore(FRIDAY, 2),
      fridayBefore(FRIDAY, 3),
      fridayBefore(FRIDAY, 4),
    ]);
  });

  it('signale un changement de configuration du service entre deux échéances sans mélanger les empreintes', async () => {
    const fake = new FakeServiceBookPrisma();
    seedTarget(fake, { deadline: 'J_MINUS_1', comparisonFingerprint: 'fp-new' });
    fake.snapshots.push(
      snapshotFixture({
        restaurantId: RESTAURANT_ID,
        operatingDate: FRIDAY,
        serviceId: SERVICE_ID,
        deadline: 'J_MINUS_2',
        comparisonFingerprint: 'fp-old',
        comparisonParams: {
          weekday: 5,
          openingTime: '19:00',
          closingTime: '23:00',
          crossesMidnight: false,
          durationMinutes: 240,
          timezone: 'Europe/Paris',
        },
      }),
    );
    seedComparables(fake, { count: 4, fingerprint: 'fp-new' });
    seedComparables(fake, { count: 6, fingerprint: 'fp-old' });
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
    });
    expect(result.configurationChangedOnTargetService).toBe(true);
    expect(result.comparables.count).toBe(4);
    expect(result.comparables.values.every((value) => value.operatingDate !== FRIDAY)).toBe(true);
  });

  it('une semaine atypique reste visible dans la dispersion ; une occurrence absente ne devient pas zéro', async () => {
    const fake = new FakeServiceBookPrisma();
    seedTarget(fake, { confirmedCovers: 23 });
    // Semaine 4 absente (pas de ligne, donc pas de zéro), semaine 5 atypique.
    for (const [week, covers] of [
      [1, 20],
      [2, 22],
      [3, 24],
      [5, 200],
    ] as const) {
      const date = fridayBefore(FRIDAY, week);
      fake.snapshots.push(
        snapshotFixture({
          restaurantId: RESTAURANT_ID,
          operatingDate: date,
          serviceId: `svc:${date}:0`,
          deadline: 'J_MINUS_1',
          comparisonFingerprint: FINGERPRINT,
          confirmedCovers: covers,
        }),
      );
    }
    const result = await new ServiceBookMemoryReadService(fake as never).compare({
      restaurantId: RESTAURANT_ID,
      operatingDate: FRIDAY,
      serviceId: SERVICE_ID,
      deadline: 'J_MINUS_1',
    });
    expect(result.status).toBe('CONSTAT_DESCRIPTIF');
    expect(result.comparables.count).toBe(4);
    expect(result.comparables.values.map((value) => value.operatingDate)).not.toContain(
      fridayBefore(FRIDAY, 4),
    );
    expect(result.comparables).toMatchObject({
      medianConfirmedCovers: 23,
      gapConfirmedCovers: 0,
      minConfirmedCovers: 20,
      maxConfirmedCovers: 200,
    });
  });

  it('validation des entrées', async () => {
    const fake = new FakeServiceBookPrisma();
    const service = new ServiceBookMemoryReadService(fake as never);
    await expect(
      service.compare({
        restaurantId: RESTAURANT_ID,
        operatingDate: '2026-12-25',
        serviceId: 'svc:2026-12-24:0',
        deadline: 'J_MINUS_1',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SERVICE_ID' });
    await expect(
      service.compare({
        restaurantId: RESTAURANT_ID,
        operatingDate: '2026-02-30',
        serviceId: SERVICE_ID,
        deadline: 'J_MINUS_1',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_DATE' });
  });
});
