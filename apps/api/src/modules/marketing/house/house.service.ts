/** La mémoire d'une maison : lecture des sources et écritures, toujours filtrées par établissement. */
import { createHash, randomUUID } from 'node:crypto';
import {
  composeAnnouncement,
  composeFreeMessage,
  findDish,
  forget,
  menuCents,
  menuPriceLabel,
  parsePreferences,
  preferencesFor,
  readConnectDesign,
  remember,
  type Announcement,
  type ConnectDesign,
  type HouseProfile,
  type HouseSnapshot,
  type Preferences,
} from '@suppernote/shared';
import { Prisma } from '@prisma/client';
import { db } from '../../../shared/db/client';
import { isPublicConnectPage } from '../../connect/connect.types';
import { buildHouse, houseKey, type HouseMemory, type Knowledge } from './house-profile';
import { isOwnSite, observeSite } from './house-website';

export class HouseChangedError extends Error {
  constructor() {
    super('HOUSE_CHANGED');
  }
}

/** La carte ne dit plus ce que l'écran a montré : rien n'est enregistré, la saisie reste à l'écran. */
export class CardChangedError extends HouseChangedError {
  constructor(readonly fact: string) {
    super();
  }
}

const memoryOf = (data: unknown): HouseMemory => ({
  decisions: [],
  ...(data as Partial<HouseMemory> | null | undefined),
});

/** Lecture puis écriture conditionnée par la révision : deux gestes croisés ne s'effacent pas. */
async function writeMemory(restaurantId: string, change: (memory: HouseMemory) => HouseMemory) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await db.houseProfile.findUnique({ where: { restaurantId } });
    const data = change(memoryOf(row?.data)) as unknown as Prisma.InputJsonValue;
    if (!row) {
      try {
        await db.houseProfile.create({ data: { restaurantId, data } });
        return;
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') continue;
        throw error;
      }
    }
    const { count } = await db.houseProfile.updateMany({
      where: { restaurantId, revision: row.revision },
      data: { data, revision: row.revision + 1 },
    });
    if (count) return;
  }
  throw new HouseChangedError();
}

/** Les mêmes conditions que la page publique : sinon le bouton de réservation ne mène à rien. */
const PAGE_FIELDS = {
  slug: true,
  publishedAt: true,
  agenticOptIn: true,
  siteStatus: true,
  exposureSettings: { select: { connectPublished: true } },
} as const;

export const takesBookings = (
  restaurant: Parameters<typeof isPublicConnectPage>[0] & { siteStatus: string },
) => isPublicConnectPage(restaurant) && !['ARCHIVED', 'SUSPENDED'].includes(restaurant.siteStatus);

export async function bookingOnline(restaurantId: string): Promise<boolean> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: PAGE_FIELDS,
  });
  return !!restaurant && takesBookings(restaurant);
}

export type House = {
  profile: HouseProfile;
  knowledge: Knowledge[];
  /** Renvoyée avec chaque geste : l'écran et le serveur parlent de la même proposition. */
  fingerprint: string;
};

export async function readHouse(restaurantId: string, now = new Date()): Promise<House> {
  const [restaurant, site, sent, row] = await Promise.all([
    db.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: {
        name: true,
        timezone: true,
        formattedAddress: true,
        websiteUrl: true,
        ...PAGE_FIELDS,
      },
    }),
    db.connectSite.findUnique({ where: { restaurantId }, select: { published: true } }),
    db.marketingCampaign.findMany({
      where: { restaurantId, status: 'SENT', channel: 'EMAIL' },
      orderBy: { completedAt: 'desc' },
      take: 10,
      select: { bodyTemplate: true },
    }),
    db.houseProfile.findUnique({ where: { restaurantId }, select: { data: true } }),
  ]);
  const memory = memoryOf(row?.data);
  const website = restaurant.websiteUrl?.trim();
  if (website && isOwnSite(website)) {
    const observed = await observeSite(website, memory.site, now);
    if (observed !== memory.site) {
      await writeMemory(restaurantId, (current) => ({ ...current, site: observed }));
      memory.site = observed;
    }
  } else {
    // Adresse retirée : son relevé ne compte plus.
    delete memory.site;
  }
  const { profile, knowledge } = buildHouse({
    restaurantId,
    name: restaurant.name,
    timezone: restaurant.timezone,
    formattedAddress: restaurant.formattedAddress,
    hasBookingPage: takesBookings(restaurant),
    design: readConnectDesign(site?.published),
    sentBodies: sent.map((campaign) => campaign.bodyTemplate),
    memory,
  });
  const fingerprint = createHash('sha256').update(houseKey(profile)).digest('hex').slice(0, 24);
  return { profile, knowledge, fingerprint };
}

/** « C'est nous » : on n'approuve que la proposition affichée, retouches comprises. */
export async function approveHouse(args: {
  restaurantId: string;
  fingerprint: string;
  once?: Preferences;
  by: string;
}): Promise<House> {
  const { profile, fingerprint } = await readHouse(args.restaurantId);
  if (fingerprint !== args.fingerprint) throw new HouseChangedError();
  const at = new Date().toISOString();
  const { direction: _shown, ...taste } = parsePreferences(args.once ?? {});
  // La composition approuvée est celle affichée, y compris retenue d'une fois précédente.
  const direction = preferencesFor(profile, args.once).direction ?? profile.directions[0]!;
  await writeMemory(args.restaurantId, (memory) => {
    // La composition approuvée remplace celle qu'on avait retenue à part.
    const decisions = memory.decisions.map((decision) =>
      decision.change.direction && !decision.revokedAt ? { ...decision, revokedAt: at } : decision,
    );
    if (Object.keys(taste).length)
      decisions.push({ id: randomUUID(), at, by: args.by, change: taste });
    return {
      ...memory,
      decisions,
      approved: {
        at,
        by: args.by,
        identity: profile.identity,
        direction,
        warm: profile.voice.warm,
      },
    };
  });
  return readHouse(args.restaurantId);
}

export async function forgetApproval(restaurantId: string): Promise<House> {
  await writeMemory(restaurantId, ({ approved: _approved, ...memory }) => memory);
  return readHouse(restaurantId);
}

/** « Pour les prochaines aussi ». `change` est refusé s'il porte autre chose qu'un goût. */
export async function rememberPreference(restaurantId: string, change: unknown, by: string) {
  await writeMemory(restaurantId, (memory) => ({
    ...memory,
    // shortcut: historique borné à 100 gestes ; une table à part s'il doit être relu un jour.
    decisions: remember({ decisions: memory.decisions } as HouseProfile, change, {
      id: randomUUID(),
      at: new Date().toISOString(),
      by,
    }).decisions.slice(-100),
  }));
  return readHouse(restaurantId);
}

export async function forgetPreference(restaurantId: string, id: string) {
  await writeMemory(restaurantId, (memory) => ({
    ...memory,
    decisions: forget({ decisions: memory.decisions } as HouseProfile, id, new Date().toISOString())
      .decisions,
  }));
  return readHouse(restaurantId);
}

/** L'habillage d'une annonce, composé ici avec ce que le gérant a vu : jamais reçu du navigateur. */
export async function composeHouseDraft(
  restaurantId: string,
  {
    fingerprint,
    category,
    ...announcement
  }: Announcement & { fingerprint: string; category?: string },
): Promise<HouseSnapshot> {
  const house = await readHouse(restaurantId);
  if (house.fingerprint !== fingerprint) throw new HouseChangedError();
  const site = await db.connectSite.findUnique({
    where: { restaurantId },
    select: { published: true },
  });
  const dish = announcedOnCard(
    readConnectDesign(site?.published),
    announcement.dish,
    category,
    announcement.price,
  );
  const draft = composeAnnouncement(house.profile, announcement);
  if (!draft.ok) throw new HouseDraftError(draft.problems);
  const { snapshot } = draft;
  return dish ? { ...snapshot, source: { ...snapshot.source, dish } } : snapshot;
}

/** Le prix envoyé doit être celui de la carte d'aujourd'hui, pour ce plat-là. */
function announcedOnCard(
  design: ConnectDesign | null,
  name: string,
  category: string | undefined,
  price: number | undefined,
) {
  const match = findDish(design, name, category);
  if (price !== undefined) {
    if (match.status === 'ambiguous') {
      throw new CardChangedError(
        `Plusieurs plats de votre carte s’appellent « ${name} » : choisissez-le dans la liste.`,
      );
    }
    if (match.status === 'missing') {
      throw new CardChangedError(
        `« ${name} » n’est plus à votre carte. Choisissez un plat avant d’enregistrer son prix.`,
      );
    }
    if (menuCents(match.dish.price) !== Math.round(price * 100)) {
      throw new CardChangedError(
        `Votre carte a changé : « ${match.dish.name} » est à ${menuPriceLabel(match.dish.price)}. Relisez l’annonce avant d’enregistrer.`,
      );
    }
  }
  if (match.status !== 'found') return undefined;
  return {
    name: match.dish.name.trim().slice(0, 120),
    category: match.category.slice(0, 120),
    ...(match.dish.price && { price: match.dish.price.slice(0, 20) }),
  };
}

/**
 * Une annonce libre aux couleurs de la maison. `seen` dit ce que l'écran a montré : absent, un
 * e-mail simple. Si le serveur composait autre chose, rien n'est créé et le gérant relit.
 */
export async function composeFreeDraft(
  restaurantId: string,
  { subject, bodyTemplate }: { subject?: string | null; bodyTemplate: string },
  seen?: { fingerprint: string; logo?: string },
): Promise<HouseSnapshot | undefined> {
  // Lu avant tout : sans approbation, aucune source n'est consultée ni relevée.
  const row = await db.houseProfile.findUnique({ where: { restaurantId }, select: { data: true } });
  if (!memoryOf(row?.data).approved) {
    if (seen) throw new HouseChangedError();
    return undefined;
  }
  const house = await readHouse(restaurantId);
  if (!seen || house.fingerprint !== seen.fingerprint) throw new HouseChangedError();
  const snapshot = composeFreeMessage(house.profile, {
    subject,
    body: bodyTemplate,
    logo: seen.logo,
  });
  return snapshot ?? undefined;
}

export class HouseDraftError extends Error {
  constructor(readonly problems: string[]) {
    super(`HOUSE_DRAFT: ${problems.join(', ')}`);
  }
}
