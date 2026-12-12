import type { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendEmail } from '../../../shared/email';
import { EMAIL_LINK_INTENT, IdentityVerificationService } from '../identity-verification.service';

vi.mock('../../../shared/telnyx/client', () => ({ sendSms: vi.fn() }));
vi.mock('../../../shared/email', () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }));

const PHONE = '+33600000001';
const EMAIL = 'client@example.test';

function setup(link: { reservationEmail?: string; customerEmail?: string }) {
  type Row = Record<string, unknown> & { id: string; otpHash: string };
  const rows = new Map<string, Row>();
  const usedJti = new Set<string>();
  const prisma = {
    reservation: {
      findFirst: vi.fn(async ({ where }) =>
        where.customerPhone.in.includes(PHONE) &&
        where.customerEmail.equals.toLowerCase() === link.reservationEmail
          ? { id: 'r1' }
          : null,
      ),
    },
    customer: {
      findFirst: vi.fn(async ({ where }) =>
        where.phone.in.includes(PHONE) && where.emailNormalized === link.customerEmail
          ? { id: 'c1' }
          : null,
      ),
    },
    identityVerificationOtp: {
      upsert: vi.fn(async ({ where, create, update }) => {
        const key = `${where.subject_intent.subject}|${where.subject_intent.intent}`;
        const row = { ...(rows.get(key) ?? { id: key, ...create }), ...update } as Row;
        rows.set(key, row);
        return row;
      }),
      findFirst: vi.fn(
        async ({ where }) =>
          [...rows.values()].find(
            (r) =>
              r.otpHash === where.otpHash &&
              r.intent === where.intent &&
              r.channel === where.channel,
          ) ?? null,
      ),
      updateMany: vi.fn(async ({ where, data }) => {
        const row = [...rows.values()].find((r) => r.id === where.id);
        if (!row || row.consumedAt || (row.expiresAt as Date) <= new Date()) return { count: 0 };
        row.consumedAt = data.consumedAt;
        return { count: 1 };
      }),
    },
    signedTokenUsage: {
      create: vi.fn(async ({ data }) => {
        if (usedJti.has(data.jti)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        usedJti.add(data.jti);
      }),
    },
  } as unknown as PrismaClient;
  const redis = { incr: vi.fn(async () => 1), expire: vi.fn() } as unknown as Redis;
  return new IdentityVerificationService(prisma, redis);
}

function sentLinkToken(): string {
  const html = vi.mocked(sendEmail).mock.calls[0][0].html;
  const token = html.match(/mes-donnees#t=([A-Za-z0-9_-]+)/)?.[1];
  if (!token) throw new Error('no link in email');
  return token;
}

describe('RGPD email link (opposition only)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('envoie le lien quand une réservation lie cet e-mail à ce numéro', async () => {
    const service = setup({ reservationEmail: EMAIL });
    const result = await service.requestEmailLink({ subject: PHONE, email: 'Client@Example.test' });
    expect(result.channel).toBe('email');
    expect(vi.mocked(sendEmail).mock.calls[0][0].to).toBe(EMAIL);
    // Le lien ne porte ni le numéro ni l'adresse.
    const html = vi.mocked(sendEmail).mock.calls[0][0].html;
    expect(html).not.toContain('600000001');
  });

  it('accepte aussi une fiche CRM qui porte cet e-mail', async () => {
    const service = setup({ customerEmail: EMAIL });
    await service.requestEmailLink({ subject: PHONE, email: EMAIL });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("n'envoie rien et répond pareil si l'e-mail n'est pas lié au numéro", async () => {
    const linked = await setup({ reservationEmail: EMAIL }).requestEmailLink({
      subject: PHONE,
      email: EMAIL,
    });
    vi.clearAllMocks();
    const unlinked = await setup({ reservationEmail: 'autre@example.test' }).requestEmailLink({
      subject: PHONE,
      email: EMAIL,
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(Object.keys(unlinked)).toEqual(Object.keys(linked));
    expect(unlinked.channel).toBe('email');
  });

  it("le lien ne sert qu'une fois et donne un jeton d'opposition seulement", async () => {
    const service = setup({ reservationEmail: EMAIL });
    await service.requestEmailLink({ subject: PHONE, email: EMAIL });
    const token = sentLinkToken();

    const { verificationToken, subject } = await service.confirmEmailLink(token);
    expect(subject).toBe(PHONE);
    await expect(service.confirmEmailLink(token)).rejects.toMatchObject({ code: 'EXPIRED' });

    await expect(service.verifyVerificationToken(verificationToken, 'erase')).rejects.toMatchObject(
      { code: 'INVALID_CODE' },
    );
    await expect(
      service.verifyVerificationToken(verificationToken, 'erase', true),
    ).rejects.toBeDefined();
    await expect(
      service.verifyVerificationToken(verificationToken, 'export'),
    ).rejects.toMatchObject({ code: 'INVALID_CODE' });
    await expect(
      service.verifyVerificationToken(verificationToken, ['export', EMAIL_LINK_INTENT]),
    ).resolves.toEqual({ subject: PHONE });
  });

  it('refuse un jeton e-mail réécrit en intention effacement', async () => {
    const service = setup({ reservationEmail: EMAIL });
    await service.requestEmailLink({ subject: PHONE, email: EMAIL });
    const { verificationToken } = await service.confirmEmailLink(sentLinkToken());
    const [b64, sig] = verificationToken.split('.');
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString());
    const forged = `${Buffer.from(JSON.stringify({ ...payload, intent: 'erase' })).toString('base64url')}.${sig}`;
    await expect(service.verifyVerificationToken(forged, 'erase', true)).rejects.toMatchObject({
      code: 'INVALID_CODE',
    });
  });

  it('refuse un jeton SMS porté en intention opposition par e-mail', async () => {
    const service = setup({});
    const smsToken = await service.generateVerificationToken(PHONE, EMAIL_LINK_INTENT, 'sms');
    await expect(
      service.verifyVerificationToken(smsToken, ['export', EMAIL_LINK_INTENT]),
    ).rejects.toMatchObject({ code: 'INVALID_CODE' });
  });
});
