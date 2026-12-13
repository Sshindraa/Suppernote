/**
 * Tests d'intégration des routes RGPD via Fastify inject.
 *
 * Vérifie le flow complet :
 *   1. POST /api/rgpd/request-verification (envoie OTP)
 *   2. POST /api/rgpd/confirm-verification (valide OTP, renvoie token)
 *   3. POST /api/rgpd/erase + X-Identity-Token (anonymise)
 *   4. POST /api/rgpd/export + X-Identity-Token (exporte)
 *   5. POST /api/rgpd/withdraw-marketing + X-Identity-Token
 *   6. GET  /api/rgpd/privacy-policy (public)
 *
 * Mocks Telnyx/Brevo + Prisma.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { sendSms } from '../../../shared/telnyx/client';
import { sendEmail } from '../../../shared/email';
import { redisCache } from '../../../shared/redis/client';
import { PRIVACY_DOCUMENT, PRIVACY_PROVIDERS, PRIVACY_RETENTION_RULES } from '@suppernote/shared';

// Mocks Telnyx et Brevo (hoisted pour être dispo dans le mock factory)
const { sendSmsMock, sendEmailMock } = vi.hoisted(() => ({
  sendSmsMock: vi.fn(),
  sendEmailMock: vi.fn(),
}));
vi.mock('../../../shared/telnyx/client', () => ({
  sendSms: sendSmsMock,
  default: {},
}));
vi.mock('../../../shared/email', () => ({
  sendEmail: sendEmailMock,
}));

// Mocks Redis : on utilise le mock ioredis global (setup.ts) qui retourne
// une instance avec incr/expire/get/del. Pas besoin de re-mocker.

const otpStore = new Map<string, Record<string, unknown>>();
const signedTokenStore = new Map<string, Record<string, unknown>>();

function setupPrismaMocks() {
  vi.mocked(db.reservation.findFirst).mockResolvedValue({ id: 'res-1' } as unknown as Awaited<
    ReturnType<typeof db.reservation.findFirst>
  >);
  vi.mocked(db.reservation.findMany).mockResolvedValue([]);
  vi.mocked(db.reservation.updateMany).mockResolvedValue({ count: 3 } as unknown as Awaited<
    ReturnType<typeof db.reservation.updateMany>
  >);
  vi.mocked(db.customerConsent.findFirst).mockResolvedValue(null);
  vi.mocked(db.customerConsent.findMany).mockResolvedValue([]);
  vi.mocked(db.customerConsent.count).mockResolvedValue(0);
  vi.mocked(db.customerConsent.updateMany).mockResolvedValue({ count: 2 } as unknown as Awaited<
    ReturnType<typeof db.customerConsent.updateMany>
  >);
  vi.mocked(db.call.updateMany).mockResolvedValue({ count: 1 } as unknown as Awaited<
    ReturnType<typeof db.call.updateMany>
  >);
  vi.mocked(db.call.findMany).mockResolvedValue([]);
  vi.mocked(db.reservationAuditLog.create).mockResolvedValue({
    id: 'audit-1',
  } as unknown as Awaited<ReturnType<typeof db.reservationAuditLog.create>>);
  vi.mocked(db.$transaction).mockImplementation(async (fn) =>
    (fn as unknown as (tx: unknown) => unknown)({
      customerConsent: db.customerConsent,
      $queryRaw: db.$queryRaw,
      call: db.call,
      voiceTurnTelemetry: { updateMany: vi.fn() },
      voiceDebugTurn: db.voiceDebugTurn,
      reservationAuditLog: db.reservationAuditLog,
      signedTokenUsage: db.signedTokenUsage,
      message: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      reservation: { updateMany: vi.fn().mockResolvedValue({ count: 3 }) },
    }),
  );
  (
    vi.mocked(db.identityVerificationOtp.upsert) as unknown as Mock<(...args: unknown[]) => unknown>
  ).mockImplementation(async (...args: unknown[]) => {
    const { where, create, update } = args[0] as unknown as {
      where: { subject_intent: unknown };
      create: unknown;
      update: unknown;
    };
    const subject_intent = where.subject_intent as unknown as { subject: string; intent: string };
    const key = `${subject_intent.subject}|${subject_intent.intent}`;
    const existing = otpStore.get(key);
    const merged = {
      ...((existing ?? create) as unknown as Record<string, unknown>),
      ...(update as unknown as Record<string, unknown>),
      attempts: 0,
      consumedAt: null,
    };
    otpStore.set(key, merged);
    return merged;
  });
  (
    vi.mocked(db.identityVerificationOtp.findUnique) as unknown as Mock<
      (...args: unknown[]) => unknown
    >
  ).mockImplementation(async (...args: unknown[]) => {
    const { where } = args[0] as unknown as { where: { subject_intent: unknown } };
    const subject_intent = where.subject_intent as unknown as { subject: string; intent: string };
    const key = `${subject_intent.subject}|${subject_intent.intent}`;
    return otpStore.get(key) || null;
  });
  (
    vi.mocked(db.identityVerificationOtp.update) as unknown as Mock<(...args: unknown[]) => unknown>
  ).mockImplementation(async (...args: unknown[]) => {
    const { where, data } = args[0] as unknown as { where: unknown; data: unknown };
    const { id } = where as unknown as { id: string };
    for (const [k, v] of otpStore.entries()) {
      if (v.id === id) {
        Object.assign(v, data as unknown as Record<string, unknown>);
        return v;
      }
    }
    return null;
  });
  (
    vi.mocked(db.identityVerificationOtp.updateMany) as unknown as Mock<
      (...args: unknown[]) => unknown
    >
  ).mockImplementation(async (...args: unknown[]) => {
    const { where, data } = args[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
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
      if (data.consumedAt) record.consumedAt = data.consumedAt;
      if (data.attempts) record.attempts = (record.attempts as number) + 1;
      return { count: 1 };
    }
    return { count: 0 };
  });
  (
    vi.mocked(db.signedTokenUsage.create) as unknown as Mock<(...args: unknown[]) => unknown>
  ).mockImplementation(async (...args: unknown[]) => {
    const { data } = args[0] as unknown as { data: unknown };
    const d = data as unknown as { jti: string };
    if (signedTokenStore.has(d.jti)) {
      const err = new Error('Unique constraint failed') as Error & { code: string };
      err.code = 'P2002';
      throw err;
    }
    signedTokenStore.set(d.jti, d as unknown as Record<string, unknown>);
    return d;
  });
  (
    vi.mocked(db.signedTokenUsage.upsert) as unknown as Mock<(...args: unknown[]) => unknown>
  ).mockImplementation(async (...args: unknown[]) => {
    const { where, create, update } = args[0] as unknown as {
      where: { jti: unknown };
      create: unknown;
      update: unknown;
    };
    const { jti } = where as unknown as { jti: string };
    const existing = signedTokenStore.get(jti);
    const merged = {
      ...((existing ?? create) as unknown as Record<string, unknown>),
      ...(update as unknown as Record<string, unknown>),
    };
    signedTokenStore.set(jti, merged);
    return merged;
  });
  (
    vi.mocked(db.signedTokenUsage.findUnique) as unknown as Mock<(...args: unknown[]) => unknown>
  ).mockImplementation(async (...args: unknown[]) => {
    const { where } = args[0] as unknown as { where: { jti: unknown } };
    const { jti } = where as unknown as { jti: string };
    return signedTokenStore.get(jti) || null;
  });
}

/**
 * Helper : exécute le flow complet verify → confirm et renvoie le verificationToken.
 */
async function getVerifiedToken(
  app: Awaited<ReturnType<typeof getApp>>,
  subject: string,
  intent: 'erase' | 'export',
): Promise<string> {
  // 1. request
  const reqRes = await app.inject({
    method: 'POST',
    url: '/api/rgpd/request-verification',
    payload: { subject, intent },
  });
  expect(reqRes.statusCode).toBe(200);

  // 2. Récupérer OTP depuis le mock sendSms
  const { sendSms } = await import('../../../shared/telnyx/client');
  const calls = vi.mocked(sendSms).mock.calls;
  const lastCall = calls[calls.length - 1];
  const otp = lastCall[1].match(/\d{6}/)?.[0];
  expect(otp).toBeDefined();

  // 3. confirm
  const confirmRes = await app.inject({
    method: 'POST',
    url: '/api/rgpd/confirm-verification',
    payload: { subject, intent, code: otp },
  });
  expect(confirmRes.statusCode).toBe(200);
  const body = confirmRes.json();
  expect(body.verificationToken).toBeDefined();
  return body.verificationToken;
}

describe('RGPD routes (with identity verification)', () => {
  afterAll(async () => {
    await closeApp();
  });

  beforeEach(() => {
    // Force redisCache.incr/expire to be vi.fn (mock ioredis global ne le fait pas toujours)
    redisCache.eval = vi.fn().mockResolvedValue(2);
    vi.spyOn(redisCache, 'incr').mockResolvedValue(1);
    vi.spyOn(redisCache, 'expire').mockResolvedValue(1);
  });

  afterEach(() => {
    // Ne PAS clear les mocks custom Prisma (déjà mockés par helpers.ts)
    // On clear seulement les mocks Telnyx/Brevo pour réinitialiser les calls
    vi.mocked(sendSms).mockClear();
    vi.mocked(sendEmail).mockClear();
    otpStore.clear();
    signedTokenStore.clear();
  });

  describe('POST /api/rgpd/request-verification', () => {
    it('refuse les requêtes personnelles via le proxy du restaurant', async () => {
      const app = await getApp();
      for (const action of [
        'erase',
        'export',
        'request-verification',
        'confirm-verification',
        'withdraw-marketing',
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/rgpd/' + action,
          headers: { 'x-suppernote-dashboard': '1' },
          payload: {},
        });
        expect(res.statusCode).toBe(403);
      }
    });

    it('échoue fermé sans Redis avant tout envoi', async () => {
      const app = await getApp();
      vi.mocked(redisCache.eval).mockRejectedValueOnce(new Error('offline'));
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/request-verification',
        payload: { subject: '+33639980001', intent: 'erase' },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('PROTECTION_UNAVAILABLE');
      expect(sendSms).not.toHaveBeenCalled();
    });

    it('envoie un OTP SMS par défaut', async () => {
      setupPrismaMocks();
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/request-verification',
        payload: { subject: '+33639980001', intent: 'erase' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().channel).toBe('sms');
    });

    it('rejette payload invalide', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/request-verification',
        payload: { subject: 'x' },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /api/rgpd/confirm-link', () => {
    it('refuse un ancien lien et demande une vérification SMS', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'GET',
        url: '/api/rgpd/confirm-link?token=legacy-token',
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('SMS verification required');
    });
  });

  describe('POST /api/rgpd/erase', () => {
    it('refuse 401 sans X-Identity-Token', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/erase',
        payload: { subject: '+33639980001' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('IDENTITY_REQUIRED');
    });

    it('anonymise les résas sans conserver le motif libre dans l’audit', async () => {
      setupPrismaMocks();
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980001', 'erase');
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/erase',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980001', reason: 'Contact : fixture@example.invalid' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(true);
      expect(body.anonymized.reservations).toBe(3);
      expect(db.reservationAuditLog.create).toHaveBeenLastCalledWith({
        data: expect.objectContaining({
          metadata: expect.objectContaining({ reason: 'user_request' }),
        }),
      });
    });

    it('refuse le rejeu du jeton après un effacement réussi', async () => {
      setupPrismaMocks();
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980001', 'erase');
      const request = {
        method: 'POST' as const,
        url: '/api/rgpd/erase',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980001' },
      };
      expect((await app.inject(request)).statusCode).toBe(200);
      expect((await app.inject(request)).statusCode).toBe(401);
    });

    it("répond par une erreur si l'effacement échoue", async () => {
      setupPrismaMocks();
      vi.mocked(db.call.updateMany).mockRejectedValueOnce(new Error('database unavailable'));
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980001', 'erase');
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/erase',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980001' },
      });
      expect(res.statusCode).toBe(500);
    });

    it('refuse 403 si subject payload ≠ subject token', async () => {
      setupPrismaMocks();
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980001', 'erase');
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/erase',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980002' },
      });
      expect(res.statusCode).toBe(403);
    });

    it('retourne 404 si aucune donnée', async () => {
      vi.mocked(db.reservation.findFirst).mockResolvedValue(null);
      vi.mocked(db.customerConsent.findFirst).mockResolvedValue(null);
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980003', 'erase');
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/erase',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980003' },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('POST /api/rgpd/export', () => {
    it('refuse 401 sans token', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/export',
        payload: { subject: '+33639980001' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('exporte les données avec token valide', async () => {
      setupPrismaMocks();
      vi.mocked(db.reservation.findMany).mockResolvedValue([
        {
          id: 'res-1',
          restaurantId: 'r-1',
          startsAt: new Date('2026-06-01T19:00:00Z'),
          endsAt: new Date('2026-06-01T21:00:00Z'),
          partySize: 4,
          state: 'CONFIRMED',
          channel: 'MCP',
          customerName: 'Jean',
          customerPhone: '+33639980001',
          specialRequests: null,
          createdAt: new Date('2026-05-01T10:00:00Z'),
          restaurant: { name: 'Le Bistrot' },
        },
      ] as unknown as Awaited<ReturnType<typeof db.reservation.findMany>>);
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980001', 'export');
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/export',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980001' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.reservations).toHaveLength(1);
    });
  });

  describe('POST /api/rgpd/withdraw-marketing', () => {
    it('refuse 401 sans token', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/withdraw-marketing',
        payload: { subject: '+33639980001' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('update marketingOptIn à false avec token valide', async () => {
      setupPrismaMocks();
      const app = await getApp();
      const token = await getVerifiedToken(app, '+33639980001', 'export');
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/withdraw-marketing',
        headers: { 'x-identity-token': token },
        payload: { subject: '+33639980001' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().updated).toBe(2);
    });
  });

  describe('Opposition par lien e-mail', () => {
    it('exige une adresse e-mail pour cette intention', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/rgpd/request-verification',
        payload: { subject: '+33600000001', intent: 'withdraw_marketing' },
      });
      expect(res.statusCode).toBe(400);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('lien e-mail → jeton → opposition, mais jamais effacement', async () => {
      setupPrismaMocks();
      (
        vi.mocked(db.identityVerificationOtp.findFirst) as unknown as Mock<
          (...args: unknown[]) => unknown
        >
      ).mockImplementation(async (...args: unknown[]) => {
        const { where } = args[0] as { where: { otpHash: string } };
        return [...otpStore.values()].find((r) => r.otpHash === where.otpHash) ?? null;
      });
      const app = await getApp();
      const request = await app.inject({
        method: 'POST',
        url: '/api/rgpd/request-verification',
        payload: {
          subject: '+33600000001',
          intent: 'withdraw_marketing',
          email: 'client@example.test',
        },
      });
      expect(request.statusCode).toBe(200);
      expect(request.json().channel).toBe('email');
      expect(sendSms).not.toHaveBeenCalled();
      const html = vi.mocked(sendEmail).mock.calls[0][0].html;
      const linkToken = html.match(/#t=([A-Za-z0-9_-]+)/)?.[1];

      const confirm = await app.inject({
        method: 'POST',
        url: '/api/rgpd/confirm-verification',
        payload: { intent: 'withdraw_marketing', token: linkToken },
      });
      expect(confirm.statusCode).toBe(200);
      const { verificationToken, subject } = confirm.json();
      expect(subject).toBe('+33600000001');

      const erase = await app.inject({
        method: 'POST',
        url: '/api/rgpd/erase',
        headers: { 'x-identity-token': verificationToken },
        payload: { subject },
      });
      expect(erase.statusCode).toBe(401);

      const withdraw = await app.inject({
        method: 'POST',
        url: '/api/rgpd/withdraw-marketing',
        headers: { 'x-identity-token': verificationToken },
        payload: { subject },
      });
      expect(withdraw.statusCode).toBe(200);
    });
  });

  describe('GET /api/rgpd/privacy-policy', () => {
    it('public, retourne summary + text', async () => {
      const app = await getApp();
      const res = await app.inject({ method: 'GET', url: '/api/rgpd/privacy-policy' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.summary).toBeDefined();
      expect(body.text).toBeDefined();
      expect(body.text).toContain('Les cartes cadeaux envoyées et reçues');
      expect(body.summary).toMatchObject({
        version: 'v1.1-2026-10-16',
        effectiveAt: PRIVACY_DOCUMENT.revision,
        retentionDays: 730,
        dpo: PRIVACY_DOCUMENT.contact,
        documentationRevision: PRIVACY_DOCUMENT.revision,
        status: 'under_review',
        automaticAnonymizationGuaranteed: false,
      });
      expect(body.summary.retentionDaysMeaning).toContain('pas une durée générale');
      expect(body.summary.providers).toEqual(PRIVACY_PROVIDERS);
      expect(body.summary.retentionRules).toEqual(PRIVACY_RETENTION_RULES);
      for (const rule of PRIVACY_RETENTION_RULES) expect(body.text).toContain(rule.description);
      for (const provider of PRIVACY_PROVIDERS) expect(body.text).toContain(provider.name);
      expect(body.text).not.toMatch(
        /Suppernote SAS|Twilio|Brevo|Postmark|2 ans à compter de la dernière interaction/,
      );
    });
  });
});
