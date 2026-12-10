import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ServiceCopilotService } from '../service-copilot.service';
import { TableAllocationService } from '../table-allocation.service';

function makePrismaMock() {
  const restaurant = { findUnique: vi.fn() };
  const reservation = { findMany: vi.fn() };
  const waitingListEntry = { findMany: vi.fn() };
  const reservationAuditLog = { findMany: vi.fn() };
  const table = { findMany: vi.fn().mockResolvedValue([]) };

  const prisma: any = {
    restaurant,
    reservation,
    waitingListEntry,
    reservationAuditLog,
    table,
  };
  return { prisma, restaurant, reservation, waitingListEntry, reservationAuditLog, table };
}

function makeReservation(overrides: {
  id: string;
  state: 'CONFIRMED' | 'SEATED';
  startsAt: Date;
  customerName?: string;
  partySize?: number;
  table?: { name: string } | null;
}) {
  return {
    id: overrides.id,
    restaurantId: 'rest-1',
    customerName: overrides.customerName ?? 'Martin',
    partySize: overrides.partySize ?? 2,
    state: overrides.state,
    startsAt: overrides.startsAt,
    endsAt: new Date(overrides.startsAt.getTime() + 2 * 60 * 60 * 1000),
    tableId: overrides.table ? 'table-1' : null,
    table: overrides.table ?? null,
  };
}

function makeWaitingListEntry(overrides: {
  id: string;
  slotStart: Date;
  slotEnd: Date;
  partySize?: number;
  customerFirstName?: string;
  customerLastName?: string | null;
  preferredSectionId?: string | null;
}) {
  return {
    id: overrides.id,
    restaurantId: 'rest-1',
    partySize: overrides.partySize ?? 2,
    customerFirstName: overrides.customerFirstName ?? 'Camille',
    customerLastName: overrides.customerLastName ?? null,
    customerPhone: '+33600000000',
    slotStart: overrides.slotStart,
    slotEnd: overrides.slotEnd,
    preferredSectionId: overrides.preferredSectionId ?? null,
    status: 'PENDING',
    position: 1,
  };
}

const defaultRestaurant = {
  timezone: 'Europe/Paris',
  exposureSettings: { capacitySpecials: { serviceDurationMinutes: 120 } },
};

describe('ServiceCopilotService', () => {
  let svc: ServiceCopilotService;
  let mocks: ReturnType<typeof makePrismaMock>;

  beforeEach(() => {
    mocks = makePrismaMock();
    mocks.restaurant.findUnique.mockResolvedValue(defaultRestaurant);
    mocks.reservationAuditLog.findMany.mockResolvedValue([]);
    vi.spyOn(TableAllocationService.prototype, 'suggest').mockResolvedValue([]);
    svc = new ServiceCopilotService(mocks.prisma);
  });

  describe('late-reservation', () => {
    it('propose de rééquilibrer une table confirmée entre deux serveurs', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      mocks.reservation.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([]);
      mocks.table.findMany.mockResolvedValue([
        {
          id: 't-1',
          name: 'T1',
          assignedServer: 'Léa',
          reservations: [{ partySize: 4, state: 'CONFIRMED' }],
        },
        {
          id: 't-2',
          name: 'T2',
          assignedServer: 'Léa',
          reservations: [{ partySize: 2, state: 'SEATED' }],
        },
        { id: 't-3', name: 'T3', assignedServer: 'Camille', reservations: [] },
      ]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs[0]).toMatchObject({
        kind: 'server-rebalance',
        priority: 'high',
        action: {
          method: 'PATCH',
          path: '/restaurants/rest-1/floor-plan/tables/t-1',
          body: { assignedServer: 'Camille' },
        },
      });
    });

    it('priorise un retard signalé par téléphone et ouvre son analyse', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      mocks.reservation.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([]);
      mocks.reservationAuditLog.findMany.mockImplementation(async (args: any) => {
        if (args.where.event === 'reservation_delay_recovered') return [];
        return [
          {
            id: 'delay-report-1',
            reservationId: 'res-voice-delay',
            createdAt: new Date(now.getTime() - 5 * 60_000),
            metadata: { delayMinutes: 20, source: 'voice' },
            reservation: {
              customerName: 'Martin',
              startsAt: new Date('2026-07-17T17:30:00.000Z'),
            },
          },
        ];
      });

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs[0]).toMatchObject({
        kind: 'reported-delay',
        priority: 'high',
        entityId: 'res-voice-delay',
        action: {
          label: 'Analyser l’impact',
          href: '/dashboard/floor-plan?reservationId=res-voice-delay&delayMinutes=20&delayReportId=delay-report-1&serviceDate=2026-07-17',
        },
      });
    });

    it('recommande une réservation CONFIRMED démarrée il y a plus de 15 min', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const startsAt = new Date(now.getTime() - 25 * 60_000);
      const reservation = makeReservation({
        id: 'res-late',
        state: 'CONFIRMED',
        startsAt,
      });

      mocks.reservation.findMany.mockImplementation(async (args: any) => {
        if (args.where.state === 'CONFIRMED') return [reservation];
        return [];
      });
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs).toHaveLength(1);
      expect(recs[0].kind).toBe('late-reservation');
      expect(recs[0].priority).toBe('high');
      expect(recs[0].metrics?.minutesLate).toBe(25);
      expect(recs[0].title).toContain('Martin est en retard de 25 min');
      expect(recs[0].action.href).toBe('/dashboard/reservations');
    });

    it('ne dit pas « en retard » un client qui a prévenu, avant son arrivée annoncée + 15 min', async () => {
      const startsAt = new Date('2026-07-17T18:15:00.000Z');
      const reservation = makeReservation({ id: 'res-dupont', state: 'CONFIRMED', startsAt });
      mocks.reservation.findMany.mockImplementation(async (args: any) =>
        args.where.state === 'CONFIRMED' ? [reservation] : [],
      );
      mocks.waitingListEntry.findMany.mockResolvedValue([]);
      mocks.reservationAuditLog.findMany.mockImplementation(async (args: any) =>
        args.where.event === 'reservation_delay_reported'
          ? [
              {
                id: 'delay-1',
                reservationId: 'res-dupont',
                createdAt: new Date('2026-07-17T18:05:00.000Z'),
                metadata: { delayMinutes: 30, source: 'voice' },
                reservation: { customerName: 'Martin', startsAt },
              },
            ]
          : [],
      );

      // Arrivée annoncée 18:45 : à 18:45 on attend encore, à 19:01 le retard compte de nouveau.
      const before = await svc.getRecommendations('rest-1', new Date('2026-07-17T18:45:00.000Z'));
      expect(before.map((r) => r.kind)).toEqual(['reported-delay']);
      const after = await svc.getRecommendations('rest-1', new Date('2026-07-17T19:01:00.000Z'));
      expect(after.map((r) => r.kind)).toContain('late-reservation');
    });

    it('passe en priorité critique au-delà de 30 min de retard', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const startsAt = new Date(now.getTime() - 45 * 60_000);
      const reservation = makeReservation({
        id: 'res-critical',
        state: 'CONFIRMED',
        startsAt,
      });

      mocks.reservation.findMany.mockImplementation(async (args: any) => {
        if (args.where.state === 'CONFIRMED') return [reservation];
        return [];
      });
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs[0].priority).toBe('critical');
      expect(recs[0].metrics?.minutesLate).toBe(45);
    });

    it('borne les retards et exclut les expirations avant de retenir trois actions', async () => {
      const now = new Date('2026-10-02T18:15:00.000Z');
      const reservations = [61, 35, 25, 16].map((minutesLate) =>
        makeReservation({
          id: `res-${minutesLate}`,
          state: 'CONFIRMED',
          startsAt: new Date(now.getTime() - minutesLate * 60_000),
        }),
      );
      mocks.reservation.findMany.mockImplementation(async (args: any) =>
        args.where.state === 'CONFIRMED' ? reservations : [],
      );
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(mocks.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            startsAt: {
              not: null,
              gte: new Date(now.getTime() - 60 * 60_000),
              lt: new Date(now.getTime() - 15 * 60_000),
            },
          }),
        }),
      );
      expect(recs.map((rec) => rec.entityId)).toEqual(['res-35', 'res-25', 'res-16']);
    });

    it('expire un retard exactement une heure après le début du créneau', async () => {
      const now = new Date('2026-10-02T18:15:00.000Z');
      mocks.reservation.findMany.mockImplementation(async (args: any) =>
        args.where.state === 'CONFIRMED'
          ? [
              makeReservation({
                id: 'res-expired',
                state: 'CONFIRMED',
                startsAt: new Date(now.getTime() - 60 * 60_000),
              }),
            ]
          : [],
      );
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      expect(await svc.getRecommendations('rest-1', now)).toEqual([]);
    });

    it('conserve un retard valide lorsque le service traverse minuit à Paris', async () => {
      const now = new Date('2026-10-02T22:15:00.000Z'); // 00 h 15 à Paris
      mocks.reservation.findMany.mockImplementation(async (args: any) =>
        args.where.state === 'CONFIRMED'
          ? [
              makeReservation({
                id: 'res-before-midnight',
                state: 'CONFIRMED',
                startsAt: new Date('2026-10-02T21:40:00.000Z'), // 23 h 40 à Paris
              }),
            ]
          : [],
      );
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs).toHaveLength(1);
      expect(recs[0]).toMatchObject({
        kind: 'late-reservation',
        entityId: 'res-before-midnight',
        metrics: { minutesLate: 35 },
      });
    });

    it('retire aussi un retard signalé dont la recommandation a expiré', async () => {
      const now = new Date('2026-10-02T18:15:00.000Z');
      mocks.reservation.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([]);
      mocks.reservationAuditLog.findMany.mockImplementation(async (args: any) => {
        if (args.where.event === 'reservation_delay_recovered') return [];
        if (args.where.event !== 'reservation_delay_reported') return [];
        return [
          {
            id: 'delay-expired',
            reservationId: 'res-delay',
            createdAt: new Date(now.getTime() - 4 * 60 * 60_000),
            metadata: { delayMinutes: 40, source: 'voice' },
            reservation: { customerName: 'Martin', startsAt: now },
          },
        ];
      });

      expect(await svc.getRecommendations('rest-1', now)).toEqual([]);
    });
  });

  describe('table-soon-free', () => {
    it('recommande une table SEATED libérée dans les 15 prochaines minutes', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const startsAt = new Date(now.getTime() - 60 * 60_000);
      const seatedAt = new Date(now.getTime() - 110 * 60_000);
      const reservation = makeReservation({
        id: 'res-seated',
        state: 'SEATED',
        startsAt,
        table: { name: 'T5' },
      });

      mocks.reservation.findMany.mockImplementation(async (args: any) => {
        if (args.where.state === 'SEATED') return [reservation];
        return [];
      });
      mocks.reservationAuditLog.findMany.mockResolvedValue([
        { reservationId: 'res-seated', createdAt: seatedAt },
      ]);
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs).toHaveLength(1);
      expect(recs[0].kind).toBe('table-soon-free');
      expect(recs[0].priority).toBe('medium');
      expect(recs[0].title).toBe('Table T5 (Martin, 2 pers.) devrait se libérer vers 20:10');
      expect(recs[0].metrics?.estimatedFreeAt).toBe(
        new Date(seatedAt.getTime() + 120 * 60_000).toISOString(),
      );
      expect(recs[0].action.href).toBe('/dashboard/floor-plan');
    });

    it('utilise startsAt en fallback si seatedAt est inconnu', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const startsAt = new Date(now.getTime() - 110 * 60_000);
      const reservation = makeReservation({
        id: 'res-fallback',
        state: 'SEATED',
        startsAt,
        table: { name: 'T2' },
      });

      mocks.reservation.findMany.mockImplementation(async (args: any) => {
        if (args.where.state === 'SEATED') return [reservation];
        return [];
      });
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs).toHaveLength(1);
      expect(recs[0].kind).toBe('table-soon-free');
      expect(recs[0].title).toContain('T2');
    });

    it('explique quand la prévision utilise l’historique de la table', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const seatedAt = new Date(now.getTime() - 75 * 60_000);
      const reservation = makeReservation({
        id: 'res-historical',
        state: 'SEATED',
        startsAt: seatedAt,
        table: { name: 'T6' },
      });
      const historical = Array.from({ length: 6 }, (_, index) => {
        const start = new Date('2026-07-15T17:00:00.000Z');
        return [
          {
            reservationId: `historical-${index}`,
            event: 'reservation_seated',
            createdAt: start,
            reservation: { tableId: 'table-1', partySize: 2 },
          },
          {
            reservationId: `historical-${index}`,
            event: 'reservation_honored',
            createdAt: new Date(start.getTime() + 90 * 60_000),
            reservation: { tableId: 'table-1', partySize: 2 },
          },
        ];
      }).flat();

      mocks.reservation.findMany.mockImplementation(async (args: any) => {
        if (args.where.state === 'SEATED') return [reservation];
        return [];
      });
      mocks.reservationAuditLog.findMany.mockImplementation(async (args: any) => {
        if (args.where.event === 'reservation_seated') {
          return [{ reservationId: 'res-historical', createdAt: seatedAt }];
        }
        return historical;
      });
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs[0].reason).toContain("d'après 6 services comparables");
      expect(recs[0].metrics).toMatchObject({
        estimatedDurationMinutes: 90,
        predictionConfidence: 'medium',
        predictionSource: 'historical-table',
        predictionSampleSize: 6,
      });
    });
  });

  describe('waiting-list-compatible', () => {
    it('recommande une entrée de file d’attente avec table compatible', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const slotStart = new Date(now.getTime() + 20 * 60_000);
      const entry = makeWaitingListEntry({
        id: 'wl-1',
        slotStart,
        slotEnd: new Date(slotStart.getTime() + 90 * 60_000),
      });

      mocks.reservation.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([entry]);
      vi.spyOn(TableAllocationService.prototype, 'suggest').mockResolvedValue([
        {
          table: { id: 't1', name: 'T1', capacity: 2, minCapacity: 1, sectionId: null },
          score: 100,
          reasons: ['Capacité exacte'],
        },
      ]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs).toHaveLength(1);
      expect(recs[0].kind).toBe('waiting-list-compatible');
      expect(recs[0].priority).toBe('medium');
      expect(recs[0].metrics?.covers).toBe(2);
      expect(recs[0].title).toBe(
        'Une table se libère vers 20:20 pour Camille (2 pers.) — lui proposer',
      );
    });

    it('passe en haute priorité si le créneau est dans moins de 10 min', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');
      const slotStart = new Date(now.getTime() + 5 * 60_000);
      const entry = makeWaitingListEntry({
        id: 'wl-2',
        slotStart,
        slotEnd: new Date(slotStart.getTime() + 90 * 60_000),
      });

      mocks.reservation.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([entry]);
      vi.spyOn(TableAllocationService.prototype, 'suggest').mockResolvedValue([
        {
          table: { id: 't1', name: 'T1', capacity: 2, minCapacity: 1, sectionId: null },
          score: 100,
          reasons: [],
        },
      ]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs[0].priority).toBe('high');
      expect(recs[0].metrics?.covers).toBe(2);
    });
  });

  describe('limites et tri', () => {
    it('limite à 3 recommandations et trie par priorité décroissante', async () => {
      const now = new Date('2026-07-17T18:00:00.000Z');

      const criticalLate = makeReservation({
        id: 'res-critical',
        state: 'CONFIRMED',
        startsAt: new Date(now.getTime() - 45 * 60_000),
      });
      const highLate = makeReservation({
        id: 'res-high',
        state: 'CONFIRMED',
        startsAt: new Date(now.getTime() - 25 * 60_000),
      });
      const seated = makeReservation({
        id: 'res-seated',
        state: 'SEATED',
        startsAt: new Date(now.getTime() - 60 * 60_000),
        table: { name: 'T4' },
      });
      const urgentWaiting = makeWaitingListEntry({
        id: 'wl-urgent',
        slotStart: new Date(now.getTime() + 5 * 60_000),
        slotEnd: new Date(now.getTime() + 95 * 60_000),
      });

      mocks.reservation.findMany.mockImplementation(async (args: any) => {
        if (args.where.state === 'CONFIRMED') return [criticalLate, highLate];
        if (args.where.state === 'SEATED') return [seated];
        return [];
      });
      mocks.reservationAuditLog.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([urgentWaiting]);

      vi.spyOn(TableAllocationService.prototype, 'suggest').mockResolvedValue([
        {
          table: { id: 't1', name: 'T1', capacity: 2, minCapacity: 1, sectionId: null },
          score: 100,
          reasons: [],
        },
      ]);

      const recs = await svc.getRecommendations('rest-1', now);

      expect(recs.length).toBeLessThanOrEqual(3);
      expect(recs[0].priority).toBe('critical');
      const priorities = recs.map((r) => r.priority);
      expect(priorities).not.toContain('medium');
    });

    it('retourne une liste vide si aucune situation ne match', async () => {
      mocks.reservation.findMany.mockResolvedValue([]);
      mocks.waitingListEntry.findMany.mockResolvedValue([]);

      const recs = await svc.getRecommendations('rest-1', new Date());

      expect(recs).toEqual([]);
    });
  });
});
