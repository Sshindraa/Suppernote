import { describe, expect, it, vi } from 'vitest';
import { ServiceCopilotService } from '../service-copilot.service';

const NOW = new Date('2026-12-21T19:00:00.000Z');

function makePrisma(args: {
  delays?: Array<{
    id: string;
    reservationId: string;
    createdAt: Date;
    metadata: Record<string, unknown>;
    reservation: { customerName: string; startsAt: Date };
  }>;
  recovered?: Array<{ reservationId: string; createdAt: Date }>;
  lateReservations?: Array<{
    id: string;
    restaurantId: string;
    customerName: string;
    partySize: number;
    state: string;
    startsAt: Date;
    endsAt: Date;
    tableId: string | null;
    table: { name: string } | null;
  }>;
}) {
  const reservationAuditLog = {
    findMany: vi.fn(async (call: { where?: { event?: string } }) => {
      if (call?.where?.event === 'reservation_delay_reported') return args.delays ?? [];
      if (call?.where?.event === 'reservation_delay_recovered') return args.recovered ?? [];
      return [];
    }),
  };
  const reservation = { findMany: vi.fn(async (_call?: unknown) => args.lateReservations ?? []) };
  const restaurant = {
    findUnique: vi.fn(async () => ({ timezone: 'Europe/Paris' })),
  };
  const prisma = { restaurant, reservation, reservationAuditLog } as never;
  return { prisma, reservationAuditLog, reservation, restaurant };
}

function delayLog(id: string, reservationId: string, createdAt: string, minutes: number) {
  return {
    id,
    reservationId,
    createdAt: new Date(createdAt),
    metadata: { delayMinutes: minutes },
    reservation: {
      customerName: `Client ${reservationId}`,
      startsAt: new Date('2026-12-21T18:20:00.000Z'),
    },
  };
}

describe('ServiceCopilotService.getActionableRecommendations', () => {
  it('retourne retards annoncés et réservations en retard, sans les suggestions facultatives', async () => {
    const lateReservation = {
      id: 'res-late',
      restaurantId: 'r1',
      customerName: 'Client A',
      partySize: 4,
      state: 'CONFIRMED',
      startsAt: new Date('2026-12-21T18:40:00.000Z'), // 20 min de retard
      endsAt: new Date('2026-12-21T20:40:00.000Z'),
      tableId: 'table-1',
      table: { name: 'T1' },
    };
    const { prisma, reservationAuditLog, reservation } = makePrisma({
      lateReservations: [lateReservation],
      delays: [
        {
          id: 'delay-1',
          reservationId: 'res-delay',
          createdAt: new Date('2026-12-21T18:45:00.000Z'),
          metadata: { delayMinutes: 30 },
          reservation: { customerName: 'Client B', startsAt: new Date('2026-12-21T19:30:00.000Z') },
        },
        {
          id: 'delay-2',
          reservationId: 'res-announced-late',
          createdAt: new Date('2026-12-21T18:35:00.000Z'),
          metadata: { delayMinutes: 10 },
          reservation: { customerName: 'Client C', startsAt: new Date('2026-12-21T18:40:00.000Z') },
        },
      ],
    });

    const service = new ServiceCopilotService(prisma);
    const recommendations = await service.getActionableRecommendations('r1', NOW);

    expect(recommendations.map((r) => `${r.kind}:${r.entityId}`)).toEqual([
      'reported-delay:res-delay', // critique (30 min)
      'late-reservation:res-late', // 20 min de retard
      'reported-delay:res-announced-late', // retard annoncé, réservation « en retard » supprimée
    ]);
    expect(recommendations.every((r) => r.expiresAt > NOW.toISOString())).toBe(true);
    // Le client qui a prévenu n'est pas aussi compté comme « en retard » avant son arrivée annoncée.
    expect(
      recommendations.some(
        (r) => r.entityId === 'res-announced-late' && r.kind === 'late-reservation',
      ),
    ).toBe(false);
    // Aucune règle facultative n'est calculée (pas de table, file d'attente ou rééquilibrage).
    expect(prisma).not.toHaveProperty('waitingListEntry');
    expect(reservationAuditLog.findMany).toHaveBeenCalledTimes(2);
    expect(reservation.findMany).toHaveBeenCalledTimes(1);
  });

  it('ne plafonne pas les retards à 3 (contrairement à getRecommendations)', async () => {
    const lateReservations = Array.from({ length: 4 }, (_, index) => ({
      id: `res-${index}`,
      restaurantId: 'r1',
      customerName: `Client ${index}`,
      partySize: 2,
      state: 'CONFIRMED',
      startsAt: new Date(NOW.getTime() - (20 + index) * 60_000),
      endsAt: new Date(NOW.getTime() + 90 * 60_000),
      tableId: null,
      table: null,
    }));
    const { prisma } = makePrisma({ lateReservations });
    const service = new ServiceCopilotService(prisma);
    const recommendations = await service.getActionableRecommendations('r1', NOW);
    expect(recommendations).toHaveLength(4);
    expect(recommendations.filter((r) => r.kind === 'late-reservation')).toHaveLength(4);
  });

  it('filtre les recommandations expirées', async () => {
    const { prisma } = makePrisma({
      lateReservations: [
        {
          id: 'res-expired',
          restaurantId: 'r1',
          customerName: 'Client',
          partySize: 2,
          state: 'CONFIRMED',
          startsAt: new Date(NOW.getTime() - 90 * 60_000), // hors fenêtre 60 min
          endsAt: new Date(NOW.getTime() + 30 * 60_000),
          tableId: null,
          table: null,
        },
      ],
    });
    const service = new ServiceCopilotService(prisma);
    const recommendations = await service.getActionableRecommendations('r1', NOW);
    expect(recommendations).toEqual([]);
  });

  it('n’est pas plafonné à 20 signalements et exclut les réservations de test', async () => {
    const delays = Array.from({ length: 25 }, (_, index) =>
      delayLog(`delay-${index}`, `res-${index}`, '2026-12-21T18:45:00.000Z', 15),
    );
    const lateReservations = [
      {
        id: 'res-late-test',
        restaurantId: 'r1',
        customerName: 'Client Test',
        partySize: 2,
        state: 'CONFIRMED',
        startsAt: new Date('2026-12-21T18:40:00.000Z'),
        endsAt: new Date('2026-12-21T20:40:00.000Z'),
        tableId: null,
        table: null,
        isTest: true,
      },
    ];
    const { prisma, reservationAuditLog, reservation } = makePrisma({
      delays,
      lateReservations,
    });
    const service = new ServiceCopilotService(prisma);
    const recommendations = await service.getActionableRecommendations('r1', NOW);

    expect(recommendations.filter((r) => r.kind === 'reported-delay')).toHaveLength(25);
    const reportedQuery = reservationAuditLog.findMany.mock.calls.find(
      (call) =>
        (call[0] as { where?: { event?: string } })?.where?.event === 'reservation_delay_reported',
    )?.[0] as { where?: { reservation?: Record<string, unknown> }; take?: number };
    expect(reportedQuery?.where?.reservation).toMatchObject({ isTest: false });
    expect(reportedQuery?.take).toBeUndefined();

    const lateQuery = reservation.findMany.mock.calls[0]?.[0] as {
      where?: Record<string, unknown>;
    };
    expect(lateQuery?.where).toMatchObject({ isTest: false });
    // La réservation de test renvoyée par le mock est filtrée aussi côté service.
    expect(recommendations.some((r) => r.entityId === 'res-late-test')).toBe(false);
    const reported = recommendations.find((r) => r.kind === 'reported-delay');
    expect(reported?.metrics).toMatchObject({
      initialStartsAt: '2026-12-21T18:20:00.000Z',
      delayReportId: 'delay-0',
      reportedDelayMinutes: 15,
    });
    expect(reported?.metrics?.expectedArrivalAt).toBe('2026-12-21T19:00:00.000Z');
  });

  it('plusieurs signalements et plusieurs récupérations : seul le dernier état compte', async () => {
    const { prisma, reservationAuditLog } = makePrisma({
      delays: [
        delayLog('old-report', 'res-x', '2026-12-21T18:50:00.000Z', 10), // après recup T4 ? Non, avant T4
        delayLog('new-report', 'res-x', '2026-12-21T18:55:00.000Z', 15), // après la dernière récupération
      ],
      recovered: [
        { reservationId: 'res-x', createdAt: new Date('2026-12-21T18:40:00.000Z') },
        { reservationId: 'res-x', createdAt: new Date('2026-12-21T18:52:00.000Z') },
      ],
    });
    const service = new ServiceCopilotService(prisma);
    const recommendations = await service.getActionableRecommendations('r1', NOW);
    expect(recommendations).toHaveLength(1);
    expect(recommendations[0]).toMatchObject({
      kind: 'reported-delay',
      occurrenceKey: 'reported-delay:new-report',
      entityId: 'res-x',
    });
    expect(reservationAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          event: 'reservation_delay_recovered',
          reservation: expect.objectContaining({ restaurantId: 'r1', isTest: false }),
        }),
        orderBy: { createdAt: 'asc' },
      }),
    );
  });
});
