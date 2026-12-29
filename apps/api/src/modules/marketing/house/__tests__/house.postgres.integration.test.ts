import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { composeHouseMail, houseMail, readConnectDesign } from '@suppernote/shared';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  approveHouse,
  composeHouseDraft,
  forgetPreference,
  readHouse,
  rememberPreference,
} from '../house.service';
import {
  createRecipientSelectionDraft,
  readRecipientSelectionDraft,
  updateRecipientSelectionDraft,
} from '../../recipient-selection.service';
import { correctPrices } from '../../../marketing-studio/price-correction';

vi.unmock('@prisma/client');

// Base locale jetable uniquement. Ni file, ni fournisseur.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('House integration tests require a local database');
}

const DISH = 'Joue de porc au cidre';
const published = (price: string, accent = '#7a1f2b') => ({
  title: 'Maison fictive',
  signature: 'Cuisine de marché',
  story: '',
  font: 'Classique',
  theme: 'Maison',
  accent,
  paper: '#f8f1e4',
  hidden: [],
  menu: [{ name: 'Plats', image: '', dishes: [{ name: DISH, price, description: 'Au cidre.' }] }],
});

describe.skipIf(!run)('Identité d’une maison sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];

  async function restaurant() {
    const id = 'house-it-' + randomUUID();
    created.push(id);
    await prisma.restaurant.create({
      data: {
        id,
        slug: id,
        name: 'Maison fictive',
        openingHours: {},
        managerEmail: id + '@example.test',
        managerPhone: '+33639980000',
        phoneNumber: id,
        connectSite: { create: { published: published('19') } },
      },
    });
    return id;
  }
  const republish = (restaurantId: string, price: string, accent?: string) =>
    prisma.connectSite.update({
      where: { restaurantId },
      data: { published: published(price, accent) },
    });
  const taste = async (id: string) =>
    (await readHouse(id)).profile.decisions.filter((d) => !d.revokedAt).map((d) => d.change);

  const announcement = async (restaurantId: string) => ({
    fingerprint: (await readHouse(restaurantId)).fingerprint,
    dish: DISH,
    description: 'Au cidre.',
    date: '2030-03-14',
    meal: 'soir' as const,
    price: 19,
    photo: false,
  });
  const content = {
    goal: 'occasion' as const,
    channel: 'EMAIL' as const,
    name: 'Annonce',
    objective: 'Annoncer un plat',
    subject: 'Jeudi soir : joue de porc',
    bodyTemplate: 'Bonjour, {{reservationLink}} {{unsubscribeUrl}}',
    recipients: [] as string[],
    now: new Date('2030-03-11T09:00:00Z'),
  };
  const rendered = (house: unknown) =>
    composeHouseMail({
      house,
      body: content.bodyTemplate,
      restaurant: { name: 'Maison fictive' },
      reservationUrl: 'https://reservation.invalid',
      unsubscribeUrl: 'https://desinscription.invalid',
      purpose: 'preview',
      images: 'inline',
    }).html;

  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.connectSite.deleteMany({ where });
    await prisma.houseProfile.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('garde la mémoire après reconnexion, pour sa maison seulement, et l’oublie', async () => {
    const [a, b] = [await restaurant(), await restaurant()];
    await rememberPreference(a, { lighter: true }, 'gerant');
    const { db } = await import('../../../../shared/db/client');
    await db.$disconnect();
    await db.$connect();
    expect(await taste(a)).toEqual([{ lighter: true }]);
    expect(await taste(b)).toEqual([]);

    const [decision] = (await readHouse(a)).profile.decisions;
    await forgetPreference(b, decision!.id);
    expect(await taste(a)).toEqual([{ lighter: true }]);
    await forgetPreference(a, decision!.id);
    expect(await taste(a)).toEqual([]);
  });

  it('deux appareils : les deux goûts sont gardés', async () => {
    const id = await restaurant();
    for (let round = 0; round < 5; round++)
      await Promise.all([
        rememberPreference(id, { lighter: true }, 'telephone'),
        rememberPreference(id, { plainer: true }, 'ordinateur'),
      ]);
    expect(await taste(id)).toHaveLength(10);
  });

  it('garde le rendu d’une annonce quand l’identité évolue, et refuse la version dépassée', async () => {
    const id = await restaurant();
    const before = await readHouse(id);
    await approveHouse({ restaurantId: id, fingerprint: before.fingerprint, by: 'gerant' });
    const house = await composeHouseDraft(id, await announcement(id));
    const { campaign } = await createRecipientSelectionDraft({
      ...content,
      restaurantId: id,
      house,
    });
    const sent = rendered(house);

    await republish(id, '19', '#14532d');
    await rememberPreference(id, { plainer: true }, 'gerant');
    const read = await readRecipientSelectionDraft(id, campaign.id);
    expect(rendered(read!.house)).toBe(sent);
    expect(read!.elsewhere).toBe(false);

    const update = {
      ...content,
      restaurantId: id,
      id: campaign.id,
      house,
      expectedUpdatedAt: campaign.updatedAt,
    };
    await updateRecipientSelectionDraft(update);
    await expect(updateRecipientSelectionDraft(update)).rejects.toMatchObject({
      code: 'CAMPAIGN_CHANGED',
    });
  });

  it('corrige le prix sans perdre l’identité ni toucher aux mots', async () => {
    const id = await restaurant();
    const house = await composeHouseDraft(id, await announcement(id));
    const { campaign } = await createRecipientSelectionDraft({
      ...content,
      restaurantId: id,
      house,
    });
    await republish(id, '21');
    await correctPrices({
      restaurantId: id,
      dish: DISH,
      from: '19',
      to: '21',
      campaigns: [{ id: campaign.id, updatedAt: campaign.updatedAt.toISOString() }],
      by: 'gerant',
    });
    const read = await readRecipientSelectionDraft(id, campaign.id);
    expect(read!.house).toMatchObject({
      identity: house.identity,
      recipe: house.recipe,
      facts: { price: 21 },
    });
    expect(read!.bodyTemplate).toBe(campaign.bodyTemplate);
    expect(rendered(read!.house)).toContain('21 €');
  });

  it('les annonces d’avant restent lisibles et modifiables', async () => {
    const id = await restaurant();
    const design = readConnectDesign(published('19'))!;
    for (const house of [undefined, houseMail(design, DISH, 'jeudi')]) {
      const { campaign } = await createRecipientSelectionDraft({
        ...content,
        restaurantId: id,
        house,
      });
      const read = await readRecipientSelectionDraft(id, campaign.id);
      expect(read!.elsewhere).toBe(false);
      expect(read!.house).toEqual(house ? (house as unknown as Prisma.JsonObject) : null);
      await updateRecipientSelectionDraft({
        ...content,
        restaurantId: id,
        id: campaign.id,
        house,
        expectedUpdatedAt: campaign.updatedAt,
      });
    }
  });
});
