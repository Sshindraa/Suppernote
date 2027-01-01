/**
 * Le droit d'utiliser une photo dans les annonces d'un établissement : confirmé une fois, retiré à
 * la demande. Aucune photo n'est autorisée d'office, pas même celle de la carte ou du site.
 */
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { withPhoto } from '@suppernote/shared';
import { db } from '../../shared/db/client';
import { versionedHouse } from './house/house-mail-state';

export const PHOTO_RIGHTS = 'PHOTO_RIGHTS';
/** Ce qui est confirmé : les annonces envoyées par e-mail aux clients de l'établissement. */
export const PHOTO_SCOPE = 'ANNONCES_EMAIL';

export class PhotoRightsError extends Error {
  constructor() {
    super(PHOTO_RIGHTS);
  }
}

const hash = (image: string) => createHash('sha256').update(image).digest('hex');
type Client = Pick<PrismaClient, 'marketingPhotoRight'>;

/** Vrai sans photo, ou quand l'image qui partirait est autorisée pour cet établissement. */
export async function photoAllowed(
  client: Client,
  restaurantId: string,
  photo: string | null | undefined,
): Promise<boolean> {
  if (!photo) return true;
  const right = await client.marketingPhotoRight.findUnique({
    where: { restaurantId_imageHash: { restaurantId, imageHash: hash(photo) } },
  });
  return !!right && !right.revokedAt;
}

/**
 * La confirmation qui couvre cette image. `source` est l'empreinte du fichier importé : le même
 * fichier réduit autrement (autre appareil, lumière ajustée) hérite de la confirmation.
 * shortcut: l'empreinte du fichier vient du navigateur du restaurateur ; elle n'engage que lui,
 * comme la confirmation elle-même. La recalculer demanderait d'envoyer le fichier d'origine.
 */
export async function photoRight(restaurantId: string, photo: string, source?: string) {
  const imageHash = hash(photo);
  const own = await db.marketingPhotoRight.findUnique({
    where: { restaurantId_imageHash: { restaurantId, imageHash } },
  });
  if (own && !own.revokedAt) return own;
  if (!source) return null;
  const same = await db.marketingPhotoRight.findFirst({
    where: { restaurantId, sourceHash: source, revokedAt: null },
  });
  if (!same) return null;
  const { grantedBy, grantedAt, scope } = same;
  const data = { grantedBy, grantedAt, scope, sourceHash: source };
  return db.marketingPhotoRight.upsert({
    where: { restaurantId_imageHash: { restaurantId, imageHash } },
    create: { restaurantId, imageHash, ...data },
    update: { ...data, revokedAt: null, revokedBy: null },
  });
}

/** Confirmer. Une photo déjà autorisée garde son premier auteur et sa date. */
export async function grantPhoto(restaurantId: string, photo: string, by: string, source?: string) {
  const existing = await photoRight(restaurantId, photo, source);
  if (existing) return existing;
  const imageHash = hash(photo);
  const data = {
    grantedBy: by,
    grantedAt: new Date(),
    scope: PHOTO_SCOPE,
    sourceHash: source ?? null,
  };
  return db.marketingPhotoRight.upsert({
    where: { restaurantId_imageHash: { restaurantId, imageHash } },
    create: { restaurantId, imageHash, ...data },
    update: { ...data, revokedAt: null, revokedBy: null },
  });
}

/** Retirer : l'image, son fichier et ses autres versions. Les départs prévus seront retenus. */
export async function revokePhoto(
  restaurantId: string,
  photo: string,
  by: string,
  source?: string,
) {
  const imageHash = hash(photo);
  const own = await db.marketingPhotoRight.findUnique({
    where: { restaurantId_imageHash: { restaurantId, imageHash } },
  });
  const sources = [source, own?.sourceHash].filter((value): value is string => !!value);
  await db.marketingPhotoRight.updateMany({
    where: {
      restaurantId,
      revokedAt: null,
      OR: [{ imageHash }, { sourceHash: { in: sources } }],
    },
    data: { revokedAt: new Date(), revokedBy: by },
  });
}

/** Le choix fait au moment d'envoyer une annonce déjà enregistrée : confirmer, ou sans photo. */
export async function chooseCampaignPhoto(args: {
  restaurantId: string;
  campaignId: string;
  choice: 'confirm' | 'remove';
  by: string;
}): Promise<void> {
  const campaign = await db.marketingCampaign.findFirst({
    where: {
      id: args.campaignId,
      restaurantId: args.restaurantId,
      // Programmer et envoyer partent d'un brouillon : une annonce déjà programmée ne change pas ici.
      status: { in: ['DRAFT', 'READY'] },
    },
    select: { visual: { select: { photoDataUrl: true, house: true } } },
  });
  const visual = campaign?.visual;
  if (!visual?.photoDataUrl) return;
  if (args.choice === 'confirm') {
    await grantPhoto(args.restaurantId, visual.photoDataUrl, args.by);
    return;
  }
  const versioned = versionedHouse(visual.house);
  await db.marketingCampaignVisual.update({
    where: { campaignId: args.campaignId },
    data: {
      photoDataUrl: null,
      ...(versioned && { house: withPhoto(versioned, false) as unknown as Prisma.InputJsonValue }),
    },
  });
}
