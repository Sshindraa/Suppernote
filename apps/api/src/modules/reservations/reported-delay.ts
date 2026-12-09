import type { Prisma } from '@prisma/client';

/** Retard annoncé par le client (téléphone), tel que l'équipe le voit sur la réservation. */
export type ReportedDelay = { minutes: number; reportedAt: string; expectedAt: string };

/** Seules les réservations pas encore arrivées portent un retard annoncé. */
const WAITING_STATES = new Set(['PENDING', 'CONFIRMED']);

/**
 * Dernier `reservation_delay_reported` de chaque réservation en attente ou confirmée.
 * Arrivée prévue : à partir de l'heure de réservation, ou de l'heure de l'appel si le client
 * appelle déjà en retard.
 */
export async function reportedDelaysFor(
  client: { reservationAuditLog: Pick<Prisma.ReservationAuditLogDelegate, 'findMany'> },
  reservations: ReadonlyArray<{ id: string; state: string; startsAt: Date | null }>,
): Promise<Map<string, ReportedDelay>> {
  const waiting = reservations.filter((r) => WAITING_STATES.has(r.state));
  const delays = new Map<string, ReportedDelay>();
  if (waiting.length === 0) return delays;

  const logs = await client.reservationAuditLog.findMany({
    where: {
      reservationId: { in: waiting.map((r) => r.id) },
      event: 'reservation_delay_reported',
    },
    orderBy: { createdAt: 'desc' },
    select: { reservationId: true, event: true, createdAt: true, metadata: true },
  });
  const startsAtById = new Map(waiting.map((r) => [r.id, r.startsAt]));

  for (const log of logs) {
    if (!log.reservationId || delays.has(log.reservationId)) continue;
    if (log.event !== 'reservation_delay_reported') continue;
    const minutes = (log.metadata as { delayMinutes?: unknown } | null)?.delayMinutes;
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes <= 0) continue;
    const startsAt = startsAtById.get(log.reservationId);
    const from = Math.max(startsAt?.getTime() ?? 0, log.createdAt.getTime());
    delays.set(log.reservationId, {
      minutes,
      reportedAt: log.createdAt.toISOString(),
      expectedAt: new Date(from + minutes * 60_000).toISOString(),
    });
  }
  return delays;
}
