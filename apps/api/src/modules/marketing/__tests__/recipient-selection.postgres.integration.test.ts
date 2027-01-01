import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRecipientSelectionDraft,
  listRecipientPeople,
  previewRecipientSelection,
  readRecipientSelectionDraft,
  updateRecipientSelectionDraft,
  type SelectionInput,
} from '../recipient-selection.service';
import { checkRecipientEligibility } from '../recipient-eligibility';
import { prepareMarketingCampaign } from '../marketing-campaign.service';
import { registerMarketingOptOut } from '../marketing-opt-out.service';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Ni file, ni fournisseur.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Recipient selection integration tests require a local database');
}

const DAY = 86_400_000;
const now = new Date('2030-03-11T09:00:00Z'); // lundi 11 mars 2030, 10 h à Paris
const jeudi = { date: '2030-03-14', service: 'soir' as const };
const jeudiSoir = new Date('2030-03-14T19:00:00Z');
const HOURS = Object.fromEntries(
  ['tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [
    day,
    {
      services: [
        { open: '12:00', close: '14:30' },
        { open: '19:00', close: '22:30' },
      ],
    },
  ]),
);

describe.skipIf(!run)('Sélection des destinataires sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  let restaurantId: string;
  let serial = 0;

  async function restaurant(over: { published?: boolean; tables?: number } = {}) {
    const id = 'selection-it-' + randomUUID();
    created.push(id);
    await prisma.restaurant.create({
      data: {
        id,
        slug: id,
        name: 'Maison fictive',
        openingHours: HOURS,
        managerEmail: id + '@example.test',
        managerPhone: '+33639980000',
        phoneNumber: id,
        agenticOptIn: true,
        publishedAt: over.published === false ? null : new Date('2030-01-01'),
        exposureSettings: { create: { connectPublished: true } },
        floorPlans: {
          create: {
            isDefault: true,
            isActive: true,
            tables: {
              create: Array.from({ length: over.tables ?? 5 }, (_, i) => ({
                name: `T${i}`,
                capacity: 4,
                minCapacity: 1,
              })),
            },
          },
        },
      },
    });
    return id;
  }

  /** Client qui accepte les e-mails, avec ses visites passées. */
  async function client(
    over: {
      in?: string;
      email?: string | null;
      visits?: Date[];
      status?: 'OPTED_IN' | 'OPTED_OUT' | null;
      consentedAt?: Date;
    } = {},
  ) {
    const owner = over.in ?? restaurantId;
    const phone = `+3363998${String(serial++).padStart(4, '0')}`;
    const { id } = await prisma.customer.create({
      data: {
        restaurantId: owner,
        phone,
        name: `Client ${serial}`,
        emailNormalized: over.email === undefined ? `c${serial}@example.test` : over.email,
      },
    });
    if (over.status !== null) {
      await prisma.marketingPermission.create({
        data: {
          restaurantId: owner,
          customerId: id,
          channel: 'EMAIL',
          status: over.status ?? 'OPTED_IN',
          source: 'INTEGRATION_TEST',
          consentedAt: over.consentedAt ?? new Date('2028-01-01'),
        },
      });
    }
    for (const at of over.visits ?? []) await booking(id, at, { state: 'HONORED' }, owner);
    return { id, phone, email: `c${serial}@example.test` };
  }

  const booking = (
    customerId: string | null,
    reservedAt: Date,
    over: Partial<Prisma.ReservationUncheckedCreateInput> = {},
    owner = restaurantId,
  ) =>
    prisma.reservation.create({
      data: {
        restaurantId: owner,
        customerId,
        reservedAt,
        startsAt: reservedAt,
        endsAt: new Date(reservedAt.getTime() + 2 * 3_600_000),
        partySize: 2,
        customerName: 'Fictif',
        createdAt: new Date(reservedAt.getTime() - 5 * DAY),
        ...over,
      },
    });

  async function invited(
    customerId: string,
    over: Partial<Prisma.MarketingCampaignUncheckedCreateInput>,
    message?: Partial<Prisma.CampaignMessageUncheckedCreateInput>,
    owner = restaurantId,
  ) {
    const campaign = await prisma.marketingCampaign.create({
      data: {
        restaurantId: owner,
        name: 'Passée',
        objective: 'Test',
        channel: 'EMAIL',
        bodyTemplate: 'x',
        createdByHash: 'x',
        ...over,
        audienceMembers: {
          create: {
            customerId,
            audienceVersion: 1,
            inclusionReason: 'CHANNEL_OPT_IN',
            capturedAt: now,
          },
        },
      },
      include: { audienceMembers: true },
    });
    if (message) {
      await prisma.campaignMessage.create({
        data: {
          campaignId: campaign.id,
          audienceMemberId: campaign.audienceMembers[0]!.id,
          customerId,
          channel: 'EMAIL',
          idempotencyKey: randomUUID(),
          ...message,
        },
      });
    }
    return campaign.id;
  }

  const preview = (over: Partial<SelectionInput> = {}) =>
    previewRecipientSelection({
      restaurantId,
      goal: 'occasion',
      channel: 'EMAIL',
      now,
      ...over,
    });
  const allIds = (selection: Awaited<ReturnType<typeof preview>>) =>
    selection.groups.flatMap((group) => group.ids);
  /** Brouillon pour les clients donnés, tels que le gérant les aurait vus. */
  const draftFor = (recipients: string[], over: Partial<SelectionInput> = {}) =>
    createRecipientSelectionDraft({
      restaurantId,
      goal: 'occasion',
      channel: 'EMAIL',
      now,
      ...over,
      recipients,
      name: 'Carte',
      objective: 'Annoncer',
      subject: 'Carte',
      bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
    });
  const membersOf = async (campaignId: string) =>
    (await prisma.campaignAudienceMember.findMany({ where: { campaignId } })).map(
      (member) => member.customerId,
    );
  const excluded = (selection: Awaited<ReturnType<typeof preview>>) =>
    Object.fromEntries(selection.excluded.map(({ key, count }) => [key, count]));
  const thursdays = [1, 2, 3].map((k) => new Date(jeudiSoir.getTime() - k * 7 * DAY));

  beforeAll(() => {
    process.env.MARKETING_OPTOUT_HASH_SECRET = 'o'.repeat(40);
  });
  beforeEach(async () => {
    restaurantId = await restaurant();
  });
  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.marketingOptOut.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.floorPlan.deleteMany({ where });
    await prisma.restaurantExposureSettings.deleteMany({ where });
    await prisma.customerSegment.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('annonce dès la relecture qu’une adresse de réponse sera réclamée', async () => {
    await client();
    expect((await preview()).replyAddressNeeded).toBe(false); // adresses fictives seulement

    await client({ email: 'jeanne@maison-essai.fr' });
    expect((await preview()).replyAddressNeeded).toBe(true);

    await prisma.restaurantReplyAddress.create({
      data: { restaurantId, verifiedEmail: 'contact@maison-essai.fr' },
    });
    expect((await preview()).replyAddressNeeded).toBe(false);
  });

  it('écarte désinscrits, opposés, sans accord et adresses invalides, même s’ils sont habitués', async () => {
    const ok = await client({ visits: thursdays });
    await client({ visits: thursdays, status: 'OPTED_OUT' });
    await client({ visits: thursdays, status: null });
    await client({ visits: thursdays, email: null });
    const bounced = await client({ visits: thursdays });
    await prisma.marketingSuppression.create({
      data: {
        restaurantId,
        customerId: bounced.id,
        channel: 'EMAIL',
        reason: 'BOUNCED',
        source: 'T',
      },
    });
    const opposed = await client({ visits: thursdays });
    await registerMarketingOptOut({
      restaurantId,
      channel: 'EMAIL',
      address: opposed.email,
      reason: 'UNSUBSCRIBE',
      source: 'T',
      occurredAt: now,
    });
    const selection = await preview({ goal: 'service', target: jeudi });
    expect(allIds(selection)).toEqual([ok.id]);
    expect(excluded(selection)).toEqual({ OPPOSED: 3, NO_CONSENT: 1, NO_CONTACT: 1 });
  });

  it('écarte qui a déjà réservé, même sous une autre fiche ou sans fiche rattachée', async () => {
    const free = await client({ visits: thursdays });
    const direct = await client({ visits: thursdays });
    await booking(direct.id, jeudiSoir);
    const byPhone = await client({ visits: thursdays });
    await booking(null, jeudiSoir, { customerPhone: byPhone.phone.replace('+33', '0') });
    const byEmail = await client({ visits: thursdays });
    await booking(null, jeudiSoir, { customerEmail: byEmail.email.toUpperCase() });
    const nearby = await client({ visits: thursdays });
    await booking(nearby.id, new Date(jeudiSoir.getTime() + 2 * DAY));
    const cancelled = await client({ visits: thursdays });
    await booking(cancelled.id, jeudiSoir, { state: 'CANCELLED', status: 'CANCELLED' });

    const selection = await preview({ goal: 'service', target: jeudi });
    expect(allIds(selection).sort()).toEqual([free.id, cancelled.id].sort());
    expect(excluded(selection)).toEqual({ ALREADY_BOOKED: 3, BOOKED_NEARBY: 1 });
  });

  it('protège pendant 7 jours : envoyé, programmé, en route ou peut-être reçu', async () => {
    const free = await client();
    const long = await client();
    await invited(
      long.id,
      { status: 'SENT' },
      { status: 'ACCEPTED', sentAt: new Date(now.getTime() - 8 * DAY) },
    );
    const sent = await client();
    await invited(
      sent.id,
      { status: 'SENT', channel: 'SMS' },
      { status: 'DELIVERED', sentAt: new Date(now.getTime() - 6 * DAY) },
    );
    const planned = await client();
    await invited(planned.id, {
      status: 'SCHEDULED',
      scheduledAt: new Date(now.getTime() + 3 * DAY),
    });
    const sending = await client();
    await invited(sending.id, { status: 'SENDING' });
    const maybe = await client();
    await invited(
      maybe.id,
      { status: 'FAILED' },
      { status: 'FAILED', errorCode: 'STALE_CLAIM_MANUAL_REVIEW', updatedAt: now },
    );
    const draft = await client();
    await invited(draft.id, { status: 'DRAFT' });

    const selection = await preview();
    expect(allIds(selection).sort()).toEqual([free.id, long.id, draft.id].sort());
    expect(excluded(selection)).toEqual({ SOLICITED: 4 });
  });

  it('conseille d’attendre quand tout le monde vient d’être invité', async () => {
    const one = await client({ visits: thursdays });
    await invited(
      one.id,
      { status: 'SENT' },
      { status: 'ACCEPTED', sentAt: new Date(now.getTime() - 2 * DAY) },
    );
    const { advice, count } = await preview();
    expect(count).toBe(0);
    expect(advice).toMatchObject({ send: false, code: 'ALL_SOLICITED' });
    expect(advice.message).toContain('samedi 16 mars');
  });

  it('garde une seule fiche par adresse et partage ses réservations', async () => {
    const main = await client({ visits: thursdays, email: 'double@example.test' });
    await client({ email: 'double@example.test' });
    const first = await preview({ goal: 'service', target: jeudi });
    expect(allIds(first)).toEqual([main.id]);
    expect(excluded(first)).toEqual({ DUPLICATE: 1 });

    const other = await client({ email: 'double@example.test' });
    await booking(other.id, jeudiSoir);
    expect(allIds(await preview({ goal: 'service', target: jeudi }))).toEqual([]);
  });

  it('ne mélange jamais deux établissements', async () => {
    const mine = await client({ email: 'commun@example.test' });
    const otherId = await restaurant();
    const theirs = await client({
      in: otherId,
      email: 'commun@example.test',
      visits: thursdays,
    });
    await booking(theirs.id, jeudiSoir, {}, otherId);
    await invited(theirs.id, { status: 'SENT' }, { status: 'ACCEPTED', sentAt: now }, otherId);

    const selection = await preview({ goal: 'service', target: jeudi });
    expect(allIds(selection)).toEqual([mine.id]);
    expect(selection.knowledge).toBe('AUCUNE');
    expect(selection.excluded).toEqual([]);

    const { campaign } = await draftFor([mine.id, theirs.id], { goal: 'service', target: jeudi });
    const members = await prisma.campaignAudienceMember.findMany({
      where: { campaignId: campaign.id },
    });
    expect(members.map((member) => member.customerId)).toEqual([mine.id]);
    expect(members[0]!.snapshot).toMatchObject({
      group: 'SANS_HISTORIQUE',
      fact: 'Accepte vos messages, aucune réservation connue',
    });
    expect(campaign).toMatchObject({ status: 'DRAFT', audienceCount: 1 });
  });

  it('refuse un envoi impossible à réserver, et le brouillon qui irait avec', async () => {
    await client({ visits: thursdays });
    const service = (over: Partial<SelectionInput>) =>
      preview({ goal: 'service', target: jeudi, ...over }).then((s) => s.advice.code);
    expect(await service({})).toBe('OK');
    // Lundi : fermé. Dimanche dernier : passé. Départ à 22 h le jour même : trop tard.
    expect(await service({ target: { date: '2030-03-18', service: 'soir' } })).toBe(
      'SERVICE_CLOSED',
    );
    expect(await service({ target: { date: '2030-03-09', service: 'soir' } })).toBe(
      'SERVICE_ENDED',
    );
    expect(await service({ sendAt: new Date('2030-03-14T22:55:00Z') })).toBe('BOOKING_CLOSED');

    const offline = await restaurant({ published: false });
    expect(await service({ restaurantId: offline })).toBe('PAGE_OFFLINE');
    expect(await service({ restaurantId: await restaurant({ tables: 0 }) })).toBe('NO_FLOOR_PLAN');
    await expect(draftFor(['x'], { restaurantId: offline })).rejects.toMatchObject({
      advice: { code: 'PAGE_OFFLINE' },
    });
  });

  it('un service complet n’appelle personne', async () => {
    await client({ visits: thursdays });
    const tables = await prisma.table.findMany({ where: { floorPlan: { restaurantId } } });
    for (const table of tables) {
      await booking(null, jeudiSoir, {
        tableId: table.id,
        partySize: 4,
        startsAt: new Date('2030-03-14T17:00:00Z'),
        reservedAt: new Date('2030-03-14T18:00:00Z'),
        endsAt: new Date('2030-03-14T23:00:00Z'),
      });
    }
    const { advice } = await preview({ goal: 'service', target: jeudi });
    expect(advice).toMatchObject({ send: false, code: 'SERVICE_FULL' });
  });

  it('sans registre des désinscriptions, recommande de ne rien envoyer', async () => {
    await client();
    const secret = process.env.MARKETING_OPTOUT_HASH_SECRET;
    delete process.env.MARKETING_OPTOUT_HASH_SECRET;
    try {
      expect((await preview()).advice.code).toBe('REGISTER_UNAVAILABLE');
    } finally {
      process.env.MARKETING_OPTOUT_HASH_SECRET = secret;
    }
  });

  it('n’ajoute jamais un client que le gérant n’a pas vu, et retire ceux qui ne le sont plus', async () => {
    const kept = await client({ visits: thursdays });
    const removed = await client({ visits: thursdays });
    const booksLater = await client({ visits: thursdays });
    const out = await client({ visits: thursdays, status: 'OPTED_OUT' });
    const seen = allIds(await preview({ goal: 'service', target: jeudi })).filter(
      (id) => id !== removed.id,
    );
    // Entre l'aperçu et l'enregistrement : un nouvel habitué, et une réservation.
    await client({ visits: thursdays });
    await booking(booksLater.id, jeudiSoir);
    const { campaign, dropped } = await draftFor([...seen, out.id], {
      goal: 'service',
      target: jeudi,
    });
    expect(await membersOf(campaign.id)).toEqual([kept.id]);
    expect(dropped).toBe(2);
  });

  it('applique la règle des 7 jours à un groupe choisi à la main', async () => {
    const free = await client();
    const solicited = await client();
    await invited(
      solicited.id,
      { status: 'SENT' },
      { status: 'ACCEPTED', sentAt: new Date(now.getTime() - DAY) },
    );
    const segment = await prisma.customerSegment.create({
      data: {
        restaurantId,
        name: 'Tous',
        createdByHash: 'x',
        definition: {
          version: 1,
          operator: 'AND',
          conditions: [{ field: 'isVip', op: 'EQ', value: false }],
        },
      },
    });
    const over = { goal: 'group' as const, segmentId: segment.id };
    const selection = await preview(over);
    expect(selection.groups).toMatchObject([{ key: 'GROUPE_CHOISI', ids: [free.id] }]);
    expect(excluded(selection)).toEqual({ SOLICITED: 1 });
    const { campaign } = await draftFor([free.id, solicited.id], over);
    expect(await membersOf(campaign.id)).toEqual([free.id]);
  });

  it('juge la journée à l’heure du restaurant, pas à celle de Paris', async () => {
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { timezone: 'Indian/Reunion' },
    });
    // 18 h à La Réunion (15 h à Paris) : un dîner, pas un déjeuner.
    const at = (day: string) => new Date(`${day}T14:00:00Z`);
    const diner = await client({ visits: [at('2030-03-07'), at('2030-02-28')] });
    const selection = await preview({ goal: 'service', target: jeudi });
    expect(selection.timeZone).toBe('Indian/Reunion');
    expect(selection.groups).toMatchObject([{ key: 'CRENEAU', ids: [diner.id] }]);
    // Une réservation le jeudi à 0 h 30 sur place est la veille à Paris.
    await booking(diner.id, new Date('2030-03-13T20:30:00Z'));
    expect(excluded(await preview({ goal: 'service', target: jeudi }))).toEqual({
      ALREADY_BOOKED: 1,
    });
  });

  it('retrouve un client au-delà du centième, page par page ou par son nom', async () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({
      id: `${restaurantId}-${i}`,
      restaurantId,
      phone: `+3363997${String(i).padStart(4, '0')}`,
      name: i === 125 ? 'Zoé Lefèvre' : `Client ${i}`,
      emailNormalized: `many${i}-${restaurantId}@example.test`,
    }));
    await prisma.customer.createMany({ data: rows });
    await prisma.marketingPermission.createMany({
      data: rows.map((row) => ({
        restaurantId,
        customerId: row.id,
        channel: 'EMAIL' as const,
        status: 'OPTED_IN' as const,
        source: 'T',
        consentedAt: new Date('2028-01-01'),
      })),
    });
    const page = (over: { offset?: number; search?: string }) =>
      listRecipientPeople({
        restaurantId,
        goal: 'occasion',
        channel: 'EMAIL',
        now,
        offset: 0,
        limit: 50,
        ...over,
      });
    const last = await page({ offset: 100 });
    expect([last.total, last.people.length]).toEqual([130, 30]);
    const found = await page({ search: 'lefevre' });
    expect(found.people).toMatchObject([{ id: `${restaurantId}-125`, name: 'Zoé Lefèvre' }]);
  });

  it('au moment d’envoyer, seul ce qui est parti compte, et la campagne ne se bloque pas', async () => {
    const one = await client();
    const two = await client();
    await invited(one.id, { status: 'SCHEDULED', scheduledAt: new Date(now.getTime() + DAY) });
    await invited(two.id, { status: 'SENT' }, { status: 'ACCEPTED', sentAt: now });
    const own = await invited(one.id, { status: 'SENDING' }, { status: 'PENDING' });
    const check = (moment: 'DRAFT' | 'SEND', campaignId?: string) =>
      checkRecipientEligibility({
        restaurantId,
        channel: 'EMAIL',
        customerIds: [one.id, two.id],
        sendAt: now,
        now,
        moment,
        campaignId,
      });
    expect((await check('DRAFT')).eligible).toEqual([]);
    const sending = await check('SEND', own);
    expect(sending.eligible).toEqual([one.id]);
    expect(sending.refused.get(two.id)).toBe('SOLICITED');
  });

  it('cite un événement passé, sans compter une absence ni un événement annulé', async () => {
    const experience = await prisma.experience.create({
      data: {
        restaurantId,
        key: 'accords',
        name: 'Soirée accords',
        durationMinutes: 120,
        priceCents: 0,
        capacity: 10,
        createdByHash: 'x',
        sessions: {
          create: {
            restaurantId,
            startsAt: new Date(now.getTime() - 60 * DAY),
            endsAt: new Date(now.getTime() - 60 * DAY + 7_200_000),
          },
        },
      },
      include: { sessions: true },
    });
    const register = (customerId: string, over = {}) =>
      prisma.experienceReservation.create({
        data: {
          restaurantId,
          experienceId: experience.id,
          sessionId: experience.sessions[0]!.id,
          customerId,
          unitPriceCents: 0,
          totalPriceCents: 0,
          createdByHash: 'x',
          ...over,
        },
      });
    const came = await client();
    await register(came.id);
    const absent = await client();
    const missed = await booking(absent.id, new Date(now.getTime() - 60 * DAY), {
      state: 'NO_SHOW',
      status: 'NO_SHOW',
    });
    await register(absent.id, { reservationId: missed.id });
    const cancelled = await client();
    await register(cancelled.id, { status: 'CANCELLED' });

    const selection = await preview();
    const group = selection.groups.find(({ key }) => key === 'EVENEMENT');
    expect(group).toMatchObject({ ids: [came.id], interest: 'OBSERVE', recommended: true });
  });

  it('garde une annonce sans public, la complète, et refuse d’écraser un autre écran', async () => {
    const asked = { restaurantId, channel: 'EMAIL' as const, goal: 'occasion' as const, now };
    const content = {
      name: 'Annonce · Tarte',
      objective: 'Annoncer un plat',
      subject: 'Jeudi soir',
      bodyTemplate: 'Bonjour {{customer.firstName}} {{unsubscribeUrl}}',
    };
    const input = { ...asked, target: jeudi, ...content };
    const { campaign } = await createRecipientSelectionDraft({ ...input, recipients: [] });
    expect(campaign).toMatchObject({ status: 'DRAFT', audienceCount: 0 });

    const one = await client({ consentedAt: now });
    const resave = { ...input, id: campaign.id, recipients: [one.id], subject: 'Jeudi, la tarte' };
    const saved = await updateRecipientSelectionDraft({
      ...resave,
      expectedUpdatedAt: campaign.updatedAt,
    });
    expect(saved.campaign.audienceCount).toBe(1);
    await expect(readRecipientSelectionDraft(restaurantId, campaign.id)).resolves.toMatchObject({
      subject: 'Jeudi, la tarte',
      recipients: [one.id],
    });
    await expect(
      updateRecipientSelectionDraft({ ...resave, expectedUpdatedAt: campaign.updatedAt }),
    ).rejects.toMatchObject({ code: 'CAMPAIGN_CHANGED' });
    const other = await restaurant();
    await expect(readRecipientSelectionDraft(other, campaign.id)).resolves.toBeNull();
    await expect(
      updateRecipientSelectionDraft({
        ...resave,
        restaurantId: other,
        expectedUpdatedAt: saved.campaign.updatedAt,
      }),
    ).rejects.toMatchObject({ code: 'CAMPAIGN_NOT_FOUND' });
  });

  it('enregistre le texte d’une annonce dont l’envoi est devenu impossible sans effacer sa liste', async () => {
    const one = await client({ consentedAt: now });
    const input = {
      restaurantId,
      channel: 'EMAIL' as const,
      goal: 'occasion' as const,
      now,
      target: jeudi,
      name: 'Annonce · Tarte',
      objective: 'Annoncer un plat',
      subject: 'Jeudi soir',
      bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
    };
    const { campaign } = await createRecipientSelectionDraft({ ...input, recipients: [one.id] });
    await updateRecipientSelectionDraft({
      ...input,
      id: campaign.id,
      recipients: [],
      subject: 'Plus tard',
      target: { date: '2030-03-11', service: 'midi' },
      now: new Date('2030-03-12T09:00:00Z'),
      expectedUpdatedAt: campaign.updatedAt,
    });
    await expect(readRecipientSelectionDraft(restaurantId, campaign.id)).resolves.toMatchObject({
      subject: 'Plus tard',
      recipients: [one.id],
    });
  });

  it('ne prépare pas l’envoi d’une version qu’un autre appareil a remplacée', async () => {
    const one = await client({ consentedAt: now });
    const input = {
      restaurantId,
      channel: 'EMAIL' as const,
      goal: 'occasion' as const,
      now,
      target: jeudi,
      name: 'Annonce · Tarte',
      objective: 'Annoncer un plat',
      subject: 'Jeudi soir',
      bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
    };
    const { campaign } = await createRecipientSelectionDraft({ ...input, recipients: [one.id] });
    const theirs = await updateRecipientSelectionDraft({
      ...input,
      id: campaign.id,
      recipients: [one.id],
      subject: 'Depuis l’autre appareil',
      expectedUpdatedAt: campaign.updatedAt,
    });
    const ref = { restaurantId, campaignId: campaign.id };
    await expect(
      prepareMarketingCampaign({ ...ref, expectedUpdatedAt: campaign.updatedAt }),
    ).rejects.toThrow('CAMPAIGN_CHANGED');
    await expect(
      prepareMarketingCampaign({ ...ref, expectedUpdatedAt: theirs.campaign.updatedAt }),
    ).resolves.toMatchObject({ status: 'READY' });
  });

  it('rouvre une annonce préparée puis déprogrammée, jamais une annonce partie', async () => {
    const one = await client({ consentedAt: now });
    const input = {
      restaurantId,
      channel: 'EMAIL' as const,
      goal: 'occasion' as const,
      now,
      target: jeudi,
      name: 'Annonce · Tarte',
      objective: 'Annoncer un plat',
      subject: 'Jeudi soir',
      bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
    };
    const { campaign } = await createRecipientSelectionDraft({ ...input, recipients: [one.id] });
    const ref = { restaurantId, campaignId: campaign.id };
    const ready = await prepareMarketingCampaign(ref);
    const resave = {
      ...input,
      id: campaign.id,
      recipients: [one.id],
      subject: 'Jeudi, finalement',
    };
    const again = await updateRecipientSelectionDraft({
      ...resave,
      expectedUpdatedAt: ready.updatedAt,
    });
    expect(again.campaign.status).toBe('DRAFT');
    await expect(
      prisma.campaignMessage.count({ where: { campaignId: campaign.id } }),
    ).resolves.toBe(0);

    const prepared = await prepareMarketingCampaign(ref);
    await prisma.campaignMessage.updateMany({
      where: { campaignId: campaign.id },
      data: { status: 'ACCEPTED' },
    });
    await expect(
      updateRecipientSelectionDraft({ ...resave, expectedUpdatedAt: prepared.updatedAt }),
    ).rejects.toMatchObject({ code: 'CAMPAIGN_NOT_EDITABLE' });
  });
});
