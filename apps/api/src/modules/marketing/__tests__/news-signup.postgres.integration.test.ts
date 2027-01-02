import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdentityVerificationService } from '../../rgpd/identity-verification.service';
import {
  eraseSubscriptions,
  exportSubscriptions,
  unsubscribeEverywhere,
  viewSubscriptions,
} from '../../rgpd/subscriber-data.service';
import { purgeMarketingRetention } from '../marketing-retention-purge';
import {
  confirmNewsSignup,
  ensureAudienceAddress,
  listSubscribers,
  removeSubscriber,
  requestNewsSignup,
} from '../news-signup.service';
import {
  createRecipientSelectionDraft,
  previewRecipientSelection,
} from '../recipient-selection.service';

const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; html: string }> }));
const counters = vi.hoisted(() => new Map<string, number>());

vi.unmock('@prisma/client');
// Fournisseur simulé : rien ne part, le lien envoyé est relu dans le message.
vi.mock('../../../shared/email', () => ({
  emailSender: () => 'Suppernote <noreply@recette.localhost>',
  sendEmail: vi.fn(async (message: { to: string; html: string }) => {
    mail.sent.push(message);
    return { outcome: 'success', provider: 'resend', channel: 'email' };
  }),
}));
vi.mock('../../../shared/redis/client', () => ({
  redisCache: {
    incr: vi.fn(async (key: string) => {
      counters.set(key, (counters.get(key) ?? 0) + 1);
      return counters.get(key);
    }),
    expire: vi.fn(async () => 1),
    eval: vi.fn(async () => 4),
    get: vi.fn(async () => null),
    set: vi.fn(async () => 'OK'),
    del: vi.fn(async () => 1),
  },
}));

// Base locale jetable uniquement.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('News signup integration tests require a local database');
}

const NOW = new Date('2030-03-11T09:00:00Z');

describe.skipIf(!run)('Premier abonné, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  const accountId = 'inscription-it-' + randomUUID();
  let restaurantId: string;
  let address: string;

  const open = (ids: string[]) => vi.stubEnv('AUDIENCE_RESTAURANT_IDS', ids.join(','));

  async function restaurant(name = 'La Table d’Éloïse') {
    const id = 'inscription-it-' + randomUUID();
    created.push(id);
    open(created);
    // Comme à la création d'un compte : ni adresse publique, ni site publié.
    await prisma.restaurant.create({
      data: {
        id,
        name,
        accountId,
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980000',
        phoneNumber: id,
      },
    });
    return id;
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'o'.repeat(40));
    vi.stubEnv('MARKETING_ATTRIBUTION_SECRET', 'a'.repeat(40));
    mail.sent.length = 0;
    counters.clear();
    await prisma.restaurantAccount.upsert({
      where: { id: accountId },
      create: { id: accountId, clerkOrganizationId: accountId, name: 'Groupe fictif' },
      update: {},
    });
    restaurantId = await restaurant();
    address = await ensureAudienceAddress(restaurantId);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await prisma.customer.deleteMany({ where: { restaurantId: { in: created } } });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.restaurantAccount.deleteMany({ where: { id: accountId } });
    await prisma.$disconnect();
  });

  const email = () => `p-${randomUUID().slice(0, 12)}@recette.localhost`;
  const tokenOf = (pattern: RegExp) => pattern.exec(mail.sent.at(-1)!.html)![1]!;
  const ask = (value: string, ip = '203.0.113.1', at = address) =>
    requestNewsSignup({ address: at, email: value, ip });
  const confirmToken = () => tokenOf(/news\/confirm\?token=([\w-]+)/);

  it('réserve une adresse stable, sans publier le site ni prendre celle d’un autre', async () => {
    expect(address).toMatch(/^la-table-d-eloise(-\d+)?$/);
    expect(await ensureAudienceAddress(restaurantId)).toBe(address);
    const other = await restaurant();
    expect(await ensureAudienceAddress(other)).not.toBe(address);
    const row = await prisma.restaurant.findUnique({ where: { id: restaurantId } });
    expect([row?.slug, row?.publishedAt]).toEqual([null, null]);
  });

  it('va de zéro contact au premier abonné, joignable par la première annonce', async () => {
    const value = email();
    await ask(value);
    expect(mail.sent).toHaveLength(1);
    expect(await listSubscribers(restaurantId)).toEqual([]);

    await confirmNewsSignup(confirmToken());
    expect(await listSubscribers(restaurantId)).toMatchObject([{ email: value }]);
    const preview = await previewRecipientSelection({
      restaurantId,
      goal: 'occasion',
      channel: 'EMAIL',
      now: new Date(),
    });
    expect(preview.groups.map((group) => group.key)).toContain('ABONNES');

    // Le même lien reclicé n'écrit plus rien, même après une désinscription.
    await unsubscribeEverywhere(prisma, value);
    await confirmNewsSignup(confirmToken());
    expect(await listSubscribers(restaurantId)).toEqual([]);

    // Revenir demande une nouvelle confirmation.
    vi.setSystemTime(new Date(NOW.getTime() + 120_000));
    counters.clear();
    await ask(value);
    await confirmNewsSignup(confirmToken());
    expect(await listSubscribers(restaurantId)).toHaveLength(1);
    expect(await prisma.customer.count({ where: { restaurantId } })).toBe(1);
  });

  it('refuse un lien expiré ou inventé', async () => {
    await ask(email());
    const token = confirmToken();
    vi.setSystemTime(new Date(NOW.getTime() + 8 * 86_400_000));
    await expect(confirmNewsSignup(token)).rejects.toMatchObject({ code: 'LINK_EXPIRED' });
    await expect(confirmNewsSignup('x'.repeat(43))).rejects.toMatchObject({
      code: 'LINK_EXPIRED',
    });
    expect(await listSubscribers(restaurantId)).toEqual([]);
  });

  it('ne renvoie pas d’e-mail en rafale et bloque une connexion insistante', async () => {
    const value = email();
    await ask(value);
    await ask(value);
    expect(mail.sent).toHaveLength(1);
    await expect(
      (async () => {
        for (let i = 0; i < 12; i++) await ask(email(), '203.0.113.9');
      })(),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(mail.sent.length).toBeLessThanOrEqual(9);
  });

  it('n’inscrit qu’auprès du restaurant choisi', async () => {
    const other = await restaurant('Maison voisine');
    const value = email();
    await ask(value);
    await confirmNewsSignup(confirmToken());
    expect(await listSubscribers(restaurantId)).toHaveLength(1);
    expect(await listSubscribers(other)).toEqual([]);
  });

  it('« Mes données » n’ouvre que les fiches sans numéro de l’adresse vérifiée', async () => {
    const value = email();
    await ask(value);
    await confirmNewsSignup(confirmToken());
    const phoneFile = await prisma.customer.create({
      data: {
        restaurantId,
        phone: '+33639980123',
        emailNormalized: value,
        name: 'Fiche réservation',
        notes: 'note privée',
      },
    });

    const service = new IdentityVerificationService(
      prisma,
      (await import('../../../shared/redis/client')).redisCache,
    );
    mail.sent.length = 0;
    await service.requestSubscriberLink({ email: email() });
    expect(mail.sent).toHaveLength(0);
    await service.requestSubscriberLink({ email: value });
    await vi.waitFor(() => expect(mail.sent).toHaveLength(1));
    const token = tokenOf(/#a=([\w-]+)/);
    expect(await service.readSubscriberLink(token)).toBe(value);

    expect(await viewSubscriptions(prisma, value)).toMatchObject([{ subscribed: true }]);
    const exported = await exportSubscriptions(prisma, value);
    expect(exported.subscriptions).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toMatch(/33639980123|note privée|Fiche réservation/);

    expect(await eraseSubscriptions(prisma, value)).toBe(1);
    expect(await prisma.customer.findUnique({ where: { id: phoneFile.id } })).not.toBeNull();
    expect(await listSubscribers(restaurantId)).toEqual([]);
    await expect(service.readSubscriberLink(token)).rejects.toMatchObject({ code: 'EXPIRED' });
  });

  it('purge les demandes jamais confirmées', async () => {
    const value = email();
    await ask(value);
    // La purge est globale : datée dans le passé, elle ne touche pas les autres fichiers de test.
    await prisma.identityVerificationOtp.updateMany({
      where: { destination: value },
      data: { expiresAt: new Date('2020-01-01') },
    });
    await purgeMarketingRetention(prisma, new Date('2020-01-02'));
    expect(await prisma.identityVerificationOtp.count({ where: { destination: value } })).toBe(0);
  });

  it('coupée, n’inscrit plus personne mais laisse partir qui le demande', async () => {
    const kept = email();
    await ask(kept);
    await confirmNewsSignup(confirmToken());
    vi.setSystemTime(new Date(NOW.getTime() + 120_000));
    await ask(email(), '203.0.113.2');
    const pending = confirmToken();

    open([]);
    await expect(ask(email(), '203.0.113.3')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(confirmNewsSignup(pending)).rejects.toMatchObject({ code: 'LINK_EXPIRED' });
    expect(await viewSubscriptions(prisma, kept)).toMatchObject([{ subscribed: true }]);
    expect(await unsubscribeEverywhere(prisma, kept)).toBe(1);
    expect(await listSubscribers(restaurantId)).toEqual([]);
  });

  it('retire un abonné à sa demande, jamais la fiche d’un autre restaurant', async () => {
    await ask(email());
    await confirmNewsSignup(confirmToken());
    const [subscriber] = await listSubscribers(restaurantId);
    const other = await restaurant('Maison voisine');

    expect(await removeSubscriber(other, subscriber!.id)).toBe(false);
    expect(await removeSubscriber(restaurantId, subscriber!.id)).toBe(true);
    expect(await listSubscribers(restaurantId)).toEqual([]);
  });

  it('prépare des nouvelles sans carte, salle ni réservation en ligne, aux seuls abonnés', async () => {
    const value = email();
    await ask(value);
    await confirmNewsSignup(confirmToken());
    await prisma.customer.create({
      data: {
        restaurantId,
        phone: '+33639980555',
        emailNormalized: email(),
        marketingPermissions: {
          create: {
            restaurantId,
            channel: 'EMAIL',
            status: 'OPTED_IN',
            source: 'BOOKING',
            consentedAt: NOW,
          },
        },
      },
    });
    const input = { restaurantId, goal: 'subscribers', channel: 'EMAIL', now: new Date() } as const;
    const preview = await previewRecipientSelection(input);
    expect([preview.advice.code, preview.count]).toEqual(['OK', 1]);
    expect(preview.excluded).toEqual([]);

    const draft = (bodyTemplate: string) =>
      createRecipientSelectionDraft({
        ...input,
        recipients: preview.groups.flatMap((group) => group.ids),
        name: 'Fermeture',
        objective: 'Donner des nouvelles',
        subject: 'Nous fermons lundi',
        bodyTemplate,
      });
    const { campaign } = await draft('Bonjour,\n\n{{unsubscribeUrl}}');
    expect(campaign.audienceCount).toBe(1);
    // Proposer de réserver garde la protection : sans page en ligne, le lien ne mènerait nulle part.
    await expect(draft('{{reservationLink}}\n\n{{unsubscribeUrl}}')).rejects.toMatchObject({
      advice: { code: 'PAGE_OFFLINE' },
    });
  });

  it('arrête les confirmations au plafond du jour, commun à tous les restaurants', async () => {
    for (let i = 0; i < 20; i++) await ask(email(), `203.0.113.${i + 10}`);
    const other = await restaurant('Maison voisine');
    const at = await ensureAudienceAddress(other);
    await expect(ask(email(), '203.0.113.99', at)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(mail.sent).toHaveLength(20);
  });
});
