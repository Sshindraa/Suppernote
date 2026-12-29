/**
 * La règle de présence : ce qu'on sait d'une réservation, à partir des données existantes.
 * Contrat de lecture commun (CRM, voix, marketing) : une visite « certaine » n'est jamais déduite
 * du seul passage de l'heure.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '../../shared/db/client';
import { ATTENDANCE_EVENT } from '../../shared/reservations/attendance';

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

const PAGE = 10_000;
type Page = { orderBy: { id: 'asc' }; take: number; cursor?: { id: string }; skip?: number };

/**
 * Prisma ne découpe pas la lecture d'une relation triée (le journal) : au-delà de 32 767
 * réservations à la fois, la base refuse. On lit donc par pages, à partir du dernier identifiant.
 */
export async function findAllByPages<T extends { id: string }>(
  find: (page: Page) => PromiseLike<T[]>,
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const after = rows.at(-1)?.id;
    const page = await find({
      orderBy: { id: 'asc' },
      take: PAGE,
      ...(after && { cursor: { id: after }, skip: 1 }),
    });
    for (const row of page) rows.push(row);
    if (page.length < PAGE) return rows;
  }
}

/** La même lecture pour une liste de clients, elle aussi trop longue pour un seul appel. */
export async function findByCustomerChunks<T extends { id: string }>(
  customerIds: string[],
  find: (chunk: string[], page: Page) => PromiseLike<T[]>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < customerIds.length; start += PAGE) {
    const chunk = customerIds.slice(start, start + PAGE);
    for (const row of await findAllByPages((page) => find(chunk, page))) rows.push(row);
  }
  return rows;
}

export type CustomerPresence = {
  /** Visites prouvées, de la plus ancienne à la plus récente. */
  certainVisits: Date[];
  /** Réservations passées jamais renseignées : une estimation, pas une preuve. */
  estimatedVisits: Date[];
  /** « Je ne sais pas » : ni visite, ni absence, mais la réservation a bien existé. */
  unknownAnswers: Date[];
  noShows: Date[];
  upcoming: Date[];
  /** Réservations passées maintenues (ni annulées ni absence), avec leurs couverts réservés. */
  bookings: Array<{ at: Date; partySize: number }>;
};

/**
 * Lecture commune : une réservation compte une fois, dans une seule liste de dates ; `bookings`
 * reprend les réservations passées maintenues. Les annulations n'apparaissent nulle part.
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
      {
        certainVisits: [],
        estimatedVisits: [],
        unknownAnswers: [],
        noShows: [],
        upcoming: [],
        bookings: [],
      },
    ]),
  );
  const rows = await findByCustomerChunks(customerIds, (chunk, page) =>
    reader.reservation.findMany({
      ...page,
      where: { restaurantId, isTest: false, customerId: { in: chunk } },
      select: {
        id: true,
        customerId: true,
        state: true,
        status: true,
        startsAt: true,
        reservedAt: true,
        partySize: true,
        auditLog: attendanceSelect,
      },
    }),
  );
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
    else if (presence === 'upcoming') customer.upcoming.push(date);
    if (isCertainPresence(presence) || presence === 'unrecorded' || presence === 'unknown') {
      customer.bookings.push({ at: date, partySize: row.partySize });
    }
  }
  return result;
}

/** Deux réservations à la même heure (doublon, fiches regroupées) ne font qu'une présence. */
export function distinctTimes(dates: Date[]): Date[] {
  return [...new Map(dates.map((date) => [date.getTime(), date])).values()];
}
