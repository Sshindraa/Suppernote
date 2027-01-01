import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketingCampaignStatus, MarketingMessageStatus } from '@prisma/client';
import { UnrecoverableError, type Job } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import { marketingOptOutHash } from '../marketing-opt-out.service';
import { targetServiceTableStop } from '../fill-service.service';
import { marketingRecipientAllowlist } from '../marketing-campaign.service';
import {
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';

vi.mock('../recipient-eligibility', async (original) => ({
  ...(await original<typeof import('../recipient-eligibility')>()),
  // La relecture au départ est couverte sur PostgreSQL (marketing-send-eligibility).
  checkRecipientEligibility: vi.fn(async () => ({ refused: new Map(), sameAddress: new Map() })),
  solicitedSinceCheck: vi.fn(async () => false),
}));
vi.mock('../fill-service.service', () => ({
  targetServiceTableStop: vi.fn().mockResolvedValue(null),
}));

function makeJob(): Job<{ campaignId: string; restaurantId: string }> {
  return {
    id: 'job-1',
    name: 'send-campaign',
    data: { campaignId: 'campaign-1', restaurantId: 'restaurant-1' },
  } as unknown as Job<{ campaignId: string; restaurantId: string }>;
}

function makeDependencies() {
  const campaignMessageFindMany = vi
    .fn()
    .mockResolvedValueOnce([
      {
        id: 'message-1',
        customerId: 'customer-1',
        customer: {
          id: 'customer-1',
          name: 'Alice Martin',
          phone: '+33601020304',
          emailNormalized: null,
        },
      },
    ])
    .mockResolvedValue([]);
  const campaignMessageUpdateMany = vi
    .fn()
    .mockImplementation((args: { where?: { updatedAt?: unknown } }) =>
      Promise.resolve({ count: args.where?.updatedAt ? 0 : 1 }),
    );
  const db = {
    restaurant: { findUnique: vi.fn().mockResolvedValue(null) },
    marketingCampaign: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'campaign-1',
        restaurantId: 'restaurant-1',
        channel: 'SMS',
        status: MarketingCampaignStatus.READY,
        subject: null,
        bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
        restaurant: { name: 'Chez Suppernote', slug: 'chez-sokar' },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
    campaignAudienceMember: {
      findMany: vi.fn().mockResolvedValue([{ id: 'audience-1', customerId: 'customer-1' }]),
    },
    connectSite: { findUnique: vi.fn().mockResolvedValue(null) },
    marketingStudioDecision: { findMany: vi.fn().mockResolvedValue([]) },
    marketingPhotoRight: { findFirst: vi.fn().mockResolvedValue({ revokedAt: null }) },
    marketingEmailSlot: {
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    restaurantReplyAddress: {
      findUnique: vi.fn().mockResolvedValue({ verifiedEmail: 'contact@maison-essai.fr' }),
    },
    campaignMessage: {
      findMany: campaignMessageFindMany,
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: campaignMessageUpdateMany,
      count: vi.fn().mockResolvedValue(0),
    },
    marketingPermission: { findUnique: vi.fn().mockResolvedValue(null) },
    marketingSuppression: { findFirst: vi.fn().mockResolvedValue(null) },
    marketingOptOut: { findMany: vi.fn().mockResolvedValue([]) },
    marketingFrequencyWindow: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn(),
    },
    customerConsent: { findFirst: vi.fn().mockResolvedValue(null) },
    customer: { findMany: vi.fn(), findFirst: vi.fn().mockResolvedValue({ id: 'customer-1' }) },
    reservation: { findMany: vi.fn() },
    $executeRaw: vi.fn().mockResolvedValue(0),
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(db)),
  } as unknown as PrismaClient;
  const sendSms = vi.fn().mockResolvedValue({
    outcome: 'success',
    provider: 'telnyx',
    channel: 'sms',
    providerMessageId: 'telnyx-1',
  });
  const deps: MarketingCampaignWorkerDependencies = {
    db: db as MarketingCampaignWorkerDependencies['db'],
    sendSms,
    sendEmail: vi.fn(),
    sendWhatsApp: vi.fn(),
    createUnsubscribeToken: vi.fn().mockResolvedValue('unsubscribe-token'),
    sendsEnabled: true,
    marketingEmailFrom: 'bonjour@news.suppernote.test',
    now: () => new Date('2026-09-13T12:00:00.000Z'),
  };
  return { db, deps, sendSms };
}

const ACCEPTED_EMAIL = {
  outcome: 'success',
  provider: 'resend',
  channel: 'email',
  providerMessageId: 'resend-1',
};

/** Une campagne e-mail prête, dont un seul destinataire a donné son accord. */
function mockEmailCampaign(
  db: PrismaClient,
  managerEmail: string,
  campaign: {
    status?: MarketingCampaignStatus;
    scheduledAt?: Date | null;
    legacyReactivation?: { createdAt: Date };
    audienceCount?: number;
  } = {},
) {
  vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);
  vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
    id: 'campaign-1',
    restaurantId: 'restaurant-1',
    channel: 'EMAIL',
    status: MarketingCampaignStatus.READY,
    subject: 'Une table vous attend',
    bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
    restaurant: { name: 'Chez Suppernote, Paris', slug: 'chez-sokar', managerEmail },
    ...campaign,
  } as never);
  vi.mocked(db.campaignMessage.findMany)
    .mockReset()
    .mockResolvedValueOnce([
      {
        id: 'message-1',
        customerId: 'customer-1',
        customer: {
          id: 'customer-1',
          name: 'Alice Martin',
          phone: '',
          emailNormalized: 'alice@example.com',
        },
      },
    ] as never)
    .mockResolvedValue([]);
}

const PAGE_EN_LIGNE = {
  siteStatus: 'ACTIVE',
  publishedAt: new Date('2026-09-01T00:00:00.000Z'),
  agenticOptIn: true,
  exposureSettings: { connectPublished: true },
};

describe('marketing campaign worker', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.API_URL = 'https://api.suppernote.test';
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'k'.repeat(40));
  });

  it('rejoue la tâche quand la campagne a changé entre sa lecture et la réservation', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingCampaign.updateMany).mockResolvedValue({ count: 0 });

    await expect(processMarketingCampaignJob(makeJob(), deps)).rejects.toThrow('CAMPAIGN_CHANGED');
    expect(sendSms).not.toHaveBeenCalled();
  });

  it('ne rejoue pas quand un autre envoi a déjà réservé la campagne', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingCampaign.updateMany).mockResolvedValue({ count: 0 });
    const read = await db.marketingCampaign.findFirst();
    vi.mocked(db.marketingCampaign.findFirst)
      .mockResolvedValueOnce(read)
      .mockResolvedValue({ status: MarketingCampaignStatus.SENDING } as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      processed: 0,
    });
    expect(sendSms).not.toHaveBeenCalled();
  });

  const realClient = (n: number) => ({
    id: `message-${n}`,
    customerId: `customer-${n}`,
    customer: {
      id: `customer-${n}`,
      name: 'Alice Martin',
      phone: '',
      emailNormalized: `alice${n}@cliente-essai.fr`,
    },
  });
  const unverified = expect.objectContaining({
    data: { status: 'PAUSED', lastErrorCode: 'REPLY_ADDRESS_UNVERIFIED' },
  });

  it.each([
    ['en attente de confirmation', { verifiedEmail: null }, 0],
    ['confirmée', { verifiedEmail: 'contact@maison-essai.fr' }, 1],
  ])('client réel, adresse de réponse %s', async (_, row, sends) => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'chef@maison-essai.fr');
    vi.mocked(db.campaignMessage.findMany)
      .mockReset()
      .mockResolvedValueOnce([realClient(1)] as never)
      .mockResolvedValue([]);
    vi.mocked(db.restaurantReplyAddress.findUnique).mockResolvedValue(row as never);
    deps.sendEmail = vi.fn().mockResolvedValue(ACCEPTED_EMAIL) as never;

    await processMarketingCampaignJob(makeJob(), deps);

    expect(deps.sendEmail).toHaveBeenCalledTimes(sends);
    const updates = vi.mocked(db.marketingCampaign.updateMany).mock.calls.map(([call]) => call);
    if (sends) {
      expect(updates).not.toContainEqual(unverified);
      expect(vi.mocked(deps.sendEmail).mock.calls[0][0].replyTo).toBe('contact@maison-essai.fr');
    } else expect(updates).toContainEqual(unverified);
    // Jamais l'adresse d'un autre établissement : la lecture est bornée à celui de la campagne.
    expect(db.restaurantReplyAddress.findUnique).toHaveBeenCalledWith({
      where: { restaurantId: 'restaurant-1' },
    });
  });

  it('s’arrête au client suivant quand l’adresse est retirée pendant l’envoi', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'chef@maison-essai.fr');
    vi.mocked(db.campaignMessage.findMany)
      .mockReset()
      .mockResolvedValueOnce([realClient(1), realClient(2)] as never)
      .mockResolvedValue([]);
    vi.mocked(db.restaurantReplyAddress.findUnique)
      .mockResolvedValueOnce({ verifiedEmail: 'contact@maison-essai.fr' } as never)
      .mockResolvedValue({ verifiedEmail: null } as never);
    deps.sendEmail = vi.fn().mockResolvedValue(ACCEPTED_EMAIL) as never;

    await processMarketingCampaignJob(makeJob(), deps);

    expect(deps.sendEmail).toHaveBeenCalledTimes(1);
    const updates = vi.mocked(db.marketingCampaign.updateMany).mock.calls.map(([call]) => call);
    expect(updates).toContainEqual(unverified);
  });

  it('bloque une campagne VIP SMS déjà en file', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValueOnce({
      id: 'campaign-1',
      restaurantId: 'restaurant-1',
      channel: 'SMS',
      status: 'READY',
      legacyReactivation: { createdAt: deps.now() },
    } as never);
    expect((await processMarketingCampaignJob(makeJob(), deps)).processed).toBe(0);
    expect(sendSms).not.toHaveBeenCalled();
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['à 23 h', '2026-09-13T21:00:00.000Z', undefined, 'CAMPAIGN_OUTSIDE_HOURS'],
    ['essai d’un autre', undefined, 'autre', 'TARGET_SERVICE_SEND_INTERRUPTED'],
    ['ligne d’essai effacée', undefined, null, 'TARGET_SERVICE_SEND_INTERRUPTED'],
  ])('retient une relance VIP, prête à être relancée (%s)', async (_, at, pilot, code) => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'restaurant@example.test', {
      legacyReactivation: { createdAt: deps.now() },
    });
    if (at) deps.now = () => new Date(at);
    if (pilot === null) vi.stubEnv('MARKETING_SENDS_ALL_RESTAURANTS', 'false');
    if (pilot) {
      vi.stubEnv('MARKETING_SENDS_ALL_RESTAURANTS', 'false');
      vi.stubEnv('MARKETING_PILOT_RESTAURANT_ID', pilot);
    }
    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      processed: 0,
    });
    expect(deps.sendEmail).not.toHaveBeenCalled();
    expect(vi.mocked(db.marketingCampaign.updateMany).mock.calls).toEqual([
      [expect.objectContaining({ data: { status: 'READY', lastErrorCode: code } })],
    ]);
  });

  it.each([true, false])(
    'vérifie la dernière visite du VIP avant l’e-mail (revenu = %s)',
    async (returned) => {
      const { db, deps, sendSms } = makeDependencies();
      mockEmailCampaign(db, 'restaurant@example.test', {
        audienceCount: 1,
        legacyReactivation: { createdAt: deps.now() },
      });
      vi.mocked(deps.sendEmail).mockResolvedValue(ACCEPTED_EMAIL as never);
      vi.mocked(db.customer.findMany).mockResolvedValue([
        {
          id: 'customer-1',
          emailNormalized: 'vip@example.test',
          marketingPermissions: [{}],
          marketingSuppressions: [],
          campaignMessages: [],
        },
      ] as never);
      const date = new Date(deps.now().getTime() - (returned ? 1 : 102) * 86400000);
      vi.mocked(db.reservation.findMany).mockResolvedValue([
        {
          customerId: 'customer-1',
          state: 'HONORED',
          status: 'CONFIRMED',
          startsAt: date,
          reservedAt: date,
        },
      ] as never);
      await processMarketingCampaignJob(makeJob(), deps);
      expect(sendSms).not.toHaveBeenCalled();
      expect(deps.sendEmail).toHaveBeenCalledTimes(returned ? 0 : 1);
    },
  );

  it('recontrôle le consentement, rend le message et persiste un accept provider', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toEqual({
      processed: 1,
      accepted: 1,
      failed: 0,
    });
    expect(sendSms).toHaveBeenCalledWith(
      '+33601020304',
      expect.stringContaining('Bonjour Alice'),
      expect.objectContaining({ sourceType: 'marketing_campaign', sourceId: 'message-1' }),
    );
    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'message-1', status: MarketingMessageStatus.SENDING },
        data: expect.objectContaining({
          status: MarketingMessageStatus.ACCEPTED,
          providerMessageId: 'telnyx-1',
        }),
      }),
    );
    expect(db.marketingCampaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ acceptedCount: { increment: 1 } }),
      }),
    );
  });

  it('annule la ligne si le consentement est retiré entre snapshot et envoi', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({
      status: 'OPTED_OUT',
    } as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      processed: 1,
      accepted: 0,
    });
    expect(sendSms).not.toHaveBeenCalled();
    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingMessageStatus.CANCELLED, errorCode: 'OPTED_OUT' },
      }),
    );
  });

  it('annule si le numéro a changé avant le dernier contrôle', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);
    vi.mocked(db.customer.findFirst)
      .mockResolvedValueOnce({ id: 'customer-1' } as never)
      .mockResolvedValueOnce(null);

    await processMarketingCampaignJob(makeJob(), deps);
    expect(sendSms).not.toHaveBeenCalled();
    expect(db.customer.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ phone: '+33601020304' }),
      }),
    );
    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingMessageStatus.CANCELLED, errorCode: 'CUSTOMER_INACTIVE' },
      }),
    );
  });

  it('n’envoie pas à une adresse inscrite au registre d’opposition, même avec un accord en base', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);
    const hash = marketingOptOutHash('restaurant-1', 'SMS', '+33601020304');
    vi.mocked(db.marketingOptOut.findMany).mockResolvedValue([{ addressHash: hash }] as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      processed: 1,
      accepted: 0,
    });
    expect(sendSms).not.toHaveBeenCalled();
    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingMessageStatus.CANCELLED, errorCode: 'OPTED_OUT_REGISTER' },
      }),
    );
  });

  it('n’envoie rien tant que la clé du registre est absente (échec fermé)', async () => {
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', '');
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).rejects.toThrow(
      'OPT_OUT_REGISTER_UNAVAILABLE',
    );
    expect(sendSms).not.toHaveBeenCalled();
    // Suspendu, pas écarté : le message reste à envoyer.
    expect(db.campaignMessage.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { status: MarketingMessageStatus.PENDING, errorCode: null },
      }),
    );
  });

  it('relit la page avant chaque lot : coupée entre-temps, rien ne part', async () => {
    const { db, deps, sendSms } = makeDependencies();
    const page = { name: 'Chez Suppernote', slug: 'chez-sokar', ...PAGE_EN_LIGNE };
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
      id: 'campaign-1',
      restaurantId: 'restaurant-1',
      channel: 'SMS',
      status: MarketingCampaignStatus.READY,
      subject: null,
      bodyTemplate: 'Réservez ici : {{reservationLink}}',
      restaurant: page,
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      ...page,
      exposureSettings: { connectPublished: false },
    } as never);

    await processMarketingCampaignJob(makeJob(), deps);

    expect(sendSms).not.toHaveBeenCalled();
    expect(db.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingCampaignStatus.PAUSED, lastErrorCode: 'LIEN_HORS_LIGNE' },
      }),
    );
  });

  it('retient un message sans service dont le lien de réservation ne mène plus à rien', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
      id: 'campaign-1',
      restaurantId: 'restaurant-1',
      channel: 'SMS',
      status: MarketingCampaignStatus.READY,
      subject: null,
      bodyTemplate: 'Réservez ici : {{reservationLink}}',
      restaurant: {
        name: 'Chez Suppernote',
        slug: 'chez-sokar',
        ...PAGE_EN_LIGNE,
        exposureSettings: { connectPublished: false },
      },
    } as never);

    await processMarketingCampaignJob(makeJob(), deps);

    expect(sendSms).not.toHaveBeenCalled();
    expect(db.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingCampaignStatus.PAUSED, lastErrorCode: 'LIEN_HORS_LIGNE' },
      }),
    );
  });

  it('crée un lien d attribution par destinataire et l injecte dans reservationLink', async () => {
    const { db, deps, sendSms } = makeDependencies();
    const attributionToken = ['v1', 'payload', 'signature'].join('.');
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
      id: 'campaign-1',
      restaurantId: 'restaurant-1',
      channel: 'SMS',
      status: MarketingCampaignStatus.READY,
      subject: null,
      bodyTemplate: 'Réservez ici : {{reservationLink}}',
      restaurant: { name: 'Chez Suppernote', slug: 'chez-sokar', ...PAGE_EN_LIGNE },
    } as never);
    const createAttributionLink = vi.fn().mockResolvedValue({
      token: attributionToken,
      link: { id: 'link-1' },
    });
    deps.createAttributionLink = createAttributionLink as never;

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      processed: 1,
      accepted: 1,
    });
    expect(createAttributionLink).toHaveBeenCalledWith({
      restaurantId: 'restaurant-1',
      campaignId: 'campaign-1',
      customerId: 'customer-1',
      issuedAt: new Date('2026-09-13T12:00:00.000Z'),
    });
    expect(sendSms).toHaveBeenCalledWith(
      '+33601020304',
      `Réservez ici : http://localhost:3000/book/chez-sokar?marketingAttributionToken=${attributionToken}`,
      expect.anything(),
    );
  });
  it('envoie un e-mail avec liens cliquables et en-têtes de désinscription en un clic', async () => {
    const { db, deps } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
      id: 'campaign-1',
      restaurantId: 'restaurant-1',
      channel: 'EMAIL',
      status: MarketingCampaignStatus.READY,
      subject: 'Une table vous attend',
      bodyTemplate: 'Bonjour {{customer.firstName}}\nSe désinscrire : {{unsubscribeUrl}}',
      restaurant: {
        name: 'Chez Suppernote',
        slug: 'chez-sokar',
        managerEmail: 'manager@chez-suppernote.test',
        formattedAddress: '1 rue de Test, 75001 Paris',
      },
    } as never);
    vi.mocked(db.campaignMessage.findMany)
      .mockReset()
      .mockResolvedValueOnce([
        {
          id: 'message-1',
          customerId: 'customer-1',
          customer: {
            id: 'customer-1',
            name: 'Alice Martin',
            phone: '',
            emailNormalized: 'alice@example.com',
          },
        },
      ] as never)
      .mockResolvedValue([]);
    const sendEmail = vi.fn().mockResolvedValue({
      outcome: 'success',
      provider: 'resend',
      channel: 'email',
      providerMessageId: 'resend-1',
    });
    deps.sendEmail = sendEmail as never;

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      accepted: 1,
      failed: 0,
    });
    const unsubscribeUrl =
      'https://api.suppernote.test/marketing/unsubscribe?token=unsubscribe-token';
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'alice@example.com',
        subject: 'Une table vous attend',
        // La composition partagée avec l'aperçu : fond et texte écrits, pied compris.
        html: expect.stringMatching(
          /bgcolor="#ffffff"[\s\S]*Bonjour Alice<br><a href="[^"]+" style="color:#1f1f1f">Se désinscrire<\/a><br><br>Chez Suppernote, 1 rue de Test/,
        ),
        headers: {
          'List-Unsubscribe': `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    );
  });
  it('se met en pause sans rien envoyer quand le service visé est complet', async () => {
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValueOnce({
      id: 'campaign-1',
      restaurantId: 'restaurant-1',
      channel: 'SMS',
      status: MarketingCampaignStatus.READY,
      subject: null,
      bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
      restaurant: { name: 'Chez Suppernote', slug: 'chez-sokar' },
      targetServiceStart: new Date('2026-11-04T11:00:00.000Z'),
      targetServiceEnd: new Date('2026-11-04T15:00:00.000Z'),
    } as never);
    vi.mocked(db.campaignMessage.count).mockResolvedValueOnce(1);
    vi.mocked(targetServiceTableStop).mockResolvedValueOnce('TARGET_SERVICE_FULL');

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toEqual({
      processed: 0,
      accepted: 0,
      failed: 0,
    });
    expect(sendSms).not.toHaveBeenCalled();
    expect(db.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingCampaignStatus.PAUSED, lastErrorCode: 'TARGET_SERVICE_FULL' },
      }),
    );
  });

  it('lit la liste blanche sans tenir compte de la casse ni des espaces', () => {
    expect(marketingRecipientAllowlist({})).toBeNull();
    // Liste posée mais sans adresse lisible : personne, jamais tout le monde.
    expect(marketingRecipientAllowlist({ MARKETING_RECIPIENT_ALLOWLIST: ' , ' })).toEqual(
      new Set(),
    );
    expect(
      marketingRecipientAllowlist({
        MARKETING_RECIPIENT_ALLOWLIST: ' Testeur@Example.com , +33600000000 ',
      }),
    ).toEqual(new Set(['testeur@example.com', '+33600000000']));
  });

  it('annule sans appeler le fournisseur un destinataire hors liste blanche', async () => {
    vi.stubEnv('MARKETING_RECIPIENT_ALLOWLIST', 'testeur@example.com');
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      processed: 1,
      accepted: 0,
    });
    expect(sendSms).not.toHaveBeenCalled();
    expect(db.marketingFrequencyWindow.updateMany).not.toHaveBeenCalled();
    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: MarketingMessageStatus.CANCELLED, errorCode: 'NOT_IN_TEST_ALLOWLIST' },
      }),
    );
  });

  it('envoie à un destinataire présent dans la liste blanche', async () => {
    vi.stubEnv('MARKETING_RECIPIENT_ALLOWLIST', '+33601020304');
    const { db, deps, sendSms } = makeDependencies();
    vi.mocked(db.marketingPermission.findUnique).mockResolvedValue({ status: 'OPTED_IN' } as never);

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      accepted: 1,
    });
    expect(sendSms).toHaveBeenCalledTimes(1);
  });

  it('envoie depuis l’expéditeur marketing dédié, au nom du restaurant, avec l’adresse confirmée en Reply-To', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'Manager@Chez-Suppernote.test');
    const sendEmail = vi.fn().mockResolvedValue(ACCEPTED_EMAIL);
    deps.sendEmail = sendEmail as never;

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      accepted: 1,
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"Chez Suppernote, Paris" <bonjour@news.suppernote.test>',
        replyTo: 'contact@maison-essai.fr',
      }),
    );
  });

  it('joint la photo de l’annonce à l’e-mail et la cite dans le message', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    const campaign = await db.marketingCampaign.findFirst();
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
      ...campaign,
      visual: { photoDataUrl: 'data:image/jpeg;base64,QUJD', house: null },
    } as never);
    const sendEmail = vi.fn().mockResolvedValue(ACCEPTED_EMAIL);
    deps.sendEmail = sendEmail as never;

    await processMarketingCampaignJob(makeJob(), deps);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        html: expect.stringContaining('<img src="cid:photo"'),
        attachments: [expect.objectContaining({ content: 'QUJD', contentId: 'photo' })],
      }),
    );
  });

  it('habille l’e-mail aux couleurs de la maison et joint son logo', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    const campaign = await db.marketingCampaign.findFirst();
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({
      ...campaign,
      visual: {
        photoDataUrl: null,
        house: {
          shape: 'enseigne',
          accent: '#be3d28',
          paper: '#fbf3e7',
          name: 'Carmelo',
          signature: '',
          headline: 'Tagliolini',
          day: 'jeudi',
          logo: 'data:image/png;base64,TE9HTw==',
        },
      },
    } as never);
    const sendEmail = vi.fn().mockResolvedValue(ACCEPTED_EMAIL);
    deps.sendEmail = sendEmail as never;

    await processMarketingCampaignJob(makeJob(), deps);
    const [{ html, attachments }] = sendEmail.mock.calls[0];
    expect(html).toContain('bgcolor="#be3d28"');
    expect(html).toContain('src="cid:logo"');
    expect(html).toContain('>Se désinscrire</a>');
    expect(attachments).toEqual([
      { content: 'TE9HTw==', contentType: 'image/png', contentId: 'logo', filename: 'logo.png' },
    ]);
  });

  it.each([
    ['Manager@Chez-Suppernote.test', 'manager@chez-suppernote.test'],
    ['pas une adresse', null],
  ])('essai sans adresse confirmée : Reply-To du gérant %s', async (managerEmail, replyTo) => {
    const { db, deps } = makeDependencies();
    vi.mocked(db.restaurantReplyAddress.findUnique).mockResolvedValue(null);
    mockEmailCampaign(db, managerEmail);
    const sendEmail = vi.fn().mockResolvedValue(ACCEPTED_EMAIL);
    deps.sendEmail = sendEmail as never;

    await processMarketingCampaignJob(makeJob(), deps);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ replyTo }));
  });

  // Partie « avant sa date » jusqu'au 2026-12-23 ; une tâche en avance est désormais repoussée
  // (voir expired-service-send.test.ts). Le contrôle du jour réel reste vrai pour un envoi en retard.
  it('une programmation partie après sa date repasse le contrôle pour le jour réel d’envoi', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test', {
      status: MarketingCampaignStatus.SCHEDULED,
      scheduledAt: new Date('2030-01-08T09:00:00.000Z'),
      audienceCount: 30,
    });
    // Le 10, 20 places sont déjà prises : il ne reste que 20 sur 30 demandés.
    vi.mocked(db.marketingEmailSlot.count).mockResolvedValue(20);
    vi.mocked(db.campaignMessage.count).mockResolvedValue(0);
    const sendEmail = vi.fn();
    deps.sendEmail = sendEmail as never;
    deps.now = () => new Date('2030-01-10T10:00:00.000Z');

    const refusal = await processMarketingCampaignJob(makeJob(), deps).catch((error) => error);
    expect(refusal.message).toBe('MARKETING_DAILY_BUDGET_EXCEEDED');
    // Relancé par la file, le travail trouverait une campagne prête et l'enverrait sans contrôle.
    expect(refusal).toBeInstanceOf(UnrecoverableError);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(db.campaignMessage.updateMany).not.toHaveBeenCalled();
    expect(db.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: MarketingCampaignStatus.READY,
          lastErrorCode: 'MARKETING_DAILY_BUDGET_EXCEEDED',
        },
      }),
    );
  });

  it('une programmation le jour J n’est pas bloquée par ses propres messages', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test', {
      status: MarketingCampaignStatus.SCHEDULED,
      scheduledAt: new Date('2030-01-10T09:00:00.000Z'),
      audienceCount: 30,
    });
    // Ses 30 messages attendent le jour J : sans exclusion de soi-même, 30 + 30 dépasseraient 40.
    vi.mocked(db.campaignMessage.count).mockImplementation((async ({
      where,
    }: {
      where: { campaignId?: unknown };
    }) => (where.campaignId ? 0 : 30)) as never);
    const sendEmail = vi.fn().mockResolvedValue({
      outcome: 'success',
      provider: 'resend',
      channel: 'email',
      providerMessageId: 'resend-1',
    });
    deps.sendEmail = sendEmail as never;
    deps.now = () => new Date('2030-01-10T10:00:00.000Z');

    await expect(processMarketingCampaignJob(makeJob(), deps)).resolves.toMatchObject({
      accepted: 1,
    });
    expect(db.campaignMessage.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ campaignId: { not: 'campaign-1' } }),
      }),
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  const decrement = { data: { sendCount: { decrement: 1 } } };

  it('rend le créneau de fréquence et garde le motif quand la liste blanche refuse l’envoi', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    deps.sendEmail = vi.fn().mockResolvedValue({
      outcome: 'failure_certain',
      provider: 'resend',
      channel: 'email',
      reason: 'RECIPIENT_NOT_ALLOWLISTED',
    }) as never;

    await processMarketingCampaignJob(makeJob(), deps);

    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: MarketingMessageStatus.FAILED,
          errorCode: 'RECIPIENT_NOT_ALLOWLISTED',
        }),
      }),
    );
    expect(db.marketingFrequencyWindow.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        ...decrement,
        where: expect.objectContaining({
          restaurantId: 'restaurant-1',
          customerId: 'customer-1',
          channel: 'EMAIL',
        }),
      }),
    );
  });

  it('rend le créneau quand Resend refuse et masque l’adresse dans le code d’erreur', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    deps.sendEmail = vi
      .fn()
      .mockRejectedValue(new Error('Resend API error: invalid to alice@example.com')) as never;

    await processMarketingCampaignJob(makeJob(), deps);

    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ errorCode: 'RESEND_API_ERROR:_INVALID_TO_EMAIL' }),
      }),
    );
    expect(db.marketingFrequencyWindow.updateMany).toHaveBeenCalledWith(
      expect.objectContaining(decrement),
    );
  });

  it.each([
    ['réponse perdue', null, 'PROVIDER_RESULT_UNKNOWN'],
    ['panne de Resend', 500, 'PROVIDER_RESULT_UNKNOWN'],
    ['refus de Resend', 422, 'RESEND_API_ERROR:_TEXTE_DU_FOURNISSEUR'],
  ])('%s : le code dit si l’e-mail a pu partir', async (_, statusCode, errorCode) => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    const cause = { name: 'application_error', statusCode, message: 'texte du fournisseur' };
    deps.sendEmail = vi
      .fn()
      .mockRejectedValue(new Error('Resend API error: texte du fournisseur', { cause })) as never;

    await processMarketingCampaignJob(makeJob(), deps);

    expect(db.campaignMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ errorCode }) }),
    );
  });

  it('garde le créneau quand on ne sait pas si le message est parti', async () => {
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    deps.sendEmail = vi.fn().mockResolvedValue({
      outcome: 'unknown',
      provider: 'resend',
      channel: 'email',
    }) as never;

    await processMarketingCampaignJob(makeJob(), deps);

    expect(db.marketingFrequencyWindow.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining(decrement),
    );
  });

  it('refuse l’envoi e-mail sans MARKETING_EMAIL_FROM, sans jamais se rabattre sur EMAIL_FROM', async () => {
    vi.stubEnv('EMAIL_FROM', 'noreply@suppernote.com');
    const { db, deps } = makeDependencies();
    mockEmailCampaign(db, 'manager@chez-suppernote.test');
    deps.marketingEmailFrom = null;
    const sendEmail = vi.fn();
    deps.sendEmail = sendEmail as never;

    await expect(processMarketingCampaignJob(makeJob(), deps)).rejects.toThrow(
      'MARKETING_EMAIL_FROM_MISSING',
    );
    expect(sendEmail).not.toHaveBeenCalled();
    expect(db.campaignMessage.updateMany).not.toHaveBeenCalled();
    expect(db.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: MarketingCampaignStatus.READY,
          lastErrorCode: 'MARKETING_EMAIL_FROM_MISSING',
        },
      }),
    );
  });
});
