import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { sendSms } from '../../../shared/telnyx/client';
import { IdentityVerificationService } from '../identity-verification.service';

vi.mock('../../../shared/telnyx/client', () => ({ sendSms: vi.fn() }));
vi.mock('../../../env', async (importOriginal) => {
  const { env } = await importOriginal<typeof import('../../../env')>();
  return {
    env: {
      ...env,
      RGPD_SMS_IP_MAX: 2,
      RGPD_SMS_PHONE_MAX: 2,
      RGPD_SMS_GLOBAL_MAX: 5,
      RGPD_SMS_COOLDOWN_SECONDS: 1,
    },
  };
});

const url = process.env.RGPD_SMS_TEST_REDIS_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('SMS tests require local Redis');
}

describe.skipIf(!url)('protection SMS partagée entre instances', () => {
  it('limite les envois concurrents, les alias du téléphone, les IP et le total', async () => {
    const { default: Redis } = await vi.importActual<typeof import('ioredis')>('ioredis');
    const keyPrefix = 'test-' + randomUUID() + ':';
    const redis = new Redis(url!, { keyPrefix, maxRetriesPerRequest: 1 });
    const other = redis.duplicate();
    const db = { identityVerificationOtp: { upsert: vi.fn() } } as unknown as PrismaClient;
    const a = new IdentityVerificationService(db, redis);
    const b = new IdentityVerificationService(db, other);
    const limited = { code: 'RATE_LIMITED' };
    const first = { subject: '+33639980001', ip: '192.0.2.1', intent: 'erase' } as const;
    const alias = { subject: '06 39 98 00 01', ip: '192.0.2.2', intent: 'export' } as const;
    try {
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, (_, i) =>
          i % 2 ? a.requestVerification(first) : b.requestVerification(alias),
        ),
      );
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(sendSms).toHaveBeenCalledTimes(1);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await a.requestVerification({ ...first, ip: '192.0.2.3' });
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await expect(b.requestVerification(alias)).rejects.toMatchObject(limited);
      const ip = '192.0.2.4';
      await b.requestVerification({ ...first, ip, subject: '+33639980002' });
      await expect(
        a.requestVerification({ ...first, ip, subject: '+33639980003' }),
      ).resolves.toMatchObject({ channel: 'sms' });
      await expect(
        a.requestVerification({ ...first, ip, subject: '+33639980004' }),
      ).rejects.toMatchObject(limited);
      await b.requestVerification({ ...first, ip: '192.0.2.5', subject: '+33639980004' });
      await expect(
        a.requestVerification({ ...first, ip: '192.0.2.6', subject: '+33639980005' }),
      ).rejects.toMatchObject(limited);
      expect(sendSms).toHaveBeenCalledTimes(5);
    } finally {
      redis.disconnect();
      other.disconnect();
    }
  });
});
