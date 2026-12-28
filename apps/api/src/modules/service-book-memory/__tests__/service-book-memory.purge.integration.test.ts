import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { purgeServiceBookSnapshots } from '../service-book-memory.purge';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Les dates restent autour de l'an 2000 : la purge est globale et ne
// doit jamais atteindre les relevés d'une autre suite.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Purge integration tests require a local database');
}

describe.skipIf(!run)('Purge des relevés sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const ids: string[] = [randomUUID(), randomUUID()];
  const [maison, voisin] = ids;
  const where = { restaurantId: { in: ids } };
  const now = new Date('2000-12-31T12:00:00.000Z');

  const releve = (restaurantId: string, operatingDate: string, serviceId: string) => ({
    restaurantId,
    operatingDate,
    serviceId,
    deadline: 'J_MINUS_2' as const,
    comparisonFingerprint: 'fp',
    comparisonParams: {},
    plannedAt: now,
    measuredAt: now,
    delaySeconds: 0,
    confirmedReservations: 1,
    confirmedCovers: 2,
    pendingReservations: 0,
    pendingCovers: 0,
  });
  const releves = () =>
    prisma.serviceBookSnapshot.findMany({ where, orderBy: { serviceId: 'asc' } });
  const restants = async () => (await releves()).map((row) => row.serviceId);
  const purger = async (retraits = '', dryRun = false) => {
    const result = await purgeServiceBookSnapshots({
      prisma,
      now,
      withdrawnRestaurantIdsRaw: retraits,
      dryRun,
    });
    expect(result.failed).toEqual([]);
    return result.restaurants.filter((row) => ids.includes(row.restaurantId));
  };

  beforeAll(async () => {
    for (const id of ids) {
      await prisma.restaurant.create({
        data: {
          id,
          slug: id,
          name: 'Restaurant test',
          openingHours: {},
          managerEmail: id + '@example.test',
          managerPhone: '+33600000000',
          phoneNumber: '+337' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'),
        },
      });
    }
    await prisma.reservation.create({
      data: {
        restaurantId: maison,
        startsAt: new Date('2000-01-10T19:00:00.000Z'),
        reservedAt: new Date('2000-01-10T19:00:00.000Z'),
        customerName: 'Fictif',
        partySize: 2,
      },
    });
    await prisma.serviceBookSnapshot.createMany({
      data: [
        releve(maison, '2000-01-10', 'a-ancien'),
        releve(maison, '2000-12-01', 'b-recent'),
        releve(voisin, '2000-01-10', 'c-ancien'),
        releve(voisin, '2000-12-01', 'd-recent'),
      ],
    });
  });

  afterAll(async () => {
    await prisma.serviceBookSnapshot.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('simule, purge à deux en même temps, rejoue après restauration, garde les réservations', async () => {
    const sauvegarde = await releves();

    expect(await purger('', true)).toHaveLength(2);
    expect(await restants()).toHaveLength(4);

    const passes = await Promise.all([purger(), purger()]);
    const effaces = passes.flat().reduce((total, row) => total + row.concerned, 0);
    expect(effaces).toBe(2);
    expect(await restants()).toEqual(['b-recent', 'd-recent']);
    expect(await purger()).toEqual([]);

    // Retrait : tout part chez la maison, rien chez le voisin.
    expect(await purger(maison)).toEqual([
      { restaurantId: maison, reason: 'WITHDRAWN', concerned: 1, kept: 0 },
    ]);
    expect(await restants()).toEqual(['d-recent']);

    // Ancienne sauvegarde restaurée : les lignes reviennent, la liste hors base les retire encore.
    await prisma.serviceBookSnapshot.deleteMany({ where });
    await prisma.serviceBookSnapshot.createMany({
      data: sauvegarde.map((row) => ({ ...row, comparisonParams: {} })),
    });
    await purger(maison);
    expect(await restants()).toEqual(['d-recent']);

    expect(await prisma.reservation.count({ where })).toBe(1);
    expect(await prisma.restaurant.count({ where: { id: { in: ids } } })).toBe(2);
  });
});
