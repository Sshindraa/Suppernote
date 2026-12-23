/**
 * Confirmation humaine d'une demande de réservation, commune à Pilotage, Salle et Réservations :
 * on confirme l'heure et la taille que la personne a lues, par la seule route dédiée
 * `POST reservations/:id/confirm`, sans repli.
 */
import { ApiError } from '@/lib/api-error';

export type ConfirmationFacts = { startsAt: string; partySize: number };

/** Heure qui fait foi : le créneau, et pour les anciennes lignes l'heure demandée. */
export function reservationTime(row: { startsAt?: string | null; reservedAt: string }): string {
  return row.startsAt ?? row.reservedAt;
}

export function confirmationFacts(row: {
  startsAt?: string | null;
  reservedAt?: string | null;
  partySize?: number | null;
}): ConfirmationFacts | null {
  const startsAt = row.startsAt ?? row.reservedAt;
  const partySize = row.partySize;
  return startsAt &&
    Number.isFinite(Date.parse(startsAt)) &&
    Number.isInteger(partySize) &&
    partySize! > 0
    ? { startsAt, partySize: partySize! }
    : null;
}

export const sameFacts = (a: ConfirmationFacts, b: ConfirmationFacts): boolean =>
  a.partySize === b.partySize && Date.parse(a.startsAt) === Date.parse(b.startsAt);

export const REQUEST_CHANGED =
  'Cette demande a changé. Vérifiez le nouvel horaire et le nombre de personnes avant de confirmer.';
export const FACTS_MISSING =
  'L’heure ou le nombre de personnes manque. Actualisez avant de confirmer.';
export const CONFIRMATION_UNAVAILABLE =
  'Confirmation indisponible. Actualisez le carnet avant de réessayer.';
export const CONFIRMATION_UNKNOWN =
  'Nous ne savons pas si la confirmation est passée. Vérifiez le carnet avant de réessayer.';

/** Ce qui empêche de confirmer ce qui est affiché, par rapport à ce que la personne a lu. */
export function factsNotice(
  read: ConfirmationFacts | null | undefined,
  shown: ConfirmationFacts | null,
): string | null {
  if (!shown) return FACTS_MISSING;
  return read && !sameFacts(read, shown) ? REQUEST_CHANGED : null;
}

const STALE_CONFIRMATION: Record<string, string> = {
  RESERVATION_CHANGED: REQUEST_CHANGED,
  RESERVATION_ALREADY_PROCESSED: 'Cette demande a déjà été traitée. Rien n’a été confirmé.',
  RESERVATION_TIME_PASSED: 'L’heure demandée est passée. Rien n’a été confirmé.',
};

/** Message à afficher quand le serveur refuse une confirmation parce que la demande a bougé. */
export function staleConfirmationMessage(error: unknown): string | null {
  return error instanceof ApiError ? (STALE_CONFIRMATION[error.code ?? ''] ?? null) : null;
}

/** Route absente (serveur restauré) ou envoi sans réponse fiable. `null` pour un refus explicite. */
export function unconfirmedMessage(error: unknown): string | null {
  if (error instanceof ApiError) {
    if (error.status === 404 || error.status === 405) return CONFIRMATION_UNAVAILABLE;
    return error.status >= 500 ? CONFIRMATION_UNKNOWN : null;
  }
  // `fetch` rejette avec une TypeError quand la réponse n'arrive pas.
  return error instanceof TypeError ? CONFIRMATION_UNKNOWN : null;
}

/** Échec après lequel il faut relire avant tout nouvel essai. `null` : refus sans relecture utile. */
export function rereadMessage(error: unknown): string | null {
  const known = staleConfirmationMessage(error) ?? unconfirmedMessage(error);
  if (known) return known;
  return error instanceof ApiError && error.status === 409 ? error.message : null;
}

export function confirmReservation<T = unknown>(
  post: <R>(path: string, body?: unknown) => Promise<R>,
  id: string,
  expected: ConfirmationFacts,
): Promise<T> {
  return post<T>(`reservations/${id}/confirm`, { expected });
}
