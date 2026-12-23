import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.unmock('@prisma/client');
import { db } from '../../../shared/db/client';
import { ReservationService } from '../reservation.service';

const enabled =
  process.env.RESERVATION_CONFIRMATION_INT_TESTS === '1' || process.env.AGENTIC_INT_TESTS === '1';

describe.skipIf(!enabled)('journée du carnet sur PostgreSQL', () => {
  let restaurantId: string;

  beforeAll(async () => {
    const row = await db.restaurant.create({
      data: {
        name: 'Local journée',
        slug: `local-day-${crypto.randomUUID()}`,
        phoneNumber: `+331${Math.floor(Math.random() * 1e8)}`,
        managerPhone: '+33600000000',
        managerEmail: 'test@example.invalid',
        timezone: 'Europe/Paris',
        openingHours: {},
      },
    });
    restaurantId = row.id;
  });

  afterAll(async () => {
    await db.reservation.deleteMany({ where: { restaurantId } });
    await db.restaurant.delete({ where: { id: restaurantId } });
    await db.$disconnect();
  });

  it('borne le créneau effectif sur le jour du restaurant et garde les anciennes lignes', async () => {
    const create = (customerName: string, reservedAt: string, startsAt: string | null) =>
      db.reservation.create({
        data: {
          restaurantId,
          customerName,
          partySize: 2,
          channel: 'ADMIN',
          state: 'CONFIRMED',
          reservedAt: new Date(reservedAt),
          startsAt: startsAt ? new Date(startsAt) : null,
        },
      });
    await create('après minuit', '2026-12-22T22:30:00Z', '2026-12-22T23:15:00Z');
    await create('déplacée', '2026-12-22T19:00:00Z', '2026-12-22T19:30:00Z');
    await create('ancienne', '2026-12-22T19:15:00Z', null);

    const names = async (date: string) =>
      (await ReservationService.findDaySnapshot(restaurantId, date)).map((row) => row.customerName);
    expect(await names('2026-12-22')).toEqual(['ancienne', 'déplacée']);
    expect(await names('2026-12-23')).toEqual(['après minuit']);
  });
});
