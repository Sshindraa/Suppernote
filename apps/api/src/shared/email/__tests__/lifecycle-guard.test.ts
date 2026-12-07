import { beforeEach, describe, expect, it, vi } from 'vitest';

const redisSet = vi.hoisted(() => vi.fn());
vi.mock('../../redis/client', () => ({ redisQueue: { set: redisSet } }));

const usageFindFirst = vi.hoisted(() => vi.fn());
vi.mock('../../db/client', () => ({ db: { usageEvent: { findFirst: usageFindFirst } } }));

const getDelayed = vi.hoisted(() => vi.fn());
vi.mock('../../queue/queues', () => ({ queues: { billingNotifications: { getDelayed } } }));

import {
  LIFECYCLE_EMAIL_SLOT_TTL_SECONDS,
  claimLifecycleEmailSlot,
  hasBillingLifecycleConflict,
  nextParisMorning,
  parisDayKey,
  parisStartOfDay,
} from '../lifecycle-guard';

const WINTER_NOON = new Date('2026-12-07T10:00:00.000Z');

describe('parisDayKey', () => {
  it('suit le calendrier Europe/Paris, pas UTC', () => {
    expect(parisDayKey(WINTER_NOON)).toBe('2026-12-07');
    expect(parisDayKey(new Date('2026-12-07T23:30:00.000Z'))).toBe('2026-12-08');
    expect(parisDayKey(new Date('2026-12-06T23:30:00.000Z'))).toBe('2026-12-07');
  });
});

describe('bornes Europe/Paris', () => {
  it('calcule minuit et le lendemain 09:00 en hiver', () => {
    expect(parisStartOfDay(WINTER_NOON).toISOString()).toBe('2026-12-06T23:00:00.000Z');
    expect(nextParisMorning(WINTER_NOON).toISOString()).toBe('2026-12-08T08:00:00.000Z');
  });

  it('calcule le lendemain 09:00 en été', () => {
    expect(nextParisMorning(new Date('2026-07-01T10:00:00.000Z')).toISOString()).toBe(
      '2026-07-02T07:00:00.000Z',
    );
  });
});

describe('claimLifecycleEmailSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const store = new Map<string, string>();
    redisSet.mockImplementation(async (key: string, value: string) => {
      if (store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    });
  });

  it('réserve une seule fois le même jour, puis rouvre le créneau le lendemain', async () => {
    await expect(
      claimLifecycleEmailSlot({ restaurantId: 'rest-1', kind: 'welcome', now: WINTER_NOON }),
    ).resolves.toBe(true);
    await expect(
      claimLifecycleEmailSlot({
        restaurantId: 'rest-1',
        kind: 'reengagement-stalled',
        now: WINTER_NOON,
      }),
    ).resolves.toBe(false);
    await expect(
      claimLifecycleEmailSlot({
        restaurantId: 'rest-1',
        kind: 'reengagement-stalled',
        now: new Date('2026-12-08T10:00:00.000Z'),
      }),
    ).resolves.toBe(true);

    expect(redisSet).toHaveBeenCalledWith(
      'lifecycle-email:rest-1:2026-12-07',
      'welcome',
      'EX',
      LIFECYCLE_EMAIL_SLOT_TTL_SECONDS,
      'NX',
    );
    expect(LIFECYCLE_EMAIL_SLOT_TTL_SECONDS).toBe(172_800);
  });

  it('isole les restaurants', async () => {
    await claimLifecycleEmailSlot({ restaurantId: 'rest-1', kind: 'welcome', now: WINTER_NOON });
    await expect(
      claimLifecycleEmailSlot({ restaurantId: 'rest-2', kind: 'welcome', now: WINTER_NOON }),
    ).resolves.toBe(true);
  });
});

describe('hasBillingLifecycleConflict', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usageFindFirst.mockResolvedValue(null);
    getDelayed.mockResolvedValue([]);
  });

  it('détecte un avis de fin d’essai déjà envoyé depuis minuit Paris', async () => {
    usageFindFirst.mockResolvedValue({ id: 'usage-1' });

    await expect(hasBillingLifecycleConflict('rest-1', WINTER_NOON)).resolves.toBe(true);
    expect(usageFindFirst).toHaveBeenCalledWith({
      where: {
        restaurantId: 'rest-1',
        sourceType: 'billing_notification',
        occurredAt: { gte: new Date('2026-12-06T23:00:00.000Z') },
      },
      select: { id: true },
    });
  });

  it('détecte un job trial-ending encore delayed', async () => {
    getDelayed.mockResolvedValue([
      { data: { restaurantId: 'rest-2', kind: 'trial-ending' } },
      { data: { restaurantId: 'rest-1', kind: 'trial-ending' } },
    ]);

    await expect(hasBillingLifecycleConflict('rest-1', WINTER_NOON)).resolves.toBe(true);
  });

  it('ignore les autres jobs delayed et ne bloque pas si la file est indisponible', async () => {
    getDelayed.mockResolvedValue([{ data: { restaurantId: 'rest-1', kind: 'service-suspended' } }]);
    await expect(hasBillingLifecycleConflict('rest-1', WINTER_NOON)).resolves.toBe(false);

    getDelayed.mockRejectedValue(new Error('Redis down'));
    await expect(hasBillingLifecycleConflict('rest-1', WINTER_NOON)).resolves.toBe(false);
  });
});
