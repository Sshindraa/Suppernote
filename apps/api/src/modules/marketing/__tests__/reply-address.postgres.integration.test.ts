import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../env';
import { sendEmail } from '../../../shared/email';
import {
  cancelReplyAddressRequest,
  confirmReplyAddress,
  readReplyAddress,
  readReplyAddressLink,
  requestReplyAddress,
  revokeReplyAddress,
} from '../reply-address.service';
import { assertReplyAddressReady, verifiedReplyAddress } from '../reply-address';

vi.unmock('@prisma/client');
vi.mock('../../../shared/email', () => ({ sendEmail: vi.fn() }));

// Base locale jetable uniquement. Aucun e-mail ne part : le fournisseur est remplacé.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Reply address integration tests require a local database');
}

const NOW = new Date('2027-01-05T10:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const reachable = async () => null;

describe.skipIf(!run)('Adresse de réponse sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  // Le quota d'e-mails du jour est commun à tous les restaurants : les autres suites le consomment.
  const budget = env.MARKETING_EMAIL_DAILY_BUDGET;

  async function restaurant() {
    const id = 'reply-it-' + randomUUID();
    created.push(id);
    await prisma.restaurant.create({
      data: {
        id,
        slug: id,
        name: 'Maison <fictive>',
        openingHours: {},
        managerEmail: 'gerant@maison-essai.fr',
        managerPhone: '+33639980000',
        phoneNumber: id,
      },
    });
    return id;
  }

  const ask = (restaurantId: string, email: string, now = NOW) =>
    requestReplyAddress({ restaurantId, email, now, checkAddress: reachable });

  /** Jeton du dernier lien « envoyé ». */
  const lastToken = () => {
    const { html } = vi.mocked(sendEmail).mock.lastCall![0];
    return /token=([A-Za-z0-9_-]+)/.exec(html)![1];
  };

  beforeEach(() => {
    env.MARKETING_EMAIL_DAILY_BUDGET = 1_000_000;
    vi.mocked(sendEmail)
      .mockReset()
      .mockResolvedValue({ outcome: 'success' } as never);
    vi.stubEnv('MARKETING_SENDS_ENABLED', 'true');
    vi.stubEnv('MARKETING_RECIPIENT_ALLOWLIST', '');
    vi.stubEnv('MARKETING_PILOT_ENABLED', '');
  });

  afterAll(async () => {
    env.MARKETING_EMAIL_DAILY_BUDGET = budget;
    vi.unstubAllEnvs();
    const mine = { restaurantId: { in: created } };
    await prisma.campaignAudienceMember.deleteMany({ where: { campaign: mine } });
    await prisma.marketingCampaign.deleteMany({ where: mine });
    await prisma.customer.deleteMany({ where: mine });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('propose l’adresse du gérant sans la tenir pour confirmée', async () => {
    const id = await restaurant();
    expect(await readReplyAddress(id, NOW)).toMatchObject({
      suggested: 'gerant@maison-essai.fr',
      verified: null,
      pending: null,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('ne confirme qu’au geste, une seule fois, pour ce seul établissement', async () => {
    const [mine, other] = [await restaurant(), await restaurant()];
    await ask(mine, ' Contact@Maison-Essai.fr ');
    const token = lastToken();
    expect(vi.mocked(sendEmail).mock.lastCall![0].to).toBe('contact@maison-essai.fr');
    expect(vi.mocked(sendEmail).mock.lastCall![0].html).toContain('Maison &lt;fictive&gt;');
    // Le jeton n'est pas écrit : seule son empreinte l'est.
    const stored = await prisma.restaurantReplyAddress.findUnique({
      where: { restaurantId: mine },
    });
    expect(JSON.stringify(stored)).not.toContain(token);

    // Un robot qui ouvre le lien ne confirme rien.
    expect((await readReplyAddressLink(token, NOW)).status).toBe('PENDING');
    expect(await verifiedReplyAddress(mine)).toBeNull();

    // Double clic.
    const [first, second] = await Promise.all([
      confirmReplyAddress(token, NOW),
      confirmReplyAddress(token, NOW),
    ]);
    expect([first.status, second.status]).toEqual(['CONFIRMED', 'CONFIRMED']);
    expect((await confirmReplyAddress(token, later(2 * DAY))).status).toBe('CONFIRMED');
    expect(await verifiedReplyAddress(mine)).toBe('contact@maison-essai.fr');
    expect(await verifiedReplyAddress(other)).toBeNull();
  });

  it('garde l’ancienne adresse pendant qu’une nouvelle attend', async () => {
    const id = await restaurant();
    await ask(id, 'ancienne@maison-essai.fr');
    await confirmReplyAddress(lastToken(), NOW);
    await ask(id, 'nouvelle@maison-essai.fr', later(2 * MINUTE));
    expect(await readReplyAddress(id, later(3 * MINUTE))).toMatchObject({
      verified: 'ancienne@maison-essai.fr',
      pending: { email: 'nouvelle@maison-essai.fr', expired: false },
    });
    await confirmReplyAddress(lastToken(), later(3 * MINUTE));
    expect(await verifiedReplyAddress(id)).toBe('nouvelle@maison-essai.fr');
  });

  it('refuse un lien expiré, remplacé, annulé ou retiré', async () => {
    const id = await restaurant();
    await ask(id, 'a@maison-essai.fr');
    const expired = lastToken();
    expect((await confirmReplyAddress(expired, later(DAY))).status).toBe('INVALID');
    expect((await readReplyAddress(id, later(DAY))).pending).toMatchObject({ expired: true });

    await ask(id, 'b@maison-essai.fr', later(2 * MINUTE));
    const replaced = lastToken();
    await ask(id, 'c@maison-essai.fr', later(4 * MINUTE));
    expect((await confirmReplyAddress(replaced, later(5 * MINUTE))).status).toBe('INVALID');

    const cancelled = lastToken();
    await cancelReplyAddressRequest(id);
    expect((await confirmReplyAddress(cancelled, later(5 * MINUTE))).status).toBe('INVALID');
    expect(await verifiedReplyAddress(id)).toBeNull();

    await ask(id, 'd@maison-essai.fr', later(6 * MINUTE));
    const used = lastToken();
    await confirmReplyAddress(used, later(7 * MINUTE));
    await revokeReplyAddress(id);
    expect(await verifiedReplyAddress(id)).toBeNull();
    expect((await confirmReplyAddress(used, later(8 * MINUTE))).status).toBe('INVALID');
  });

  it('limite les demandes répétées, même simultanées, et un retrait ne remet pas à zéro', async () => {
    const id = await restaurant();
    const results = await Promise.allSettled([
      ask(id, 'a@maison-essai.fr'),
      ask(id, 'b@maison-essai.fr'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    await expect(ask(id, 'a@maison-essai.fr', later(30_000))).rejects.toThrow(
      'REPLY_ADDRESS_TOO_SOON',
    );
    for (let n = 1; n < 5; n += 1) await ask(id, `n${n}@maison-essai.fr`, later(n * 2 * MINUTE));
    await revokeReplyAddress(id);
    await expect(ask(id, 'z@maison-essai.fr', later(20 * MINUTE))).rejects.toThrow(
      'REPLY_ADDRESS_TOO_MANY',
    );
    await ask(id, 'z@maison-essai.fr', later(DAY + MINUTE));
    expect(sendEmail).toHaveBeenCalledTimes(6);
  });

  it('respecte les restrictions d’envoi', async () => {
    const id = await restaurant();
    await expect(
      requestReplyAddress({ restaurantId: id, email: 'chef@example.com' }),
    ).rejects.toThrow('REPLY_ADDRESS_INVALID');
    vi.mocked(sendEmail).mockClear();
    vi.stubEnv('MARKETING_RECIPIENT_ALLOWLIST', 'autre@maison-essai.fr');
    await expect(ask(id, 'a@maison-essai.fr', later(DAY))).rejects.toThrow(
      'REPLY_ADDRESS_NOT_ALLOWED',
    );
    vi.stubEnv('MARKETING_SENDS_ENABLED', 'false');
    await expect(ask(id, 'a@maison-essai.fr', later(DAY))).rejects.toThrow(
      'MARKETING_SENDS_DISABLED',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('dit que le lien n’est pas parti et permet de le renvoyer', async () => {
    const id = await restaurant();
    vi.mocked(sendEmail).mockResolvedValue({ outcome: 'failure_certain' } as never);
    await expect(ask(id, 'a@maison-essai.fr')).rejects.toThrow('REPLY_ADDRESS_SEND_FAILED');
    expect((await readReplyAddress(id, NOW)).pending).toEqual({
      email: 'a@maison-essai.fr',
      expired: true,
    });
  });

  it('bloque un envoi à un client réel tant que rien n’est confirmé', async () => {
    const id = await restaurant();
    const campaign = await prisma.marketingCampaign.create({
      data: {
        restaurantId: id,
        name: 'Essai',
        objective: 'ANNOUNCE',
        channel: 'EMAIL',
        status: 'SCHEDULED',
        subject: 'Essai',
        bodyTemplate: 'Essai',
        audienceVersion: 1,
        audienceCount: 1,
        createdByHash: 'it',
      },
    });
    const customer = await prisma.customer.create({
      data: {
        restaurantId: id,
        phone: '+33639980001',
        emailNormalized: 'cliente@cliente-essai.fr',
      },
    });
    await prisma.campaignAudienceMember.create({
      data: {
        campaignId: campaign.id,
        customerId: customer.id,
        audienceVersion: 1,
        inclusionReason: 'IT',
        snapshot: {},
        capturedAt: NOW,
      },
    });
    const gate = () => assertReplyAddressReady({ id: campaign.id, restaurantId: id });
    await expect(gate()).rejects.toThrow('REPLY_ADDRESS_UNVERIFIED');
    await ask(id, 'a@maison-essai.fr');
    await confirmReplyAddress(lastToken(), NOW);
    await expect(gate()).resolves.toBeUndefined();
    await revokeReplyAddress(id);
    await expect(gate()).rejects.toThrow('REPLY_ADDRESS_UNVERIFIED');
  });
});
