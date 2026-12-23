/**
 * Carte « Ce soir » : le service en cours du restaurant, calculé par le serveur. Le modèle n'est
 * jamais appelé et ne reçoit rien de cette carte. Le texte des demandes spéciales n'est jamais
 * renvoyé, et aucun nom ni téléphone n'est journalisé.
 */
import { db } from '../../shared/db/client';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
  startOfRestaurantDay,
} from '../../shared/timezone/restaurant-day';
import { clockPartsInTimeZone } from './query-data';

// Avant 16 h (heure locale du restaurant) : service de midi. À partir de 16 h : service du soir.
export const SERVICE_SPLIT_HOUR = 16;
const LARGE_PARTY_SIZE = 6;
const REGULAR_MIN_HONORED = 3;
const USUAL_WEEKS = 4;
const SERVICE_STATES = ['PENDING', 'CONFIRMED', 'SEATED'] as const;
const UNCONFIRMED_STATUSES: string[] = ['PENDING', 'NO_REPLY'];

export type TonightService = 'midi' | 'soir';

export interface TonightRow {
  reservationId: string;
  name: string;
  time: string;
  partySize: number;
  reasons: string[];
}

export interface TonightCard {
  service: TonightService;
  /** Jour civil du restaurant, AAAA-MM-JJ. */
  date: string;
  covers: number;
  /** Couverts moyens du même service, même jour de semaine, sur les 4 semaines précédentes. */
  usualCovers: number | null;
  specialRequestsCount: number;
  waitlistCount: number;
  /** Réservations à surveiller : confirmation, table, grande tablée, absence passée. */
  watch: TonightRow[];
  /** Clients VIP et réguliers. */
  attention: TonightRow[];
}

export function isInService(
  at: Date,
  service: TonightService,
  timeZone: string = 'Europe/Paris',
): boolean {
  const { hour } = clockPartsInTimeZone(at, timeZone);
  return service === 'midi' ? hour < SERVICE_SPLIT_HOUR : hour >= SERVICE_SPLIT_HOUR;
}

function roundOne(value: number): number {
  return Math.round(value * 10) / 10;
}

export async function computeTonight(restaurantId: string, now: Date): Promise<TonightCard> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  const timeZone = normalizeRestaurantTimeZone(restaurant?.timezone);
  const today = clockPartsInTimeZone(now, timeZone);
  const service: TonightService = today.hour < SERVICE_SPLIT_HOUR ? 'midi' : 'soir';
  const dayStart = startOfRestaurantDay(today.dayKey, timeZone);
  const dayEnd = startOfRestaurantDay(addDaysToDateKey(today.dayKey, 1), timeZone);
  const usualStart = startOfRestaurantDay(
    addDaysToDateKey(today.dayKey, -7 * USUAL_WEEKS),
    timeZone,
  );
  const yearAgo = new Date(`${today.dayKey}T00:00:00Z`);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const yearAgoStart = startOfRestaurantDay(yearAgo.toISOString().slice(0, 10), timeZone);

  const [dayRows, usualRows, waitlistRows] = await Promise.all([
    db.reservation.findMany({
      where: {
        restaurantId,
        // Réservations de test du dashboard : jamais lues par le Companion.
        isTest: false,
        state: { in: [...SERVICE_STATES] },
        reservedAt: { gte: dayStart, lt: dayEnd },
      },
      select: {
        id: true,
        reservedAt: true,
        customerName: true,
        partySize: true,
        customerId: true,
        confirmationStatus: true,
        tableId: true,
        specialRequests: true,
        customer: { select: { isVip: true } },
      },
      orderBy: { reservedAt: 'asc' },
    }),
    db.reservation.findMany({
      where: {
        restaurantId,
        // Réservations de test du dashboard : jamais lues par le Companion.
        isTest: false,
        state: { in: [...COUNTED_RESERVATION_STATES] },
        reservedAt: { gte: usualStart, lt: dayStart },
      },
      select: { reservedAt: true, partySize: true },
    }),
    db.waitingListEntry.findMany({
      where: {
        restaurantId,
        status: 'PENDING',
        slotStart: { gte: dayStart, lt: dayEnd },
      },
      select: { slotStart: true },
    }),
  ]);

  const rows = dayRows.filter((row) => isInService(row.reservedAt, service, timeZone));

  // Moyenne sur les jours où ce service a des réservations valables : un jour de fermeture ne compte pas.
  const coversByDay = new Map<string, number>();
  for (const row of usualRows) {
    const at = clockPartsInTimeZone(row.reservedAt, timeZone);
    if (at.weekday !== today.weekday || !isInService(row.reservedAt, service, timeZone)) continue;
    coversByDay.set(at.dayKey, (coversByDay.get(at.dayKey) ?? 0) + row.partySize);
  }
  const usualTotal = [...coversByDay.values()].reduce((sum, covers) => sum + covers, 0);
  const usualCovers = coversByDay.size === 0 ? null : roundOne(usualTotal / coversByDay.size);

  const customerIds = [...new Set(rows.flatMap((row) => (row.customerId ? [row.customerId] : [])))];
  const pastNoShowIds = new Set<string>();
  const honoredCounts = new Map<string, number>();
  if (customerIds.length > 0) {
    const [noShows, honored] = await Promise.all([
      db.reservation.findMany({
        where: {
          restaurantId,
          // Réservations de test du dashboard : jamais lues par le Companion.
          isTest: false,
          customerId: { in: customerIds },
          state: 'NO_SHOW',
          reservedAt: { gte: yearAgoStart, lt: dayStart },
        },
        select: { customerId: true },
        distinct: ['customerId'],
      }),
      db.reservation.groupBy({
        by: ['customerId'],
        where: {
          restaurantId,
          // Réservations de test du dashboard : jamais lues par le Companion.
          isTest: false,
          customerId: { in: customerIds },
          state: 'HONORED',
          reservedAt: { lt: dayStart },
        },
        _count: { _all: true },
      }),
    ]);
    for (const row of noShows) {
      if (row.customerId) pastNoShowIds.add(row.customerId);
    }
    for (const group of honored) {
      if (group.customerId) honoredCounts.set(group.customerId, group._count._all);
    }
  }

  const watch: TonightRow[] = [];
  const attention: TonightRow[] = [];
  for (const row of rows) {
    const time = utcToZonedParts(row.reservedAt, timeZone).time;
    const watchReasons: string[] = [];
    if (UNCONFIRMED_STATUSES.includes(row.confirmationStatus)) watchReasons.push('unconfirmed');
    if (row.tableId === null) watchReasons.push('noTable');
    if (row.partySize >= LARGE_PARTY_SIZE) watchReasons.push('largeParty');
    if (row.customerId && pastNoShowIds.has(row.customerId)) watchReasons.push('pastNoShow');

    const attentionReasons: string[] = [];
    if (row.customer?.isVip) attentionReasons.push('vip');
    if (row.customerId && (honoredCounts.get(row.customerId) ?? 0) >= REGULAR_MIN_HONORED) {
      attentionReasons.push('regular');
    }

    const line = { reservationId: row.id, name: row.customerName, time, partySize: row.partySize };
    if (watchReasons.length > 0) watch.push({ ...line, reasons: watchReasons });
    if (attentionReasons.length > 0) attention.push({ ...line, reasons: attentionReasons });
  }

  return {
    service,
    date: today.dayKey,
    covers: rows.reduce((sum, row) => sum + row.partySize, 0),
    usualCovers,
    specialRequestsCount: rows.filter((row) => row.specialRequests?.trim()).length,
    waitlistCount: waitlistRows.filter((row) => isInService(row.slotStart, service, timeZone))
      .length,
    watch,
    attention,
  };
}
