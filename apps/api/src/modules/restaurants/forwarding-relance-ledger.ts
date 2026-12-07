/**
 * Marqueur durable des relances de renvoi d'appel.
 *
 * Contrat produit : « trois relances, pas une de plus ». Un `PATCH /restaurant/onboarding` peut
 * déplacer l'ancre d'essai et réarmer les trois jobs ; sans ce ledger, le même palier repartait
 * une deuxième fois. La clé unique `(restaurantId, step)` ne contient volontairement pas l'ancre :
 * un palier déjà parti ne repart jamais, quelle que soit la nouvelle ancre.
 *
 * La lecture (`forwardingRelanceSent`) sert à sortir avant de consommer un créneau quotidien ;
 * l'écriture (`claimForwardingRelance`) tranche les courses concurrentes entre deux jobs du même
 * palier. `releaseForwardingRelance` défait la réservation quand l'envoi échoue, pour que le
 * retry BullMQ puisse réellement renvoyer.
 */

import { db } from '../../shared/db/client';
import { logger } from '../../shared/logger/pino';

export type ForwardingRelanceStep = 'day1' | 'day3' | 'day7';

/** Vrai si ce palier a déjà été envoyé à ce restaurant (audit ou anti-doublon). */
export async function forwardingRelanceSent(
  restaurantId: string,
  step: ForwardingRelanceStep,
): Promise<boolean> {
  const existing = await db.forwardingRelanceSend.findFirst({
    where: { restaurantId, step },
    select: { id: true },
  });
  return existing !== null;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * Réserve le palier avant l'envoi. `false` = un autre job l'a déjà réservé (course concurrente) ;
 * une autre erreur Prisma remonte telle quelle.
 */
export async function claimForwardingRelance(args: {
  restaurantId: string;
  step: ForwardingRelanceStep;
  anchorAt: Date;
}): Promise<boolean> {
  try {
    await db.forwardingRelanceSend.create({
      data: { restaurantId: args.restaurantId, step: args.step, anchorAt: args.anchorAt },
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/**
 * Libère la réservation quand l'e-mail n'est pas parti : sans cela le retry BullMQ serait bloqué
 * par le marqueur et le restaurateur ne recevrait jamais ce palier. Best-effort : un échec de
 * suppression est journalisé, jamais propagé (l'erreur d'envoi d'origine reste la vraie cause).
 */
export async function releaseForwardingRelance(args: {
  restaurantId: string;
  step: ForwardingRelanceStep;
}): Promise<void> {
  try {
    await db.forwardingRelanceSend.deleteMany({
      where: { restaurantId: args.restaurantId, step: args.step },
    });
  } catch (err) {
    logger.warn(
      { err, restaurantId: args.restaurantId, step: args.step },
      'forwarding relance claim release failed',
    );
  }
}
