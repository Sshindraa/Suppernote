/**
 * Corriger le prix d'un plat dans une ou plusieurs annonces, tout ou rien. Une annonce programmée le
 * reste : le worker lit le texte au moment de l'envoi.
 */
import { reviseSnapshot, type ConnectDesign } from '@suppernote/shared';
import { MarketingCampaignStatus as Status } from '@prisma/client';
import { db } from '../../shared/db/client';
import { versionedHouse } from '../marketing/house/house-mail-state';
import { dishIn } from './checks';

/**
 * Seconde ceinture. La garantie est la version : le worker ne réserve une campagne que si elle n'a
 * pas changé depuis sa lecture.
 */
const CLOSE_TO_SEND_MS = 10 * 60_000;
const AMOUNT = /(\d{1,4}(?:[.,]\d{1,2})?)(?=\s*€)/g;
const euros = (value: string) => Number(value.replace(',', '.'));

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

/** Remplace le montant écrit devant « € », et lui seul : ni « 118 € », ni « 18 couverts ». */
export function replacePrice(text: string, from: string, to: string) {
  let count = 0;
  const result = text.replace(AMOUNT, (amount) =>
    euros(amount) === euros(from) ? (count++, to) : amount,
  );
  return { text: result, count };
}

/** Un seul montant dans l'annonce, au plus une fois par champ : sinon le gérant corrige lui-même. */
export function correctedContent(
  content: { subject: string | null; bodyTemplate: string },
  from: string,
  to: string,
) {
  const amounts = `${content.subject ?? ''} ${content.bodyTemplate}`.match(AMOUNT) ?? [];
  const subject = replacePrice(content.subject ?? '', from, to);
  const body = replacePrice(content.bodyTemplate, from, to);
  const sure =
    amounts.length > 0 &&
    amounts.every((amount) => euros(amount) === euros(from)) &&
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
  const onMenu = dishIn(site?.published as ConnectDesign | null, args.dish);
  if (!onMenu || euros(onMenu.price) !== euros(args.to)) {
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
      const headline = (row.visual?.house as { headline?: string } | null)?.headline;
      if (!headline || dishIn(site!.published as ConnectDesign, headline) !== onMenu) {
        throw refuse('ANNONCE_AUTRE_PLAT');
      }
      let house;
      try {
        house = versionedHouse(row.visual?.house);
      } catch {
        throw refuse('ANNONCE_NON_MODIFIABLE');
      }
      // Le prix écrit à part par l'habillage, à côté de celui que le gérant a pu taper.
      const shown = house?.facts.price;
      // Déjà au bon prix : la même demande rejouée réussit sans rien écrire.
      const written = `${row.subject ?? ''} ${row.bodyTemplate}`.match(AMOUNT) ?? [];
      if (
        (written.length || shown !== undefined) &&
        written.every((amount) => euros(amount) === euros(args.to)) &&
        (shown === undefined || shown === euros(args.to))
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
      if (shown !== undefined && shown !== euros(args.from) && shown !== euros(args.to)) {
        throw refuse('PRIX_AMBIGU');
      }
      // Sans montant dans ses mots, le texte du gérant reste tel quel : seuls les faits changent.
      const content =
        !written.length && shown !== undefined
          ? { subject: row.subject, bodyTemplate: row.bodyTemplate }
          : correctedContent(row, args.from, args.to);
      if (!content) throw refuse('PRIX_AMBIGU');
      const { count } = await tx.marketingCampaign.updateMany({
        where: {
          id: row.id,
          restaurantId: args.restaurantId,
          status: row.status,
          updatedAt: row.updatedAt,
        },
        data: content,
      });
      if (count !== 1) throw refuse('ANNONCE_MODIFIEE');
      if (house) {
        const revised = reviseSnapshot(house, shown === undefined ? {} : { price: euros(args.to) });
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
