/**
 * La vie d'un habillage versionné après le brouillon : relu au départ, refusé s'il est périmé. Les
 * campagnes sans version ne sont jamais touchées.
 */
import {
  followFreeMessage,
  hasMailVersion,
  parseHouseSnapshot,
  sendProblems,
  type HouseSnapshot,
} from '@suppernote/shared';
import { Prisma } from '@prisma/client';
import { db } from '../../../shared/db/client';

export const HOUSE_MAIL_OUTDATED = 'HOUSE_MAIL_OUTDATED';

export const versionedHouse = (house: unknown): HouseSnapshot | null =>
  hasMailVersion(house) ? parseHouseSnapshot(house) : null;

/**
 * Une annonce libre suit ce que son auteur récrit, avec l'identité déjà enregistrée : la
 * présentation ne disparaît jamais, seul le grand titre suit l'objet. Les autres ne changent pas.
 */
export function followFreeAnnouncement(
  house: unknown,
  next: { channel: string; subject?: string | null; bodyTemplate: string },
  online: boolean,
): HouseSnapshot | undefined {
  const snapshot = versionedHouse(house);
  if (snapshot?.occasion !== 'annonce' || next.channel !== 'EMAIL') return undefined;
  return followFreeMessage(snapshot, { subject: next.subject, body: next.bodyTemplate }, online);
}

/** Vrai quand l'e-mail ne peut plus partir tel quel : illisible, non relu, modifié ou passé. */
export function houseMailOutdated(house: unknown, message: string, sendAt: Date): boolean {
  if (!hasMailVersion(house)) return false;
  try {
    return sendProblems(parseHouseSnapshot(house), { message, sendAt }).length > 0;
  } catch {
    return true;
  }
}

/** Toucher « Envoyer » ou « Programmer », c'est avoir relu ce message-là. */
export async function reviewHouseMail(args: {
  restaurantId: string;
  campaignId: string;
  by: string;
  sendAt: Date;
}): Promise<void> {
  const campaign = await db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
    select: { bodyTemplate: true, visual: { select: { house: true } } },
  });
  // Introuvable ou sans habillage versionné : le lancement fait ses propres contrôles.
  if (!campaign || !hasMailVersion(campaign.visual?.house)) return;
  const reviewed = {
    ...(campaign.visual!.house as Prisma.JsonObject),
    review: { by: args.by, at: new Date().toISOString(), message: campaign.bodyTemplate },
  };
  if (houseMailOutdated(reviewed, campaign.bodyTemplate, args.sendAt)) {
    throw new Error(HOUSE_MAIL_OUTDATED);
  }
  await db.marketingCampaignVisual.update({
    where: { campaignId: args.campaignId },
    data: { house: reviewed },
  });
}
