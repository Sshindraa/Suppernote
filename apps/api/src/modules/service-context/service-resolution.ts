/**
 * Résolution temporelle des services d'un restaurant.
 *
 * Ce module est volontairement pur : aucune lecture base de données, aucune horloge implicite.
 * Il transforme la configuration existante (fuseau, horaires hebdomadaires, fermetures
 * exceptionnelles) et un instant `now` en journées d'exploitation, services et contexte
 * opérationnel. Les identifiants de service sont stables : `svc:{date d'exploitation}:{index}`.
 *
 * Les horaires sont lus avec les utilitaires partagés (`normalizeOpeningHours`,
 * `effectiveOpeningHours`, `bookingSlotsOf`) : aucune grille concurrente n'est réimplémentée.
 * La conversion heure murale → instant passe par `restaurantWallTimeToInstant` (deux passes
 * d'offset) car `zonedTimeToUtc` se trompe d'une heure dans la fenêtre proche d'un changement
 * d'heure (voir le commentaire de la fonction).
 */
import type { NormalizedOpeningHours } from '@suppernote/shared';
import {
  bookingSlotsOf,
  closureOn,
  effectiveOpeningHours,
  normalizeOpeningHours,
} from '@suppernote/shared';
import {
  addDaysToDateKey,
  isDateKey,
  normalizeRestaurantTimeZone,
  restaurantClockParts,
  startOfRestaurantDay,
} from '../../shared/timezone/restaurant-day';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';

export const OPERATIONAL_CONTEXTS = [
  'BEFORE_FIRST_SERVICE',
  'BEFORE_UPCOMING_SERVICE',
  'SERVICE_IN_PROGRESS',
  'BETWEEN_SERVICES',
  'AFTER_LAST_SERVICE',
  'CLOSED_DAY',
  'HOURS_UNKNOWN',
] as const;
export type OperationalContext = (typeof OPERATIONAL_CONTEXTS)[number];

export const OPENING_HOURS_STATUSES = [
  'CONFIGURED',
  'PARTIAL',
  'MISSING',
  'INVALID',
  'CLOSED_WEEK',
] as const;
export type OpeningHoursStatus = (typeof OPENING_HOURS_STATUSES)[number];

export type ServiceIssueCode =
  | 'OPENING_HOURS_MISSING'
  | 'OPENING_HOURS_INVALID'
  | 'OPENING_HOURS_PARTIAL';

export type ServiceStatus = 'PAST' | 'IN_PROGRESS' | 'UPCOMING';

/** Préavis pendant lequel un service est considéré « imminent » (aucun rapport avec le brief UX). */
export const IMMINENT_SERVICE_MINUTES = 60;
/** Fenêtre maximale de recherche du prochain service (jours d'exploitation suivants). */
export const NEXT_SERVICE_LOOKAHEAD_DAYS = 14;
/** Fenêtre maximale de recherche du service précédent. */
export const PREVIOUS_SERVICE_LOOKBACK_DAYS = 7;

export type ServiceBookingSlot = { date: string; time: string };

export type ResolvedService = {
  /** `svc:{date d'exploitation}:{index}` — stable et sélectionnable explicitement. */
  id: string;
  operatingDate: string;
  index: number;
  start: Date;
  end: Date;
  /** Heure murale d'ouverture configurée (HH:mm). */
  openingTime: string;
  /** Heure murale de fermeture nominale (HH:mm, `24:00` = fin de journée). */
  closingTime: string;
  startLocal: string;
  endLocal: string;
  crossesMidnight: boolean;
  /** Durée réelle écoulée (peut différer de l'écart mural les nuits de changement d'heure). */
  durationMinutes: number;
  bookingSlots: ServiceBookingSlot[];
  lastBookingTime: string | null;
  lastBookingAt: Date | null;
  status: ServiceStatus;
};

export type OpeningHoursInspection = {
  status: OpeningHoursStatus;
  normalized: NormalizedOpeningHours;
  issues: ServiceIssueCode[];
};

const KNOWN_DAY_KEYS = new Set([
  'sunday',
  'sun',
  'monday',
  'mon',
  'tuesday',
  'tue',
  'wednesday',
  'wed',
  'thursday',
  'thu',
  'friday',
  'fri',
  'saturday',
  'sat',
]);

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Classe la configuration d'horaires sans jamais inventer de période :
 * - `MISSING` : rien de configuré (null, `{}`, tableau vide) ;
 * - `INVALID` : configuration présente mais illisible (aucune période exploitable) ;
 * - `PARTIAL` : au moins une période valide et au moins une entrée illisible ;
 * - `CLOSED_WEEK` : les sept jours sont explicitement fermés (`null`) ;
 * - `CONFIGURED` : configuration exploitable.
 */
export function inspectOpeningHours(raw: unknown): OpeningHoursInspection {
  if (raw == null) {
    return { status: 'MISSING', normalized: [], issues: ['OPENING_HOURS_MISSING'] };
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return { status: 'MISSING', normalized: [], issues: ['OPENING_HOURS_MISSING'] };
    }
    const normalized = normalizeOpeningHours(raw);
    if (normalized.length === 0) {
      return { status: 'INVALID', normalized: [], issues: ['OPENING_HOURS_INVALID'] };
    }
    const validEntries = raw.filter((entry) => normalizeOpeningHours([entry]).length > 0).length;
    if (validEntries < raw.length) {
      return { status: 'PARTIAL', normalized, issues: ['OPENING_HOURS_PARTIAL'] };
    }
    return { status: 'CONFIGURED', normalized, issues: [] };
  }
  if (typeof raw !== 'object') {
    return { status: 'INVALID', normalized: [], issues: ['OPENING_HOURS_INVALID'] };
  }

  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) {
    return { status: 'MISSING', normalized: [], issues: ['OPENING_HOURS_MISSING'] };
  }

  const normalized = normalizeOpeningHours(raw);
  let validEntries = 0;
  let invalidEntries = 0;
  const explicitlyClosedDays = new Set<string>();

  for (const [key, value] of entries) {
    const known = KNOWN_DAY_KEYS.has(key.toLowerCase());
    if (value === null) {
      if (known) explicitlyClosedDays.add(key.toLowerCase());
      else invalidEntries += 1;
      continue;
    }
    if (!known) {
      invalidEntries += 1;
      continue;
    }
    const single = normalizeOpeningHours({ [key]: value });
    if (single.length === 0 || hasMalformedPeriod(key, value)) {
      invalidEntries += 1;
      continue;
    }
    validEntries += 1;
  }

  if (normalized.length === 0) {
    const closedDayNames = new Set([...explicitlyClosedDays].map(shortDayName));
    if (invalidEntries === 0 && validEntries === 0 && closedDayNames.size === 7) {
      return { status: 'CLOSED_WEEK', normalized: [], issues: [] };
    }
    return { status: 'INVALID', normalized: [], issues: ['OPENING_HOURS_INVALID'] };
  }
  if (invalidEntries > 0) {
    return { status: 'PARTIAL', normalized, issues: ['OPENING_HOURS_PARTIAL'] };
  }
  return { status: 'CONFIGURED', normalized, issues: [] };
}

function shortDayName(key: string): string {
  const map: Record<string, string> = {
    sun: 'sun',
    sunday: 'sun',
    mon: 'mon',
    monday: 'mon',
    tue: 'tue',
    tuesday: 'tue',
    wed: 'wed',
    wednesday: 'wed',
    thu: 'thu',
    thursday: 'thu',
    fri: 'fri',
    friday: 'fri',
    sat: 'sat',
    saturday: 'sat',
  };
  return map[key.toLowerCase()] ?? key;
}

/** Détecte une période malformée à l'intérieur d'une liste `services`/`slots` valide par ailleurs. */
function hasMalformedPeriod(dayKey: string, value: unknown): boolean {
  if (!value || typeof value !== 'object') return true;
  const record = value as { slots?: unknown; services?: unknown };
  const periods =
    Array.isArray(record.slots) && record.slots.length > 0
      ? record.slots
      : Array.isArray(record.services) && record.services.length > 0
        ? record.services
        : null;
  if (!periods) return false;
  return periods.some((entry) => {
    const period = entry as { open?: unknown; close?: unknown; lastBooking?: unknown } | null;
    if (!period || typeof period.open !== 'string' || typeof period.close !== 'string') {
      return true;
    }
    const probe = normalizeOpeningHours({
      [dayKey]: {
        open: period.open,
        close: period.close,
        ...(typeof period.lastBooking === 'string' ? { lastBooking: period.lastBooking } : {}),
      },
    });
    return probe.length === 0;
  });
}

// ─── Conversion heure murale → instant ────────────────────────────────────────────────────────

function wallToNaiveMs(date: string, time: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  return Date.UTC(year, month - 1, day, hours, minutes, 0, 0);
}

function wallKeyOf(instantMs: number, timeZone: string): string {
  const parts = utcToZonedParts(new Date(instantMs), timeZone);
  return `${parts.date}T${parts.time}`;
}

function offsetMsAtMinute(instantMs: number, timeZone: string): number {
  const parts = utcToZonedParts(new Date(instantMs), timeZone);
  const wallMs = wallToNaiveMs(parts.date, parts.time);
  return wallMs - Math.floor(instantMs / 60_000) * 60_000;
}

/**
 * Convertit une date et une heure murales du restaurant en instant UTC.
 *
 * `zonedTimeToUtc` (restaurant-time.ts) ne fait qu'une passe : à moins d'une heure d'un
 * changement d'heure, l'offset lu à l'instant « naïf » n'est pas le bon (`2026-03-29 01:30`
 * Europe/Paris y sort à 00:30 local par exemple). Ici :
 * - heure existante et unique → instant exact ;
 * - heure ambiguë (retour à l'heure d'hiver) → occurrence la plus tardive (comme l'utilitaire
 *   existant) ;
 * - heure inexistante (saut vers l'heure d'été) → premier instant valide après le saut, pour
 *   qu'une réservation prise sur un créneau généré avant le saut reste dans le service.
 */
export function restaurantWallTimeToInstant(date: string, time: string, timeZone: string): Date {
  const tz = normalizeRestaurantTimeZone(timeZone);
  const targetMs = wallToNaiveMs(date, time);
  const targetKey = `${date}T${time}`;
  const seen: number[] = [];
  let guess = targetMs - offsetMsAtMinute(targetMs, tz);
  for (let pass = 0; pass < 4; pass += 1) {
    if (wallKeyOf(guess, tz) === targetKey) return new Date(guess);
    if (seen.includes(guess)) break;
    seen.push(guess);
    const next = targetMs - offsetMsAtMinute(guess, tz);
    if (next === guess) break;
    guess = next;
  }
  if (seen.length === 0) seen.push(guess);

  // Heure inexistante : avancer minute par minute jusqu'au premier mur valide >= cible.
  const low = Math.min(...seen);
  const high = Math.max(...seen);
  for (let cursor = low; cursor <= high; cursor += 60_000) {
    if (wallKeyOf(cursor, tz) >= targetKey) return new Date(cursor);
  }
  return new Date(high);
}

/** Clé murale `YYYY-MM-DDTHH:mm` d'un instant dans le fuseau du restaurant. */
export function restaurantLocalDateTime(instant: Date, timeZone: string): string {
  return wallKeyOf(instant.getTime(), normalizeRestaurantTimeZone(timeZone));
}

// ─── Résolution d'une journée d'exploitation ─────────────────────────────────────────────────

function isOvernightTailOfPreviousDay(
  normalized: NormalizedOpeningHours,
  period: NormalizedOpeningHours[number],
): boolean {
  if (period.open !== '00:00') return false;
  return normalized.some(
    (candidate) => candidate.dayIndex === (period.dayIndex + 6) % 7 && candidate.close === '24:00',
  );
}

export type OperatingDayInput = {
  /** Date d'exploitation (jour de début des services), AAAA-MM-JJ locale du restaurant. */
  date: string;
  timeZone: string;
  openingHours: unknown;
  closures: unknown;
  now: Date;
};

export type OperatingDayResolution = {
  date: string;
  timeZone: string;
  hoursStatus: OpeningHoursStatus;
  issues: ServiceIssueCode[];
  closedByClosure: boolean;
  /** Vrai si aucun service ne démarre ce jour-là (fermeture ou horaires absents/illisibles). */
  closed: boolean;
  services: ResolvedService[];
};

export function serviceStatusAt(service: { start: Date; end: Date }, now: Date): ServiceStatus {
  if (now.getTime() >= service.end.getTime()) return 'PAST';
  if (now.getTime() >= service.start.getTime()) return 'IN_PROGRESS';
  return 'UPCOMING';
}

function buildService(args: {
  date: string;
  nextDate: string;
  index: number;
  period: NormalizedOpeningHours[number];
  tail: NormalizedOpeningHours[number] | null;
  timeZone: string;
  now: Date;
}): ResolvedService {
  const { date, nextDate, index, period, tail, timeZone, now } = args;
  const start = restaurantWallTimeToInstant(date, period.open, timeZone);
  let end: Date;
  let closingTime: string;
  if (period.close === '24:00') {
    if (tail) {
      closingTime = tail.close;
      end = restaurantWallTimeToInstant(nextDate, tail.close, timeZone);
    } else {
      closingTime = '24:00';
      end = restaurantWallTimeToInstant(nextDate, '00:00', timeZone);
    }
  } else {
    closingTime = period.close;
    end = restaurantWallTimeToInstant(date, period.close, timeZone);
  }

  const slots: ServiceBookingSlot[] = [
    ...bookingSlotsOf({
      open: period.open,
      close: period.close,
      lastBooking: period.lastBooking,
    }).map((time) => ({ date, time })),
    ...(tail
      ? bookingSlotsOf({
          open: tail.open,
          close: tail.close,
          lastBooking: tail.lastBooking,
        }).map((time) => ({ date: nextDate, time }))
      : []),
  ];
  const lastSlot = slots.at(-1) ?? null;
  const lastBookingAt = lastSlot
    ? restaurantWallTimeToInstant(lastSlot.date, lastSlot.time, timeZone)
    : null;

  const nextDayStart = startOfRestaurantDay(nextDate, timeZone);
  const crossesMidnight = end.getTime() > nextDayStart.getTime();

  return {
    id: `svc:${date}:${index}`,
    operatingDate: date,
    index,
    start,
    end,
    openingTime: period.open,
    closingTime,
    startLocal: wallKeyOf(start.getTime(), timeZone),
    endLocal: wallKeyOf(end.getTime(), timeZone),
    crossesMidnight,
    durationMinutes: Math.round((end.getTime() - start.getTime()) / 60_000),
    bookingSlots: slots,
    lastBookingTime: lastSlot?.time ?? null,
    lastBookingAt,
    status: serviceStatusAt({ start, end }, now),
  };
}

/**
 * Résout les services rattachés à une date d'exploitation : les périodes qui démarrent ce
 * jour-là, fermetures exceptionnelles déduites, avec fusion de la partie après minuit dans le
 * service du jour de début. Une période adjacente ou une rotation ne crée pas de service
 * supplémentaire au-delà des périodes configurées.
 */
export function resolveOperatingDay(input: OperatingDayInput): OperatingDayResolution {
  const timeZone = normalizeRestaurantTimeZone(input.timeZone);
  const { date, now } = input;
  const inspection = inspectOpeningHours(input.openingHours);
  const closedByClosure = closureOn(input.closures, date) != null;

  const empty = (status: OpeningHoursStatus): OperatingDayResolution => ({
    date,
    timeZone,
    hoursStatus: status,
    issues: inspection.issues,
    closedByClosure,
    closed: true,
    services: [],
  });

  if (inspection.status === 'MISSING' || inspection.status === 'INVALID') {
    return empty(inspection.status);
  }
  if (inspection.normalized.length === 0) {
    return { ...empty('CLOSED_WEEK'), issues: [] };
  }

  const dayHours = effectiveOpeningHours(input.openingHours, date, input.closures);
  const startingPeriods = dayHours
    .filter((period) => !isOvernightTailOfPreviousDay(inspection.normalized, period))
    .sort((a, b) => minutesOf(a.open) - minutesOf(b.open));

  const nextDate = addDaysToDateKey(date, 1);
  const nextDayHours = effectiveOpeningHours(input.openingHours, nextDate, input.closures);
  const tailsFromToday = nextDayHours.filter((period) =>
    isOvernightTailOfPreviousDay(inspection.normalized, period),
  );

  const services = startingPeriods.map((period, index) => {
    const tail = period.close === '24:00' ? (tailsFromToday.shift() ?? null) : null;
    return buildService({ date, nextDate, index, period, tail, timeZone, now });
  });
  services.sort((a, b) => a.start.getTime() - b.start.getTime());

  return {
    date,
    timeZone,
    hoursStatus: inspection.status,
    issues: inspection.issues,
    closedByClosure,
    closed: services.length === 0,
    services: services.map((service, index) => ({ ...service, index, id: `svc:${date}:${index}` })),
  };
}

// ─── Contexte opérationnel autour d'un instant ───────────────────────────────────────────────

export type NextTransition = {
  type: 'SERVICE_START' | 'SERVICE_END';
  at: Date;
  serviceId: string;
};

export type ScheduleResolution = {
  timeZone: string;
  civilDate: string;
  civilTime: string;
  weekday: number;
  operatingDate: string;
  hoursStatus: OpeningHoursStatus;
  issues: ServiceIssueCode[];
  operationalContext: OperationalContext;
  /** Services de la date d'exploitation courante (triés par début). */
  services: ResolvedService[];
  currentService: ResolvedService | null;
  nextService: ResolvedService | null;
  previousService: ResolvedService | null;
  nextTransition: NextTransition | null;
  closedByClosure: boolean;
};

function firstServiceOnFollowingDays(args: {
  fromDate: string;
  startOffset: number;
  timeZone: string;
  openingHours: unknown;
  closures: unknown;
  now: Date;
  maxDays: number;
}): ResolvedService | null {
  for (let offset = args.startOffset; offset <= args.maxDays; offset += 1) {
    const day = resolveOperatingDay({
      date: addDaysToDateKey(args.fromDate, offset),
      timeZone: args.timeZone,
      openingHours: args.openingHours,
      closures: args.closures,
      now: args.now,
    });
    if (day.services.length > 0) return day.services[0]!;
  }
  return null;
}

function lastServiceOnPrecedingDays(args: {
  fromDate: string;
  timeZone: string;
  openingHours: unknown;
  closures: unknown;
  now: Date;
  maxDays: number;
}): ResolvedService | null {
  for (let offset = 1; offset <= args.maxDays; offset += 1) {
    const day = resolveOperatingDay({
      date: addDaysToDateKey(args.fromDate, -offset),
      timeZone: args.timeZone,
      openingHours: args.openingHours,
      closures: args.closures,
      now: args.now,
    });
    const ended = day.services.filter((service) => service.end.getTime() <= args.now.getTime());
    if (ended.length > 0) return ended.at(-1)!;
  }
  return null;
}

/**
 * Résout la journée d'exploitation courante et le contexte opérationnel à `now`.
 *
 * Règles déterministes :
 * - à 00h30, si le service de la veille déborde après minuit, la date d'exploitation reste la
 *   veille (le service du vendredi soir se termine le samedi à 02h) ;
 * - `SERVICE_IN_PROGRESS` : `now` ∈ [début, fin[ d'un service ;
 * - `BEFORE_UPCOMING_SERVICE` : hors service, prochain service du jour à ≤ 60 min ;
 * - `BEFORE_FIRST_SERVICE` : avant le premier service de la journée d'exploitation ;
 * - `BETWEEN_SERVICES` : entre deux services du jour, hors fenêtre imminente ;
 * - `AFTER_LAST_SERVICE` : après le dernier service du jour ;
 * - `CLOSED_DAY` : aucun service ce jour-là (fermeture hebdomadaire, fermeture exceptionnelle
 *   ou semaine entièrement fermée) ;
 * - `HOURS_UNKNOWN` : horaires absents ou illisibles — aucun service n'est inventé.
 */
export function resolveScheduleForInstant(input: {
  now: Date;
  timeZone: string;
  openingHours: unknown;
  closures: unknown;
}): ScheduleResolution {
  const timeZone = normalizeRestaurantTimeZone(input.timeZone);
  const { now } = input;
  const clock = restaurantClockParts(now, timeZone);
  const civilDate = clock.dayKey;
  const previousDate = addDaysToDateKey(civilDate, -1);

  const previousDay = resolveOperatingDay({
    date: previousDate,
    timeZone,
    openingHours: input.openingHours,
    closures: input.closures,
    now,
  });
  const currentInPrevious = previousDay.services.find(
    (service) => service.start <= now && now < service.end,
  );

  const operatingDate = currentInPrevious ? previousDate : civilDate;
  const operatingDay = currentInPrevious
    ? previousDay
    : resolveOperatingDay({
        date: civilDate,
        timeZone,
        openingHours: input.openingHours,
        closures: input.closures,
        now,
      });

  const base = {
    timeZone,
    civilDate,
    civilTime: `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`,
    weekday: clock.weekday,
    operatingDate,
    hoursStatus: operatingDay.hoursStatus,
    issues: operatingDay.issues,
    services: operatingDay.services,
    closedByClosure: operatingDay.closedByClosure,
  };

  if (operatingDay.hoursStatus === 'MISSING' || operatingDay.hoursStatus === 'INVALID') {
    return {
      ...base,
      operationalContext: 'HOURS_UNKNOWN',
      currentService: null,
      nextService: null,
      previousService: null,
      nextTransition: null,
    };
  }

  const currentService =
    currentInPrevious ??
    operatingDay.services.find((service) => service.start <= now && now < service.end) ??
    null;

  if (currentService) {
    const nextLaterToday = operatingDay.services.find((service) => service.start > now) ?? null;
    const nextService =
      nextLaterToday ??
      firstServiceOnFollowingDays({
        fromDate: operatingDate,
        startOffset: 1,
        timeZone,
        openingHours: input.openingHours,
        closures: input.closures,
        now,
        maxDays: NEXT_SERVICE_LOOKAHEAD_DAYS,
      });
    const previousService =
      operatingDay.services.filter((service) => service.end <= now).at(-1) ??
      lastServiceOnPrecedingDays({
        fromDate: operatingDate,
        timeZone,
        openingHours: input.openingHours,
        closures: input.closures,
        now,
        maxDays: PREVIOUS_SERVICE_LOOKBACK_DAYS,
      });
    return {
      ...base,
      operationalContext: 'SERVICE_IN_PROGRESS',
      currentService,
      nextService,
      previousService,
      nextTransition: {
        type: 'SERVICE_END',
        at: currentService.end,
        serviceId: currentService.id,
      },
    };
  }

  const servicesToday = operatingDay.services;
  if (servicesToday.length === 0) {
    if (operatingDay.hoursStatus === 'CLOSED_WEEK') {
      return {
        ...base,
        operationalContext: 'CLOSED_DAY',
        currentService: null,
        nextService: null,
        previousService: null,
        nextTransition: null,
      };
    }
    const nextService = firstServiceOnFollowingDays({
      fromDate: civilDate,
      startOffset: 1,
      timeZone,
      openingHours: input.openingHours,
      closures: input.closures,
      now,
      maxDays: NEXT_SERVICE_LOOKAHEAD_DAYS,
    });
    const previousService = lastServiceOnPrecedingDays({
      fromDate: civilDate,
      timeZone,
      openingHours: input.openingHours,
      closures: input.closures,
      now,
      maxDays: PREVIOUS_SERVICE_LOOKBACK_DAYS,
    });
    return {
      ...base,
      operationalContext: 'CLOSED_DAY',
      currentService: null,
      nextService,
      previousService,
      nextTransition: nextService
        ? { type: 'SERVICE_START', at: nextService.start, serviceId: nextService.id }
        : null,
    };
  }

  const nextToday = servicesToday.find((service) => service.start > now) ?? null;
  const nextService =
    nextToday ??
    firstServiceOnFollowingDays({
      fromDate: civilDate,
      startOffset: 1,
      timeZone,
      openingHours: input.openingHours,
      closures: input.closures,
      now,
      maxDays: NEXT_SERVICE_LOOKAHEAD_DAYS,
    });
  const previousService =
    servicesToday.filter((service) => service.end <= now).at(-1) ??
    lastServiceOnPrecedingDays({
      fromDate: civilDate,
      timeZone,
      openingHours: input.openingHours,
      closures: input.closures,
      now,
      maxDays: PREVIOUS_SERVICE_LOOKBACK_DAYS,
    });

  let operationalContext: OperationalContext;
  if (nextToday) {
    const imminent = nextToday.start.getTime() - now.getTime() <= IMMINENT_SERVICE_MINUTES * 60_000;
    if (imminent) operationalContext = 'BEFORE_UPCOMING_SERVICE';
    else if (now.getTime() < servicesToday[0]!.start.getTime()) {
      operationalContext = 'BEFORE_FIRST_SERVICE';
    } else operationalContext = 'BETWEEN_SERVICES';
  } else {
    operationalContext = 'AFTER_LAST_SERVICE';
  }

  return {
    ...base,
    operationalContext,
    currentService: null,
    nextService,
    previousService,
    nextTransition: nextService
      ? { type: 'SERVICE_START', at: nextService.start, serviceId: nextService.id }
      : null,
  };
}

// ─── Sélection d'un service à consulter ──────────────────────────────────────────────────────

export type ServiceSelectionReason =
  | 'EXPLICIT_SERVICE_ID'
  | 'CURRENT_SERVICE'
  | 'NEXT_SERVICE'
  | 'LAST_SERVICE'
  | 'NO_SERVICE';

export type ServiceSelection = {
  service: ResolvedService | null;
  reason: ServiceSelectionReason;
};

/**
 * Sélection automatique sur une date consultée : service en cours, sinon prochain service de
 * cette date, sinon dernier service de la date. Une sélection explicite (`serviceId`) est
 * toujours prioritaire et ne retombe jamais silencieusement sur un autre service.
 */
export function selectServiceForDate(
  services: readonly ResolvedService[],
  now: Date,
): ServiceSelection {
  const current = services.find((service) => service.start <= now && now < service.end);
  if (current) return { service: current, reason: 'CURRENT_SERVICE' };
  const upcoming = services.find((service) => service.start > now);
  if (upcoming) return { service: upcoming, reason: 'NEXT_SERVICE' };
  const last = services.at(-1);
  if (last) return { service: last, reason: 'LAST_SERVICE' };
  return { service: null, reason: 'NO_SERVICE' };
}

export type ParsedServiceId = { date: string; index: number };

/** Analyse `svc:{YYYY-MM-DD}:{index}` ; null si le format ou la date sont invalides. */
export function parseServiceId(value: string): ParsedServiceId | null {
  const match = /^svc:(\d{4}-\d{2}-\d{2}):(0|[1-9]\d*)$/.exec(value);
  if (!match) return null;
  const date = match[1]!;
  if (!isDateKey(date)) return null;
  const index = Number(match[2]);
  if (!Number.isSafeInteger(index) || index < 0) return null;
  return { date, index };
}
