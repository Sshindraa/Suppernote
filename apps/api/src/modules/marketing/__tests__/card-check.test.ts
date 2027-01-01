/** Un mauvais plat ou un mauvais prix ne doit pas partir. Modules réels, base simulée. */
import {
  findDish,
  priceAmounts,
  readConnectDesign,
  replaceDishPrice,
  type ConnectDesign,
  type HouseSnapshot,
} from '@suppernote/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../shared/db/client';
import { correctPrices, correctedContent } from '../../marketing-studio/price-correction';
import { menuFindings, type CardCheckedCampaign, type Site } from '../card-check';
import { houseMailOutdated } from '../house/house-mail-state';
import {
  CardChangedError,
  approveHouse,
  composeFreeDraft,
  composeHouseDraft,
  readHouse,
} from '../house/house.service';
import { composeMarketingEmail } from '../marketing-email';

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurant: { findUniqueOrThrow: vi.fn() },
    connectSite: { findUnique: vi.fn() },
    marketingCampaign: { findMany: vi.fn() },
    houseProfile: { findUnique: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

type Dish = { name: string; price: string };
const card = (...menu: { name: string; dishes: Dish[] }[]) => ({
  published: {
    title: 'La Cantine',
    theme: 'Maison',
    accent: '#7a1f2b',
    paper: '#fff8ee',
    font: 'Classique',
    hidden: [],
    menu,
  },
  history: [],
});
const plats = (...dishes: Dish[]) => card({ name: 'Plats', dishes });
const ravioli = { name: 'Ravioles', price: '12' };
const truffle = { name: 'Ravioles aux truffes', price: '24' };
const both = plats(ravioli, truffle);
const site = (value: unknown) => {
  const raw = value as { published: unknown };
  return { published: readConnectDesign(raw.published), history: [] } as Site;
};
const publish = (value: ReturnType<typeof card>) =>
  vi.mocked(db.connectSite.findUnique).mockResolvedValue(value as never);

const restaurantId = 'maison';
const at = new Date('2027-01-06T10:00:00Z');
const service = { date: '2027-01-07', meal: 'soir', photo: false } as const;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
    name: 'La Cantine',
    timezone: 'Europe/Paris',
    websiteUrl: null,
    formattedAddress: null,
  } as never);
  vi.mocked(db.marketingCampaign.findMany).mockResolvedValue([]);
  vi.mocked(db.houseProfile.findUnique).mockResolvedValue(null);
  vi.mocked(db.houseProfile.create).mockImplementation((async ({ data }: { data: object }) => {
    vi.mocked(db.houseProfile.findUnique).mockResolvedValue(data as never);
    return data;
  }) as never);
  publish(both);
});

async function draft(dish = truffle.name, price = 24, category?: string) {
  const { fingerprint } = await readHouse(restaurantId);
  return composeHouseDraft(restaurantId, { ...service, fingerprint, dish, price, category });
}
const row = (house: HouseSnapshot | unknown, bodyTemplate: string, subject = '') => ({
  id: 'a',
  restaurantId,
  createdAt: new Date('2027-01-01T10:00:00Z'),
  updatedAt: new Date('2027-01-01T10:00:00Z'),
  scheduledAt: at,
  status: 'SCHEDULED',
  messages: [],
  subject,
  bodyTemplate,
  visual: {
    house: {
      ...(house as object),
      review: { by: 'gérant', at: at.toISOString(), message: bodyTemplate },
    },
  },
});
const codes = (campaign: CardCheckedCampaign, menu: unknown) =>
  menuFindings(campaign, site(menu)).map((finding) => finding.code);

describe('les cinq défauts de l’audit du 31 décembre 2026', () => {
  it('le nom exact prime sur un début de nom, quel que soit l’ordre de la carte', async () => {
    const campaign = row(await draft(), 'Ravioles aux truffes à 24 €.');
    expect(menuFindings(campaign, site(both))).toEqual([]);
    expect(menuFindings(campaign, site(plats(truffle, ravioli)))).toEqual([]);
  });

  it('aucune correction ne peut appliquer le tarif de l’autre plat', async () => {
    const campaign = row(await draft(), 'Nos ravioles aux truffes à 24 €.');
    const tx = {
      marketingCampaign: {
        findFirst: vi.fn().mockResolvedValue(campaign),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      marketingCampaignVisual: { update: vi.fn() },
    };
    vi.mocked(db.$transaction).mockImplementation((async (run: (client: unknown) => unknown) =>
      run(tx)) as never);

    await expect(
      correctPrices({
        restaurantId,
        dish: truffle.name,
        from: '24',
        to: '12',
        campaigns: [{ id: 'a', updatedAt: campaign.updatedAt.toISOString() }],
        by: 'gérant',
      }),
    ).rejects.toMatchObject({ code: 'CARTE_CHANGEE' });
    expect(tx.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });

  it('un prix exact dans la phrase ne masque pas un prix erroné dans la présentation', async () => {
    const campaign = row(await draft(), 'Nos ravioles aux truffes à 26 €.');
    const [finding] = menuFindings(campaign, site(plats({ ...truffle, price: '26' })));
    expect(finding).toMatchObject({
      fact: 'La présentation annonce 24 €, votre carte en ligne indique 26 € pour « Ravioles aux truffes ».',
      price: {
        written: ['24'],
        changes: [{ label: 'Présentation', before: '24 €', after: '26 €' }],
      },
    });
  });

  it('un prix changé depuis l’ouverture de l’écran refuse l’enregistrement', async () => {
    const { fingerprint } = await readHouse(restaurantId);
    publish(plats(ravioli, { ...truffle, price: '26' }));
    await expect(
      composeHouseDraft(restaurantId, { ...service, fingerprint, dish: truffle.name, price: 24 }),
    ).rejects.toThrow(CardChangedError);
  });

  it('une fermeture n’est pas lue comme un plat absent de la carte', async () => {
    const { fingerprint } = await readHouse(restaurantId);
    await approveHouse({ restaurantId, fingerprint, by: 'gérant' });
    const after = await readHouse(restaurantId);
    const house = await composeFreeDraft(
      restaurantId,
      { subject: 'Congés de février', bodyTemplate: 'Nous fermons la semaine prochaine.' },
      { fingerprint: after.fingerprint },
    );
    expect(house?.occasion).toBe('annonce');
    expect(codes(row(house, 'Nous fermons la semaine prochaine.'), both)).toEqual([]);
  });
});

describe('quel plat', () => {
  const homonyms = card(
    { name: 'Entrées', dishes: [{ name: 'Saumon', price: '14' }] },
    { name: 'Plats', dishes: [{ name: 'Saumon', price: '22' }] },
  );
  const design = site(homonyms)!.published as ConnectDesign;

  it('deux plats du même nom : la rubrique départage, sinon on demande', async () => {
    expect(findDish(design, 'saumon')).toMatchObject({ status: 'ambiguous' });
    expect(findDish(design, 'Saumon', 'Plats')).toMatchObject({ dish: { price: '22' } });
    publish(homonyms);
    await expect(draft('Saumon', 22)).rejects.toThrow(CardChangedError);
    const house = await draft('Saumon', 22, 'Plats');
    expect(codes(row(house, 'Saumon à 22 €.'), homonyms)).toEqual([]);
    // Sans rubrique enregistrée (annonce ancienne), rien n'est choisi à sa place.
    const old = { headline: 'Saumon', facts: {} };
    expect(codes(row(old, 'Saumon à 22 €.'), homonyms)).toEqual(['PLAT_AMBIGU']);
  });

  it('un plat qui change de rubrique reste le même ; retiré, il n’est pas remplacé par une variante', async () => {
    const campaign = row(await draft(), 'Ravioles aux truffes à 24 €.');
    expect(codes(campaign, card({ name: 'Suggestions', dishes: [truffle] }))).toEqual([]);
    const [gone] = menuFindings(campaign, site(plats(ravioli)));
    expect(gone).toMatchObject({ code: 'PLAT_RETIRE' });
    expect(gone!.price).toBeUndefined();
  });

  it('un titre proche d’un plat sans lui correspondre demande une vérification', () => {
    const old = { headline: 'Ravioles maison' };
    expect(codes(row(old, 'Ravioles maison à 15 €.'), both)).toEqual(['PLAT_INCERTAIN']);
    expect(codes(row({ headline: 'Aïoli' }, 'Aïoli à 15 €.'), both)).toEqual(['PLAT_HORS_CARTE']);
  });

  it('une carte sans prix pour le plat n’invente pas un écart', async () => {
    const campaign = row({ headline: 'Ravioles' }, 'Ravioles, selon arrivage.');
    expect(codes(campaign, plats({ name: 'Ravioles', price: '' }))).toEqual([]);
    expect(codes(row(await draft(), 'x'), plats({ ...truffle, price: '' }))).toEqual([
      'PRIX_RETIRE',
    ]);
  });
});

describe('carte indisponible', () => {
  const hidden = { ...both, published: { ...both.published, hidden: ['carte'] } };

  it('retient un plat choisi sur la carte, pas un texte qui n’en vient pas', async () => {
    const campaign = row(await draft(), 'Ravioles aux truffes à 24 €.');
    for (const gone of [card(), hidden]) {
      expect(codes(campaign, gone)).toEqual(['CARTE_INDISPONIBLE']);
    }
    expect(menuFindings(campaign, null).map((f) => f.code)).toEqual(['CARTE_INDISPONIBLE']);
    expect(codes(row({ headline: 'Aïoli' }, 'Aïoli à 15 €.'), hidden)).toEqual([
      'PLAT_INVERIFIABLE',
    ]);
  });
});

describe('quel montant', () => {
  const dish = 'Ravioles aux truffes';
  const own = (text: string) =>
    priceAmounts(text, dish, ['Ravioles', 'Tiramisu'])
      .filter((amount) => amount.ofDish)
      .map((amount) => amount.written);

  it.each([
    ['Nos ravioles aux truffes à 24 €.', ['24']],
    ['Les ravioles aux truffes, 24 euros.', ['24']],
    ['Les ravioles aux truffes à 24€50.', ['24,50']],
    ['Au menu les ravioles aux truffes à 24 €.', ['24']],
    ['Ravioles aux truffes à 24 €, supplément parmesan 3 €.', ['24']],
    ['Ravioles aux truffes à 24 € (+ 4 € avec burrata).', ['24']],
    ['Ravioles aux truffes à 24 €. Formule déjeuner à 19 €.', ['24']],
    ['Ravioles aux truffes à 24 €, le verre de vin à 6 €.', ['24']],
    ['Ravioles aux truffes à 24 €. Les deux assiettes pour 45 €.', ['24']],
    ['Ravioles aux truffes à 24 € et tiramisu à 9 €.', ['24']],
    ['Les ravioles à 12 €, les ravioles aux truffes à 24 €.', ['24']],
    ['Ravioles aux truffes à 22 € au lieu de 24 €.', ['22']],
  ])('%s', (text, expected) => expect(own(text)).toEqual(expected));

  it('la correction ne touche que le prix du plat', () => {
    const text = 'Ravioles aux truffes à 24 €, supplément parmesan 24 €.';
    expect(replaceDishPrice(text, '24', '26', dish).text).toBe(
      'Ravioles aux truffes à 26 €, supplément parmesan 24 €.',
    );
  });

  it('refuse de choisir entre deux montants qui peuvent être le prix du plat', () => {
    const fix = (bodyTemplate: string) =>
      correctedContent({ subject: 'Parmentier, 18 €', bodyTemplate }, '18', '19', 'Parmentier');
    expect(fix('À 18 € ce midi, la formule à 24 €.')).toEqual({
      subject: 'Parmentier, 19 €',
      bodyTemplate: 'À 19 € ce midi, la formule à 24 €.',
    });
    expect(fix('Le plat 18 €, le dessert 18 €.')).toBeNull();
    expect(fix('À 18 € ce midi, 21 € ce soir.')).toBeNull();
  });
});

describe('carte qui écrit « 12 € »', () => {
  const euros = (price: string) => plats({ ...truffle, price });

  it('cite le montant une fois, et un prix maintenu ne couvre pas le suivant', async () => {
    const campaign = row(await draft(), 'Ravioles aux truffes à 24 €.');
    const [first] = menuFindings(campaign, site(euros('26 €')));
    expect(first).toMatchObject({
      fact: expect.stringContaining('indique 26 € pour'),
      price: { current: '26' },
    });
    const [second] = menuFindings(campaign, site(euros('28,50 €')));
    expect(second!.price!.current).toBe('28,50');
    expect(second!.decision!.circumstances).not.toBe(first!.decision!.circumstances);
  });
});

describe('après correction', () => {
  it('l’e-mail et son habillage disent le même prix', async () => {
    const house = await draft();
    const body = 'Ravioles aux truffes à 24 €.';
    const campaign = row(house, body);
    publish(plats(ravioli, { ...truffle, price: '26' }));
    const tx = {
      marketingCampaign: {
        findFirst: vi.fn().mockResolvedValue(campaign),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      marketingCampaignVisual: { update: vi.fn() },
    };
    vi.mocked(db.$transaction).mockImplementation((async (run: (client: unknown) => unknown) =>
      run(tx)) as never);
    await correctPrices({
      restaurantId,
      dish: truffle.name,
      from: '24',
      to: '26',
      campaigns: [{ id: 'a', updatedAt: campaign.updatedAt.toISOString() }],
      by: 'gérant',
    });
    const revised = tx.marketingCampaignVisual.update.mock.calls[0]![0].data.house;
    const message = tx.marketingCampaign.updateMany.mock.calls[0]![0].data.bodyTemplate;
    expect(revised.facts.price).toBe(26);
    expect(revised.source.dish).toMatchObject({ price: '26' });
    expect(houseMailOutdated(revised, message, at)).toBe(false);
    const { html } = composeMarketingEmail({
      body: message,
      visual: { house: revised, photoDataUrl: null },
      restaurant: { name: 'La Cantine' },
      reservationUrl: '',
      unsubscribeUrl: '',
    });
    expect(html).toContain('26 €');
    expect(html).not.toContain('24 €');
  });
});
