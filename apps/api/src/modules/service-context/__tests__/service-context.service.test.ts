import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { ConfirmationConditions } from '../../reservations/reservation-confirmation-conditions';
import { resolveConfirmationConditions } from '../../reservations/reservation-confirmation-conditions';
import { restaurantWallTimeToInstant } from '../service-resolution';
import {
  InvalidServiceDateError,
  RestaurantNotFoundError,
  ServiceNotFoundError,
  buildServiceContext,
  getServiceContext,
  type ServiceContextReservationRow,
} from '../service-context.service';
import { DEUX_SERVICES_HOURS, HORAIRES_ABSENTS, fixtureByKey } from './fixtures';

const PARIS = 'Europe/Paris';
const RESTAURANT_ID = 'rest-1';

function local(date: string, time: string): Date {
  return restaurantWallTimeToInstant(date, time, PARIS);
}

function res(
  id: string,
  date: string,
  time: string,
  partySize: number,
  state = 'CONFIRMED',
  source: string | null = null,
): ServiceContextReservationRow {
  return { id, reservedAt: local(date, time), partySize, state, source };
}

const carmelo = {
  timezone: PARIS,
  openingHours: DEUX_SERVICES_HOURS,
  closures: [],
};

const CONDITIONS: Map<string, ConfirmationConditions> = new Map([
  [
    'p-manual',
    resolveConfirmationConditions({
      auditMetadata: { requiresManualValidation: true },
      payments: [],
      now: local('2026-12-22', '10:00'),
    }),
  ],
  [
    'p-card',
    resolveConfirmationConditions({
      auditMetadata: { awaitingCardGuarantee: true },
      payments: [],
      now: local('2026-12-22', '10:00'),
    }),
  ],
]);

describe('buildServiceContext', () => {
  it('avant le déjeuner : sélectionne le prochain service du jour et ne perd aucune réservation', () => {
    const context = buildServiceContext({
      restaurant: carmelo,
      now: local('2026-12-22', '10:00'),
      reservations: [
        res('lunch-1', '2026-12-22', '12:00', 2),
        res('lunch-2', '2026-12-22', '12:30', 4, 'SEATED'),
        res('lunch-walkin', '2026-12-22', '12:45', 2, 'SEATED', 'WALK_IN'),
        res('dinner-1', '2026-12-22', '19:00', 4),
        res('out-of-hours', '2026-12-22', '16:00', 2),
        res('next-day-early', '2026-12-23', '01:00', 2),
      ],
      conditions: CONDITIONS,
    });

    expect(context).toMatchObject({
      timeZone: PARIS,
      civilDate: '2026-12-22',
      civilTime: '10:00',
      operatingDate: '2026-12-22',
      consultedDate: '2026-12-22',
      operationalContext: 'BEFORE_FIRST_SERVICE',
      hoursStatus: 'CONFIGURED',
      selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: 'svc:2026-12-22:0' },
    });
    expect(context.generatedAt).toBe('2026-12-22T09:00:00.000Z');
    expect(context.services.map((service) => service.id)).toEqual([
      'svc:2026-12-22:0',
      'svc:2026-12-22:1',
    ]);
    // Lot B — chaque service de `services[]` porte indicateurs et arrivées, et l'entrée du
    // service sélectionné est strictement identique à `service`.
    expect(context.services[0]).toEqual(context.service);
    expect(context.services[0].indicators.covers.confirmedForService).toBe(6);
    expect(context.services[0].arrivals.windows.map((window) => window.startLocal)).toEqual([
      '2026-12-22T12:00',
      '2026-12-22T12:30',
    ]);
    expect(context.services[1].indicators.totals.reservations).toBe(1);
    expect(context.services[1].indicators.covers.confirmedForService).toBe(4);
    expect(context.services[1].arrivals.windows[0]).toMatchObject({
      startLocal: '2026-12-22T19:00',
      arrivals: 1,
      covers: 4,
    });
    expect(context.currentService).toBeNull();
    expect(context.nextService?.id).toBe('svc:2026-12-22:0');
    expect(context.nextTransition).toMatchObject({
      type: 'SERVICE_START',
      at: '2026-12-22T11:00:00.000Z',
      localDateTime: '2026-12-22T12:00',
      serviceId: 'svc:2026-12-22:0',
    });
    expect(context.service?.id).toBe('svc:2026-12-22:0');
    expect(context.service?.indicators.totals).toEqual({
      reservations: 3,
      covers: 8,
      confirmedForService: { reservations: 2, covers: 6 },
      pending: { reservations: 0, covers: 0 },
      walkInSeated: { reservations: 1, covers: 2 },
    });
    expect(context.service?.indicators.covers).toMatchObject({
      confirmedForService: 6,
      stillExpected: 2,
      installedNow: 6,
      walkInSeated: 2,
    });
    expect(context.service?.indicators.balanced).toBe(true);
    expect(context.unassigned).toEqual({
      date: '2026-12-22',
      reason: 'OUTSIDE_OPENING_HOURS',
      reservations: 1,
      covers: 2,
      pending: { reservations: 0, covers: 0 },
    });
    expect(context.reliability).toEqual({
      level: 'COMPLETE',
      issues: [],
      seatingTracking: 'MANUAL_NOT_LIVE',
    });
  });

  it('chaque service porte ses propres indicateurs et arrivées ; un service vide reste à zéro', () => {
    const context = buildServiceContext({
      restaurant: carmelo,
      now: local('2026-12-22', '20:00'),
      reservations: [
        res('lunch-1', '2026-12-22', '12:00', 2),
        res('lunch-2', '2026-12-22', '12:30', 4, 'PENDING'),
        res('dinner-1', '2026-12-22', '20:00', 3),
      ],
      conditions: CONDITIONS,
    });
    const [lunch, dinner] = context.services;
    // Service sélectionné (dîner) : identité stricte avec l'entrée de services[].
    expect(context.service?.id).toBe('svc:2026-12-22:1');
    expect(dinner).toEqual(context.service);
    expect(dinner.indicators.covers.confirmedForService).toBe(3);
    expect(dinner.arrivals.peak).toMatchObject({ covers: 3, tied: false });

    expect(lunch.id).toBe('svc:2026-12-22:0');
    expect(lunch.indicators.totals.reservations).toBe(2);
    expect(lunch.indicators.covers).toMatchObject({ confirmedForService: 2, pending: 4 });
    expect(lunch.indicators.categories.otherPending).toEqual({ reservations: 1, covers: 4 });
    expect(lunch.indicators.balanced).toBe(true);
    expect(lunch.arrivals.windows.map((window) => window.startLocal)).toEqual([
      '2026-12-22T12:00',
      '2026-12-22T12:30',
    ]);

    const empty = buildServiceContext({
      restaurant: carmelo,
      now: local('2026-12-22', '10:00'),
      reservations: [],
    });
    for (const service of empty.services) {
      expect(service.indicators.covers.confirmedForService).toBe(0);
      expect(service.indicators.totals.reservations).toBe(0);
      expect(service.indicators.balanced).toBe(true);
      expect(service.arrivals.windows).toEqual([]);
      expect(service.arrivals.peak).toBeNull();
      expect(service.arrivals.firstWindow).toBeNull();
    }
    expect(empty.service).toEqual(empty.services[0]);
  });

  it('sélection explicite : service demandé servi tel quel, inconnu → 404, date invalide → 400', () => {
    const now = local('2026-12-22', '20:00');
    const explicit = buildServiceContext({
      restaurant: carmelo,
      now,
      serviceId: 'svc:2026-12-22:0',
      reservations: [
        res('lunch', '2026-12-22', '12:30', 2),
        res('dinner', '2026-12-22', '20:00', 4),
      ],
    });
    expect(explicit.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(explicit.selection).toEqual({
      mode: 'EXPLICIT',
      reason: 'EXPLICIT_SERVICE_ID',
      serviceId: 'svc:2026-12-22:0',
    });
    expect(explicit.service?.id).toBe('svc:2026-12-22:0');
    expect(explicit.service?.indicators.totals.reservations).toBe(1);

    const mismatch = () =>
      buildServiceContext({
        restaurant: carmelo,
        now,
        date: '2026-12-23',
        serviceId: 'svc:2026-12-22:1',
        reservations: [],
      });
    expect(mismatch).toThrow(ServiceNotFoundError);

    const unknownIndex = () =>
      buildServiceContext({
        restaurant: carmelo,
        now,
        serviceId: 'svc:2026-12-22:9',
        reservations: [],
      });
    expect(unknownIndex).toThrow(ServiceNotFoundError);

    const malformed = () =>
      buildServiceContext({
        restaurant: carmelo,
        now,
        serviceId: 'service-1',
        reservations: [],
      });
    expect(malformed).toThrow(ServiceNotFoundError);

    const badDate = () =>
      buildServiceContext({
        restaurant: carmelo,
        now,
        date: '2026-02-30',
        reservations: [],
      });
    expect(badDate).toThrow(InvalidServiceDateError);
  });

  it('date consultée explicite : services du jour demandé, contexte courant conservé', () => {
    const context = buildServiceContext({
      restaurant: carmelo,
      now: local('2026-12-22', '10:00'),
      date: '2026-12-23',
      reservations: [res('wed-lunch', '2026-12-23', '12:00', 2)],
    });
    expect(context.operatingDate).toBe('2026-12-22');
    expect(context.consultedDate).toBe('2026-12-23');
    expect(context.services.map((service) => service.id)).toEqual([
      'svc:2026-12-23:0',
      'svc:2026-12-23:1',
    ]);
    expect(context.selection).toEqual({
      mode: 'AUTO',
      reason: 'NEXT_SERVICE',
      serviceId: 'svc:2026-12-23:0',
    });
    expect(context.service?.id).toBe('svc:2026-12-23:0');
    expect(context.service?.operatingDate).toBe('2026-12-23');
  });

  it('service après minuit : la réservation de 00h40 le samedi reste dans le service du vendredi', () => {
    const fixture = fixtureByKey('apresMinuit');
    const restaurant = {
      timezone: fixture.timezone,
      openingHours: fixture.openingHours,
      closures: fixture.closures,
    };
    const context = buildServiceContext({
      restaurant,
      now: local('2026-12-19', '00:30'),
      reservations: [
        res('after-midnight-1', '2026-12-19', '00:40', 2),
        res('after-midnight-2', '2026-12-19', '01:00', 4),
        res('saturday-evening', '2026-12-19', '19:00', 2),
      ],
    });
    expect(context.civilDate).toBe('2026-12-19');
    expect(context.operatingDate).toBe('2026-12-18');
    expect(context.consultedDate).toBe('2026-12-18');
    expect(context.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(context.selection.reason).toBe('CURRENT_SERVICE');
    expect(context.service?.id).toBe('svc:2026-12-18:0');
    expect(context.service?.crossesMidnight).toBe(true);
    expect(context.service?.indicators.totals.reservations).toBe(2);
    expect(context.services[0]).toEqual(context.service);
    expect(context.services[0].arrivals.windows.map((window) => window.startLocal)).toEqual(
      expect.arrayContaining(['2026-12-19T00:30', '2026-12-19T01:00']),
    );
    expect(context.unassigned.reservations).toBe(0);

    // Consulter explicitement le samedi depuis samedi 10h : la ligne de 00h40 appartient au
    // vendredi et ne doit pas être comptée « hors horaires » du samedi.
    const saturday = buildServiceContext({
      restaurant,
      now: local('2026-12-19', '10:00'),
      date: '2026-12-19',
      reservations: [
        res('after-midnight-1', '2026-12-19', '00:40', 2),
        res('saturday-15h', '2026-12-19', '15:00', 3),
        res('saturday-evening', '2026-12-19', '19:00', 2),
      ],
    });
    expect(saturday.services.map((service) => service.id)).toEqual(['svc:2026-12-19:0']);
    expect(saturday.unassigned).toEqual({
      date: '2026-12-19',
      reason: 'OUTSIDE_OPENING_HOURS',
      reservations: 1,
      covers: 3,
      pending: { reservations: 0, covers: 0 },
    });
    expect(saturday.service?.indicators.totals.reservations).toBe(1);
  });

  it('jour fermé par fermeture exceptionnelle : réservations hors horaires signalées, jamais perdues', () => {
    const fixture = fixtureByKey('fermetureExceptionnelle');
    const context = buildServiceContext({
      restaurant: {
        timezone: fixture.timezone,
        openingHours: fixture.openingHours,
        closures: fixture.closures,
      },
      now: local('2026-12-22', '10:00'),
      reservations: [res('closed-day', '2026-12-22', '19:00', 4, 'CONFIRMED')],
    });
    expect(context.operationalContext).toBe('CLOSED_DAY');
    expect(context.services).toEqual([]);
    expect(context.selection).toEqual({ mode: 'AUTO', reason: 'NO_SERVICE', serviceId: null });
    expect(context.service).toBeNull();
    expect(context.nextService?.id).toBe('svc:2026-12-23:0');
    expect(context.unassigned).toEqual({
      date: '2026-12-22',
      reason: 'CLOSED_DAY',
      reservations: 1,
      covers: 4,
      pending: { reservations: 0, covers: 0 },
    });
  });

  it('horaires absents : contexte inconnu explicite, réservations du jour exposées en non rattachées', () => {
    const context = buildServiceContext({
      restaurant: { timezone: PARIS, openingHours: HORAIRES_ABSENTS, closures: [] },
      now: local('2026-12-22', '19:30'),
      reservations: [
        res('orphan', '2026-12-22', '19:00', 2),
        res('orphan-pending', '2026-12-22', '20:00', 4, 'PENDING'),
      ],
    });
    expect(context.operationalContext).toBe('HOURS_UNKNOWN');
    expect(context.hoursStatus).toBe('MISSING');
    expect(context.services).toEqual([]);
    expect(context.service).toBeNull();
    expect(context.nextService).toBeNull();
    expect(context.nextTransition).toBeNull();
    expect(context.unassigned).toEqual({
      date: '2026-12-22',
      reason: 'HOURS_UNKNOWN',
      reservations: 2,
      covers: 6,
      pending: { reservations: 1, covers: 4 },
    });
    expect(context.reliability.level).toBe('UNKNOWN');
    expect(context.reliability.issues.map((issue) => issue.code)).toEqual([
      'OPENING_HOURS_MISSING',
    ]);
  });

  it('répartit les réservations en attente avec le résolveur P0 et signale une erreur partielle', () => {
    const now = local('2026-12-22', '12:45');
    const rows = [
      res('c', '2026-12-22', '12:00', 2),
      res('p-manual', '2026-12-22', '13:00', 3, 'PENDING'),
      res('p-card', '2026-12-22', '13:15', 4, 'PENDING'),
      res('p-orphan', '2026-12-22', '13:30', 2, 'PENDING'),
      res('h', '2026-12-22', '12:15', 5, 'HONORED'),
    ];
    const context = buildServiceContext({
      restaurant: carmelo,
      now,
      reservations: rows,
      conditions: CONDITIONS,
    });
    expect(context.service?.indicators.categories.confirmedAwaiting).toEqual({
      reservations: 1,
      covers: 2,
    });
    expect(context.service?.indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 3,
    });
    expect(context.service?.indicators.categories.awaitingCardGuarantee).toEqual({
      reservations: 1,
      covers: 4,
    });
    expect(context.service?.indicators.categories.otherPending).toEqual({
      reservations: 1,
      covers: 2,
    });
    expect(context.service?.indicators.categories.honored).toEqual({ reservations: 1, covers: 5 });
    expect(context.service?.indicators.covers).toMatchObject({
      confirmedForService: 7,
      stillExpected: 2,
      honored: 5,
      pending: 9,
    });
    expect(context.service?.indicators.balanced).toBe(true);

    const degraded = buildServiceContext({
      restaurant: carmelo,
      now,
      reservations: rows,
      conditions: new Map(),
      conditionsUnavailable: true,
    });
    expect(degraded.service?.indicators.conditionsUnavailable).toBe(true);
    expect(degraded.service?.indicators.categories.otherPending).toEqual({
      reservations: 3,
      covers: 9,
    });
    expect(degraded.reliability.level).toBe('PARTIAL');
    expect(degraded.reliability.issues.map((issue) => issue.code)).toEqual([
      'CONFIRMATION_CONDITIONS_UNAVAILABLE',
    ]);
    expect(degraded.service?.indicators.balanced).toBe(true);
    // Erreur partielle propagée à chaque service de la journée, pas seulement au sélectionné.
    expect(degraded.services[0].indicators.categories.otherPending).toEqual({
      reservations: 3,
      covers: 9,
    });
    for (const service of degraded.services) {
      expect(service.indicators.conditionsUnavailable).toBe(true);
    }
  });
});

type FakeClientOptions = {
  restaurant?: Record<string, unknown> | null;
  reservations?: ServiceContextReservationRow[];
  audits?: Array<{ reservationId: string; metadata: unknown }>;
  payments?: Array<Record<string, unknown>>;
  failConditions?: boolean;
};

function fakeClient(options: FakeClientOptions = {}) {
  const restaurantFindUnique = vi.fn().mockResolvedValue(
    options.restaurant === undefined
      ? {
          id: RESTAURANT_ID,
          timezone: PARIS,
          openingHours: DEUX_SERVICES_HOURS,
          closures: [],
        }
      : options.restaurant,
  );
  const reservationFindMany = vi.fn().mockResolvedValue(options.reservations ?? []);
  const auditFindMany = vi.fn().mockImplementation(async () => {
    if (options.failConditions) throw new Error('audit indisponible');
    return options.audits ?? [];
  });
  const paymentFindMany = vi.fn().mockResolvedValue(options.payments ?? []);
  const client = {
    restaurant: { findUnique: restaurantFindUnique },
    reservation: { findMany: reservationFindMany },
    reservationAuditLog: { findMany: auditFindMany },
    reservationPayment: { findMany: paymentFindMany },
  } as unknown as PrismaClient;
  return { client, restaurantFindUnique, reservationFindMany, auditFindMany, paymentFindMany };
}

describe('getServiceContext (lecture scopée, requêtes bornées)', () => {
  it('compte une table déplacée à son créneau effectif, une seule fois', async () => {
    const fake = fakeClient({
      reservations: [
        { ...res('moved', '2026-12-22', '20:00', 2), startsAt: local('2026-12-22', '20:30') },
        res('second', '2026-12-22', '20:15', 4),
      ] as ServiceContextReservationRow[],
    });
    const context = await getServiceContext({
      restaurantId: RESTAURANT_ID,
      now: local('2026-12-22', '20:10'),
      client: fake.client,
    });

    expect(
      context.service?.arrivals.windows.map((window) => [window.startLocal, window.covers]),
    ).toEqual([
      ['2026-12-22T20:00', 4],
      ['2026-12-22T20:30', 2],
    ]);
    expect(context.service?.indicators.totals.covers).toBe(6);
  });

  it('charge le restaurant et la fenêtre bornée par restaurantId, puis les conditions en lot', async () => {
    const now = local('2026-12-22', '12:45');
    const rows = [
      res('c', '2026-12-22', '12:00', 2),
      res('p-manual', '2026-12-22', '13:00', 3, 'PENDING'),
    ];
    const fake = fakeClient({
      reservations: rows,
      audits: [{ reservationId: 'p-manual', metadata: { requiresManualValidation: true } }],
    });
    const context = await getServiceContext({
      restaurantId: RESTAURANT_ID,
      now,
      client: fake.client,
    });

    expect(fake.restaurantFindUnique).toHaveBeenCalledWith({
      where: { id: RESTAURANT_ID },
      select: { id: true, timezone: true, openingHours: true, closures: true },
    });
    const findArgs = fake.reservationFindMany.mock.calls[0]![0] as {
      where: {
        restaurantId: string;
        isTest: boolean;
        OR: [{ startsAt: { gte: Date; lt: Date } }, { startsAt: null; reservedAt: unknown }];
      };
    };
    expect(findArgs.where.restaurantId).toBe(RESTAURANT_ID);
    expect(findArgs.where.isTest).toBe(false);
    const [moved, legacy] = findArgs.where.OR;
    expect(moved.startsAt.gte.toISOString()).toBe(local('2026-12-22', '00:00').toISOString());
    expect(moved.startsAt.lt.toISOString()).toBe(local('2026-12-24', '00:00').toISOString());
    // Anciennes lignes sans créneau : mêmes bornes sur l'heure demandée.
    expect(legacy).toEqual({ startsAt: null, reservedAt: moved.startsAt });
    // Lecture groupée des conditions : une requête audit + une requête paiements, jamais par ligne.
    expect(fake.auditFindMany).toHaveBeenCalledTimes(1);
    expect(fake.paymentFindMany).toHaveBeenCalledTimes(1);
    const auditArgs = fake.auditFindMany.mock.calls[0]![0] as {
      where: { reservation: { restaurantId: string }; reservationId: { in: string[] } };
    };
    expect(auditArgs.where.reservation.restaurantId).toBe(RESTAURANT_ID);
    expect(auditArgs.where.reservationId.in).toEqual(['p-manual']);
    expect(context.service?.indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 3,
    });
  });

  it('charge les conditions en un seul lot pour les réservations en attente de tous les services', async () => {
    const now = local('2026-12-22', '10:00');
    const fake = fakeClient({
      reservations: [
        res('p-lunch', '2026-12-22', '12:30', 3, 'PENDING'),
        res('p-dinner', '2026-12-22', '19:30', 4, 'PENDING'),
      ],
      audits: [
        { reservationId: 'p-lunch', metadata: { requiresManualValidation: true } },
        { reservationId: 'p-dinner', metadata: { requiresManualValidation: true } },
      ],
    });
    const context = await getServiceContext({
      restaurantId: RESTAURANT_ID,
      now,
      client: fake.client,
    });
    expect(fake.auditFindMany).toHaveBeenCalledTimes(1);
    expect(fake.paymentFindMany).toHaveBeenCalledTimes(1);
    const auditArgs = fake.auditFindMany.mock.calls[0]![0] as {
      where: { reservationId: { in: string[] } };
    };
    expect(auditArgs.where.reservationId.in).toEqual(['p-lunch', 'p-dinner']);
    expect(context.services[0].indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 3,
    });
    expect(context.services[1].indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 4,
    });
    expect(context.service).toEqual(context.services[0]);
  });

  it('ne lit aucune condition lorsqu’il n’y a aucune réservation en attente', async () => {
    const fake = fakeClient({ reservations: [res('c', '2026-12-22', '12:00', 2)] });
    const context = await getServiceContext({
      restaurantId: RESTAURANT_ID,
      now: local('2026-12-22', '12:45'),
      client: fake.client,
    });
    expect(fake.auditFindMany).not.toHaveBeenCalled();
    expect(fake.paymentFindMany).not.toHaveBeenCalled();
    expect(context.service?.indicators.totals.reservations).toBe(1);
  });

  it('erreur partielle : conditions illisibles → réponse 200 dégradée, réservations conservées', async () => {
    const fake = fakeClient({
      reservations: [
        res('c', '2026-12-22', '12:00', 2),
        res('p', '2026-12-22', '13:00', 3, 'PENDING'),
      ],
      failConditions: true,
    });
    const context = await getServiceContext({
      restaurantId: RESTAURANT_ID,
      now: local('2026-12-22', '12:45'),
      client: fake.client,
    });
    expect(context.service?.indicators.conditionsUnavailable).toBe(true);
    expect(context.service?.indicators.categories.otherPending).toEqual({
      reservations: 1,
      covers: 3,
    });
    expect(context.reliability.issues.map((issue) => issue.code)).toContain(
      'CONFIRMATION_CONDITIONS_UNAVAILABLE',
    );
  });

  it('restaurant introuvable → 404 dédiée ; date invalide → 400', async () => {
    const missing = fakeClient({ restaurant: null });
    await expect(
      getServiceContext({ restaurantId: RESTAURANT_ID, now: new Date(), client: missing.client }),
    ).rejects.toBeInstanceOf(RestaurantNotFoundError);

    const fake = fakeClient();
    await expect(
      getServiceContext({
        restaurantId: RESTAURANT_ID,
        date: '22/12/2026',
        now: new Date(),
        client: fake.client,
      }),
    ).rejects.toBeInstanceOf(InvalidServiceDateError);
  });

  it('serviceId inconnu → 404 sans repli silencieux vers un autre service', async () => {
    const fake = fakeClient();
    await expect(
      getServiceContext({
        restaurantId: RESTAURANT_ID,
        serviceId: 'svc:2026-12-22:7',
        now: local('2026-12-22', '12:00'),
        client: fake.client,
      }),
    ).rejects.toBeInstanceOf(ServiceNotFoundError);
  });
});
