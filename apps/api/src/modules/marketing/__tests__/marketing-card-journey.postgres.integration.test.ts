/**
 * De la carte en ligne au départ, sur trois cartes : composer, programmer, changer la carte, partir.
 * Base locale jetable uniquement. Aucune file, fournisseur simulé.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../env';
import { db } from '../../../shared/db/client';
import { sendEmail } from '../../../shared/email';
import {
  approveHouse,
  CardChangedError,
  composeFreeDraft,
  composeHouseDraft,
  readHouse,
} from '../house/house.service';
import { CardCheckError } from '../card-check';
import {
  grantPhoto,
  photoRight,
  PhotoRightsError,
  removeCampaignPhoto,
  revokePhoto,
} from '../photo-rights';
import { reviewHouseMail } from '../house/house-mail-state';
import {
  createMarketingCampaign,
  keepCardIssue,
  scheduleMarketingCampaign,
  sendMarketingCampaignTest,
} from '../marketing-campaign.service';
import {
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';

vi.unmock('@prisma/client');
// L'e-mail de test n'a pas de fournisseur injecté : jamais le vrai ici.
vi.mock('../../../shared/email', async (actual) => ({
  ...(await actual<object>()),
  sendEmail: vi.fn(),
}));

const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Marketing card journey tests require a local database');
}

const NOW = new Date('2030-03-11T09:00:00Z'); // lundi 11 mars 2030, 10 h à Paris
const SEND_AT = new Date('2030-03-12T09:00:00Z');

type Dish = [name: string, price: string];
type Card = Array<[category: string, dishes: Dish[]]>;

const CARDS: Array<{
  house: string;
  card: Card;
  dish: string;
  category: string;
  price: number;
  /** Supplément, formule ou autre plat : des montants qui ne sont pas le prix annoncé. */
  message: string;
}> = [
  {
    house: 'Bistrot des Halles',
    card: [
      ['Entrées', [['Saumon', '14']]],
      [
        'Plats',
        [
          ['Saumon', '22'],
          ['Ravioles', '12'],
          ['Ravioles aux truffes', '24'],
        ],
      ],
    ],
    dish: 'Ravioles aux truffes',
    category: 'Plats',
    price: 24,
    message: 'Les ravioles aux truffes à 24 €, supplément parmesan 3 €. Les ravioles à 12 €.',
  },
  {
    house: 'Pizzeria Lou',
    card: [
      [
        'Pizzas',
        [
          ['Margherita', '11 €'],
          ['Margherita di bufala', '14 €'],
          ['Reine', '13 €'],
        ],
      ],
      ['Formules', [['Formule midi', '16 €']]],
    ],
    dish: 'Margherita',
    category: 'Pizzas',
    price: 11,
    message: 'La Margherita à 11 €. Formule midi à 16 €, les deux pizzas pour 20 €.',
  },
  {
    house: 'Brasserie du Port',
    card: [
      ['Entrées', [['Huîtres', '18']]],
      [
        'Plats',
        [
          ['Sole meunière', '32,50'],
          ['Entrecôte', '28'],
        ],
      ],
    ],
    dish: 'Sole meunière',
    category: 'Plats',
    price: 32.5,
    message: 'La sole meunière à 32€50, le verre de muscadet à 6 €.',
  },
];

describe.skipIf(!run)('Carte, annonce et départ, sur PostgreSQL', () => {
  const created: string[] = [];
  const sent: string[] = [];
  let restaurantId: string;
  let serial = 0;

  const deps: MarketingCampaignWorkerDependencies = {
    db,
    sendEmail: (async ({ to, html }: { to: string; html: string }) => {
      sent.push(html);
      return { outcome: 'success', provider: 'resend', channel: 'email', providerMessageId: to };
    }) as never,
    sendSms: vi.fn() as never,
    sendWhatsApp: vi.fn() as never,
    createUnsubscribeToken: async () => 'jeton',
    sendsEnabled: true,
    marketingEmailFrom: 'invitations@recette.localhost',
    now: () => new Date(),
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    // Le quota du jour est commun, et ses places restent prises après le nettoyage des campagnes.
    env.MARKETING_EMAIL_DAILY_BUDGET = 1_000_000;
    vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'o'.repeat(40));
    sent.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await db.marketingCampaign.deleteMany({ where });
    await db.marketingFrequencyWindow.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.restaurant.deleteMany({ where: { id: { in: created } } });
    await db.$disconnect();
  });

  const menu = (card: Card) => ({
    title: 'Maison fictive',
    theme: 'Maison',
    accent: '#7a1f2b',
    paper: '#fff8ee',
    font: 'Classique',
    hidden: [],
    menu: card.map(([name, dishes]) => ({
      name,
      dishes: dishes.map(([dish, price]) => ({ name: dish, price })),
    })),
  });
  const publish = (card: Card) =>
    db.connectSite.upsert({
      where: { restaurantId },
      create: { restaurantId, draft: {}, published: menu(card), history: [] },
      update: { published: menu(card) },
    });
  /** La même carte avec un plat à un autre prix, ou retiré. */
  const change = (card: Card, dish: string, price: string | null): Card =>
    card.map(([category, dishes]) => [
      category,
      dishes.flatMap(([name, old]): Dish[] =>
        name !== dish ? [[name, old]] : price === null ? [] : [[name, price]],
      ),
    ]);

  async function open(house: string, card: Card) {
    restaurantId = 'carte-it-' + randomUUID();
    created.push(restaurantId);
    await db.restaurant.create({
      data: {
        id: restaurantId,
        slug: restaurantId,
        name: house,
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980000',
        phoneNumber: restaurantId,
      },
    });
    await publish(card);
    const { id } = await db.customer.create({
      data: {
        restaurantId,
        phone: `+3363998${String(serial).padStart(4, '0')}`,
        emailNormalized: `c${serial++}@recette.localhost`,
        name: 'Fictif',
      },
    });
    await db.marketingPermission.create({
      data: {
        restaurantId,
        customerId: id,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
        consentedAt: new Date('2028-01-01'),
      },
    });
    return id;
  }

  const announce = async (dish: string, category: string, price: number) => {
    const { fingerprint } = await readHouse(restaurantId);
    return composeHouseDraft(restaurantId, {
      date: '2030-03-14',
      meal: 'soir',
      photo: false,
      fingerprint,
      dish,
      category,
      price,
    });
  };

  const campaign = (customerId: string, subject: string, body: string, house?: object) =>
    createMarketingCampaign({
      restaurantId,
      name: 'Annonce',
      objective: 'Test',
      channel: 'EMAIL',
      subject,
      bodyTemplate: `${body}\n\n{{unsubscribeUrl}}`,
      house: house as never,
      members: [{ customerId, inclusionReason: 'CHANNEL_OPT_IN', snapshot: {} }],
    });

  /** Comme la route : programmer, c'est d'abord avoir relu ce message-là. */
  const schedule = async (campaignId: string) => {
    await reviewHouseMail({ restaurantId, campaignId, by: 'gérant', sendAt: SEND_AT });
    return scheduleMarketingCampaign({ restaurantId, campaignId, scheduledAt: SEND_AT });
  };

  /** Le départ prévu : la tâche programmée s'exécute à l'heure dite. */
  async function depart(campaignId: string) {
    vi.setSystemTime(SEND_AT);
    await processMarketingCampaignJob(
      { id: campaignId, data: { campaignId, restaurantId } } as never,
      deps,
    );
    return db.marketingCampaign.findUniqueOrThrow({ where: { id: campaignId } });
  }

  it.each(CARDS)(
    '$house : carte inchangée, l’annonce part à l’heure sans autre confirmation',
    async ({ house, card, dish, category, price, message }) => {
      const customer = await open(house, card);
      const snapshot = await announce(dish, category, price);
      const { id } = await campaign(customer, dish, message, snapshot);
      await schedule(id);

      expect(await depart(id)).toMatchObject({ status: 'SENT', lastErrorCode: null });
      expect(sent).toHaveLength(1);
      expect(await db.marketingStudioDecision.count({ where: { campaignId: id } })).toBe(0);
    },
  );

  it.each(CARDS)(
    '$house : prix changé avant le départ, rien ne part et la programmation reste lisible',
    async ({ house, card, dish, category, price, message }) => {
      const customer = await open(house, card);
      const { id } = await campaign(customer, dish, message, await announce(dish, category, price));
      await schedule(id);
      await publish(change(card, dish, String(price + 2).replace('.', ',')));

      expect(await depart(id)).toMatchObject({
        status: 'READY',
        lastErrorCode: 'CARD_CHANGED',
        scheduledAt: SEND_AT,
      });
      // La tâche rejouée, même carte revenue, ne renvoie rien d'elle-même.
      await publish(card);
      expect(await depart(id)).toMatchObject({ status: 'READY' });
      expect(sent).toHaveLength(0);
    },
  );

  it('plat retiré ou prix périmé : refusé à la programmation, maintenu seulement sur demande', async () => {
    const [{ house, card, dish, category, price, message }] = CARDS as [(typeof CARDS)[number]];
    const customer = await open(house, card);
    const snapshot = await announce(dish, category, price);
    await publish(change(card, dish, null));
    await expect(announce(dish, category, price)).rejects.toThrow(CardChangedError);

    const { id } = await campaign(customer, dish, message, snapshot);
    const refused = await schedule(id).then(
      () => null,
      (error: unknown) => error as CardCheckError,
    );
    expect(refused).toBeInstanceOf(CardCheckError);
    expect(refused!.issue.fact).toContain('retiré');

    await keepCardIssue({
      restaurantId,
      campaignId: id,
      circumstances: refused!.issue.decision.circumstances,
      actor: 'gérant',
    });
    await schedule(id);
    expect(await depart(id)).toMatchObject({ status: 'SENT' });
    expect(sent).toHaveLength(1);
  });

  it('différence approuvée : part telle quelle, une nouvelle différence la retient', async () => {
    const { house, card, dish, category, price, message } = CARDS[1]!;
    const customer = await open(house, card);
    const { id } = await campaign(customer, dish, message, await announce(dish, category, price));
    await publish(change(card, dish, '12 €'));
    const refused = await schedule(id).catch((error: CardCheckError) => error);
    await keepCardIssue({
      restaurantId,
      campaignId: id,
      circumstances: (refused as CardCheckError).issue.decision.circumstances,
      actor: 'gérant',
    });
    await schedule(id);
    await publish(change(card, dish, '15 €'));

    expect(await depart(id)).toMatchObject({ status: 'READY', lastErrorCode: 'CARD_CHANGED' });
    expect(sent).toHaveLength(0);
  });

  it('carte vidée ou masquée avant le départ : retenue, et son retour ne relance rien', async () => {
    const { house, card, dish, category, price, message } = CARDS[0]!;
    for (const gone of [
      () => publish([]),
      () =>
        db.connectSite.update({
          where: { restaurantId },
          data: { published: { ...menu(card), hidden: ['carte'] } },
        }),
    ]) {
      const customer = await open(house, card);
      vi.setSystemTime(NOW);
      const { id } = await campaign(customer, dish, message, await announce(dish, category, price));
      await schedule(id);
      await gone();

      const held = { status: 'READY', lastErrorCode: 'CARD_CHANGED', scheduledAt: SEND_AT };
      expect(await depart(id)).toMatchObject(held);
      await publish(card);
      expect(await depart(id)).toMatchObject(held);
    }
    expect(sent).toHaveLength(0);
  });

  it('photo retirée pendant l’envoi : le message suivant ne part pas, le test non plus', async () => {
    const { house, card, dish, message } = CARDS[0]!;
    const first = await open(house, card);
    const { id: second } = await db.customer.create({
      data: {
        restaurantId,
        phone: `+3363998${String(serial).padStart(4, '0')}`,
        emailNormalized: `c${serial++}@recette.localhost`,
        name: 'Fictif',
      },
    });
    await db.marketingPermission.create({
      data: {
        restaurantId,
        customerId: second,
        channel: 'EMAIL',
        status: 'OPTED_IN',
        source: 'INTEGRATION_TEST',
        consentedAt: new Date('2028-01-01'),
      },
    });
    const photo = 'data:image/jpeg;base64,cGhvdG8=';
    await grantPhoto(restaurantId, photo, 'user_gerant', 'a'.repeat(64));
    const { id } = await createMarketingCampaign({
      restaurantId,
      name: 'Annonce',
      objective: 'Test',
      channel: 'EMAIL',
      subject: dish,
      bodyTemplate: `${message}\n\n{{unsubscribeUrl}}`,
      photo,
      members: [first, second].map((customerId) => ({
        customerId,
        inclusionReason: 'CHANNEL_OPT_IN',
        snapshot: {},
      })),
    });
    await schedule(id);
    const send = deps.sendEmail;
    // Le retrait arrive d'un autre appareil au moment où le premier message part.
    const result = await (async () => {
      deps.sendEmail = (async (mail: Parameters<typeof send>[0]) => {
        await revokePhoto(restaurantId, photo, 'user_autre_appareil');
        return send(mail);
      }) as typeof send;
      try {
        return await depart(id);
      } finally {
        deps.sendEmail = send;
      }
    })();

    expect(result).toMatchObject({ status: 'PAUSED', lastErrorCode: 'PHOTO_RIGHTS' });
    expect(sent).toHaveLength(1);

    const from = env.MARKETING_EMAIL_FROM;
    env.MARKETING_EMAIL_FROM = 'invitations@recette.localhost';
    try {
      await expect(sendMarketingCampaignTest({ restaurantId, campaignId: id })).rejects.toThrow(
        PhotoRightsError,
      );
      expect(sendEmail).not.toHaveBeenCalled();
    } finally {
      env.MARKETING_EMAIL_FROM = from;
    }
  });

  it('photo : rien ne part sans confirmation, une seule suffit, le retrait retient', async () => {
    const { house, card, dish, message } = CARDS[0]!;
    const customer = await open(house, card);
    const photo = 'data:image/jpeg;base64,cGhvdG8=';
    const lighter = 'data:image/jpeg;base64,Y2xhaXJl';
    const source = 'a'.repeat(64);
    const withPhoto = async (image: string) => {
      vi.setSystemTime(NOW);
      const { id } = await createMarketingCampaign({
        restaurantId,
        name: 'Annonce',
        objective: 'Test',
        channel: 'EMAIL',
        subject: dish,
        bodyTemplate: `${message}\n\n{{unsubscribeUrl}}`,
        photo: image,
        members: [{ customerId: customer, inclusionReason: 'CHANNEL_OPT_IN', snapshot: {} }],
      });
      return id;
    };

    await expect(schedule(await withPhoto(photo))).rejects.toThrow(PhotoRightsError);

    const first = await grantPhoto(restaurantId, photo, 'user_gerant', source);
    expect(first).toMatchObject({ grantedBy: 'user_gerant', scope: 'ANNONCES_EMAIL' });
    // Le même fichier, réduit autrement par un autre appareil : reconnu, sans nouvelle question.
    expect(await photoRight(restaurantId, lighter)).toBeNull();
    expect(await photoRight(restaurantId, lighter, source)).toMatchObject({
      grantedBy: 'user_gerant',
      grantedAt: first.grantedAt,
    });
    // Un autre établissement n'hérite de rien.
    expect(await photoRight('autre-' + restaurantId, photo, source)).toBeNull();

    const planned = await withPhoto(lighter);
    await schedule(planned);
    await revokePhoto(restaurantId, photo, 'user_gerant');

    expect(await depart(planned)).toMatchObject({
      status: 'READY',
      lastErrorCode: 'PHOTO_RIGHTS',
      scheduledAt: SEND_AT,
    });
    expect(sent).toHaveLength(0);

    // « Sans photo » : l'annonce part, la photo retirée de la campagne.
    vi.setSystemTime(NOW);
    await removeCampaignPhoto(restaurantId, planned);
    await schedule(planned);
    expect(await depart(planned)).toMatchObject({ status: 'SENT' });
    expect(sent[0]).not.toContain('cid:photo');
  });

  const jpeg = (text: string) => `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`;
  const FILE_1 = '1'.repeat(64);
  const FILE_2 = '2'.repeat(64);
  /** Les confirmations et retraits se suivent dans le temps. */
  const later = () => vi.setSystemTime(new Date(Date.now() + 60_000));

  it('un seul retrait vaut pour toutes les versions reliées, brouillons antérieurs compris', async () => {
    const { house, card, dish, message } = CARDS[0]!;
    const customer = await open(house, card);
    const draft = async (photo: string) =>
      (
        await createMarketingCampaign({
          restaurantId,
          name: 'Annonce',
          objective: 'Test',
          channel: 'EMAIL',
          subject: dish,
          bodyTemplate: `${message}\n\n{{unsubscribeUrl}}`,
          photo,
          members: [{ customerId: customer, inclusionReason: 'CHANNEL_OPT_IN', snapshot: {} }],
        })
      ).id;
    // Deux fichiers qui donnent la même image, puis une autre réduction du second.
    const [shared, other, unknown] = [jpeg('commune'), jpeg('autre reduction'), jpeg('ancienne')];
    const drafts = [await draft(shared), await draft(other), await draft(unknown)];
    await grantPhoto(restaurantId, shared, 'user_gerant', FILE_1);
    later();
    expect(await photoRight(restaurantId, shared, FILE_2)).not.toBeNull();
    expect(await photoRight(restaurantId, other, FILE_2)).not.toBeNull();
    // Sans fichier d'origine connu, un brouillon antérieur n'est pas autorisé.
    expect(await photoRight(restaurantId, unknown)).toBeNull();

    later();
    await revokePhoto(restaurantId, other, 'user_gerant');

    expect(await photoRight(restaurantId, shared)).toBeNull();
    expect(await photoRight(restaurantId, jpeg('neuve'), FILE_1)).toBeNull();
    for (const id of drafts) await expect(schedule(id)).rejects.toThrow(PhotoRightsError);
    // Une confirmation explicite rétablit la photo, et les versions du même fichier.
    later();
    await grantPhoto(restaurantId, other, 'user_gerant', FILE_2);
    expect(await photoRight(restaurantId, shared, FILE_2)).not.toBeNull();
  });

  it('un lien découvert après le retrait retire aussi la confirmation plus ancienne', async () => {
    const { house, card } = CARDS[0]!;
    await open(house, card);
    const [first, second] = [jpeg('premiere'), jpeg('seconde')];
    await grantPhoto(restaurantId, first, 'user_gerant', FILE_1);
    await grantPhoto(restaurantId, second, 'user_gerant', FILE_2);
    later();
    await revokePhoto(restaurantId, first, 'user_gerant', FILE_1);
    expect(await photoRight(restaurantId, second)).not.toBeNull();

    // Le second fichier donne aussi la première image : c'est la même photo.
    later();
    expect(await photoRight(restaurantId, first, FILE_2)).toBeNull();
    expect(await photoRight(restaurantId, second)).toBeNull();
  });

  it('un établissement ne lit, ne retire ni ne modifie rien d’un autre', async () => {
    const { house, card } = CARDS[0]!;
    await open(house, card);
    const first = restaurantId;
    await open(house, card);
    const second = restaurantId;
    const photo = jpeg('partagee');
    await grantPhoto(first, photo, 'user_a', FILE_1);
    expect(await photoRight(second, photo, FILE_1)).toBeNull();
    await grantPhoto(second, photo, 'user_b', FILE_1);

    later();
    await revokePhoto(first, photo, 'user_a', FILE_1);

    expect(await photoRight(first, photo, FILE_1)).toBeNull();
    expect(await photoRight(second, photo)).toMatchObject({ grantedBy: 'user_b' });

    restaurantId = first;
    const { id } = await createMarketingCampaign({
      restaurantId: first,
      name: 'Annonce',
      objective: 'Test',
      channel: 'EMAIL',
      subject: 'Objet',
      bodyTemplate: 'Bonjour.\n\n{{unsubscribeUrl}}',
      photo,
      members: [],
    });
    await removeCampaignPhoto(second, id);
    expect(
      await db.marketingCampaignVisual.findUnique({ where: { campaignId: id } }),
    ).toMatchObject({ photoDataUrl: photo });
  });

  it('campagnes antérieures et fermeture : ni rattachement forcé ni confirmation', async () => {
    const { house, card } = CARDS[0]!;
    const customer = await open(house, card);
    // Habillage d'avant ce contrôle : un titre et un prix, sans plat enregistré.
    const legacy = await campaign(customer, 'Ravioles', 'Ravioles à 12 €.', {
      shape: 'feuille',
      accent: '#7a1f2b',
      paper: '#fff8ee',
      name: house,
      signature: '',
      headline: 'Ravioles',
      day: 'jeudi',
    });
    const { source, ...unrecorded } = await announce('Ravioles', 'Plats', 12);
    const { dish: _dish, ...rest } = source;
    const previous = await campaign(customer, 'Ravioles', 'Les ravioles à 12 €.', {
      ...unrecorded,
      source: rest,
    });
    const { fingerprint } = await readHouse(restaurantId);
    await approveHouse({ restaurantId, fingerprint, by: 'gérant' });
    const text = {
      subject: 'Congés de février',
      bodyTemplate: 'Nous fermons la semaine prochaine.\n\n{{unsubscribeUrl}}',
    };
    const closing = await composeFreeDraft(restaurantId, text, {
      fingerprint: (await readHouse(restaurantId)).fingerprint,
    });
    const closure = await campaign(
      customer,
      text.subject,
      'Nous fermons la semaine prochaine.',
      closing,
    );

    for (const { id } of [legacy, previous, closure]) {
      vi.setSystemTime(NOW);
      await schedule(id);
      expect(await depart(id)).toMatchObject({ status: 'SENT', lastErrorCode: null });
    }
  });
});
