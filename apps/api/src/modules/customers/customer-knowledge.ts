/**
 * Lecture commune (CRM, Companion, Pilotage, Studio) : ce qu'on sait d'un client à partir de ses
 * réservations. Des faits, puis des conclusions qui valent `null` quand les données ne suffisent
 * pas. Un comportement observé, jamais une préférence déclarée ni une prévision.
 */
import type { PrismaClient } from '@prisma/client';
import { db } from '../../shared/db/client';
import { restaurantClockParts } from '../../shared/timezone/restaurant-day';
import { median } from './customer-lifecycle';
import {
  attendanceSelect,
  distinctTimes,
  isCertainPresence,
  loadCustomerPresence,
  presenceOf,
  type CustomerPresence,
} from './presence';

const DAY_MS = 86_400_000;

/** Choisis sur données fictives à vérité connue : voir docs/architecture/presence-contract.md. */
export const KNOWLEDGE_THRESHOLDS = {
  minVisits: 3,
  weekdayShare: 0.6,
  /** Deux choix seulement : il faut plus de visites pour écarter le hasard. */
  serviceMinVisits: 6,
  serviceShare: 0.85,
  /** Écarts exploitables entre deux visites : en nombre, et en part de tous les écarts. */
  gapMinCount: 3,
  gapMinShare: 0.8,
  trendWindowDays: 180,
  seasonMinVisits: 10,
  seasonShare: 0.6,
  seasonHistoryDays: 540,
  seasonKnownShare: 0.8,
} as const;

export type Season = 'hiver' | 'printemps' | 'ete' | 'automne';

export type Why = 'not_enough_visits' | 'too_many_unknown' | 'history_too_short' | 'no_pattern';

export type Known<T> = { value: T } | { value: null; why: Why };

export type CustomerKnowledge = {
  // Faits. Un passage sans réservation n'a pas de client : les visites sont un minimum.
  provenVisits: number;
  provenVisits365d: number;
  /** Réservations passées dont on ignore si le client est venu. */
  unknownBookings: number;
  noShows: number;
  firstBookingAt: Date | null;
  lastBookingAt: Date | null;
  firstProvenVisitAt: Date | null;
  lastProvenVisitAt: Date | null;
  nextBookingAt: Date | null;
  completeness: 'complete' | 'partial' | 'none';
  // Conclusions.
  /** Couverts réservés (médiane) : des places, pas des clients identifiés. */
  usualPartySize: Known<{ size: number; of: number }>;
  /** 0 = dimanche. */
  usualWeekday: Known<{ day: number; visits: number; of: number }>;
  usualService: Known<{ service: 'midi' | 'soir'; visits: number; of: number }>;
  /** Médiane des écarts entre deux visites prouvées sans réservation inconnue entre elles. */
  daysBetweenVisits: Known<{ days: number; gaps: number }>;
  /** Visites des six derniers mois et des six précédents : deux décomptes, sans verdict. */
  lastSixMonths: Known<{ recent: number; previous: number }>;
  season: Known<{ season: Season; visits: number; of: number }>;
};

const unknownBecause = (why: Why) => ({ value: null, why });

export function describeCustomer(
  presence: CustomerPresence,
  timeZone: string,
  now: Date,
): CustomerKnowledge {
  const t = KNOWLEDGE_THRESHOLDS;
  const sorted = (dates: Date[]) => distinctTimes(dates).sort((a, b) => a.getTime() - b.getTime());
  const proven = sorted(presence.certainVisits);
  const provenTimes = new Set(proven.map((date) => date.getTime()));
  const unknown = sorted([...presence.estimatedVisits, ...presence.unknownAnswers]).filter(
    (date) => !provenTimes.has(date.getTime()),
  );
  const noShows = sorted(presence.noShows);
  const booked = sorted([...proven, ...unknown]);
  const since = (dates: Date[], from: number, to = now.getTime()) =>
    dates.filter((date) => date.getTime() >= from && date.getTime() < to);
  // Le fuseau est coûteux à calculer : une fois par date.
  const parts = new Map(
    booked.map((date) => [date.getTime(), restaurantClockParts(date, timeZone)]),
  );
  const local = (date: Date) => parts.get(date.getTime())!;

  /** La valeur majoritaire des visites prouvées, confirmée par l'ensemble des réservations. */
  const habit = <T>(read: (date: Date) => T, minVisits: number, minShare: number) => {
    if (proven.length < minVisits) return unknownBecause('not_enough_visits');
    const counts = new Map<T, number>();
    for (const date of proven) counts.set(read(date), (counts.get(read(date)) ?? 0) + 1);
    const [value, visits] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (visits < t.minVisits || visits < proven.length * minShare) {
      return unknownBecause('no_pattern');
    }
    // Sans ce garde-fou, ne noter que les dîners ferait « un client du soir ».
    if (booked.filter((date) => read(date) === value).length < booked.length * minShare) {
      return unknownBecause('too_many_unknown');
    }
    return { value: { value, visits, of: proven.length } };
  };

  const weekday = habit(
    (date) => new Date(`${local(date).dayKey}T12:00:00Z`).getUTCDay(),
    t.minVisits,
    t.weekdayShare,
  );
  // 16 h, heure du restaurant : la même coupure midi/soir que « Ce soir ».
  const service = habit(
    (date): 'midi' | 'soir' => (local(date).hour < 16 ? 'midi' : 'soir'),
    t.serviceMinVisits,
    t.serviceShare,
  );

  const rhythm = (): CustomerKnowledge['daysBetweenVisits'] => {
    if (proven.length <= t.gapMinCount) return unknownBecause('not_enough_visits');
    // Une réservation inconnue entre deux visites : on ignore si le client est venu entre-temps.
    const gaps = proven
      .slice(1)
      .map((date, index) => [proven[index], date])
      .filter(([from, to]) => since(unknown, from.getTime(), to.getTime()).length === 0)
      .map(([from, to]) => (to.getTime() - from.getTime()) / DAY_MS);
    if (gaps.length < t.gapMinCount || gaps.length < (proven.length - 1) * t.gapMinShare) {
      return unknownBecause('too_many_unknown');
    }
    return { value: { days: Math.round(median(gaps)), gaps: gaps.length } };
  };

  const lastSixMonths = (): CustomerKnowledge['lastSixMonths'] => {
    const middle = now.getTime() - t.trendWindowDays * DAY_MS;
    const start = middle - t.trendWindowDays * DAY_MS;
    if (!booked[0] || booked[0].getTime() > start) return unknownBecause('history_too_short');
    // Comparer deux décomptes n'a de sens que sans aucune réservation inconnue.
    if (since(unknown, start).length > 0) return unknownBecause('too_many_unknown');
    return {
      value: {
        recent: since(proven, middle).length,
        previous: since(proven, start, middle).length,
      },
    };
  };

  const season = (): CustomerKnowledge['season'] => {
    if (!proven[0] || proven[0].getTime() > now.getTime() - t.seasonHistoryDays * DAY_MS) {
      return unknownBecause('history_too_short');
    }
    if (proven.length < t.seasonMinVisits) return unknownBecause('not_enough_visits');
    const known = proven.length;
    const all = known + since(unknown, proven[0].getTime()).length;
    if (known / all < t.seasonKnownShare) return unknownBecause('too_many_unknown');
    const names: Season[] = ['hiver', 'printemps', 'ete', 'automne'];
    const seasonOf = (date: Date) => {
      const [year, month] = local(date).dayKey.split('-').map(Number);
      // Décembre ouvre l'hiver de l'année suivante.
      return { name: names[Math.floor((month % 12) / 3)], year: month === 12 ? year + 1 : year };
    };
    const seasons = proven.map(seasonOf);
    for (const name of names) {
      const mine = seasons.filter((item) => item.name === name);
      const twoYears = new Set(mine.map((item) => item.year)).size > 1;
      if (mine.length >= seasons.length * t.seasonShare && twoYears) {
        return { value: { season: name, visits: mine.length, of: seasons.length } };
      }
    }
    return unknownBecause('no_pattern');
  };

  const sizes = [
    ...new Map(presence.bookings.map((b) => [b.at.getTime(), b.partySize])).values(),
  ].sort((a, b) => a - b);
  const known = proven.length + noShows.length;
  return {
    provenVisits: proven.length,
    provenVisits365d: since(proven, now.getTime() - 365 * DAY_MS).length,
    unknownBookings: unknown.length,
    noShows: noShows.length,
    firstBookingAt: booked[0] ?? null,
    lastBookingAt: booked.at(-1) ?? null,
    firstProvenVisitAt: proven[0] ?? null,
    lastProvenVisitAt: proven.at(-1) ?? null,
    nextBookingAt: sorted(presence.upcoming)[0] ?? null,
    completeness: unknown.length === 0 ? 'complete' : known === 0 ? 'none' : 'partial',
    usualPartySize:
      sizes.length < t.minVisits
        ? unknownBecause('not_enough_visits')
        : { value: { size: sizes[Math.floor((sizes.length - 1) / 2)], of: sizes.length } },
    usualWeekday: weekday.value
      ? { value: { day: weekday.value.value, visits: weekday.value.visits, of: weekday.value.of } }
      : weekday,
    usualService: service.value
      ? {
          value: {
            service: service.value.value,
            visits: service.value.visits,
            of: service.value.of,
          },
        }
      : service,
    daysBetweenVisits: rhythm(),
    lastSixMonths: lastSixMonths(),
    season: season(),
  };
}

export async function loadCustomerKnowledge(
  restaurantId: string,
  customerIds: string[],
  timeZone: string,
  now = new Date(),
  reader: Pick<PrismaClient, 'reservation'> = db,
): Promise<Map<string, CustomerKnowledge>> {
  const presence = await loadCustomerPresence(restaurantId, customerIds, now, reader);
  return new Map([...presence].map(([id, rows]) => [id, describeCustomer(rows, timeZone, now)]));
}

/**
 * Part des réservations passées dont le dénouement est noté. À lire avant toute conclusion sur
 * l'ensemble de la clientèle (Pilotage, Studio) : `null` sans réservation.
 */
export async function loadRecordingRate(
  restaurantId: string,
  since: Date,
  now = new Date(),
  reader: Pick<PrismaClient, 'reservation'> = db,
): Promise<number | null> {
  // shortcut: charge les réservations de la période, passer à des comptes SQL au-delà de
  // quelques dizaines de milliers de lignes par établissement.
  const page = (skip: number) =>
    reader.reservation.findMany({
      where: { restaurantId, isTest: false, reservedAt: { gte: since, lt: now } },
      select: {
        state: true,
        status: true,
        startsAt: true,
        reservedAt: true,
        auditLog: attendanceSelect,
      },
      orderBy: { id: 'asc' },
      skip,
      take: 10_000,
    });
  // Par pages, pour la même limite que `findByCustomerChunks`.
  const rows = await page(0);
  for (let last = rows.length; last === 10_000; ) {
    const next = await page(rows.length);
    for (const row of next) rows.push(row);
    last = next.length;
  }
  let known = 0;
  let all = 0;
  for (const row of rows) {
    const presence = presenceOf(row, now);
    const knows = isCertainPresence(presence) || presence === 'no_show';
    if (knows) known += 1;
    if (knows || presence === 'unrecorded' || presence === 'unknown') all += 1;
  }
  return all === 0 ? null : known / all;
}
