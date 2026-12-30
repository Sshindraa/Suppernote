/**
 * PostgreSQL : une seule relance par période d'absence, manuelle ou automatique.
 * Skipped during the normal unit run; part of the `AGENTIC_INT_TESTS=1` integration profile.
 * Base jetable locale, fournisseur simulé : rien ne part.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient, type MarketingAutomation } from '@prisma/client';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '../../../env';
import { ATTENDANCE_EVENT } from '../../../shared/reservations/attendance';
import { migrateLegacyReactivationCampaign } from '../legacy-reactivation.service';
import { evaluateMarketingAutomation } from '../marketing-automation.service';
import { ensureCampaignMessages, listMarketingCampaigns } from '../marketing-campaign.service';
import {
  processMarketingCampaignJob,
  type MarketingCampaignJobData,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';
import { previewRecipientSelection } from '../recipient-selection.service';
import { selectVipReactivation } from '../vip-reactivation';

vi.unmock('@prisma/client');

const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('relance integration tests require a local database');
}

describe.skipIf(!run)('Une seule relance par absence — PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  const DAY = 86_400_000;
  // Midi à Paris : dans les heures d'envoi.
  const NOW = new Date(new Date().setUTCHours(10, 0, 0, 0));
  const later = (days: number) => new Date(NOW.getTime() + days * DAY);

  // Le quota d'e-mails du jour est commun à tous les restaurants : les autres suites le consomment.
  beforeAll(() => {
    env.MARKETING_EMAIL_DAILY_BUDGET = 1_000_000;
    // Sans registre des oppositions lisible, aucune relance ne se prépare ni ne part.
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'integration-only-secret-0123456789abcdef');
    vi.stubEnv('MARKETING_ATTRIBUTION_SECRET', 'integration-only-secret-0123456789abcdef');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    const where = { restaurantId: { in: created } };
    await prisma.reactivationCampaign.deleteMany({ where });
    await prisma.marketingAutomationDispatch.deleteMany({ where });
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.marketingAutomation.deleteMany({ where });
    await prisma.marketingFrequencyWindow.deleteMany({ where });
    await prisma.marketingPermission.deleteMany({ where });
    // Le journal des réservations ne s'efface pas : les maisons qui en ont un gardent leur fiche.
    const journal = await prisma.reservation.findMany({
      where: { ...where, auditLog: { some: {} } },
      select: { restaurantId: true },
    });
    const kept = new Set(journal.map((row) => row.restaurantId));
    const removable = created.filter((id) => !kept.has(id));
    const rest = { restaurantId: { in: removable } };
    await prisma.reservation.deleteMany({ where: rest });
    await prisma.customer.deleteMany({ where: rest });
    await prisma.restaurantExposureSettings.deleteMany({ where: rest });
    await prisma.restaurant.deleteMany({ where: { id: { in: removable } } });
    await prisma.$disconnect();
  });

  async function visit(restaurantId: string, customerId: string, at: Date) {
    await prisma.reservation.create({
      data: {
        restaurantId,
        customerId,
        startsAt: at,
        reservedAt: at,
        customerName: 'Client',
        partySize: 2,
        state: 'HONORED',
      },
    });
    await prisma.customerMetricSnapshot.upsert({
      where: { customerId },
      create: { restaurantId, customerId, lastHonoredAt: at, calculatedAt: at },
      update: { lastHonoredAt: at },
    });
  }

  /** Une maison, son client VIP absent depuis cent jours, et l'automatisation « clients dormants ». */
  async function maison(email = `client-${randomUUID()}@example.test`) {
    const restaurantId = 'relance-it-' + randomUUID();
    created.push(restaurantId);
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Restaurant test',
        openingHours: {},
        managerEmail: `${restaurantId}@example.test`,
        managerPhone: '+33600000000',
        phoneNumber: restaurantId,
        siteStatus: 'ACTIVE',
        publishedAt: NOW,
        agenticOptIn: true,
        exposureSettings: { create: { connectPublished: true } },
      },
    });
    const { id: customerId } = await prisma.customer.create({
      data: {
        restaurantId,
        phone: `+336${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
        name: 'Camille',
        emailNormalized: email,
        isVip: true,
      },
    });
    await prisma.marketingPermission.create({
      data: {
        restaurantId,
        customerId,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
      },
    });
    await visit(restaurantId, customerId, later(-100));
    const automation = await prisma.marketingAutomation.create({
      data: {
        restaurantId,
        type: 'DORMANT',
        channel: 'EMAIL',
        enabled: true,
        config: {
          bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
          subject: 'Revenez',
          inactiveDays: 90,
        },
      },
    });
    return { restaurantId, customerId, automation };
  }
  type House = Awaited<ReturnType<typeof maison>>;

  /** La passe automatique : vrai si elle prépare une relance. */
  const auto = async (automation: MarketingAutomation, at: Date) =>
    (await evaluateMarketingAutomation({ automation, now: at })).campaignId;

  const manualVip = async (house: House, at: Date) => {
    const list = await prisma.reactivationCampaign.create({
      data: { restaurantId: house.restaurantId, customerIds: [house.customerId] },
    });
    const migrated = await migrateLegacyReactivationCampaign({
      restaurantId: house.restaurantId,
      reactivationCampaignId: list.id,
      now: at,
    });
    return migrated.audienceCount ? migrated.marketingCampaignId : null;
  };

  /** Une campagne « faire revenir » validée, comme après le choix des destinataires. */
  async function manualReturn(house: House, snapshot = { selectionGoal: 'return' }) {
    const campaign = await prisma.marketingCampaign.create({
      data: {
        restaurantId: house.restaurantId,
        name: 'Faire revenir',
        objective: 'Faire revenir',
        channel: 'EMAIL',
        status: 'READY',
        subject: 'Revenez',
        bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
        audienceCount: 1,
        createdByHash: 'integration',
        audienceMembers: {
          create: {
            customerId: house.customerId,
            audienceVersion: 1,
            inclusionReason: 'SELECTION',
            snapshot,
            capturedAt: NOW,
          },
        },
      },
    });
    await ensureCampaignMessages(campaign.id, 'EMAIL', prisma);
    return campaign.id;
  }

  /** Fait partir la campagne chez un fournisseur simulé ; rend le nombre de messages partis. */
  async function send(campaignId: string | null, at: Date, sendEmail = accepted()) {
    const campaign = await prisma.marketingCampaign.findUniqueOrThrow({
      where: { id: campaignId! },
    });
    await processMarketingCampaignJob(
      {
        data: { campaignId: campaign.id, restaurantId: campaign.restaurantId },
      } as Job<MarketingCampaignJobData>,
      {
        db: prisma,
        sendEmail,
        sendSms: vi.fn(),
        sendWhatsApp: vi.fn(),
        createUnsubscribeToken: vi.fn().mockReturnValue('jeton'),
        sendsEnabled: true,
        marketingEmailFrom: 'maison@example.test',
        now: () => at,
      } as unknown as MarketingCampaignWorkerDependencies,
    );
    return sendEmail.mock.calls.length;
  }
  const accepted = () =>
    vi.fn().mockImplementation(async () => ({
      outcome: 'success',
      provider: 'resend',
      channel: 'email',
      providerMessageId: randomUUID(),
    }));

  const returnSelection = (house: House, at: Date) =>
    previewRecipientSelection({
      restaurantId: house.restaurantId,
      channel: 'EMAIL',
      goal: 'return',
      now: at,
    });
  const relaunched = async (house: House, at: Date) =>
    (await returnSelection(house, at)).excluded.find((item) => item.key === 'ALREADY_RELAUNCHED')
      ?.count ?? 0;
  const vipList = (house: House, at: Date) =>
    selectVipReactivation({ restaurantId: house.restaurantId, now: at });

  it('relance VIP manuelle, puis automatisation : rien, même bien après sept jours', async () => {
    const house = await maison();
    expect(await send(await manualVip(house, NOW), NOW)).toBe(1);
    expect(await auto(house.automation, later(8))).toBeNull();
    expect(await auto(house.automation, later(60))).toBeNull();
  });

  it('campagne « faire revenir », puis automatisation : rien', async () => {
    const house = await maison();
    expect(await send(await manualReturn(house), NOW)).toBe(1);
    expect(await auto(house.automation, later(8))).toBeNull();
  });

  it('automatisation, puis relance manuelle : écartée des listes et retenue au départ', async () => {
    const house = await maison();
    expect(await send(await auto(house.automation, NOW), NOW)).toBe(1);
    expect(await vipList(house, later(8))).toMatchObject({ alreadyContacted: 1, customers: [] });
    expect(await relaunched(house, later(8))).toBe(1);
    expect(await manualVip(house, later(8))).toBeNull();
    // Une campagne préparée malgré tout, par exemple sur le groupe « sans visite depuis 90 jours ».
    const forced = await manualReturn(house);
    expect(await send(forced, later(8))).toBe(0);
    expect(
      await prisma.campaignMessage.findFirstOrThrow({ where: { campaignId: forced } }),
    ).toMatchObject({ status: 'CANCELLED', errorCode: 'ALREADY_RELAUNCHED' });
  });

  it('changer le seuil d’inactivité ne relance pas une seconde fois', async () => {
    const house = await maison();
    await send(await auto(house.automation, NOW), NOW);
    const automation = await prisma.marketingAutomation.update({
      where: { id: house.automation.id },
      data: {
        config: {
          bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
          subject: 'Revenez',
          inactiveDays: 60,
        },
      },
    });
    expect(await auto(automation, later(8))).toBeNull();
  });

  it('une relance programmée ou en pause compte ; annulée, elle ne compte plus', async () => {
    const house = await maison();
    const campaignId = await manualReturn(house);
    for (const status of ['SCHEDULED', 'PAUSED'] as const) {
      await prisma.marketingCampaign.update({ where: { id: campaignId }, data: { status } });
      expect(await auto(house.automation, later(8))).toBeNull();
      expect((await vipList(house, later(8))).customers).toEqual([]);
    }
    await prisma.marketingCampaign.update({
      where: { id: campaignId },
      data: { status: 'CANCELLED' },
    });
    expect(await auto(house.automation, later(8))).not.toBeNull();
  });

  it('un échec certain n’est pas un contact ; un résultat inconnu en est un', async () => {
    const refused = await maison();
    const unknown = await maison();
    const fail = (message: string) => vi.fn().mockRejectedValue(new Error(message));
    await send(await manualReturn(refused), NOW, fail('RESEND_API_ERROR: 422 invalid address'));
    await send(await manualReturn(unknown), NOW, fail('socket hang up'));
    expect(await auto(refused.automation, later(8))).not.toBeNull();
    expect(await auto(unknown.automation, later(8))).toBeNull();
    // Le restaurateur le voit sur la campagne : « à vérifier », pas un simple échec.
    const [seen] = await listMarketingCampaigns({ restaurantId: unknown.restaurantId });
    expect(seen).toMatchObject({ sendOutcome: { accepted: 0, toVerify: 1, notSent: 0 } });
  });

  it('deux fiches à la même adresse : une relance pour les deux, sur les quatre chemins', async () => {
    const house = await maison();
    const card = await prisma.customer.findUniqueOrThrow({ where: { id: house.customerId } });
    const twin = await prisma.customer.create({
      data: {
        restaurantId: house.restaurantId,
        phone: `+336${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
        emailNormalized: card.emailNormalized,
        isVip: true,
      },
    });
    await prisma.marketingPermission.create({
      data: {
        restaurantId: house.restaurantId,
        customerId: twin.id,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
      },
    });
    await send(await manualReturn(house), NOW);
    await visit(house.restaurantId, twin.id, later(-150));
    expect((await vipList(house, later(8))).customers).toEqual([]);
    expect(await auto(house.automation, later(8))).toBeNull();
    // Une présence prouvée sur l'autre fiche rouvre la relance pour l'adresse.
    await visit(house.restaurantId, twin.id, later(8));
    expect(await auto(house.automation, later(99))).not.toBeNull();
  });

  it.each([
    ['BOUNCED', false],
    ['FAILED', false],
    ['DELIVERED', true],
    ['COMPLAINED', true],
  ] as const)('message accepté puis %s : contact réalisé = %s', async (status, contact) => {
    const house = await maison();
    const campaignId = await manualReturn(house);
    await send(campaignId, NOW);
    await prisma.campaignMessage.updateMany({ where: { campaignId }, data: { status } });
    expect((await auto(house.automation, later(8))) === null).toBe(contact);
  });

  it('une réservation à venir suspend la relance, sans la consommer', async () => {
    const house = await maison();
    const campaignId = await manualReturn(house);
    const booking = await prisma.reservation.create({
      data: {
        restaurantId: house.restaurantId,
        customerId: house.customerId,
        startsAt: later(5),
        reservedAt: later(5),
        customerName: 'Client',
        partySize: 2,
        state: 'CONFIRMED',
      },
    });
    expect(await send(campaignId, NOW)).toBe(0);
    await prisma.reservation.update({
      where: { id: booking.id },
      data: { state: 'CANCELLED', status: 'CANCELLED' },
    });
    expect(await auto(house.automation, later(8))).not.toBeNull();
  });

  it('une nouvelle visite puis une nouvelle absence rouvrent la relance', async () => {
    const house = await maison();
    await send(await auto(house.automation, NOW), NOW);
    await visit(house.restaurantId, house.customerId, later(8));
    expect(await auto(house.automation, later(20))).toBeNull();
    expect(await relaunched(house, later(99))).toBe(0);
    expect((await vipList(house, later(99))).customers).toEqual([{ id: house.customerId }]);
    expect(await auto(house.automation, later(99))).not.toBeNull();
  });

  it('deux relances validées au même instant : une seule part', async () => {
    const house = await maison();
    const automatic = await auto(house.automation, NOW);
    // La validation manuelle arrivée en même temps n'a pas pu voir l'automatique.
    const manual = await manualReturn(house);
    const sendEmail = accepted();
    await Promise.all([send(automatic, NOW, sendEmail), send(manual, NOW, sendEmail)]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('la relance d’un établissement ne bloque pas un autre', async () => {
    const email = `commun-${randomUUID()}@example.test`;
    const first = await maison(email);
    const second = await maison(email);
    await send(await auto(first.automation, NOW), NOW);
    expect(await relaunched(second, later(8))).toBe(0);
    expect(await auto(second.automation, later(8))).not.toBeNull();
  });

  /** Une réservation du client, avec au besoin la réponse de l'équipe à la clôture. */
  async function reservation(
    house: House,
    at: Date,
    { state = 'CONFIRMED', status = 'CONFIRMED', answer = '', source = 'phone' } = {},
  ) {
    const row = await prisma.reservation.create({
      data: {
        restaurantId: house.restaurantId,
        customerId: house.customerId,
        startsAt: at,
        reservedAt: at,
        customerName: 'Client',
        partySize: 2,
        state: state as 'CONFIRMED',
        status: status as 'CONFIRMED',
        source,
      },
    });
    if (answer) {
      await prisma.reservationAuditLog.create({
        data: {
          reservationId: row.id,
          actor: 'integration',
          event: ATTENDANCE_EVENT,
          metadata: { answer, startsAt: at.toISOString() },
        },
      });
    }
    return row;
  }

  /** La fiche métrique suit l'historique, estimations comprises : elle n'ouvre aucune absence. */
  const lastSeen = (house: House, at: Date) =>
    prisma.customerMetricSnapshot.update({
      where: { customerId: house.customerId },
      data: { lastHonoredAt: at },
    });

  const inHistory = async (house: House, options: Parameters<typeof reservation>[2]) => {
    await reservation(house, later(8), options);
    await lastSeen(house, later(8));
    return later(99);
  };

  /** Après une première relance : ce qui se passe ensuite, et la date où l'on réexamine le client. */
  const cases: Array<[string, boolean, (house: House) => Promise<Date>]> = [
    ['réservation passée sans présence renseignée', false, (house) => inHistory(house, {})],
    ['réponse « Je ne sais pas »', false, (house) => inHistory(house, { answer: 'unknown' })],
    [
      'absence',
      false,
      async (house) => {
        await reservation(house, later(8), { state: 'NO_SHOW', status: 'NO_SHOW' });
        return later(50);
      },
    ],
    [
      'annulation',
      false,
      async (house) => {
        await reservation(house, later(8), { state: 'CANCELLED', status: 'CANCELLED' });
        return later(50);
      },
    ],
    [
      'déplacement après une présence attestée',
      false,
      async (house) => {
        const row = await reservation(house, later(8), { answer: 'came' });
        await prisma.reservation.update({
          where: { id: row.id },
          data: { startsAt: later(9), reservedAt: later(9) },
        });
        await lastSeen(house, later(9));
        return later(100);
      },
    ],
    ['installation', true, (house) => inHistory(house, { state: 'SEATED' })],
    ['réservation honorée', true, (house) => inHistory(house, { state: 'HONORED' })],
    ['présence attestée à la clôture', true, (house) => inHistory(house, { answer: 'came' })],
    [
      'présence rattachée à un sans-réservation',
      true,
      (house) => inHistory(house, { answer: 'counted_walk_in' }),
    ],
    [
      'sans-réservation installé au nom du client',
      true,
      (house) => inHistory(house, { state: 'HONORED', source: 'walk_in' }),
    ],
    [
      'réservation future puis annulée',
      false,
      async (house) => {
        const row = await reservation(house, later(60));
        await prisma.reservation.update({
          where: { id: row.id },
          data: { state: 'CANCELLED', status: 'CANCELLED' },
        });
        return later(50);
      },
    ],
    [
      'changement de seuil après une visite non renseignée',
      false,
      async (house) => {
        house.automation = await prisma.marketingAutomation.update({
          where: { id: house.automation.id },
          data: {
            config: {
              bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
              subject: 'Revenez',
              inactiveDays: 60,
            },
          },
        });
        return inHistory(house, {});
      },
    ],
  ];

  it.each(cases)(
    'après une relance, %s : nouvelle relance permise = %s',
    async (_name, reopens, arrange) => {
      const house = await maison();
      expect(await send(await auto(house.automation, NOW), NOW)).toBe(1);
      const at = await arrange(house);

      // Sélection, liste VIP, automatisation puis départ disent la même chose.
      expect(await relaunched(house, at)).toBe(reopens ? 0 : 1);
      const vip = await vipList(house, at);
      expect(vip.customers.length).toBe(reopens ? 1 : 0);
      const automatic = await auto(house.automation, at);
      expect(automatic !== null).toBe(reopens);
      expect(await send(automatic ?? (await manualReturn(house)), at)).toBe(reopens ? 1 : 0);
    },
  );

  it('les autres messages ne comptent pas comme une relance', async () => {
    const house = await maison();
    const announcement = await manualReturn(house, { selectionGoal: 'service' });
    expect(await send(announcement, NOW)).toBe(1);
    expect(await auto(house.automation, later(8))).not.toBeNull();
  });
});
