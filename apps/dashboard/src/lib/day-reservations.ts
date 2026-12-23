import { reservationTime } from '@/lib/reservation-confirmation';
import type { Reservation } from '@/types/api';

/** Instant affiché partout pour le service : `startsAt ?? reservedAt`. */
export const slotMs = (reservation: Reservation) => Date.parse(reservationTime(reservation));

/** Ordre d'un jour de service, stable à égalité. */
export const compareBySlot = (a: Reservation, b: Reservation) =>
  slotMs(a) - slotMs(b) || a.id.localeCompare(b.id);

export async function getDayReservations(
  get: <T>(path: string, options?: { signal?: AbortSignal }) => Promise<T>,
  date: string,
  signal?: AbortSignal,
): Promise<Reservation[]> {
  const path = `v2/reservations/day?date=${date}`;
  const rows = signal ? await get<Reservation[]>(path, { signal }) : await get<Reservation[]>(path);
  if (!Array.isArray(rows)) throw new Error('Réponse de réservations invalide.');
  return rows;
}
