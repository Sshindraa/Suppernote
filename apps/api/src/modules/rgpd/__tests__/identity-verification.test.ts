import { randomUUID } from 'node:crypto';
import { env } from '../../../env';
import type { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  IdentityVerificationService,
  IdentityVerificationError,
} from '../identity-verification.service';

const OLD_LINK = 'old-link';

// Mocks Telnyx et Brevo
vi.mock('../../../shared/telnyx/client', () => ({
  sendSms: vi.fn().mockResolvedValue(undefined),
  default: {},
}));
vi.mock('../../../shared/email', () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

function makeMockRedis() {
  return { eval: vi.fn().mockResolvedValue(2) } as unknown as Redis;
}

function makeMockPrisma() {
  const otpStore = new Map<string, Record<string, unknown>>();
  const signedTokenStore = new Map<string, Record<string, unknown>>();
  return {
    identityVerificationOtp: {
      upsert: vi.fn(async ({ where, create, update }) => {
        const key = `${where.subject_intent.subject}|${where.subject_intent.intent}`;
        const existing = otpStore.get(key);
        const merged = { ...(existing || create), ...update, attempts: 0, consumedAt: null };
        otpStore.set(key, merged);
        return merged;
      }),
      findUnique: vi.fn(async ({ where }) => {
        const key = `${where.subject_intent.subject}|${where.subject_intent.intent}`;
        return otpStore.get(key) || null;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        for (const record of otpStore.values()) {
          if (
            record.id !== where.id ||
            record.otpHash !== where.otpHash ||
            record.consumedAt ||
            (record.attempts as number) >= 5 ||
            (record.expiresAt as Date) <= new Date() ||
            (where.channel && record.channel !== where.channel)
          )
            continue;
          if (data.attempts) record.attempts = (record.attempts as number) + 1;
          if (data.consumedAt) record.consumedAt = data.consumedAt;
          return { count: 1 };
        }
        return { count: 0 };
      }),
      update: vi.fn(async ({ where, data }) => {
        const entry = otpStore.get(`${where.id}`);
        // We can't easily map id to key here, so we'll use a workaround:
        // Find by id in store
        for (const [k, v] of otpStore.entries()) {
          if (v.id === where.id) {
            Object.assign(v, data);
            otpStore.set(k, v);
            return v;
          }
        }
        return null;
      }),
    },
    signedTokenUsage: {
      create: vi.fn(async ({ data }) => {
        if (signedTokenStore.has(data.jti)) {
          const err = new Error('Unique constraint failed') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        signedTokenStore.set(data.jti, data);
        return data;
      }),
      upsert: vi.fn(async ({ where, create, update }) => {
        const existing = signedTokenStore.get(where.jti);
        const merged = { ...(existing || create), ...update };
        signedTokenStore.set(where.jti, merged);
        return merged;
      }),
      findUnique: vi.fn(async ({ where }) => signedTokenStore.get(where.jti) || null),
    },
  } as unknown as PrismaClient;
}

describe('IdentityVerificationService', () => {
  let prisma: PrismaClient;
  let redis: ReturnType<typeof makeMockRedis>;
  let service: IdentityVerificationService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma = makeMockPrisma();
    redis = makeMockRedis();
    service = new IdentityVerificationService(prisma, redis);
  });

  describe('requestVerification', () => {
    it("canal SMS par défaut (pas d'email fourni)", async () => {
      const result = await service.requestVerification({
        subject: '+33639980000',
        intent: 'erase',
      });
      expect(result.channel).toBe('sms');
      expect(result.expiresAt).toBeDefined();
    });

    it('utilise le SMS même si une adresse email est fournie', async () => {
      const result = await service.requestVerification({
        subject: '+33639980000',
        intent: 'export',
        email: 'user@example.com',
      });
      expect(result.channel).toBe('sms');
    });
  });

  describe('confirmVerification (OTP)', () => {
    it('ne délivre qu’un jeton lorsque deux confirmations arrivent simultanément', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980081', intent: 'export' });
      const code = vi.mocked(sendSms).mock.calls[0][1].match(/\d{6}/)![0];
      const results = await Promise.allSettled([
        service.confirmVerification({ subject: '+33639980081', intent: 'export', code }),
        service.confirmVerification({ subject: '+33639980081', intent: 'export', code }),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    });

    it('refuse de générer un jeton sans secret configuré', async () => {
      const oldClerk = process.env.CLERK_SECRET_KEY;
      const oldSecret = process.env.VERIFICATION_TOKEN_SECRET;
      delete process.env.CLERK_SECRET_KEY;
      delete process.env.VERIFICATION_TOKEN_SECRET;
      try {
        await expect(service.generateVerificationToken('subject-1', 'export')).rejects.toThrow(
          'secret is not configured',
        );
      } finally {
        if (oldClerk !== undefined) process.env.CLERK_SECRET_KEY = oldClerk;
        if (oldSecret !== undefined) process.env.VERIFICATION_TOKEN_SECRET = oldSecret;
      }
    });
    it('valide un OTP correct et génère un verificationToken', async () => {
      // Request d'abord
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980001', intent: 'erase' });
      // Le service hash l'OTP, donc on doit le récupérer depuis l'appel à sendSms
      const smsCall = vi.mocked(sendSms).mock.calls[0];
      const otp = smsCall[1].match(/\d{6}/)?.[0];
      expect(otp).toBeDefined();

      // Confirm
      const result = await service.confirmVerification({
        subject: '+33639980001',
        intent: 'erase',
        code: otp,
      });
      expect(result.verificationToken).toBeDefined();
      expect(result.verificationToken.split('.').length).toBe(2);
    });

    it('rejette un OTP incorrect', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980002', intent: 'erase' });
      await expect(
        service.confirmVerification({
          subject: '+33639980002',
          intent: 'erase',
          code: '000000',
        }),
      ).rejects.toThrow(IdentityVerificationError);
    });

    it('incrémente attempts sur OTP incorrect', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980003', intent: 'erase' });
      await expect(
        service.confirmVerification({
          subject: '+33639980003',
          intent: 'erase',
          code: '000000',
        }),
      ).rejects.toThrow();
      // Check attempts incremented
      const record = await prisma.identityVerificationOtp.findUnique({
        where: { subject_intent: { subject: '+33639980003', intent: 'erase' } },
      });
      expect(record?.attempts).toBe(1);
    });

    it('rejette après 5 tentatives (MAX_ATTEMPTS)', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980004', intent: 'erase' });
      for (let i = 0; i < 5; i++) {
        await expect(
          service.confirmVerification({
            subject: '+33639980004',
            intent: 'erase',
            code: '000000',
          }),
        ).rejects.toThrow();
      }
      // 6ème tentative devrait throw MAX_ATTEMPTS
      await expect(
        service.confirmVerification({
          subject: '+33639980004',
          intent: 'erase',
          code: '000000',
        }),
      ).rejects.toThrow(/Too many attempts|MAX_ATTEMPTS/);
    });

    it('rejette si aucun OTP pending (NOT_FOUND)', async () => {
      await expect(
        service.confirmVerification({
          subject: '+33639980099',
          intent: 'erase',
          code: '123456',
        }),
      ).rejects.toThrow(/No verification pending|NOT_FOUND/);
    });
  });

  describe('verifyVerificationToken', () => {
    it('valide un token valide', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980010', intent: 'export' });
      const smsCall = vi.mocked(sendSms).mock.calls[0];
      const otp = smsCall[1].match(/\d{6}/)?.[0];
      const { verificationToken } = await service.confirmVerification({
        subject: '+33639980010',
        intent: 'export',
        code: otp,
      });
      const result = await service.verifyVerificationToken(verificationToken, 'export');
      expect(result.subject).toBe('+33639980010');
    });

    it('rejette un token malformé', async () => {
      await expect(service.verifyVerificationToken('not-a-token', 'export')).rejects.toThrow(
        IdentityVerificationError,
      );
    });

    it('rejette un token avec mauvaise signature', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980011', intent: 'export' });
      const smsCall = vi.mocked(sendSms).mock.calls[0];
      const otp = smsCall[1].match(/\d{6}/)?.[0];
      const { verificationToken } = await service.confirmVerification({
        subject: '+33639980011',
        intent: 'export',
        code: otp,
      });
      // Tamper signature
      const tampered = verificationToken.replace(/[^.]$/, 'X');
      await expect(service.verifyVerificationToken(tampered, 'export')).rejects.toThrow();
    });

    it('rejette un token avec mauvais intent', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980012', intent: 'export' });
      const smsCall = vi.mocked(sendSms).mock.calls[0];
      const otp = smsCall[1].match(/\d{6}/)?.[0];
      const { verificationToken } = await service.confirmVerification({
        subject: '+33639980012',
        intent: 'export',
        code: otp,
      });
      await expect(service.verifyVerificationToken(verificationToken, 'erase')).rejects.toThrow();
    });
  });

  it('valide le domaine et l’action de la preuve anti-robot avant tout envoi public', async () => {
    const { sendSms } = await import('../../../shared/telnyx/client');
    const before = env.TURNSTILE_SECRET_KEY;
    env.TURNSTILE_SECRET_KEY = randomUUID();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const input = { subject: '+33639980050', intent: 'erase', captchaToken: randomUUID() } as const;
    const valid = {
      success: true,
      action: 'rgpd_erase',
      hostname: new URL(env.DASHBOARD_URL).hostname,
    };
    try {
      for (const response of [
        { ...valid, action: 'rgpd_export' },
        { ...valid, hostname: 'example.invalid' },
        { ...valid, success: false },
      ]) {
        fetchMock.mockResolvedValueOnce(Response.json(response));
        await expect(service.requestVerification(input)).rejects.toMatchObject({
          code: 'INVALID_CAPTCHA',
        });
      }
      fetchMock.mockRejectedValueOnce(new Error('offline'));
      await expect(service.requestVerification(input)).rejects.toMatchObject({
        code: 'PROTECTION_UNAVAILABLE',
      });
      expect(sendSms).not.toHaveBeenCalled();
      expect(redis.eval).not.toHaveBeenCalled();
      fetchMock.mockResolvedValueOnce(Response.json(valid));
      await expect(service.requestVerification(input)).resolves.toMatchObject({
        captchaRequired: true,
      });
      expect(sendSms).toHaveBeenCalledOnce();
    } finally {
      env.TURNSTILE_SECRET_KEY = before;
      vi.unstubAllGlobals();
    }
  });

  describe('rate-limit (Redis)', () => {
    it('normalise le numéro et ne stocke ni adresse ni téléphone en clair dans Redis', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({
        subject: '06 39 98 00 50',
        intent: 'erase',
        ip: '192.0.2.1',
      });
      expect(sendSms).toHaveBeenCalledWith('+33639980050', expect.any(String));
      const args = JSON.stringify(vi.mocked(redis.eval).mock.calls);
      expect(args).not.toContain('192.0.2.1');
      expect(args).not.toContain('33639980050');
      expect(args).not.toContain('06 39 98 00 50');
    });

    it.each([-1, null, '0', undefined])(
      'aucun envoi sans accord explicite de Redis (%s)',
      async (result) => {
        const { sendSms } = await import('../../../shared/telnyx/client');
        vi.mocked(redis.eval).mockResolvedValueOnce(result);
        await expect(
          service.requestVerification({ subject: '+33639980001', intent: 'export' }),
        ).rejects.toMatchObject({
          code: result === -1 ? 'RATE_LIMITED' : 'PROTECTION_UNAVAILABLE',
        });
        expect(sendSms).not.toHaveBeenCalled();
        expect(prisma.identityVerificationOtp.upsert).not.toHaveBeenCalled();
      },
    );

    it('refuse une destination invalide', async () => {
      await expect(
        service.requestVerification({ subject: 'anonymous', intent: 'erase' }),
      ).rejects.toMatchObject({ code: 'INVALID_PHONE' });
      expect(redis.eval).not.toHaveBeenCalled();
    });
  });

  describe('replay protection (verificationToken one-shot)', () => {
    it("rejette la 2ème utilisation d'un même verificationToken", async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980060', intent: 'erase' });
      const smsCall = vi.mocked(sendSms).mock.calls[0];
      const otp = smsCall[1].match(/\d{6}/)?.[0];
      const { verificationToken } = await service.confirmVerification({
        subject: '+33639980060',
        intent: 'erase',
        code: otp,
      });
      // 1ère utilisation : OK
      await expect(service.verifyVerificationToken(verificationToken, 'erase')).resolves.toEqual({
        subject: '+33639980060',
      });
      // 2ème utilisation (replay) : doit throw EXPIRED
      await expect(
        service.verifyVerificationToken(verificationToken, 'erase'),
      ).rejects.toMatchObject({ code: 'EXPIRED' });
    });

    it('verificationTokens distincts pour 2 users différents', async () => {
      const { sendSms } = await import('../../../shared/telnyx/client');
      await service.requestVerification({ subject: '+33639980061', intent: 'erase' });
      const otp1 = vi.mocked(sendSms).mock.calls[0][1].match(/\d{6}/)?.[0];
      const { verificationToken: token1 } = await service.confirmVerification({
        subject: '+33639980061',
        intent: 'erase',
        code: otp1,
      });
      await service.requestVerification({ subject: '+33639980062', intent: 'erase' });
      const otp2 = vi.mocked(sendSms).mock.calls[1][1].match(/\d{6}/)?.[0];
      const { verificationToken: token2 } = await service.confirmVerification({
        subject: '+33639980062',
        intent: 'erase',
        code: otp2,
      });
      expect(token1).not.toBe(token2);
      // Les 2 sont indépendamment valides
      await expect(service.verifyVerificationToken(token1, 'erase')).resolves.toEqual({
        subject: '+33639980061',
      });
      await expect(service.verifyVerificationToken(token2, 'erase')).resolves.toEqual({
        subject: '+33639980062',
      });
    });
  });

  it('refuse les anciens liens email', async () => {
    await expect(service.confirmSignedLinkToken(OLD_LINK)).rejects.toMatchObject({
      code: 'INVALID_CODE',
    });
    await expect(
      service.confirmVerification({ subject: 'subject-1', intent: 'export', token: OLD_LINK }),
    ).rejects.toMatchObject({ code: 'INVALID_CODE' });
  });
});
