import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const redisState = vi.hoisted(() => ({ store: new Map<string, string>() }));

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurantBilling: { findMany: vi.fn() },
    restaurantAccountBilling: { findMany: vi.fn() },
    usageEvent: { count: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock('../../../shared/redis/client', () => ({
  redisCache: {
    set: vi.fn(async (key: string, value: string, ...options: (string | number)[]) => {
      if (options.includes('NX') && redisState.store.has(key)) return null;
      redisState.store.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (key: string) => Number(redisState.store.delete(key))),
  },
}));
vi.mock('../../../shared/observability/alert-dispatcher', () => ({
  dispatchAlertEmail: vi.fn(),
}));

import { db } from '../../../shared/db/client';
import { dispatchAlertEmail } from '../../../shared/observability/alert-dispatcher';
import {
  getExpiredCallAdminRows,
  resetExpiredCallOpsAlert,
  sendExpiredCallOpsAlert,
} from '../expired-call-alert.service';

const now = new Date('2026-12-10T12:00:00.000Z');
const expiresAt = new Date('2026-11-29T12:00:00.000Z');

describe('expired-call-alert.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ALERT_EMAIL_TO', 'ops@example.invalid');
    redisState.store.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('expose dans l’admin les restaurants suspendus après la grâce et leurs transferts de grâce', async () => {
    vi.mocked(db.restaurantBilling.findMany).mockResolvedValue([
      {
        subscriptionCurrentPeriodEnd: expiresAt,
        restaurant: { id: 'rest-1', name: 'Le Bistrot', siteStatus: 'ACTIVE' },
      },
    ] as never);
    vi.mocked(db.restaurantAccountBilling.findMany).mockResolvedValue([] as never);
    vi.mocked(db.usageEvent.findMany).mockResolvedValue([
      { restaurantId: 'rest-1' },
      { restaurantId: 'rest-1' },
    ] as never);

    await expect(getExpiredCallAdminRows(now)).resolves.toEqual([
      {
        restaurantId: 'rest-1',
        restaurantName: 'Le Bistrot',
        expiredAt: expiresAt.toISOString(),
        transfersDuringGrace: 2,
      },
    ]);
  });

  it('envoie un seul email ops par restaurant et semaine ISO', async () => {
    vi.mocked(db.usageEvent.count).mockResolvedValue(2);
    vi.mocked(dispatchAlertEmail).mockResolvedValue({ channel: 'email', ok: true });
    const alert = { restaurantId: 'rest-1', restaurantName: 'Le Bistrot', expiresAt };

    await expect(sendExpiredCallOpsAlert(alert, now)).resolves.toBe('sent');
    await expect(sendExpiredCallOpsAlert(alert, now)).resolves.toBe('deduplicated');

    expect(dispatchAlertEmail).toHaveBeenCalledTimes(1);
    expect(dispatchAlertEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'expired_restaurant_after_grace',
        severity: 'warning',
        detail: expect.stringContaining('Transferts pendant la grâce (7 jours) : 2'),
      }),
    );
    expect(JSON.stringify(vi.mocked(dispatchAlertEmail).mock.calls)).not.toContain('+33');
  });

  it('libère la déduplication après réactivation', async () => {
    vi.mocked(db.usageEvent.count).mockResolvedValue(0);
    vi.mocked(dispatchAlertEmail).mockResolvedValue({ channel: 'email', ok: true });
    const alert = { restaurantId: 'rest-1', restaurantName: 'Le Bistrot', expiresAt };

    await sendExpiredCallOpsAlert(alert, now);
    await resetExpiredCallOpsAlert('rest-1', now);
    await expect(sendExpiredCallOpsAlert(alert, now)).resolves.toBe('sent');

    expect(dispatchAlertEmail).toHaveBeenCalledTimes(2);
  });

  it('permet une nouvelle tentative lorsque l’email ops échoue', async () => {
    vi.mocked(db.usageEvent.count).mockResolvedValue(0);
    vi.mocked(dispatchAlertEmail)
      .mockResolvedValueOnce({ channel: 'email', ok: false, error: 'unavailable' })
      .mockResolvedValueOnce({ channel: 'email', ok: true });
    const alert = { restaurantId: 'rest-1', restaurantName: 'Le Bistrot', expiresAt };

    await expect(sendExpiredCallOpsAlert(alert, now)).resolves.toBe('failed');
    await expect(sendExpiredCallOpsAlert(alert, now)).resolves.toBe('sent');
  });
});
