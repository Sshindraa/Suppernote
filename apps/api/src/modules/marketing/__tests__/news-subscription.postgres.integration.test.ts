import { randomUUID } from 'node:crypto';
import { MARKETING_CONSENT_EMAIL_VERSION } from '@suppernote/shared';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachBookingEmail } from '../../customers/booking-email';
import { listCustomerDuplicates } from '../../customers/customer-merge.service';
import { listCustomerGroupSuggestions } from '../../customer-groups/customer-group.service';
import {
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';
import { recordBookingMarketingConsent } from '../marketing-consent.service';
import { withdrawMarketingPermission } from '../marketing-permission.service';
import { subscribeToNews } from '../news-subscription.service';
import { checkRecipientEligibility } from '../recipient-eligibility';
import { previewRecipientSelection } from '../recipient-selection.service';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Aucune file, fournisseur simulé.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('News subscription integration tests require a local database');
}

const DAY = 86_400_000;
const NOW = new Date('2030-03-11T09:00:00Z');
const PROOF = { proof: 'Recevoir les nouvelles de la maison fictive.', proofVersion: 'test-1' };

describe.skipIf(!run)('Abonné sans téléphone, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  const accountId = 'abonnes-it-' + randomUUID();
  let restaurantId: string;
  let sent: string[];
  let serial = 0;

  const deps: MarketingCampaignWorkerDependencies = {
    db: prisma,
    sendEmail: (async ({ to }: { to: string }) => {
      sent.push(to);
      return { outcome: 'success', provider: 'resend', channel: 'email', providerMessageId: to };
    }) as never,
    sendSms: vi.fn() as never,
    sendWhatsApp: vi.fn() as never,
    createUnsubscribeToken: async () => 'jeton',
    sendsEnabled: true,
    marketingEmailFrom: 'invitations@recette.localhost',
    now: () => new Date(),
  };

  async function restaurant() {
    const id = 'abonnes-it-' + randomUUID();
    created.push(id);
    await prisma.restaurant.create({
      data: {
        id,
        slug: id,
        name: 'Maison fictive',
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
    sent = [];
    await prisma.restaurantAccount.upsert({
      where: { id: accountId },
      create: { id: accountId, clerkOrganizationId: accountId, name: 'Groupe fictif' },
      update: {},
    });
    restaurantId = await restaurant();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.marketingFrequencyWindow.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.restaurantAccount.deleteMany({ where: { id: accountId } });
    await prisma.$disconnect();
  });

  const address = () => `a${serial++}-${randomUUID().slice(0, 8)}@recette.localhost`;
  const subscribe = (email: string, at = restaurantId) =>
    subscribeToNews({ restaurantId: at, email, ...PROOF });

  /** Client réel (avec numéro) qui a coché les nouvelles en réservant. */
  async function client(email: string, over: { archivedAt?: Date } = {}) {
    const { id } = await prisma.customer.create({
      data: {
        restaurantId,
        phone: `+3363996${String(serial++).padStart(4, '0')}`,
        emailNormalized: email,
        name: 'Fictif',
        ...over,
      },
    });
    await prisma.marketingPermission.create({
      data: {
        restaurantId,
        customerId: id,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
        consentedAt: new Date('2029-01-01'),
      },
    });
    return id;
  }

  async function send(memberIds: string[], at = restaurantId) {
    const { id } = await prisma.marketingCampaign.create({
      data: {
        restaurantId: at,
        name: 'Invitation',
        objective: 'Test',
        channel: 'EMAIL',
        status: 'READY',
        subject: 'Invitation',
        bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
        createdByHash: 'x',
        audienceCount: memberIds.length,
        audienceMembers: {
          create: memberIds.map((customerId) => ({
            customerId,
            audienceVersion: 1,
            inclusionReason: 'CHANNEL_OPT_IN',
            capturedAt: new Date(),
            snapshot: {},
          })),
        },
      },
    });
    await processMarketingCampaignJob(
      { id, data: { campaignId: id, restaurantId: at } } as never,
      deps,
    );
    const rows = await prisma.campaignMessage.findMany({ where: { campaignId: id } });
    return new Map(rows.map((row) => [row.customerId, row.errorCode ?? row.status]));
  }

  const preview = async (now = new Date()) => {
    const selection = await previewRecipientSelection({
      restaurantId,
      goal: 'occasion',
      channel: 'EMAIL',
      now,
    });
    return new Map(selection.groups.map((group) => [group.key, group]));
  };

  it('des inscriptions simultanées de la même adresse créent une seule fiche, sans numéro', async () => {
    const email = address();
    const results = await Promise.all(
      [email, ` ${email.toUpperCase()} `, email, email, email, email].map((value) =>
        subscribe(value),
      ),
    );
    expect(new Set(results.map((result) => result.customerId)).size).toBe(1);
    const rows = await prisma.customer.findMany({
      where: { restaurantId },
      include: { marketingPermissions: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ phone: null, emailNormalized: email });
    expect(rows[0]!.marketingPermissions).toMatchObject([
      { channel: 'EMAIL', status: 'OPTED_IN', source: 'NEWS_SIGNUP' },
    ]);
  });

  it('une adresse invalide n’est pas enregistrée', async () => {
    await expect(subscribe('pas une adresse')).rejects.toThrow('INVALID_EMAIL');
    expect(await prisma.customer.count({ where: { restaurantId } })).toBe(0);
  });

  it('une ancienne fiche à la même adresse n’est ni fusionnée ni modifiée ni gênée', async () => {
    const email = address();
    const old = await client(email);
    const before = await prisma.customer.findUniqueOrThrow({
      where: { id: old },
      include: { marketingPermissions: true },
    });
    const { customerId } = await subscribe(email);

    expect(customerId).not.toBe(old);
    expect(
      await prisma.customer.findUniqueOrThrow({
        where: { id: old },
        include: { marketingPermissions: true },
      }),
    ).toEqual(before);
    const { data } = await listCustomerDuplicates({ restaurantId, minScore: 0 });
    expect(data).toEqual([]);

    // Un client qui réserve avec cette adresse peut toujours l'enregistrer sur sa fiche.
    const other = address();
    await subscribe(other);
    const { id } = await prisma.customer.create({
      data: { restaurantId, phone: '+33639960000' },
    });
    expect(await attachBookingEmail({ restaurantId, customerId: id, email: other })).toBe('OK');
  });

  it('un abonné qui réserve ensuite garde une seule adresse servie, sans rattachement', async () => {
    const email = address();
    const { customerId: subscriber } = await subscribe(email);

    // La réservation en ligne crée la fiche au numéro, puis enregistre l'adresse et la case cochée.
    const { id: booker } = await prisma.customer.create({
      data: { restaurantId, phone: '+33639960001', name: 'Fictif' },
    });
    const startsAt = new Date(NOW.getTime() + 3 * DAY);
    await prisma.reservation.create({
      data: {
        restaurantId,
        customerId: booker,
        customerName: 'Fictif',
        customerEmail: email,
        partySize: 2,
        reservedAt: startsAt,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
      },
    });
    const consent = await recordBookingMarketingConsent({
      restaurantId,
      restaurantName: 'Maison fictive',
      customerId: booker,
      source: 'CONNECT',
      consent: { email: true, version: MARKETING_CONSENT_EMAIL_VERSION },
      email,
    });
    expect(consent.EMAIL).toBe('RECORDED');
    expect((await listCustomerDuplicates({ restaurantId, minScore: 0 })).data).toEqual([]);

    // Attendu ce jour-là : l'adresse n'est pas relancée, par aucune de ses deux fiches.
    const expected = await checkRecipientEligibility({
      restaurantId,
      channel: 'EMAIL',
      customerIds: [subscriber, booker],
      sendAt: new Date(),
      moment: 'DRAFT',
      targetServiceStart: startsAt,
    });
    expect(expected.eligible).toEqual([]);

    await send([subscriber, booker]);
    expect(sent).toEqual([email]);
    // Rien n'a été rattaché : les deux fiches existent toujours, chacune avec son accord.
    expect(await prisma.customer.count({ where: { restaurantId, emailNormalized: email } })).toBe(
      2,
    );
  });

  it('deux campagnes lancées en même temps sur la même adresse n’envoient qu’un message', async () => {
    const email = address();
    const known = await client(email);
    const { customerId } = await subscribe(email);

    await Promise.all([send([known]), send([customerId])]);

    expect(sent).toEqual([email]);
  });

  it('la base refuse une seconde fiche d’abonné active pour la même adresse', async () => {
    const email = address();
    await subscribe(email);
    await expect(
      prisma.customer.create({ data: { restaurantId, emailNormalized: email } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('une adresse partagée reçoit un seul message sur sept jours, même depuis une fiche archivée', async () => {
    const email = address();
    const first = await client(email);
    const second = await client(email);
    const { customerId: subscriber } = await subscribe(email);

    const firstSend = await send([first, second]);
    expect(sent).toEqual([email]);
    const recipient = [first, second].find((id) => firstSend.get(id) === 'ACCEPTED')!;
    expect(recipient).toBeDefined();

    // La fiche qui a reçu est ensuite archivée : l'adresse, elle, a bien reçu.
    await prisma.customer.update({ where: { id: recipient }, data: { archivedAt: new Date() } });
    vi.setSystemTime(new Date(NOW.getTime() + 6 * DAY));
    await send([subscriber]);
    expect(sent).toEqual([email]);
    const blocked = await checkRecipientEligibility({
      restaurantId,
      channel: 'EMAIL',
      customerIds: [subscriber],
      sendAt: new Date(),
      moment: 'DRAFT',
    });
    expect(blocked.refused.get(subscriber)).toBe('SOLICITED');

    vi.setSystemTime(new Date(NOW.getTime() + 8 * DAY));
    await send([subscriber]);
    expect(sent).toEqual([email, email]);
  });

  it('un retrait vaut pour l’adresse entière ; une réinscription le lève', async () => {
    const email = address();
    const known = await client(email);
    const { customerId } = await subscribe(email);

    await withdrawMarketingPermission({
      restaurantId,
      customerId,
      channel: 'EMAIL',
      source: 'UNSUBSCRIBE_LINK',
    });
    await send([known, customerId]);
    expect(sent).toEqual([]);
    expect([...(await preview()).values()].flatMap((group) => group.ids)).toEqual([]);

    expect((await subscribe(email)).customerId).toBe(customerId);
    await send([customerId]);
    expect(sent).toEqual([email]);
  });

  it('un établissement n’agit jamais sur un autre', async () => {
    const email = address();
    const other = await restaurant();
    const here = await subscribe(email);
    const there = await subscribe(email, other);
    expect(there.customerId).not.toBe(here.customerId);

    await send([here.customerId]);
    await send([there.customerId], other);
    expect(sent).toEqual([email, email]);

    await withdrawMarketingPermission({
      restaurantId,
      customerId: here.customerId,
      channel: 'EMAIL',
      source: 'UNSUBSCRIBE_LINK',
    });
    vi.setSystemTime(new Date(NOW.getTime() + 8 * DAY));
    await send([here.customerId]);
    await send([there.customerId], other);
    expect(sent).toEqual([email, email, email]);
    await expect(
      withdrawMarketingPermission({
        restaurantId,
        customerId: there.customerId,
        channel: 'EMAIL',
        source: 'UNSUBSCRIBE_LINK',
      }),
    ).rejects.toThrow('CUSTOMER_NOT_FOUND');
    // Deux fiches sans numéro ne sont pas « la même personne » pour le groupe.
    expect(await listCustomerGroupSuggestions({ accountId, restaurantId })).toEqual([]);
  });

  it('un abonné sans réservation reste proposé bien après 90 jours', async () => {
    const email = address();
    const { customerId } = await subscribe(email);
    const booked = await client(address());

    const groups = await preview(new Date(NOW.getTime() + 400 * DAY));
    expect(groups.get('ABONNES')).toMatchObject({ ids: [customerId], recommended: true });
    // Une case cochée en réservant, sans venue connue, suit toujours la règle des 90 jours.
    expect(groups.get('SANS_HISTORIQUE')).toMatchObject({ ids: [booked] });
  });
});
