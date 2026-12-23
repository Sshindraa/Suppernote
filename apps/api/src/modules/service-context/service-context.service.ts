/**
 * Orchestration lecture seule du contexte de service : charge la configuration du restaurant
 * (fuseau, horaires, fermetures) et les réservations bornées de la date consultée, puis
 * assemble la réponse via les modules purs `service-resolution`, `service-indicators` et
 * `service-arrivals`.
 *
 * Aucune écriture, aucune table dédiée, aucun identifiant de client dans la réponse.
 */
import type { PrismaClient } from '@prisma/client';
import { db } from '../../shared/db/client';
import {
  addDaysToDateKey,
  isDateKey,
  normalizeRestaurantTimeZone,
  startOfRestaurantDay,
} from '../../shared/timezone/restaurant-day';
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import type { ConfirmationConditions } from '../reservations/reservation-confirmation-conditions';
import { loadConfirmationConditionsForReservations } from '../reservations/reservation-confirmation-conditions';
import type { ArrivalPeakWindow, ArrivalWindow, ServiceArrivals } from './service-arrivals';
import { computeServiceArrivals } from './service-arrivals';
import type { IndicatorRow, ServiceIndicators } from './service-indicators';
import { computeServiceIndicators } from './service-indicators';
import type {
  NextTransition,
  OperatingDayResolution,
  OperationalContext,
  ResolvedService,
  ScheduleResolution,
  ServiceIssueCode,
  ServiceSelectionReason,
  ServiceStatus,
} from './service-resolution';
import {
  parseServiceId,
  resolveOperatingDay,
  resolveScheduleForInstant,
  restaurantLocalDateTime,
  selectServiceForDate,
} from './service-resolution';

export type ServiceContextIssueCode = ServiceIssueCode | 'CONFIRMATION_CONDITIONS_UNAVAILABLE';

export type ServiceContextReliability = {
  level: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';
  issues: Array<{ code: ServiceContextIssueCode; message: string }>;
  /** Les installations proviennent des mises à jour manuelles de l'équipe, jamais d'un capteur. */
  seatingTracking: 'MANUAL_NOT_LIVE';
};

export type ServiceSummaryJson = {
  id: string;
  operatingDate: string;
  index: number;
  start: string;
  end: string;
  startLocal: string;
  endLocal: string;
  openingTime: string;
  closingTime: string;
  lastBookingTime: string | null;
  lastBookingAt: string | null;
  crossesMidnight: boolean;
  durationMinutes: number;
  status: ServiceStatus;
};

export type ArrivalWindowJson = Omit<ArrivalWindow, 'start' | 'end'> & {
  start: string;
  end: string;
};

export type ArrivalPeakWindowJson = Omit<ArrivalPeakWindow, 'start' | 'end'> & {
  start: string;
  end: string;
};

export type ArrivalAggregateJson = {
  at: string;
  localDateTime: string;
  arrivals: number;
  covers: number;
};

export type ServiceArrivalsJson = {
  windowMinutes: number;
  windows: ArrivalWindowJson[];
  firstWindow: ArrivalWindowJson | null;
  peak: { covers: number; windows: ArrivalPeakWindowJson[]; tied: boolean } | null;
  nextArrival: ArrivalAggregateJson | null;
  nextPendingArrival: ArrivalAggregateJson | null;
  remaining: ServiceArrivals['remaining'];
  nextTwoHours: {
    from: string;
    to: string;
    arrivals: number;
    covers: number;
    pendingArrivals: number;
    pendingCovers: number;
  };
};

/**
 * Service de la journée tel qu'exposé dans `services[]` : résumé + indicateurs et arrivées
 * (mêmes formes que `service.indicators` / `service.arrivals`). Champs ajoutés au Lot B :
 * optionnels côté contrat pour les consommateurs existants, toujours renseignés par le socle.
 */
export type ServiceContextServiceJson = ServiceSummaryJson & {
  indicators: ServiceIndicators;
  arrivals: ServiceArrivalsJson;
};

export type UnassignedSummaryJson = {
  date: string;
  reason: 'OUTSIDE_OPENING_HOURS' | 'CLOSED_DAY' | 'HOURS_UNKNOWN' | null;
  reservations: number;
  covers: number;
  pending: { reservations: number; covers: number };
};

export type ServiceContextResponse = {
  generatedAt: string;
  timeZone: string;
  civilDate: string;
  civilTime: string;
  weekday: number;
  operatingDate: string;
  consultedDate: string;
  operationalContext: OperationalContext;
  hoursStatus: OperatingDayResolution['hoursStatus'];
  services: ServiceContextServiceJson[];
  currentService: ServiceSummaryJson | null;
  nextService: ServiceSummaryJson | null;
  previousService: ServiceSummaryJson | null;
  nextTransition: {
    type: NextTransition['type'];
    at: string;
    localDateTime: string;
    serviceId: string;
  } | null;
  selection: {
    mode: 'AUTO' | 'EXPLICIT';
    reason: ServiceSelectionReason;
    serviceId: string | null;
  };
  service: ServiceContextServiceJson | null;
  unassigned: UnassignedSummaryJson;
  reliability: ServiceContextReliability;
};

export type ServiceContextRestaurantConfig = {
  timezone?: string | null;
  openingHours: unknown;
  closures: unknown;
};

export type ServiceContextReservationRow = {
  id: string;
  reservedAt: Date;
  partySize: number;
  state: string;
  source?: string | null;
};

export class ServiceContextError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidServiceDateError extends ServiceContextError {
  constructor() {
    super('INVALID_DATE', 400, 'La date doit être au format AAAA-MM-JJ.');
  }
}

export class ServiceNotFoundError extends ServiceContextError {
  constructor() {
    super('SERVICE_NOT_FOUND', 404, 'Service introuvable pour cette date.');
  }
}

export class RestaurantNotFoundError extends ServiceContextError {
  constructor() {
    super('RESTAURANT_NOT_FOUND', 404, 'Établissement introuvable.');
  }
}

const ISSUE_MESSAGES: Record<ServiceContextIssueCode, string> = {
  OPENING_HOURS_MISSING:
    'Horaires d’ouverture non configurés : les services ne peuvent pas être déterminés.',
  OPENING_HOURS_INVALID:
    'Horaires d’ouverture illisibles : aucun service fiable ne peut être déterminé.',
  OPENING_HOURS_PARTIAL: 'Certaines périodes d’ouverture sont illisibles et ont été ignorées.',
  CONFIRMATION_CONDITIONS_UNAVAILABLE:
    'Les conditions de confirmation n’ont pas pu être lues : les réservations en attente restent non classées.',
};

type ConsultationPlan = {
  timeZone: string;
  schedule: ScheduleResolution;
  targetDate: string;
  day: OperatingDayResolution;
  selection: {
    service: ResolvedService | null;
    reason: ServiceSelectionReason;
    mode: 'AUTO' | 'EXPLICIT';
  };
};

function planConsultation(input: {
  restaurant: ServiceContextRestaurantConfig;
  now: Date;
  date?: string | null;
  serviceId?: string | null;
}): ConsultationPlan {
  const timeZone = normalizeRestaurantTimeZone(input.restaurant.timezone);
  const date = input.date ?? null;
  if (date !== null && !isDateKey(date)) throw new InvalidServiceDateError();

  const schedule = resolveScheduleForInstant({
    now: input.now,
    timeZone,
    openingHours: input.restaurant.openingHours,
    closures: input.restaurant.closures,
  });

  const serviceId = input.serviceId ?? null;
  if (serviceId !== null) {
    const parsed = parseServiceId(serviceId);
    if (!parsed) throw new ServiceNotFoundError();
    if (date !== null && parsed.date !== date) throw new ServiceNotFoundError();
    const day = resolveOperatingDay({
      date: parsed.date,
      timeZone,
      openingHours: input.restaurant.openingHours,
      closures: input.restaurant.closures,
      now: input.now,
    });
    const explicit = day.services[parsed.index];
    if (!explicit) throw new ServiceNotFoundError();
    return {
      timeZone,
      schedule,
      targetDate: parsed.date,
      day,
      selection: { service: explicit, reason: 'EXPLICIT_SERVICE_ID', mode: 'EXPLICIT' },
    };
  }

  const targetDate = date ?? schedule.operatingDate;
  const day = resolveOperatingDay({
    date: targetDate,
    timeZone,
    openingHours: input.restaurant.openingHours,
    closures: input.restaurant.closures,
    now: input.now,
  });
  const selection = selectServiceForDate(day.services, input.now);
  return {
    timeZone,
    schedule,
    targetDate,
    day,
    selection: { service: selection.service, reason: selection.reason, mode: 'AUTO' },
  };
}

function attributeReservations(input: {
  rows: readonly ServiceContextReservationRow[];
  services: readonly ResolvedService[];
  previousServices: readonly ResolvedService[];
  targetDate: string;
  timeZone: string;
}): {
  attached: Map<string, ServiceContextReservationRow[]>;
  unassigned: ServiceContextReservationRow[];
} {
  const attached = new Map<string, ServiceContextReservationRow[]>();
  const unassigned: ServiceContextReservationRow[] = [];
  const inService = (services: readonly ResolvedService[], at: Date) =>
    services.find((service) => service.start <= at && at < service.end);

  for (const row of input.rows) {
    const targetService = inService(input.services, row.reservedAt);
    if (targetService) {
      const list = attached.get(targetService.id) ?? [];
      list.push(row);
      attached.set(targetService.id, list);
      continue;
    }
    // Partie après minuit d'un service de la veille : rattachée à la veille, pas « hors horaires ».
    if (inService(input.previousServices, row.reservedAt)) continue;
    const civilDate = utcToZonedParts(row.reservedAt, input.timeZone).date;
    if (civilDate === input.targetDate) unassigned.push(row);
  }
  return { attached, unassigned };
}

function toIndicatorRow(row: ServiceContextReservationRow): IndicatorRow {
  return {
    id: row.id,
    reservedAt: row.reservedAt,
    partySize: row.partySize,
    state: row.state,
    source: row.source ?? null,
  };
}

function serializeService(service: ResolvedService): ServiceSummaryJson {
  return {
    id: service.id,
    operatingDate: service.operatingDate,
    index: service.index,
    start: service.start.toISOString(),
    end: service.end.toISOString(),
    startLocal: service.startLocal,
    endLocal: service.endLocal,
    openingTime: service.openingTime,
    closingTime: service.closingTime,
    lastBookingTime: service.lastBookingTime,
    lastBookingAt: service.lastBookingAt?.toISOString() ?? null,
    crossesMidnight: service.crossesMidnight,
    durationMinutes: service.durationMinutes,
    status: service.status,
  };
}

function serializeArrivals(arrivals: ServiceArrivals): ServiceArrivalsJson {
  const serializeWindow = (window: ArrivalWindow): ArrivalWindowJson => ({
    start: window.start.toISOString(),
    end: window.end.toISOString(),
    startLocal: window.startLocal,
    endLocal: window.endLocal,
    arrivals: window.arrivals,
    covers: window.covers,
    pendingArrivals: window.pendingArrivals,
    pendingCovers: window.pendingCovers,
  });
  const serializePeakWindow = (window: ArrivalPeakWindow): ArrivalPeakWindowJson => ({
    start: window.start.toISOString(),
    end: window.end.toISOString(),
    startLocal: window.startLocal,
    endLocal: window.endLocal,
    arrivals: window.arrivals,
    covers: window.covers,
  });
  return {
    windowMinutes: arrivals.windowMinutes,
    windows: arrivals.windows.map(serializeWindow),
    firstWindow: arrivals.firstWindow ? serializeWindow(arrivals.firstWindow) : null,
    peak: arrivals.peak
      ? {
          covers: arrivals.peak.covers,
          windows: arrivals.peak.windows.map(serializePeakWindow),
          tied: arrivals.peak.tied,
        }
      : null,
    nextArrival: arrivals.nextArrival
      ? {
          at: arrivals.nextArrival.at.toISOString(),
          localDateTime: arrivals.nextArrival.localDateTime,
          arrivals: arrivals.nextArrival.arrivals,
          covers: arrivals.nextArrival.covers,
        }
      : null,
    nextPendingArrival: arrivals.nextPendingArrival
      ? {
          at: arrivals.nextPendingArrival.at.toISOString(),
          localDateTime: arrivals.nextPendingArrival.localDateTime,
          arrivals: arrivals.nextPendingArrival.arrivals,
          covers: arrivals.nextPendingArrival.covers,
        }
      : null,
    remaining: arrivals.remaining,
    nextTwoHours: {
      from: arrivals.nextTwoHours.from.toISOString(),
      to: arrivals.nextTwoHours.to.toISOString(),
      arrivals: arrivals.nextTwoHours.arrivals,
      covers: arrivals.nextTwoHours.covers,
      pendingArrivals: arrivals.nextTwoHours.pendingArrivals,
      pendingCovers: arrivals.nextTwoHours.pendingCovers,
    },
  };
}

/**
 * Construction pure de la réponse (aucun accès base) : utilisée par l'orchestration et par les
 * fixtures/tests qui injectent horloge, réservations et conditions de confirmation.
 */
export function buildServiceContext(input: {
  restaurant: ServiceContextRestaurantConfig;
  now: Date;
  date?: string | null;
  serviceId?: string | null;
  reservations: readonly ServiceContextReservationRow[];
  conditions?: ReadonlyMap<string, ConfirmationConditions>;
  conditionsUnavailable?: boolean;
}): ServiceContextResponse {
  const { restaurant, now } = input;
  const plan = planConsultation({
    restaurant,
    now,
    date: input.date,
    serviceId: input.serviceId,
  });
  const { timeZone, schedule, targetDate, day } = plan;
  const conditions = input.conditions ?? new Map<string, ConfirmationConditions>();
  const conditionsUnavailable = input.conditionsUnavailable === true;

  const previousDay = resolveOperatingDay({
    date: addDaysToDateKey(targetDate, -1),
    timeZone,
    openingHours: restaurant.openingHours,
    closures: restaurant.closures,
    now,
  });
  const { attached, unassigned } = attributeReservations({
    rows: input.reservations,
    services: day.services,
    previousServices: previousDay.services,
    targetDate,
    timeZone,
  });

  const selected = plan.selection.service;

  // Un seul calcul par service : le service sélectionné réutilise exactement l'entrée de
  // `services[]` (indicateurs et arrivées strictement identiques entre `services[i]` et `service`).
  const servicesById = new Map<string, ServiceContextServiceJson>();
  for (const service of day.services) {
    const rows = (attached.get(service.id) ?? []).map(toIndicatorRow);
    servicesById.set(service.id, {
      ...serializeService(service),
      indicators: computeServiceIndicators({
        rows,
        conditions,
        conditionsUnavailable,
      }),
      arrivals: serializeArrivals(
        computeServiceArrivals({
          rows,
          serviceStart: service.start,
          serviceEnd: service.end,
          timeZone,
          now,
        }),
      ),
    });
  }
  const services = day.services.map(
    (service) => servicesById.get(service.id) as ServiceContextServiceJson,
  );

  const unassignedPending = unassigned.filter((row) => row.state === 'PENDING');
  let unassignedReason: UnassignedSummaryJson['reason'] = null;
  if (unassigned.length > 0) {
    if (day.hoursStatus === 'MISSING' || day.hoursStatus === 'INVALID') {
      unassignedReason = 'HOURS_UNKNOWN';
    } else if (day.services.length === 0) {
      unassignedReason = 'CLOSED_DAY';
    } else {
      unassignedReason = 'OUTSIDE_OPENING_HOURS';
    }
  }

  const issueCodes = new Set<ServiceContextIssueCode>();
  for (const code of day.issues) issueCodes.add(code);
  for (const code of schedule.issues) issueCodes.add(code);
  if (conditionsUnavailable) issueCodes.add('CONFIRMATION_CONDITIONS_UNAVAILABLE');
  const issues = [...issueCodes].map((code) => ({ code, message: ISSUE_MESSAGES[code] }));
  const unknownHours =
    day.hoursStatus === 'MISSING' ||
    day.hoursStatus === 'INVALID' ||
    schedule.hoursStatus === 'MISSING' ||
    schedule.hoursStatus === 'INVALID';
  const level: ServiceContextReliability['level'] = unknownHours
    ? 'UNKNOWN'
    : issues.length > 0
      ? 'PARTIAL'
      : 'COMPLETE';

  const nextTransition = schedule.nextTransition
    ? {
        type: schedule.nextTransition.type,
        at: schedule.nextTransition.at.toISOString(),
        localDateTime: restaurantLocalDateTime(schedule.nextTransition.at, timeZone),
        serviceId: schedule.nextTransition.serviceId,
      }
    : null;

  return {
    generatedAt: now.toISOString(),
    timeZone,
    civilDate: schedule.civilDate,
    civilTime: schedule.civilTime,
    weekday: schedule.weekday,
    operatingDate: schedule.operatingDate,
    consultedDate: targetDate,
    operationalContext: schedule.operationalContext,
    hoursStatus: day.hoursStatus,
    services,
    currentService: schedule.currentService ? serializeService(schedule.currentService) : null,
    nextService: schedule.nextService ? serializeService(schedule.nextService) : null,
    previousService: schedule.previousService ? serializeService(schedule.previousService) : null,
    nextTransition,
    selection: {
      mode: plan.selection.mode,
      reason: plan.selection.reason,
      serviceId: selected?.id ?? null,
    },
    service: selected ? (servicesById.get(selected.id) ?? null) : null,
    unassigned: {
      date: targetDate,
      reason: unassignedReason,
      reservations: unassigned.length,
      covers: unassigned.reduce((sum, row) => sum + row.partySize, 0),
      pending: {
        reservations: unassignedPending.length,
        covers: unassignedPending.reduce((sum, row) => sum + row.partySize, 0),
      },
    },
    reliability: {
      level,
      issues,
      seatingTracking: 'MANUAL_NOT_LIVE',
    },
  };
}

const CONSULTED_WINDOW_DAYS = 2;

/**
 * Lecture réelle pour `GET /dashboard/service-context`. Requêtes bornées :
 * 1 lecture restaurant, 1 lecture réservations sur la fenêtre de la date consultée, puis
 * 1 lecture groupée audit + paiements uniquement s'il existe des réservations PENDING dans
 * le service sélectionné (jamais de N+1, jamais d'historique complet).
 */
export async function getServiceContext(args: {
  restaurantId: string;
  date?: string | null;
  serviceId?: string | null;
  now?: Date;
  client?: PrismaClient;
}): Promise<ServiceContextResponse> {
  const client = args.client ?? db;
  const now = args.now ?? new Date();

  const restaurant = await client.restaurant.findUnique({
    where: { id: args.restaurantId },
    select: { id: true, timezone: true, openingHours: true, closures: true },
  });
  if (!restaurant) throw new RestaurantNotFoundError();

  const restaurantConfig: ServiceContextRestaurantConfig = {
    timezone: restaurant.timezone,
    openingHours: restaurant.openingHours,
    closures: restaurant.closures,
  };
  const plan = planConsultation({
    restaurant: restaurantConfig,
    now,
    date: args.date,
    serviceId: args.serviceId,
  });
  const timeZone = plan.timeZone;
  const from = startOfRestaurantDay(plan.targetDate, timeZone);
  const to = startOfRestaurantDay(
    addDaysToDateKey(plan.targetDate, CONSULTED_WINDOW_DAYS),
    timeZone,
  );

  // Vue de service : chaque réservation compte une fois, à son créneau effectif
  // (`startsAt ?? reservedAt`, repris dans `reservedAt` pour la suite du calcul).
  const slot = { gte: from, lt: to };
  const stored = (await client.reservation.findMany({
    where: {
      restaurantId: args.restaurantId,
      isTest: false,
      OR: [{ startsAt: slot }, { startsAt: null, reservedAt: slot }],
    },
    select: {
      id: true,
      reservedAt: true,
      startsAt: true,
      partySize: true,
      state: true,
      source: true,
    },
    orderBy: { reservedAt: 'asc' },
  })) as (ServiceContextReservationRow & { startsAt?: Date | null })[];
  const rows: ServiceContextReservationRow[] = stored.map(({ startsAt, ...row }) => ({
    ...row,
    reservedAt: startsAt ?? row.reservedAt,
  }));

  let conditions: Map<string, ConfirmationConditions> = new Map();
  let conditionsUnavailable = false;
  // Conditions P0 chargées une seule fois pour toutes les réservations PENDING des services
  // de la date consultée (une requête audit + une requête paiements, jamais par service).
  const previousDay = resolveOperatingDay({
    date: addDaysToDateKey(plan.targetDate, -1),
    timeZone,
    openingHours: restaurantConfig.openingHours,
    closures: restaurantConfig.closures,
    now,
  });
  const { attached } = attributeReservations({
    rows,
    services: plan.day.services,
    previousServices: previousDay.services,
    targetDate: plan.targetDate,
    timeZone,
  });
  const pendingIds = plan.day.services.flatMap((service) =>
    (attached.get(service.id) ?? []).filter((row) => row.state === 'PENDING').map((row) => row.id),
  );
  if (pendingIds.length > 0) {
    try {
      conditions = await loadConfirmationConditionsForReservations(client, {
        restaurantId: args.restaurantId,
        reservationIds: pendingIds,
        now,
      });
    } catch {
      conditionsUnavailable = true;
    }
  }

  return buildServiceContext({
    restaurant: restaurantConfig,
    now,
    date: args.date,
    serviceId: args.serviceId,
    reservations: rows,
    conditions,
    conditionsUnavailable,
  });
}
