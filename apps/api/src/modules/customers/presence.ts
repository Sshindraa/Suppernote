/**
 * La règle de présence : ce qu'on sait d'une réservation, à partir des données existantes.
 * Contrat de lecture commun (CRM, voix, marketing) : une visite « certaine » n'est jamais déduite
 * du seul passage de l'heure.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '../../shared/db/client';
import { ATTENDANCE_EVENT } from '../../shared/reservations/attendance';
import { restaurantClockParts } from '../../shared/timezone/restaurant-day';

export type Presence =
  /** Installée ou partie. */
  | 'recorded'
  /** L'équipe a répondu « Venu ». */
  | 'attested'
  /** Venue, couverts déjà comptés sur une installation « Sans résa ». */
  | 'walk_in_counted'
  /** Passée, jamais renseignée : l'ancienne estimation la compte comme visite. */
  | 'unrecorded'
  /** L'équipe a répondu « Je ne sais pas » : ni visite, ni absence. */
  | 'unknown'
  | 'no_show'
  | 'cancelled'
  | 'upcoming'
  /** Demande jamais confirmée. */
  | 'pending';

export type PresenceRow = {
  state: string;
  status?: string | null;
  startsAt: Date | null;
  reservedAt: Date;
  /** Réponses au journal, la plus récente d'abord (voir `attendanceSelect`). */
  auditLog?: ReadonlyArray<{ metadata: unknown }>;
};

/** À ajouter au `select` d'une réservation pour que la règle voie les réponses de l'équipe. */
export const attendanceSelect = {
  where: { event: ATTENDANCE_EVENT },
  orderBy: { createdAt: 'desc' },
  take: 1,
  select: { metadata: true },
} satisfies Prisma.Reservation$auditLogArgs;

export function presenceOf(row: PresenceRow, now: Date): Presence {
  const startsAt = row.startsAt ?? row.reservedAt;
  if (row.state === 'NO_SHOW' || row.status === 'NO_SHOW') return 'no_show';
  if (row.status === 'CANCELLED' || ['CANCELLED', 'FAILED', 'EXPIRED'].includes(row.state)) {
    return 'cancelled';
  }
  if (startsAt.getTime() >= now.getTime()) return 'upcoming';
  if (row.state === 'SEATED' || row.state === 'HONORED') return 'recorded';
  if (row.state !== 'CONFIRMED') return 'pending';
  const said = (row.auditLog?.[0]?.metadata ?? null) as {
    answer?: string;
    startsAt?: string;
  } | null;
  // Une réservation déplacée depuis la réponse redevient non renseignée.
  if (said?.startsAt !== startsAt.toISOString()) return 'unrecorded';
  if (said.answer === 'came') return 'attested';
  if (said.answer === 'counted_walk_in') return 'walk_in_counted';
  return said.answer === 'unknown' ? 'unknown' : 'unrecorded';
}

/** Présence prouvée : la seule à présenter comme certaine. */
export function isCertainPresence(presence: Presence): boolean {
  return presence === 'recorded' || presence === 'attested' || presence === 'walk_in_counted';
}

export type CustomerPresence = {
  /** Visites prouvées, de la plus ancienne à la plus récente. */
  certainVisits: Date[];
  /** Réservations passées jamais renseignées : une estimation, pas une preuve. */
  estimatedVisits: Date[];
  /** « Je ne sais pas » : ni visite, ni absence, mais la réservation a bien existé. */
  unknownAnswers: Date[];
  noShows: Date[];
};

/**
 * Lecture commune : une réservation compte une fois, dans une seule liste. Annulations et
 * réservations à venir n'apparaissent nulle part.
 */
export async function loadCustomerPresence(
  restaurantId: string,
  customerIds: string[],
  now = new Date(),
  reader: Pick<PrismaClient, 'reservation'> = db,
): Promise<Map<string, CustomerPresence>> {
  const result = new Map<string, CustomerPresence>(
    customerIds.map((id) => [
      id,
      { certainVisits: [], estimatedVisits: [], unknownAnswers: [], noShows: [] },
    ]),
  );
  const rows = await reader.reservation.findMany({
    where: { restaurantId, isTest: false, customerId: { in: customerIds } },
    select: {
      id: true,
      customerId: true,
      state: true,
      status: true,
      startsAt: true,
      reservedAt: true,
      auditLog: attendanceSelect,
    },
  });
  // Heure effective (après un déplacement aussi), l'identifiant départage.
  const at = (row: { startsAt: Date | null; reservedAt: Date }) =>
    (row.startsAt ?? row.reservedAt).getTime();
  rows.sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
  for (const row of rows) {
    const customer = result.get(row.customerId!);
    if (!customer) continue;
    const presence = presenceOf(row, now);
    const date = row.startsAt ?? row.reservedAt;
    if (isCertainPresence(presence)) customer.certainVisits.push(date);
    else if (presence === 'unrecorded') customer.estimatedVisits.push(date);
    else if (presence === 'unknown') customer.unknownAnswers.push(date);
    else if (presence === 'no_show') customer.noShows.push(date);
  }
  return result;
}

/** Deux réservations à la même heure (doublon, fiches regroupées) ne font qu'une présence. */
export function distinctTimes(dates: Date[]): Date[] {
  return [...new Map(dates.map((date) => [date.getTime(), date])).values()];
}

const USUAL_MIN_VISITS = 3;

export type CustomerKnowledge = {
  provenVisits: number;
  lastProvenVisitAt: Date | null;
  /** Réservations passées dont on ignore si le client est venu. */
  unknownBookings: number;
  noShows: number;
  lastBookingAt: Date | null;
  /** 0 = dimanche. Établi : 3 visites prouvées ce jour-là, et au moins la moitié du total. */
  usualWeekdays: number[];
  usualServices: Array<'midi' | 'soir'>;
  completeness: 'complete' | 'partial' | 'none';
};

/** Ce qu'on peut affirmer d'un client, et ce qu'on ignore, à partir de ses réservations passées. */
export function describeCustomer(presence: CustomerPresence, timeZone: string): CustomerKnowledge {
  const proven = distinctTimes(presence.certainVisits).sort((a, b) => a.getTime() - b.getTime());
  const provenTimes = new Set(proven.map((date) => date.getTime()));
  const unknown = distinctTimes([...presence.estimatedVisits, ...presence.unknownAnswers]).filter(
    (date) => !provenTimes.has(date.getTime()),
  );
  const last = (dates: Date[]) =>
    dates.length ? new Date(Math.max(...dates.map((date) => date.getTime()))) : null;
  const usual = <T>(values: T[]) =>
    [...new Set(values)].filter((value) => {
      const count = values.filter((other) => other === value).length;
      return count >= USUAL_MIN_VISITS && count * 2 >= values.length;
    });
  const local = proven.map((date) => restaurantClockParts(date, timeZone));
  const known = proven.length + presence.noShows.length;
  return {
    provenVisits: proven.length,
    lastProvenVisitAt: last(proven),
    unknownBookings: unknown.length,
    noShows: presence.noShows.length,
    lastBookingAt: last([...proven, ...unknown]),
    usualWeekdays: usual(local.map((part) => new Date(`${part.dayKey}T12:00:00Z`).getUTCDay())),
    usualServices: usual(local.map((part) => (part.hour < 16 ? 'midi' : 'soir'))),
    completeness: unknown.length === 0 ? 'complete' : known === 0 ? 'none' : 'partial',
  };
}
