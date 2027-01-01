/**
 * Corriger le prix d'un plat dans une ou plusieurs annonces, tout ou rien. Une annonce programmée le
 * reste : le worker lit le texte au moment de l'envoi.
 */
import {
  dishNames,
  findDish,
  menuCents,
  plainDish,
  priceAmounts,
  replaceDishPrice,
  reviseSnapshot,
  toCents,
  type ConnectDesign,
} from '@suppernote/shared';
import { MarketingCampaignStatus as Status } from '@prisma/client';
import { db } from '../../shared/db/client';
import { announcedDish, CARD_CHANGED } from '../marketing/card-check';
import { versionedHouse } from '../marketing/house/house-mail-state';

/**
 * Seconde ceinture. La garantie est la version : le worker ne réserve une campagne que si elle n'a
 * pas changé depuis sa lecture.
 */
const CLOSE_TO_SEND_MS = 10 * 60_000;

export type Refusal =
  | 'CARTE_CHANGEE'
  | 'ANNONCE_INTROUVABLE'
  | 'ANNONCE_AUTRE_PLAT'
  | 'ANNONCE_NON_MODIFIABLE'
  | 'ANNONCE_MODIFIEE'
  | 'DEPART_TROP_PROCHE'
  | 'PRIX_AMBIGU';

export class PriceCorrectionRefused extends Error {
  constructor(
    readonly code: Refusal,
    readonly campaignId?: string,
  ) {
    super(code);
  }
}

/**
 * Le prix du plat, au plus une fois par champ, et aucun autre montant qui puisse aussi être le sien :
 * sinon le gérant corrige lui-même. Suppléments, formules et autres plats ne bougent pas.
 */
export function correctedContent(
  content: { subject: string | null; bodyTemplate: string },
  from: string,
  to: string,
  dish: string,
  others: string[] = [],
) {
  const own = (text: string) => priceAmounts(text, dish, others).filter((a) => a.ofDish);
  const amounts = [...own(content.subject ?? ''), ...own(content.bodyTemplate)];
  const subject = replaceDishPrice(content.subject ?? '', from, to, dish, others);
  const body = replaceDishPrice(content.bodyTemplate, from, to, dish, others);
  const sure =
    amounts.every((a) => a.cents === toCents(from) || a.cents === toCents(to)) &&
    subject.count <= 1 &&
    body.count <= 1;
  return sure ? { subject: content.subject && subject.text, bodyTemplate: body.text } : null;
}

export async function correctPrices(args: {
  restaurantId: string;
  dish: string;
  from: string;
  to: string;
  /** `updatedAt` : la version que le gérant a sous les yeux. */
  campaigns: Array<{ id: string; updatedAt: string }>;
  /** Auteur de la correction, haché. */
  by: string;
  now?: Date;
}) {
  const now = args.now ?? new Date();
  const site = await db.connectSite.findUnique({
    where: { restaurantId: args.restaurantId },
    select: { published: true },
  });
  const design = (site?.published ?? null) as ConnectDesign | null;
  const names = dishNames(design);
  // Chaque annonce doit désigner, sans doute possible, ce plat à ce prix.
  const onMenu = (name: string, category?: string) => {
    const match = findDish(design, name, category);
    return match.status === 'found' && menuCents(match.dish.price) === toCents(args.to)
      ? match.dish
      : null;
  };
  if (!names.some((name) => plainDish(name) === plainDish(args.dish))) {
    throw new PriceCorrectionRefused('CARTE_CHANGEE');
  }

  await db.$transaction(async (tx) => {
    // Même ordre pour toutes les corrections : deux demandes croisées ne se bloquent pas.
    for (const wanted of [...args.campaigns].sort((a, b) => a.id.localeCompare(b.id))) {
      const row = await tx.marketingCampaign.findFirst({
        where: { id: wanted.id, restaurantId: args.restaurantId },
        include: {
          visual: { select: { house: true } },
          messages: { where: { status: { not: 'PENDING' } }, select: { id: true }, take: 1 },
        },
      });
      const refuse = (code: Refusal) => new PriceCorrectionRefused(code, wanted.id);
      if (!row) throw refuse('ANNONCE_INTROUVABLE');
      const announced = announcedDish(row.visual?.house);
      if (!announced || plainDish(announced.name) !== plainDish(args.dish)) {
        throw refuse('ANNONCE_AUTRE_PLAT');
      }
      if (!onMenu(announced.name, announced.category)) throw refuse('CARTE_CHANGEE');
      const others = names.filter((name) => plainDish(name) !== plainDish(announced.name));
      let house;
      try {
        house = versionedHouse(row.visual?.house);
      } catch {
        throw refuse('ANNONCE_NON_MODIFIABLE');
      }
      // Le prix écrit à part par l'habillage, à côté de celui que le gérant a pu taper.
      const shown = house?.facts.price;
      // Déjà au bon prix : la même demande rejouée réussit sans rien écrire.
      const written = [row.subject ?? '', row.bodyTemplate]
        .flatMap((text) => priceAmounts(text, announced.name, others))
        .filter((amount) => amount.ofDish);
      if (
        (written.length || shown !== undefined) &&
        written.every((amount) => amount.cents === toCents(args.to)) &&
        (shown === undefined || shown * 100 === toCents(args.to))
      ) {
        continue;
      }
      const editable: Status[] = [Status.DRAFT, Status.READY, Status.SCHEDULED];
      // Un envoi commencé puis revenu en « prête » ne se réécrit pas non plus.
      if (!editable.includes(row.status) || row.messages.length) {
        throw refuse('ANNONCE_NON_MODIFIABLE');
      }
      if (row.updatedAt.toISOString() !== wanted.updatedAt) throw refuse('ANNONCE_MODIFIEE');
      if (row.scheduledAt && row.scheduledAt.getTime() - now.getTime() < CLOSE_TO_SEND_MS) {
        throw refuse('DEPART_TROP_PROCHE');
      }
      const cents = shown === undefined ? undefined : Math.round(shown * 100);
      if (cents !== undefined && cents !== toCents(args.from) && cents !== toCents(args.to)) {
        throw refuse('PRIX_AMBIGU');
      }
      const content = correctedContent(row, args.from, args.to, announced.name, others);
      // Sans prix nulle part à remplacer, il n'y a rien de sûr à faire.
      if (!content || (!written.length && shown === undefined)) throw refuse('PRIX_AMBIGU');
      const { count } = await tx.marketingCampaign.updateMany({
        where: {
          id: row.id,
          restaurantId: args.restaurantId,
          status: row.status,
          updatedAt: row.updatedAt,
        },
        // La carte et l'annonce sont de nouveau d'accord : le motif de la retenue tombe.
        data: { ...content, ...(row.lastErrorCode === CARD_CHANGED && { lastErrorCode: null }) },
      });
      if (count !== 1) throw refuse('ANNONCE_MODIFIEE');
      if (house) {
        const facts = reviseSnapshot(
          house,
          shown === undefined ? {} : { price: toCents(args.to) / 100 },
        );
        const { dish: recorded } = facts.source;
        const revised = recorded
          ? { ...facts, source: { ...facts.source, dish: { ...recorded, price: args.to } } }
          : facts;
        // Corriger le prix est un geste relu : il ne vaut que si le reste l'était déjà.
        const review =
          house.review?.message === row.bodyTemplate
            ? { by: args.by, at: now.toISOString(), message: content.bodyTemplate }
            : undefined;
        await tx.marketingCampaignVisual.update({
          where: { campaignId: row.id },
          data: { house: { ...revised, ...(review && { review }) } },
        });
      }
    }
  });
}
