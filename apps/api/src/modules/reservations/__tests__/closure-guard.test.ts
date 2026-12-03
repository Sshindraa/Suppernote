import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { isClosedByRestaurantClosure } from '../closure-guard';

const hours = {
  thu: { open: '19:00', close: '02:00' },
  fri: { open: '12:00', close: '14:00' },
};

function db(closures: unknown, timezone = 'Europe/Paris') {
  return {
    restaurant: {
      findUnique: vi.fn().mockResolvedValue({ openingHours: hours, closures, timezone }),
    },
  } as unknown as PrismaClient;
}

describe('isClosedByRestaurantClosure', () => {
  const closeThursday = [{ startDate: '2026-12-24', endDate: '2026-12-24' }];

  it('évalue la date dans le fuseau du restaurant, pas en UTC', async () => {
    // 23:30 UTC le 23/12 = 00:30 le 24/12 à Paris : déjà fermé. En UTC, ce serait le 23.
    expect(
      await isClosedByRestaurantClosure(db(closeThursday), 'r1', new Date('2026-12-23T23:30:00Z')),
    ).toBe(true);
    // 23:30 UTC le 24/12 = 00:30 le 25/12 à Paris : suite du service du 24, fermée avec lui.
    expect(
      await isClosedByRestaurantClosure(db(closeThursday), 'r1', new Date('2026-12-24T23:30:00Z')),
    ).toBe(true);
    // Le 25 à 12:30 Paris : ouvert.
    expect(
      await isClosedByRestaurantClosure(db(closeThursday), 'r1', new Date('2026-12-25T11:30:00Z')),
    ).toBe(false);
  });

  it('ne refuse rien sans fermeture ni pour un restaurant inconnu', async () => {
    expect(await isClosedByRestaurantClosure(db([]), 'r1', new Date('2026-12-24T19:00:00Z'))).toBe(
      false,
    );
    const empty = { restaurant: { findUnique: vi.fn().mockResolvedValue(null) } };
    expect(
      await isClosedByRestaurantClosure(
        empty as unknown as PrismaClient,
        'r1',
        new Date('2026-12-24T19:00:00Z'),
      ),
    ).toBe(false);
  });
});
