import type { Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import { logger } from '../../shared/logger/pino';
import { redisCache } from '../../shared/redis/client';
import { isCountedVisit, isHistoricalVisit } from './customer-visit-rule';
import {
  attendanceSelect,
  distinctTimes,
  findByCustomerChunks,
  isCertainPresence,
  presenceOf,
  type PresenceRow,
} from './presence';

/**
 * Lifecycle status of a customer, computed from the real visits (the same
 * definition as the voice agent: honoured, seated, or a past confirmed booking
 * nobody cancelled or marked absent). The legacy `visitCount` counted every
 * phone booking and is never used here.
 */
export type CustomerLifecycleStatus =
  | 'new'
  | 'active'
  | 'regular'
  /** Réserve assez pour un habitué, sans assez de présences prouvées pour l'affirmer. */
  | 'books_often'
  | 'at_risk'
  | 'dormant';

export interface CustomerLifecycle {
  status: CustomerLifecycleStatus;
  /** Short French explanation shown next to the status. */
  reason: string;
}

const DAY_MS = 86_400_000;

/** Every threshold of the lifecycle, in one place. */
export const LIFECYCLE_THRESHOLDS = {
  /** Window for the "regular" count. */
  regularWindowDays: 90,
  /** Visits within `regularWindowDays` to be a regular. */
  regularMinVisits: 3,
  /** Past visits needed before a rhythm is trusted for "at risk". */
  rhythmMinVisits: 3,
  /** A customer is at risk once the gap exceeds this many usual intervals… */
  atRiskIntervalMultiplier: 2,
  /** …and at least this many days. */
  atRiskMinGapDays: 45,
  /** No visit for longer than this: dormant. */
  dormantAfterDays: 180,
  /** Up to this many visits, a customer is still new. */
  newMaxVisits: 1,
  /** Window for the no-show count shown during service. */
  noShowWindowDays: 365,
} as const;

// La page de réactivation et la sélection hebdomadaire utilisent les mêmes bornes inclusives.
export function vipReactivationWindow(now: Date) {
  const minDate = new Date(now);
  minDate.setDate(minDate.getDate() - 180);
  const maxDate = new Date(now);
  maxDate.setDate(maxDate.getDate() - 90);
  return { minDate, maxDate };
}

export type LifecycleReservation = PresenceRow;

export interface CustomerVisitStats {
  /** Récence (voir `isHistoricalVisit`) : inchangée, mais rien n'y est prouvé. */
  visitDates: Date[];
  /** Ce qui se compte comme visite : sans les « Je ne sais pas ». */
  countedDates: Date[];
  /** Présences prouvées : les seules qui fondent « Habitué ». */
  provenDates: Date[];
  noShows365d: number;
}

/**
 * The one visit count shown everywhere (lists, profile, reactivation, duplicates):
 * honoured visits read from the reservations. Replaces the legacy `visitCount`
 * (phone bookings, absences included) and `lastSeenAt` (bumped by every call).
 */
export interface CustomerVisitSummary {
  visits: number;
  visits365d: number;
  noShows365d: number;
  lastVisitAt: Date | null;
}

export interface ComputedCustomerVisits {
  lifecycle: CustomerLifecycle;
  summary: CustomerVisitSummary;
}

async function withCacheTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Visit cache timeout')), 250);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function summarizeVisits(stats: CustomerVisitStats, now: Date): CustomerVisitSummary {
  const since365 = now.getTime() - LIFECYCLE_THRESHOLDS.noShowWindowDays * DAY_MS;
  return {
    visits: stats.countedDates.length,
    visits365d: stats.countedDates.filter((date) => date.getTime() >= since365).length,
    noShows365d: stats.noShows365d,
    lastVisitAt: stats.visitDates[stats.visitDates.length - 1] ?? null,
  };
}

/** Past visits (ascending) and recent no-shows from a customer's reservations. */
export function summarizeLifecycleReservations(
  reservations: LifecycleReservation[],
  now: Date,
): CustomerVisitStats {
  const noShowSince = now.getTime() - LIFECYCLE_THRESHOLDS.noShowWindowDays * DAY_MS;
  const visitDates: Date[] = [];
  const countedDates: Date[] = [];
  const provenDates: Date[] = [];
  let noShows365d = 0;
  for (const reservation of reservations) {
    const date = reservation.startsAt ?? reservation.reservedAt;
    if (date.getTime() >= now.getTime()) continue;
    if (reservation.state === 'NO_SHOW' || reservation.status === 'NO_SHOW') {
      if (date.getTime() >= noShowSince) noShows365d += 1;
      continue;
    }
    if (!isHistoricalVisit(reservation, now)) continue;
    visitDates.push(date);
    if (isCountedVisit(reservation, now)) countedDates.push(date);
    if (isCertainPresence(presenceOf(reservation, now))) provenDates.push(date);
  }
  for (const dates of [visitDates, countedDates, provenDates]) {
    dates.sort((a, b) => a.getTime() - b.getTime());
  }
  // Une présence prouvée ne se compte qu'une fois ; les comptes historiques restent inchangés.
  return { visitDates, countedDates, provenDates: distinctTimes(provenDates), noShows365d };
}

/** La seule règle « Habitué » : trois présences prouvées dans la fenêtre. */
export function isProvenRegular(provenDates: Date[], now: Date): boolean {
  const since = now.getTime() - LIFECYCLE_THRESHOLDS.regularWindowDays * DAY_MS;
  const recent = provenDates.filter((d) => d.getTime() >= since && d.getTime() < now.getTime());
  return recent.length >= LIFECYCLE_THRESHOLDS.regularMinVisits;
}

export function computeCustomerLifecycle(
  visitDates: Date[],
  now: Date,
  provenDates: Date[] = [],
): CustomerLifecycle {
  const t = LIFECYCLE_THRESHOLDS;
  const past = (dates: Date[]) =>
    dates
      .filter((date) => date.getTime() < now.getTime())
      .sort((a, b) => a.getTime() - b.getTime());
  const visits = past(visitDates);
  const proven = past(provenDates);
  const last = visits[visits.length - 1];
  if (!last) return { status: 'new', reason: 'Aucune visite pour l’instant' };

  // Sans preuve, on parle de réservations : jamais d'une venue.
  const lastProven = proven.some((date) => date.getTime() === last.getTime());
  const allProven = proven.length >= visits.length;
  const lastLabel = lastProven ? 'Dernière visite' : 'Dernière réservation';
  const daysSinceLast = Math.floor((now.getTime() - last.getTime()) / DAY_MS);
  const interval = visits.length >= t.rhythmMinVisits ? medianIntervalDays(visits) : null;
  const habit =
    interval !== null ? `, ${allProven ? 'venait' : 'réservait'} ${rhythmLabel(interval)}` : '';

  if (daysSinceLast > t.dormantAfterDays) {
    return {
      status: 'dormant',
      reason: `${lastLabel} il y a ${elapsedLabel(daysSinceLast)}${habit}`,
    };
  }
  if (
    interval !== null &&
    daysSinceLast > t.atRiskMinGapDays &&
    daysSinceLast > interval * t.atRiskIntervalMultiplier
  ) {
    return {
      status: 'at_risk',
      reason: `${lastLabel} il y a ${elapsedLabel(daysSinceLast)}${habit}`,
    };
  }
  const windowStart = now.getTime() - t.regularWindowDays * DAY_MS;
  const recent = (dates: Date[]) => dates.filter((date) => date.getTime() >= windowStart).length;
  if (isProvenRegular(proven, now)) {
    return {
      status: 'regular',
      reason: `${recent(proven)} visites en ${t.regularWindowDays} jours`,
    };
  }
  if (recent(visits) >= t.regularMinVisits) {
    return {
      status: 'books_often',
      reason: `${recent(visits)} réservations en ${t.regularWindowDays} jours, venue non confirmée`,
    };
  }
  if (visits.length <= t.newMaxVisits) {
    const first = lastProven ? 'Première visite' : 'Première réservation';
    return { status: 'new', reason: `${first} il y a ${elapsedLabel(daysSinceLast)}` };
  }
  return {
    status: 'active',
    reason: `${visits.length} ${allProven ? 'visites' : 'réservations'}, la dernière il y a ${elapsedLabel(daysSinceLast)}`,
  };
}

function medianIntervalDays(visits: Date[]): number {
  return median(
    visits.slice(1).map((date, index) => (date.getTime() - visits[index].getTime()) / DAY_MS),
  );
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function rhythmLabel(intervalDays: number): string {
  if (intervalDays <= 10) return 'chaque semaine';
  if (intervalDays <= 20) return 'toutes les deux semaines';
  if (intervalDays <= 45) return 'tous les mois';
  return `tous les ${Math.round(intervalDays / 30)} mois`;
}

function elapsedLabel(days: number): string {
  if (days < 1) return 'moins d’un jour';
  if (days < 14) return days === 1 ? '1 jour' : `${days} jours`;
  if (days < 60) return `${Math.floor(days / 7)} semaines`;
  return `${Math.floor(days / 30)} mois`;
}

/**
 * Visit stats for several customers in one query, scoped to the restaurant.
 * Customers without any reservation get empty stats.
 */
export async function loadCustomerVisitStats(
  restaurantId: string,
  customerIds: string[],
  now = new Date(),
  reader: Pick<Prisma.TransactionClient, 'reservation'> = db,
): Promise<Map<string, CustomerVisitStats>> {
  const ids = [...new Set(customerIds)];
  const stats = new Map<string, CustomerVisitStats>();
  if (ids.length === 0) return stats;
  // Whole history: a window made a regular from three years ago look like a new customer.
  const reservations = await findByCustomerChunks(ids, (chunk, page) =>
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
        auditLog: attendanceSelect,
      },
    }),
  );
  const byCustomer = new Map<string, LifecycleReservation[]>();
  for (const reservation of reservations) {
    if (!reservation.customerId) continue;
    const list = byCustomer.get(reservation.customerId) ?? [];
    list.push({
      state: String(reservation.state),
      status: String(reservation.status),
      startsAt: reservation.startsAt,
      reservedAt: reservation.reservedAt,
      auditLog: reservation.auditLog,
    });
    byCustomer.set(reservation.customerId, list);
  }
  for (const id of ids) {
    stats.set(id, summarizeLifecycleReservations(byCustomer.get(id) ?? [], now));
  }
  return stats;
}

/** Cached per customer and database revision; thresholds still advance with time. */
export async function loadComputedCustomerVisits(
  restaurantId: string,
  customerIds: string[],
  now: Date,
): Promise<Map<string, ComputedCustomerVisits>> {
  const ids = [...new Set(customerIds)];
  const results = new Map<string, ComputedCustomerVisits>();
  if (!ids.length) return results;

  let keys: string[] | undefined;
  try {
    const revisions = await db.customerVisitCacheRevision.findMany({
      where: { customerId: { in: ids }, customer: { restaurantId } },
      select: { customerId: true, version: true },
    });
    const versionById = new Map(revisions.map((row) => [row.customerId, row.version.toString()]));
    keys = ids.map(
      (id) =>
        `crm:visits:v2:${encodeURIComponent(restaurantId)}:${encodeURIComponent(id)}:${versionById.get(id) ?? '0'}`,
    );
    const cached = await withCacheTimeout(redisCache.mget(...keys));
    for (let i = 0; i < ids.length; i++) {
      if (!cached[i]) continue;
      const entry = JSON.parse(cached[i]!) as {
        computedAt: number;
        validUntil: number;
        lifecycle: CustomerLifecycle;
        summary: Omit<CustomerVisitSummary, 'lastVisitAt'> & { lastVisitAt: string | null };
      };
      if (
        !entry.lifecycle ||
        !entry.summary ||
        !Number.isFinite(entry.computedAt) ||
        !Number.isFinite(entry.validUntil)
      )
        throw new Error('Invalid visit cache entry');
      if (entry.computedAt > now.getTime() || entry.validUntil <= now.getTime()) continue;
      results.set(ids[i], {
        lifecycle: entry.lifecycle,
        summary: {
          ...entry.summary,
          lastVisitAt: entry.summary.lastVisitAt ? new Date(entry.summary.lastVisitAt) : null,
        },
      });
    }
  } catch {
    // A failed revision or cache read must never serve a potentially stale entry.
    keys = undefined;
    results.clear();
  }

  const missing = ids.filter((id) => !results.has(id));
  if (!missing.length) return results;
  const reservations = await findByCustomerChunks(missing, (chunk, page) =>
    db.reservation.findMany({
      ...page,
      where: { restaurantId, isTest: false, customerId: { in: chunk } },
      select: {
        id: true,
        customerId: true,
        state: true,
        status: true,
        startsAt: true,
        reservedAt: true,
        auditLog: attendanceSelect,
      },
    }),
  );
  const byCustomer = new Map<string, LifecycleReservation[]>();
  for (const reservation of reservations) {
    if (!reservation.customerId) continue;
    const rows = byCustomer.get(reservation.customerId) ?? [];
    rows.push(reservation);
    byCustomer.set(reservation.customerId, rows);
  }

  let writes: ReturnType<typeof redisCache.pipeline> | undefined;
  try {
    writes = keys ? redisCache.pipeline() : undefined;
  } catch {
    // The database result remains authoritative when Redis is unavailable.
  }
  const keyById = new Map(ids.map((id, index) => [id, keys?.[index]]));
  for (const id of missing) {
    const rows = byCustomer.get(id) ?? [];
    const stats = summarizeLifecycleReservations(rows, now);
    const value = {
      lifecycle: computeCustomerLifecycle(stats.visitDates, now, stats.provenDates),
      summary: summarizeVisits(stats, now),
    };
    results.set(id, value);
    if (!writes || !keys) continue;

    const current = now.getTime();
    let validUntil = current + 300_000;
    const consider = (time: number) => {
      if (time > current) validUntil = Math.min(validUntil, time);
    };
    for (const row of rows) {
      const time = (row.startsAt ?? row.reservedAt).getTime();
      consider(time + 1);
      consider(time + LIFECYCLE_THRESHOLDS.regularWindowDays * DAY_MS + 1);
      consider(time + LIFECYCLE_THRESHOLDS.noShowWindowDays * DAY_MS + 1);
    }
    const last = stats.visitDates.at(-1)?.getTime();
    if (last !== undefined) consider(last + (Math.floor((current - last) / DAY_MS) + 1) * DAY_MS);
    try {
      writes.set(
        keyById.get(id)!,
        JSON.stringify({ ...value, computedAt: current, validUntil }),
        'EX',
        300,
      );
    } catch {
      writes = undefined;
    }
  }
  if (writes) {
    try {
      await withCacheTimeout(writes.exec());
    } catch {
      // The database result remains authoritative when Redis is unavailable.
    }
  }
  return results;
}

export type CustomerVisitSort = 'visits365d' | 'lastVisit';

/**
 * Keeps the ids whose status and honoured visits match, from the reservations: the numbers the
 * lists then show. Order is preserved, unless `sort` asks for most visits or latest visit first
 * (ties keep the incoming order).
 */
export async function filterCustomerIdsByVisits(
  restaurantId: string,
  ids: string[],
  filters: {
    lifecycle?: CustomerLifecycleStatus;
    minHonored365d?: number;
    sort?: CustomerVisitSort;
  },
  now: Date,
  loadedStats?: Map<string, ComputedCustomerVisits>,
): Promise<string[]> {
  const stats = loadedStats ?? (await loadComputedCustomerVisits(restaurantId, ids, now));
  const summaryOf = (id: string) => stats.get(id)!.summary;
  const kept = ids.filter((id) => {
    const customerStats = stats.get(id)!;
    if (
      filters.minHonored365d !== undefined &&
      customerStats.summary.visits365d < filters.minHonored365d
    ) {
      return false;
    }
    return filters.lifecycle === undefined || customerStats.lifecycle.status === filters.lifecycle;
  });
  if (!filters.sort) return kept;
  const key =
    filters.sort === 'visits365d'
      ? (id: string) => summaryOf(id).visits365d
      : (id: string) => summaryOf(id).lastVisitAt?.getTime() ?? -1;
  const keys = new Map(kept.map((id) => [id, key(id)]));
  return kept.sort((a, b) => keys.get(b)! - keys.get(a)!);
}

/** Customers per lifecycle status, from the same reservations the lists read. */
export async function countCustomersByLifecycle(
  restaurantId: string,
  ids: string[],
  now: Date,
): Promise<Record<CustomerLifecycleStatus, number>> {
  const stats = await loadComputedCustomerVisits(restaurantId, ids, now);
  const counts: Record<CustomerLifecycleStatus, number> = {
    new: 0,
    active: 0,
    regular: 0,
    books_often: 0,
    at_risk: 0,
    dormant: 0,
  };
  for (const id of ids) {
    counts[stats.get(id)!.lifecycle.status] += 1;
  }
  return counts;
}

/**
 * Adds `lifecycle` to each customer of a page, with a single reservation query.
 * Best effort: the status is an additive field, so a failed read leaves it null
 * instead of breaking the customer list.
 */
export async function withCustomerLifecycles<T extends { id: string }>(
  restaurantId: string,
  customers: T[],
  now = new Date(),
  loadedStats?: Map<string, ComputedCustomerVisits>,
): Promise<
  Array<T & { lifecycle: CustomerLifecycle | null; visitSummary: CustomerVisitSummary | null }>
> {
  let stats: Map<string, ComputedCustomerVisits> | null = null;
  try {
    stats =
      loadedStats ??
      (await loadComputedCustomerVisits(
        restaurantId,
        customers.map((customer) => customer.id),
        now,
      ));
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error), restaurantId },
      '[crm] customer lifecycle unavailable',
    );
  }
  return customers.map((customer) => {
    const customerStats = stats?.get(customer.id);
    return {
      ...customer,
      lifecycle: customerStats?.lifecycle ?? null,
      visitSummary: customerStats?.summary ?? null,
    };
  });
}
