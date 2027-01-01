import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';
import { env } from '../../../env';
import { getMarketingCampaignReport } from '../marketing-report.service';
import { loadMarketingContacts } from '../../marketing-arbiter/readers';
import { registerMarketingOptOut } from '../marketing-opt-out.service';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Aucune file, fournisseur simulé.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Marketing send eligibility integration tests require a local database');
}

const DAY = 86_400_000;
const NOW = new Date('2030-03-11T09:00:00Z'); // lundi 11 mars 2030, 10 h à Paris
const thursday = {
  targetServiceStart: new Date('2030-03-14T15:00:00Z'),
  targetServiceEnd: new Date('2030-03-14T23:00:00Z'),
};

describe.skipIf(!run)('Règles d’éligibilité au départ, sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  let restaurantId: string;
  let sent: string[];
  let onSend: (to: string) => Promise<unknown>;
  let serial = 0;

  const deps: MarketingCampaignWorkerDependencies = {
    db: prisma,
    sendEmail: (async ({ to }: { to: string }) => {
      sent.push(to);
      await onSend(to);
      return { outcome: 'success', provider: 'resend', channel: 'email', providerMessageId: to };
    }) as never,
    sendSms: vi.fn() as never,
    sendWhatsApp: vi.fn() as never,
    createUnsubscribeToken: async () => 'jeton',
    sendsEnabled: true,
    marketingEmailFrom: 'invitations@recette.localhost',
    now: () => new Date(),
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    // Le quota du jour est commun, et ses places restent prises après le nettoyage des campagnes.
    env.MARKETING_EMAIL_DAILY_BUDGET = 1_000_000;
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'o'.repeat(40));
    sent = [];
    onSend = async () => undefined;
    restaurantId = 'envoi-it-' + randomUUID();
    created.push(restaurantId);
    await prisma.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: 'Maison fictive',
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980000',
        phoneNumber: restaurantId,
      },
    });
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
    await prisma.$disconnect();
  });

  /** Clients qui acceptent les e-mails ; rendus dans l'ordre d'envoi. */
  async function clients(count: number) {
    const rows = [];
    for (let i = 0; i < count; i++) {
      const email = `e${serial}@recette.localhost`;
      const { id } = await prisma.customer.create({
        data: {
          restaurantId,
          phone: `+3363997${String(serial++).padStart(4, '0')}`,
          emailNormalized: email,
          name: 'Fictif',
        },
      });
      await prisma.marketingPermission.create({
        data: {
          restaurantId,
          customerId: id,
          channel: 'EMAIL',
          status: 'OPTED_IN',
          source: 'INTEGRATION_TEST',
          consentedAt: new Date('2028-01-01'),
        },
      });
      rows.push({ id, email });
    }
    return rows;
  }

  async function campaign(
    members: Array<{ id: string }>,
    over: Partial<Prisma.MarketingCampaignUncheckedCreateInput> = {},
    snapshot: Prisma.InputJsonObject = {},
  ) {
    const { id } = await prisma.marketingCampaign.create({
      data: {
        restaurantId,
        name: 'Invitation',
        objective: 'Test',
        channel: 'EMAIL',
        status: 'READY',
        subject: 'Invitation',
        bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
        createdByHash: 'x',
        audienceCount: members.length,
        ...over,
        audienceMembers: {
          create: members.map((member) => ({
            customerId: member.id,
            audienceVersion: 1,
            inclusionReason: 'CHANNEL_OPT_IN',
            capturedAt: NOW,
            snapshot,
          })),
        },
      },
    });
    return id;
  }

  const send = (campaignId: string) =>
    processMarketingCampaignJob(
      { id: campaignId, data: { campaignId, restaurantId } } as never,
      deps,
    );

  const book = (customerId: string, startsAt: Date) =>
    prisma.reservation.create({
      data: {
        restaurantId,
        customerId,
        customerName: 'Fictif',
        partySize: 2,
        reservedAt: startsAt,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
        createdAt: new Date(), // l'horloge simulée, pas celle de la base
      },
    });

  const outcomes = async (campaignId: string) => {
    const rows = await prisma.campaignMessage.findMany({ where: { campaignId } });
    return new Map(rows.map((row) => [row.customerId, row.errorCode ?? row.status]));
  };

  it('à l’envoi, seuls les messages partis, en départ ou peut-être reçus protègent', async () => {
    const [aucun, attente, parti, enDepart, incertain, refuse, garde] = await clients(7);
    const id = await campaign([aucun!, attente!, parti!, enDepart!, incertain!, refuse!, garde!], {
      status: 'SENDING',
    });
    const members = await prisma.campaignAudienceMember.findMany({ where: { campaignId: id } });
    const message = async (
      person: { id: string },
      data: { status: 'PENDING' | 'ACCEPTED' | 'SENDING' | 'FAILED'; errorCode?: string },
    ) =>
      prisma.campaignMessage.create({
        data: {
          campaignId: id,
          audienceMemberId: members.find((m) => m.customerId === person.id)!.id,
          customerId: person.id,
          channel: 'EMAIL',
          idempotencyKey: randomUUID(),
          updatedAt: new Date(), // l'horloge simulée, pas celle de la base
          ...(data.status === 'ACCEPTED' && { sentAt: new Date() }),
          ...data,
        },
      });
    await message(attente!, { status: 'PENDING' });
    await message(parti!, { status: 'ACCEPTED' });
    await message(enDepart!, { status: 'SENDING' });
    await message(incertain!, { status: 'FAILED', errorCode: 'TIMEOUT' });
    await message(refuse!, { status: 'FAILED', errorCode: 'PROVIDER_REFUSED' });
    await prisma.campaignAudienceMember.updateMany({
      where: { campaignId: id, customerId: garde!.id },
      data: { inclusionReason: 'HOLDOUT' },
    });

    const contacts = await loadMarketingContacts(restaurantId, new Date(Date.now() - DAY), {
      sentOnly: true,
    });

    expect(contacts.map((c) => [c.customerId, c.kind]).sort()).toEqual(
      [
        [parti!.id, 'ENVOYE'],
        [enDepart!.id, 'PROGRAMME'],
        [incertain!.id, 'PROGRAMME'],
      ].sort(),
    );
  });

  it('désinscription, retrait d’accord ou archivage après la préparation : écarté au départ', async () => {
    const [unsubscribed, withdrawn, archived, kept] = await clients(4);
    const id = await campaign([unsubscribed!, withdrawn!, archived!, kept!]);
    await registerMarketingOptOut({
      restaurantId,
      channel: 'EMAIL',
      address: unsubscribed!.email,
      reason: 'UNSUBSCRIBE',
      source: 'INTEGRATION_TEST',
    });
    await prisma.marketingPermission.updateMany({
      where: { restaurantId, customerId: withdrawn!.id },
      data: { status: 'OPTED_OUT' },
    });
    await prisma.customer.update({
      where: { id: archived!.id },
      data: { archivedAt: new Date() },
    });

    await send(id);

    expect(sent).toEqual([kept!.email]);
  });

  it('deux campagnes simultanées : une seule invitation par contact, rapport cohérent', async () => {
    const people = await clients(30); // plus d'un lot
    const [first, second] = [await campaign(people), await campaign(people)];
    onSend = () => new Promise((resolve) => setTimeout(resolve, 5));

    await Promise.all([send(first), send(second)]);

    expect([...sent].sort()).toEqual(people.map((p) => p.email).sort());
    const reports = await Promise.all(
      [first, second].map((campaignId) => getMarketingCampaignReport({ restaurantId, campaignId })),
    );
    for (const { audience, delivery } of reports) {
      expect(delivery.accepted + audience.excludedBeforeSend).toBe(30);
      expect(delivery.pending + delivery.failed).toBe(0);
    }
    expect(reports[0]!.delivery.accepted + reports[1]!.delivery.accepted).toBe(30);
    expect(
      reports.flatMap((r) => r.audience.excludedReasons.map((reason) => reason.label)),
    ).toContain('Déjà contactés récemment');
  });

  it('un choix « Garder » enregistré ne change rien au départ : un seul message par client', async () => {
    const [alice] = await clients(1);
    const first = await campaign([alice!]);
    const second = await campaign([alice!]);
    for (const [campaignId, subject] of [
      [first, second],
      [second, first],
    ] as const) {
      await prisma.marketingStudioDecision.create({
        data: { campaignId, kind: 'DATES', subject, circumstances: 'x', decidedByHash: 'x' },
      });
    }

    await send(first);
    await send(second);

    expect(sent).toEqual([alice!.email]);
  });

  it('un envoi interrompu, peut-être parti, protège le contact des autres campagnes', async () => {
    const [interrupted, free] = await clients(2);
    const crashed = await campaign([interrupted!], { status: 'SENDING' });
    const member = await prisma.campaignAudienceMember.findFirstOrThrow({
      where: { campaignId: crashed },
    });
    await prisma.campaignMessage.create({
      data: {
        campaignId: crashed,
        audienceMemberId: member.id,
        customerId: interrupted!.id,
        channel: 'EMAIL',
        status: 'SENDING',
        idempotencyKey: randomUUID(),
      },
    });
    const next = await campaign([interrupted!, free!]);

    await send(next);

    expect(sent).toEqual([free!.email]);
    expect((await outcomes(next)).get(interrupted!.id)).toBe('SOLICITED');
    // La reprise de la campagne interrompue ne rappelle pas non plus ce contact.
    await send(crashed);
    expect(sent).toEqual([free!.email]);
  });

  it('une réservation prise pendant l’envoi écarte la personne ; aucun destinataire ajouté', async () => {
    const [one, two, three] = await clients(3);
    const id = await campaign([one!, two!, three!], thursday);
    onSend = async (to) => {
      if (sent.length > 1) return;
      const next = [one!, two!, three!].find((person) => person.email !== to)!;
      await book(next.id, new Date('2030-03-14T19:00:00Z'));
      await clients(1); // un nouveau client consentant après validation
    };

    await send(id);

    expect(sent).toHaveLength(2);
    const result = await outcomes(id);
    expect(result.size).toBe(3);
    expect([...result.values()].sort()).toEqual(['ACCEPTED', 'ACCEPTED', 'ALREADY_BOOKED']);
  });

  it('reconnaît une réservation sans fiche, au téléphone saisi avec des espaces', async () => {
    const [known, other] = await clients(2);
    const { phone } = await prisma.customer.findUniqueOrThrow({ where: { id: known!.id } });
    await prisma.reservation.create({
      data: {
        restaurantId,
        customerName: 'Fictif',
        customerPhone: `0${phone.slice(3)}`.replace(/(\d\d)/g, '$1 ').trim(),
        partySize: 2,
        reservedAt: thursday.targetServiceStart,
        startsAt: thursday.targetServiceStart,
        endsAt: thursday.targetServiceEnd,
      },
    });
    const id = await campaign([known!, other!], thursday);
    await send(id);
    expect((await outcomes(id)).get(known!.id)).toBe('ALREADY_BOOKED');
    expect(sent).toEqual([other!.email]);
  });

  it.each([
    ['déplacée depuis un autre jour', 'fiche', {}],
    ['déplacée, sans fiche, au téléphone avec des points', 'telephone', {}],
    ['rétablie après une annulation', 'fiche', { state: 'CANCELLED', status: 'CANCELLED' }],
  ] as const)(
    'une réservation %s pendant l’envoi écarte la personne pas encore appelée',
    async (_cas, identity, initial) => {
      const people = await clients(3);
      const day =
        'state' in initial ? thursday.targetServiceStart : new Date(NOW.getTime() + 25 * DAY);
      const bookings = new Map<string, string>();
      for (const person of people) {
        const { phone } = await prisma.customer.findUniqueOrThrow({ where: { id: person.id } });
        const { id } = await prisma.reservation.create({
          data: {
            restaurantId,
            ...(identity === 'fiche'
              ? { customerId: person.id }
              : { customerPhone: `0${phone.slice(3)}`.replace(/(\d\d)(?=\d)/g, '$1.') }),
            customerName: 'Fictif',
            partySize: 2,
            reservedAt: day,
            startsAt: day,
            endsAt: new Date(day.getTime() + 2 * 3_600_000),
            createdAt: new Date(NOW.getTime() - 30 * DAY),
            ...initial,
          },
        });
        bookings.set(person.email, id);
      }
      let moved = '';
      onSend = async (to) => {
        if (sent.length > 1) return;
        moved = people.find((person) => person.email !== to)!.email;
        await prisma.reservation.update({
          where: { id: bookings.get(moved)! },
          data: {
            state: 'CONFIRMED',
            status: 'CONFIRMED',
            reservedAt: thursday.targetServiceStart,
            startsAt: thursday.targetServiceStart,
          },
        });
      };
      const id = await campaign(people, thursday);

      await send(id);

      expect(sent).toHaveLength(2);
      expect(sent).not.toContain(moved);
      expect((await outcomes(id)).get(people.find((p) => p.email === moved)!.id)).toBe(
        'ALREADY_BOOKED',
      );
    },
  );

  it('remplissage : attendu à quelques jours près, écarté ; relance : déjà attendu, écarté', async () => {
    const [near, later, free] = await clients(3);
    await book(near!.id, new Date(thursday.targetServiceStart.getTime() + 3 * DAY));
    await book(later!.id, new Date(thursday.targetServiceStart.getTime() + 20 * DAY));

    const fill = await campaign([near!, later!, free!], thursday);
    await send(fill);
    expect((await outcomes(fill)).get(near!.id)).toBe('BOOKED_NEARBY');
    expect(sent.sort()).toEqual([later!.email, free!.email].sort());

    vi.setSystemTime(new Date(NOW.getTime() + 8 * DAY)); // les sept jours sont passés
    await book(later!.id, new Date(NOW.getTime() + 30 * DAY));
    sent = [];
    const back = await campaign([later!, free!], {}, { selectionGoal: 'return' });
    await send(back);
    expect((await outcomes(back)).get(later!.id)).toBe('ALREADY_BOOKED');
    expect(sent).toEqual([free!.email]);
  });
});
