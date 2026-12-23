/**
 * PostgreSQL : une table qui porte encore un groupe assis (créneau dépassé) refuse un second groupe,
 * par la route d'état qu'utilisent la Salle et la page Réservations.
 * Exige les migrations et une base jetable (`AGENTIC_INT_TESTS=1`).
 */

import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@prisma/client');

vi.mock('../../../shared/redis/client', () => ({
  redisCache: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => 'OK'),
    incr: vi.fn(async () => 1),
    expire: vi.fn(async () => 1),
    del: vi.fn(async () => 1),
  },
  redisSession: {},
  redisQueue: { on: vi.fn() },
  getCachedContext: vi.fn(),
  setCachedContext: vi.fn(),
}));

vi.mock('../../../plugins/clerk', () => ({
  requireOrg: () => async (req: { restaurantId?: string; params: { id?: string } }) => {
    req.restaurantId = req.params.id;
  },
}));

import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { PrismaClient } from '@prisma/client';
import { ReservationLifecycleService } from '../../reservations/reservation-lifecycle.service';
import { floorPlanRoutes } from '../floor-plan.routes';
import { FloorPlanService } from '../floor-plan.service';
import { TableAllocationService } from '../table-allocation.service';

const describeIntegration = process.env.AGENTIC_INT_TESTS === '1' ? describe : describe.skip;
const hours = (n: number) => new Date(Date.now() + n * 3_600_000);

describeIntegration('table encore occupée — PostgreSQL', () => {
  const prisma = new PrismaClient();
  const lifecycle = new ReservationLifecycleService(prisma);
  const floorPlans = new FloorPlanService(prisma);
  const tables = new TableAllocationService(prisma);

  // Pas de nettoyage : le journal d'audit est en ajout seul, chaque test a son restaurant.
  afterAll(() => prisma.$disconnect());

  async function setup() {
    const restaurantId = `seated-${randomUUID()}`;
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        name: 'Chez Qui Déborde',
        slug: restaurantId,
        managerPhone: '+33600000000',
        managerEmail: 'table@example.com',
        phoneNumber: `+331${Math.floor(Math.random() * 1e8)
          .toString()
          .padStart(8, '0')}`,
        timezone: 'Europe/Paris',
        openingHours: {},
        floorPlans: {
          create: {
            isDefault: true,
            isActive: true,
            tables: {
              create: [
                { name: 'T1', capacity: 4, minCapacity: 1 },
                { name: 'T2', capacity: 4, minCapacity: 1 },
              ],
            },
          },
        },
      },
    });
    const [t1, t2] = await prisma.table.findMany({
      where: { floorPlan: { restaurantId } },
      orderBy: { name: 'asc' },
    });
    const book = (tableId: string, state: 'SEATED' | 'CONFIRMED', from: Date, to: Date) =>
      prisma.reservation.create({
        data: {
          restaurantId,
          tableId,
          state,
          status: state,
          startsAt: from,
          endsAt: to,
          reservedAt: from,
          partySize: 2,
          customerName: 'Client fictif',
          customerPhone: '+33600000001',
          channel: 'PHONE',
        },
      });
    const overstay = await book(t1.id, 'SEATED', hours(-3), hours(-1));
    return { restaurantId, t1: t1.id, t2: t2.id, overstay, book };
  }

  const seat = (restaurantId: string, reservationId: string) =>
    lifecycle.transition({ reservationId, restaurantId, toState: 'SEATED', actor: restaurantId });
  const occupied = {
    code: 'TABLE_OCCUPIED',
    message: 'Cette table est encore occupée. Libérez-la d’abord.',
  };

  it('refuse « Installer », puis l’accepte une fois la table libérée', async () => {
    const { restaurantId, t1, overstay, book } = await setup();
    const next = await book(t1, 'CONFIRMED', hours(0), hours(2));

    await expect(seat(restaurantId, next.id)).rejects.toMatchObject(occupied);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: next.id } })).state).toBe(
      'CONFIRMED',
    );

    await lifecycle.transition({
      reservationId: overstay.id,
      restaurantId,
      toState: 'HONORED',
      actor: restaurantId,
    });
    await seat(restaurantId, next.id);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: next.id } })).state).toBe(
      'SEATED',
    );
  });

  it('refuse un client sans résa et le déplacement d’un groupe assis sur la table', async () => {
    const { restaurantId, t1, t2, book } = await setup();
    await expect(
      floorPlans.createWalkIn({
        restaurantId,
        tableId: t1,
        partySize: 2,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject(occupied);

    const elsewhere = await book(t2, 'SEATED', hours(-0.5), hours(1.5));
    await expect(tables.reallocate(restaurantId, elsewhere.id, t1)).rejects.toMatchObject(occupied);
  });

  it('répond 409 avec le code sur la route d’état (Salle et page Réservations)', async () => {
    const { restaurantId, t1, book } = await setup();
    const next = await book(t1, 'CONFIRMED', hours(0), hours(2));
    const app = Fastify();
    await app.register(floorPlanRoutes);

    const res = await app.inject({
      method: 'PATCH',
      url: `/restaurants/${restaurantId}/floor-plan/reservations/${next.id}/state`,
      payload: { state: 'SEATED' },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: occupied.message, code: occupied.code });
    await app.close();
  });

  it('laisse prévoir un groupe à venir sur la table', async () => {
    const { restaurantId, t1, t2, book } = await setup();
    const later = await book(t2, 'CONFIRMED', hours(2), hours(4));
    await tables.reallocate(restaurantId, later.id, t1);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: later.id } })).tableId).toBe(
      t1,
    );
  });
});
