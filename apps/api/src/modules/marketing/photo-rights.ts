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
type Tx = Prisma.TransactionClient;

/** Vrai sans photo, ou quand l'image qui partirait est autorisée pour cet établissement. */
export async function photoAllowed(
  client: Client,
  restaurantId: string,
  photo: string | null | undefined,
): Promise<boolean> {
  if (!photo) return true;
  return !!(await client.marketingPhotoRight.findFirst({
    where: { restaurantId, imageHash: hash(photo), revokedAt: null },
  }));
}

/** Une écriture à la fois par établissement : un retrait ne croise pas une confirmation. */
function exclusive<T>(restaurantId: string, write: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`photo-rights:${restaurantId}`}, 0))`;
    return write(tx);
  });
}

/** Retire, de proche en proche, tout ce qui partage une image envoyée ou un fichier d'origine. */
async function revokeVersions(
  tx: Tx,
  restaurantId: string,
  images: Set<string>,
  sources: Set<string>,
  by: string,
) {
  const rows = await tx.marketingPhotoRight.findMany({ where: { restaurantId } });
  let size = 0;
  while (size !== images.size + sources.size) {
    size = images.size + sources.size;
    for (const row of rows) {
      if (!images.has(row.imageHash) && !sources.has(row.sourceHash)) continue;
      images.add(row.imageHash);
      sources.add(row.sourceHash);
    }
  }
  await tx.marketingPhotoRight.updateMany({
    where: { restaurantId, revokedAt: null, imageHash: { in: [...images] } },
    data: { revokedAt: new Date(), revokedBy: by },
  });
}

/** La confirmation en cours pour cette image ou ce fichier ; le lien entre les deux est noté. */
async function current(tx: Tx, restaurantId: string, imageHash: string, source?: string) {
  const rows = await tx.marketingPhotoRight.findMany({
    where: {
      restaurantId,
      OR: [{ imageHash }, ...(source ? [{ sourceHash: source }] : [])],
    },
  });
  const live = rows.filter((row) => !row.revokedAt);
  const from = live.find((row) => row.imageHash === imageHash) ?? live[0];
  // Sans fichier d'origine, seules les lignes de cette image ont été lues.
  if (!source) return from ?? null;
  // Un retrait l'emporte sur une confirmation plus ancienne, même si le lien n'apparaît qu'ici.
  const revoked = rows
    .filter((row) => row.revokedAt)
    .sort((a, b) => b.revokedAt!.getTime() - a.revokedAt!.getTime())[0];
  if (revoked && live.some((row) => row.grantedAt < revoked.revokedAt!)) {
    await revokeVersions(
      tx,
      restaurantId,
      new Set([imageHash]),
      new Set([source]),
      revoked.revokedBy!,
    );
    return null;
  }
  if (!from) return null;
  if (live.some((row) => row.imageHash === imageHash && row.sourceHash === source)) return from;
  const { grantedBy, grantedAt, scope } = from;
  return save(tx, restaurantId, imageHash, source, { grantedBy, grantedAt, scope });
}

function save(
  tx: Tx,
  restaurantId: string,
  imageHash: string,
  sourceHash: string,
  grant: { grantedBy: string; grantedAt: Date; scope: string },
) {
  return tx.marketingPhotoRight.upsert({
    where: {
      restaurantId_imageHash_sourceHash: { restaurantId, imageHash, sourceHash },
    },
    create: { restaurantId, imageHash, sourceHash, ...grant },
    update: { ...grant, revokedAt: null, revokedBy: null },
  });
}

/**
 * La confirmation qui couvre cette image. `source` est l'empreinte du fichier d'origine : le même
 * fichier réduit autrement (autre appareil, lumière ajustée) hérite de la confirmation.
 * shortcut: l'empreinte du fichier vient du navigateur du restaurateur ; elle n'engage que lui,
 * comme la confirmation elle-même. La recalculer demanderait d'envoyer le fichier d'origine.
 */
export function photoRight(restaurantId: string, photo: string, source?: string) {
  return exclusive(restaurantId, (tx) => current(tx, restaurantId, hash(photo), source));
}

/**
 * Confirmer. Sans fichier d'origine, pas de confirmation : un retrait ne pourrait pas retrouver les
 * autres versions. Une photo déjà autorisée garde son premier auteur et sa date.
 */
export function grantPhoto(restaurantId: string, photo: string, by: string, source: string) {
  const imageHash = hash(photo);
  return exclusive(
    restaurantId,
    async (tx) =>
      (await current(tx, restaurantId, imageHash, source)) ??
      save(tx, restaurantId, imageHash, source, {
        grantedBy: by,
        grantedAt: new Date(),
        scope: PHOTO_SCOPE,
      }),
  );
}

/** Retirer une fois : l'image, son fichier et toutes les versions reliées. Les départs sont retenus. */
export function revokePhoto(restaurantId: string, photo: string, by: string, source?: string) {
  return exclusive(restaurantId, (tx) =>
    revokeVersions(tx, restaurantId, new Set([hash(photo)]), new Set(source ? [source] : []), by),
  );
}

/** Au moment d'envoyer une annonce déjà enregistrée dont la photo n'est pas autorisée : sans elle. */
export async function removeCampaignPhoto(restaurantId: string, campaignId: string): Promise<void> {
  const campaign = await db.marketingCampaign.findFirst({
    where: {
      id: campaignId,
      restaurantId,
      // Programmer et envoyer partent d'un brouillon : une annonce déjà programmée ne change pas ici.
      status: { in: ['DRAFT', 'READY'] },
    },
    select: { visual: { select: { photoDataUrl: true, house: true } } },
  });
  const visual = campaign?.visual;
  if (!visual?.photoDataUrl) return;
  const versioned = versionedHouse(visual.house);
  await db.marketingCampaignVisual.update({
    where: { campaignId },
    data: {
      photoDataUrl: null,
      ...(versioned && { house: withPhoto(versioned, false) as unknown as Prisma.InputJsonValue }),
    },
  });
}
