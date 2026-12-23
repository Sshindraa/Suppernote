/**
 * Types et helpers purs de Pilotage V2 — Dimension 1 « Mon restaurant aujourd'hui ».
 *
 * Source unique : `GET /dashboard/service-context` (socle service-context du Lot 1A bis + champs
 * additifs `services[].indicators` / `services[].arrivals` du Lot B). Aucune grille horaire n'est
 * recalculée à la main : les bornes, fenêtres, libellés et transitions viennent tous du contrat.
 */

export type OperationalContext =
  | 'SERVICE_IN_PROGRESS'
  | 'BETWEEN_SERVICES'
  | 'BEFORE_UPCOMING_SERVICE'
  | 'BEFORE_FIRST_SERVICE'
  | 'AFTER_LAST_SERVICE'
  | 'CLOSED_DAY'
  | 'HOURS_UNKNOWN';

export type ServiceStatus = 'PAST' | 'IN_PROGRESS' | 'UPCOMING';

export type IndicatorCounts = { reservations: number; covers: number };

export type IndicatorCategoryKey =
  | 'confirmedAwaiting'
  | 'awaitingHumanValidation'
  | 'awaitingCardGuarantee'
  | 'otherPending'
  | 'seated'
  | 'honored'
  | 'cancelled'
  | 'noShow'
  | 'failed'
  | 'expired';

export type ServiceIndicators = {
  categories: Record<IndicatorCategoryKey, IndicatorCounts>;
  totals: {
    reservations: number;
    covers: number;
    confirmedForService: IndicatorCounts;
    pending: IndicatorCounts;
    walkInSeated: IndicatorCounts;
  };
  covers: {
    confirmedForService: number;
    stillExpected: number;
    seated: number;
    honored: number;
    alreadyWelcomed: number;
    pending: number;
    walkInSeated: number;
    installedNow: number;
  };
  reservations: {
    total: number;
    confirmedForService: number;
    stillExpected: number;
    seated: number;
    honored: number;
    pending: number;
    walkInSeated: number;
  };
  walkIns: IndicatorCounts;
  conditionsUnavailable: boolean;
  balanced: boolean;
};

export type ArrivalWindow = {
  start: string;
  end: string;
  startLocal: string;
  endLocal: string;
  arrivals: number;
  covers: number;
  pendingArrivals: number;
  pendingCovers: number;
};

export type ArrivalPeakWindow = {
  start: string;
  end: string;
  startLocal: string;
  endLocal: string;
  arrivals: number;
  covers: number;
};

export type ArrivalAggregate = {
  at: string;
  localDateTime: string;
  arrivals: number;
  covers: number;
};

export type ServiceArrivals = {
  windowMinutes: number;
  windows: ArrivalWindow[];
  firstWindow: ArrivalWindow | null;
  peak: { covers: number; windows: ArrivalPeakWindow[]; tied: boolean } | null;
  nextArrival: ArrivalAggregate | null;
  nextPendingArrival: ArrivalAggregate | null;
  remaining: {
    arrivals: number;
    covers: number;
    pendingArrivals: number;
    pendingCovers: number;
  };
  nextTwoHours: {
    from: string;
    to: string;
    arrivals: number;
    covers: number;
    pendingArrivals: number;
    pendingCovers: number;
  };
};

export type ServiceSummary = {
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

/** `indicators`/`arrivals` sont optionnels côté contrat (API antérieure) et remplis par le socle. */
export type ServiceDay = ServiceSummary & {
  indicators?: ServiceIndicators;
  arrivals?: ServiceArrivals;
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
  hoursStatus: string;
  services: ServiceDay[];
  currentService: ServiceSummary | null;
  nextService: ServiceSummary | null;
  previousService: ServiceSummary | null;
  nextTransition: {
    type: string;
    at: string;
    localDateTime: string;
    serviceId: string;
  } | null;
  selection: {
    mode: 'AUTO' | 'EXPLICIT';
    reason: string;
    serviceId: string | null;
  };
  service: ServiceDay | null;
  unassigned: {
    date: string;
    reason: 'OUTSIDE_OPENING_HOURS' | 'CLOSED_DAY' | 'HOURS_UNKNOWN' | null;
    reservations: number;
    covers: number;
    pending: IndicatorCounts;
  };
  reliability: {
    level: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';
    issues: Array<{ code: string; message: string }>;
    seatingTracking: 'MANUAL_NOT_LIVE';
  };
};

export type ServiceDetails = {
  indicators: ServiceIndicators;
  arrivals: ServiceArrivals;
};

export type ServiceContextGet = (
  path: string,
  options?: { signal?: AbortSignal },
) => Promise<unknown>;

const OPERATIONAL_CONTEXTS: readonly OperationalContext[] = [
  'SERVICE_IN_PROGRESS',
  'BETWEEN_SERVICES',
  'BEFORE_UPCOMING_SERVICE',
  'BEFORE_FIRST_SERVICE',
  'AFTER_LAST_SERVICE',
  'CLOSED_DAY',
  'HOURS_UNKNOWN',
];

/** Garde-fou de forme : une réponse inattendue devient une erreur affichable, jamais un crash. */
export function isServiceContextResponse(value: unknown): value is ServiceContextResponse {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ServiceContextResponse>;
  return (
    typeof candidate.generatedAt === 'string' &&
    typeof candidate.timeZone === 'string' &&
    typeof candidate.civilDate === 'string' &&
    typeof candidate.civilTime === 'string' &&
    Array.isArray(candidate.services) &&
    typeof candidate.operationalContext === 'string' &&
    OPERATIONAL_CONTEXTS.includes(candidate.operationalContext as OperationalContext) &&
    typeof candidate.reliability === 'object' &&
    candidate.reliability !== null &&
    typeof candidate.unassigned === 'object' &&
    candidate.unassigned !== null
  );
}

export function missingServiceDetailsIds(context: ServiceContextResponse): string[] {
  return context.services
    .filter((service) => !service.indicators || !service.arrivals)
    .map((service) => service.id);
}

/**
 * Fusionne des détails obtenus par le repli `?serviceId=` (API sans champs additifs) dans la
 * réponse de la journée. Le service sélectionné reste aligné sur son entrée de `services[]`.
 */
export function mergeServiceDetails(
  context: ServiceContextResponse,
  details: ReadonlyMap<string, ServiceDetails>,
): ServiceContextResponse {
  if (details.size === 0) return context;
  const services = context.services.map((service) => {
    const detail = details.get(service.id);
    if (!detail) return service;
    return { ...service, indicators: detail.indicators, arrivals: detail.arrivals };
  });
  const selected = context.service
    ? (services.find((service) => service.id === context.service?.id) ?? context.service)
    : null;
  return { ...context, services, service: selected };
}

/**
 * Charge le contexte de la journée en un appel. Repli rétro-compatible : si l'API ne fournit pas
 * encore `services[].indicators`/`arrivals`, un appel parallèle par service manquant est fait
 * (`?date=…&serviceId=…`) puis fusionné ; un échec isolé n'annule pas les autres services.
 */
export async function fetchServiceContext(
  get: ServiceContextGet,
  signal?: AbortSignal,
): Promise<ServiceContextResponse> {
  const options = signal ? { signal } : undefined;
  const base = await get('dashboard/service-context', options);
  if (!isServiceContextResponse(base)) {
    throw new Error('Réponse du contexte de service inattendue.');
  }
  const missing = missingServiceDetailsIds(base);
  if (missing.length === 0) return base;

  const settled = await Promise.allSettled(
    missing.map(async (serviceId) => {
      const response = await get(
        `dashboard/service-context?date=${encodeURIComponent(base.consultedDate)}&serviceId=${encodeURIComponent(serviceId)}`,
        options,
      );
      return isServiceContextResponse(response) ? response : null;
    }),
  );
  const details = new Map<string, ServiceDetails>();
  for (const result of settled) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    const service = result.value.service;
    if (service?.indicators && service.arrivals) {
      details.set(service.id, { indicators: service.indicators, arrivals: service.arrivals });
    }
  }
  return mergeServiceDetails(base, details);
}

// — Formatage (français, heures du restaurant) ————————————————————————————————————————

/** "20:05" → "20 h 05", "20:00" → "20 h", "09:30" → "9 h 30". */
export function hourLabel(time: string): string {
  const [hours, minutes] = time.split(':');
  return `${Number(hours)} h${minutes === '00' ? '' : ` ${minutes}`}`;
}

/** "2026-12-22T18:15" → "18 h 15". */
export function timeFromLocal(localDateTime: string | null | undefined): string {
  if (!localDateTime) return '—';
  const time = localDateTime.split('T')[1];
  return time ? hourLabel(time.slice(0, 5)) : localDateTime;
}

/** "2026-12-22T18:15" → "18 h 15 – 22 h 15" (bornes réelles du service). */
export function serviceRange(service: Pick<ServiceSummary, 'startLocal' | 'endLocal'>): string {
  return `${timeFromLocal(service.startLocal)} – ${timeFromLocal(service.endLocal)}`;
}

export function coversCount(value: number): string {
  return `${value.toLocaleString('fr-FR')} ${value > 1 ? 'couverts' : 'couvert'}`;
}

export function coversReserved(value: number): string {
  return `${coversCount(value)} ${value > 1 ? 'réservés' : 'réservé'}`;
}

export function arrivalsCount(value: number): string {
  return `${value.toLocaleString('fr-FR')} ${value > 1 ? 'réservations' : 'réservation'}`;
}

function coversPhrase(value: number, singular: string, plural: string): string {
  return value > 1 ? plural : singular;
}

/** "vendredi 13 novembre" à partir de la date civile du restaurant (sans fuseau navigateur). */
export function formatWeekdayDate(civilDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(civilDate);
  if (!match) return civilDate;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date);
}

/** Vrai quand `dateKey` est le lendemain civil de `civilDate` (dates murales, sans fuseau navigateur). */
export function isNextCivilDay(civilDate: string, dateKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(civilDate) || !/^\d{4}-\d{2}-\d{2}/.test(dateKey)) return false;
  const current = Date.parse(`${civilDate.slice(0, 10)}T00:00:00Z`);
  const target = Date.parse(`${dateKey.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(current) && Number.isFinite(target) && target - current === 86_400_000;
}

/** "2026-12-23" → "mercredi 23 décembre" (date murale du restaurant, sans fuseau navigateur). */
export function formatLocalDateLong(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateKey);
  if (!match) return dateKey;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date);
}

/** "2026-12-23T12:00" → "mercredi 23 décembre à 12 h" (heure murale du restaurant). */
export function formatLocalDateTimeLong(localDateTime: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(localDateTime);
  if (!match) return localDateTime;
  const [, year, month, day, hours, minutes] = match;
  return `${formatLocalDateLong(`${year}-${month}-${day}`)} à ${hourLabel(`${hours}:${minutes}`)}`;
}

export function formatTimeInZone(instantMs: number, timeZone: string): string {
  if (!Number.isFinite(instantMs)) return '—';
  return hourLabel(
    new Intl.DateTimeFormat('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    }).format(new Date(instantMs)),
  );
}

export function serviceStatusLabel(status: ServiceStatus): string {
  if (status === 'IN_PROGRESS') return 'En cours';
  if (status === 'UPCOMING') return 'À venir';
  return 'Terminé';
}

// — Chiffre principal contextuel ————————————————————————————————————————————————————

export type Headline =
  | { kind: 'count'; value: number; label: string }
  | { kind: 'state'; title: string; note: string | null };

function findDayService(
  context: ServiceContextResponse,
  reference: ServiceSummary | null,
): ServiceDay | null {
  if (!reference) return null;
  return (
    context.services.find((service) => service.id === reference.id) ??
    (context.service?.id === reference.id ? context.service : null)
  );
}

function selectedDayService(context: ServiceContextResponse): ServiceDay | null {
  const bySelection = context.services.find(
    (service) => service.id === context.selection.serviceId,
  );
  if (bySelection) return bySelection;
  if (context.service) {
    return (
      context.services.find((service) => service.id === context.service?.id) ?? context.service
    );
  }
  return null;
}

export function totalConfirmedCoversToday(context: ServiceContextResponse): {
  covers: number;
  complete: boolean;
} {
  let covers = 0;
  let complete = true;
  for (const service of context.services) {
    if (!service.indicators) {
      complete = false;
      continue;
    }
    covers += service.indicators.covers.confirmedForService;
  }
  return { covers, complete };
}

function countHeadline(value: number, singular: string, plural: string, rest: string): Headline {
  return { kind: 'count', value, label: `${coversPhrase(value, singular, plural)}${rest}` };
}

function indicatorsUnavailable(note: string): Headline {
  return { kind: 'state', title: 'Indicateurs indisponibles', note };
}

/** Chiffre total du jour quand tous les services ont leurs indicateurs ; jamais un zéro inventé. */
function todayHeadline(context: ServiceContextResponse): Headline {
  const total = totalConfirmedCoversToday(context);
  if (!total.complete && total.covers === 0) {
    return indicatorsUnavailable(
      'Les indicateurs des services ne sont pas disponibles pour le moment.',
    );
  }
  return countHeadline(total.covers, 'couvert réservé', 'couverts réservés', ' aujourd’hui');
}

/**
 * Chiffre principal selon `operationalContext` (décision lead 4). Libellés strictement dérivés
 * de la donnée disponible : jamais « servis », « accueillis » ou « estimés » inventés ; des
 * indicateurs absents donnent un état « Indicateurs indisponibles », jamais un faux zéro.
 */
export function computeHeadline(context: ServiceContextResponse): Headline {
  switch (context.operationalContext) {
    case 'CLOSED_DAY': {
      const next = context.nextService;
      return {
        kind: 'state',
        title: 'Fermé aujourd’hui',
        note: next
          ? isNextCivilDay(context.civilDate, next.operatingDate)
            ? `Prochaine ouverture : demain à ${timeFromLocal(next.startLocal)}.`
            : `Prochaine ouverture : ${formatLocalDateTimeLong(next.startLocal)}.`
          : 'Aucune ouverture n’est prévue dans les prochains jours.',
      };
    }
    case 'HOURS_UNKNOWN':
      return {
        kind: 'state',
        title: 'Horaires indisponibles',
        note: 'Les horaires d’ouverture ne permettent pas de déterminer les services du jour.',
      };
    case 'BEFORE_FIRST_SERVICE': {
      if (context.services.length === 0) {
        return { kind: 'state', title: 'Aucun service aujourd’hui', note: null };
      }
      return todayHeadline(context);
    }
    case 'BEFORE_UPCOMING_SERVICE': {
      const next = context.nextService;
      const nextIndex = next ? context.services.findIndex((service) => service.id === next.id) : -1;
      if (!next || nextIndex <= 0) {
        return todayHeadline(context);
      }
      const service = findDayService(context, next);
      if (!service?.indicators) {
        return indicatorsUnavailable(
          `Les indicateurs du service de ${serviceRange(next)} ne sont pas disponibles pour le moment.`,
        );
      }
      return countHeadline(
        service.indicators.covers.confirmedForService,
        'couvert réservé',
        'couverts réservés',
        ` pour le service de ${serviceRange(next)}`,
      );
    }
    case 'BETWEEN_SERVICES': {
      const next = context.nextService ?? context.service;
      if (!next) {
        return { kind: 'state', title: 'Aucun service à venir', note: null };
      }
      const service = findDayService(context, next);
      if (!service?.indicators) {
        return indicatorsUnavailable(
          `Les indicateurs du service de ${serviceRange(next)} ne sont pas disponibles pour le moment.`,
        );
      }
      return countHeadline(
        service.indicators.covers.confirmedForService,
        'couvert réservé',
        'couverts réservés',
        ` pour le service de ${serviceRange(next)}`,
      );
    }
    case 'SERVICE_IN_PROGRESS': {
      const current = context.currentService ?? context.service;
      if (!current) {
        return { kind: 'state', title: 'Service en cours', note: null };
      }
      const service = findDayService(context, current);
      if (!service?.indicators) {
        return indicatorsUnavailable(
          `Les indicateurs du service de ${serviceRange(current)} ne sont pas disponibles pour le moment.`,
        );
      }
      return countHeadline(
        service.indicators.covers.stillExpected,
        'couvert encore attendu',
        'couverts encore attendus',
        '',
      );
    }
    case 'AFTER_LAST_SERVICE': {
      const last = context.service ?? selectedDayService(context);
      if (!last) {
        return { kind: 'state', title: 'Journée terminée', note: null };
      }
      const lastFull = findDayService(context, last) ?? last;
      const total = totalConfirmedCoversToday(context);
      if (total.complete) {
        return countHeadline(total.covers, 'couvert réservé', 'couverts réservés', ' aujourd’hui');
      }
      if (lastFull.indicators) {
        return countHeadline(
          lastFull.indicators.covers.confirmedForService,
          'couvert réservé',
          'couverts réservés',
          ` pour le service de ${serviceRange(last)}`,
        );
      }
      return indicatorsUnavailable(
        'Les indicateurs de la journée ne sont pas disponibles pour le moment.',
      );
    }
    default:
      return { kind: 'state', title: 'Contexte indisponible', note: null };
  }
}

// — Observation courte déterministe ————————————————————————————————————————————————————

function pendingNote(
  indicators: ServiceIndicators | undefined,
  anchoredCovers: number,
): string | null {
  if (!indicators) return null;
  const parts: string[] = [];
  const human = indicators.categories.awaitingHumanValidation.covers - anchoredCovers;
  const card = indicators.categories.awaitingCardGuarantee.covers;
  const other = indicators.categories.otherPending.covers;
  if (human > 0) parts.push(`${coversCount(human)} en attente de votre réponse`);
  if (card > 0) parts.push(`${coversCount(card)} en attente d’empreinte bancaire`);
  if (other > 0) {
    parts.push(`${coversCount(other)} en attente, non classé${other > 1 ? 's' : ''}`);
  }
  return parts.length > 0 ? `${parts.join(' · ')}.` : null;
}

function peakLabel(peak: NonNullable<ServiceArrivals['peak']>, future: boolean): string {
  const times = peak.windows.map((window) => timeFromLocal(window.startLocal));
  const joined =
    times.length > 1 ? `${times.slice(0, -1).join(', ')} et ${times[times.length - 1]}` : times[0];
  if (peak.tied) {
    return future
      ? `Pics prévus à ${joined} · ${coversCount(peak.covers)}.`
      : `Pics à ${joined} · ${coversCount(peak.covers)}.`;
  }
  return future
    ? `Pic prévu à ${joined} · ${coversCount(peak.covers)}.`
    : `Pic à ${joined} · ${coversCount(peak.covers)}.`;
}

function focusForObservations(context: ServiceContextResponse): {
  service: ServiceDay | null;
  future: boolean;
} {
  switch (context.operationalContext) {
    case 'SERVICE_IN_PROGRESS': {
      const current = context.currentService ?? context.service;
      return { service: findDayService(context, current), future: false };
    }
    case 'BEFORE_UPCOMING_SERVICE':
    case 'BETWEEN_SERVICES': {
      const next = context.nextService ?? context.service;
      return { service: findDayService(context, next), future: true };
    }
    case 'AFTER_LAST_SERVICE':
      return {
        service: context.service ?? selectedDayService(context),
        future: false,
      };
    case 'BEFORE_FIRST_SERVICE':
      return {
        service:
          context.services.find((service) => service.arrivals?.firstWindow) ??
          context.services[0] ??
          null,
        future: true,
      };
    default:
      return { service: null, future: false };
  }
}

/**
 * 1 à 2 observations factuelles, dérivées uniquement des fenêtres réelles du service concerné :
 * prochaine arrivée, première arrivée, pic (ex æquo gérés), couverts en attente.
 * `anchored` : demande déjà nommée sur la frise, qu'on ne répète pas ici.
 */
export function buildObservations(
  context: ServiceContextResponse,
  anchored: { serviceId: string; partySize: number } | null = null,
): string[] {
  if (
    context.operationalContext === 'CLOSED_DAY' ||
    context.operationalContext === 'HOURS_UNKNOWN'
  ) {
    return [];
  }
  const { service, future } = focusForObservations(context);
  if (!service) return [];
  const arrivals = service.arrivals;
  if (!arrivals) return [];
  const observations: string[] = [];
  const anchoredHere = anchored?.serviceId === service.id;
  const pending = pendingNote(service.indicators, anchoredHere ? anchored.partySize : 0);

  if (context.operationalContext === 'SERVICE_IN_PROGRESS') {
    if (arrivals.nextArrival) {
      observations.push(
        `Prochaine arrivée à ${timeFromLocal(arrivals.nextArrival.localDateTime)} · ${coversCount(arrivals.nextArrival.covers)}.`,
      );
    } else if (arrivals.windows.length === 0) {
      observations.push('Aucune arrivée prévue pour ce service.');
    } else if (arrivals.peak) {
      observations.push(peakLabel(arrivals.peak, false));
    } else {
      observations.push('Aucune arrivée à venir sur ce service.');
    }
    if (pending) observations.push(pending);
    else if (
      !anchoredHere &&
      arrivals.peak &&
      !observations.some((line) => line.startsWith('Pic'))
    ) {
      observations.push(peakLabel(arrivals.peak, false));
    }
    return observations.slice(0, 2);
  }

  if (arrivals.windows.length === 0) {
    observations.push(
      context.operationalContext === 'BEFORE_FIRST_SERVICE'
        ? 'Aucune arrivée prévue aujourd’hui.'
        : 'Aucune arrivée prévue pour ce service.',
    );
  } else if (arrivals.firstWindow) {
    observations.push(
      `Première arrivée à ${timeFromLocal(arrivals.firstWindow.startLocal)} · ${coversCount(arrivals.firstWindow.covers)}.`,
    );
  }
  const occupiedWindows = arrivals.windows.filter((window) => window.covers > 0).length;
  if (pending) observations.push(pending);
  else if (!anchoredHere && arrivals.peak && occupiedWindows > 1)
    observations.push(peakLabel(arrivals.peak, future));
  return observations.slice(0, 2);
}

export function buildUnassignedNote(context: ServiceContextResponse): string | null {
  const unassigned = context.unassigned;
  if (!unassigned || unassigned.covers <= 0) return null;
  const reason =
    unassigned.reason === 'CLOSED_DAY'
      ? 'le jour de fermeture'
      : unassigned.reason === 'HOURS_UNKNOWN'
        ? 'des horaires inconnus'
        : 'des horaires d’ouverture';
  return `${coversCount(unassigned.covers)} ${unassigned.covers > 1 ? 'réservés' : 'réservé'} hors ${reason} (${arrivalsCount(unassigned.reservations)}).`;
}

export function buildReliabilityWarnings(context: ServiceContextResponse): string[] {
  if (context.reliability.level === 'COMPLETE') return [];
  if (context.reliability.issues.length > 0) {
    return context.reliability.issues.map((issue) => issue.message);
  }
  return ['Les données de la journée sont partielles.'];
}

// — Frise signature : groupes empilés par fenêtre d'arrivée ——————————————————————

const MAX_SLOTS_PER_SERVICE = 96;

export type SlotTone = 'past' | 'future';

export type TimelineSlot = {
  key: string;
  serviceId: string;
  start: string;
  end: string;
  label: string;
  window: ArrivalWindow | null;
  tone: SlotTone;
};

export type TimelineBlock = {
  service: ServiceDay;
  slots: TimelineSlot[];
};

export type TimelineMarker =
  | { placement: 'service'; serviceId: string; ratio: number; label: string }
  | { placement: 'between'; afterServiceId: string; beforeServiceId: string; label: string }
  | { placement: 'before'; label: string }
  | { placement: 'after'; label: string };

export type TimelineModel = {
  blocks: TimelineBlock[];
  windows: TimelineSlot[];
  peakCovers: number | null;
  marker: TimelineMarker | null;
  windowMinutes: number | null;
};

function parseLocalMinutes(localDateTime: string): number | null {
  const match = /T(\d{2}):(\d{2})/.exec(localDateTime);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export type ServiceSlotGrid = {
  windowMinutes: number;
  windowMs: number;
  firstBoundaryMs: number;
  count: number;
};

/**
 * Grille des fenêtres d'arrivée d'un service, alignée sur les bornes réelles et
 * `arrivals.windowMinutes` (aucune plage codée en dur). Même calcul que la frise.
 */
export function serviceSlotGrid(
  service: Pick<ServiceDay, 'start' | 'end' | 'startLocal' | 'arrivals'>,
): ServiceSlotGrid | null {
  const arrivals = service.arrivals;
  if (!arrivals || !Number.isFinite(arrivals.windowMinutes) || arrivals.windowMinutes <= 0) {
    return null;
  }
  const windowMs = arrivals.windowMinutes * 60_000;
  const startMs = Date.parse(service.start);
  const endMs = Date.parse(service.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const startMinutes = parseLocalMinutes(service.startLocal);
  const offsetMinutes = startMinutes === null ? 0 : startMinutes % arrivals.windowMinutes;
  const firstBoundaryMs = startMs - offsetMinutes * 60_000;
  const count = Math.min(
    MAX_SLOTS_PER_SERVICE,
    Math.max(1, Math.ceil((endMs - firstBoundaryMs) / windowMs)),
  );
  return { windowMinutes: arrivals.windowMinutes, windowMs, firstBoundaryMs, count };
}

/** Situe un instant dans une fenêtre réelle du service (`index` dans la grille de la frise). */
export function locateServiceSlot(
  service: ServiceDay,
  atMs: number,
): { index: number; grid: ServiceSlotGrid; startMs: number; endMs: number } | null {
  if (!Number.isFinite(atMs)) return null;
  const grid = serviceSlotGrid(service);
  if (!grid) return null;
  const start = Date.parse(service.start);
  const end = Date.parse(service.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || atMs < start || atMs >= end) return null;
  const index = Math.floor((atMs - grid.firstBoundaryMs) / grid.windowMs);
  if (index < 0 || index >= grid.count) return null;
  const startMs = grid.firstBoundaryMs + index * grid.windowMs;
  return { index, grid, startMs, endMs: startMs + grid.windowMs };
}

function windowTone(window: ArrivalWindow | null, nowMs: number): SlotTone {
  if (!window || !Number.isFinite(nowMs)) return 'past';
  const end = Date.parse(window.end);
  const start = Date.parse(window.start);
  if (end <= nowMs) return 'past';
  if (start >= nowMs) return 'future';
  // Fenêtre contenant l'instant courant : traitée comme passée, le repère la traverse.
  return 'past';
}

function locateMarker(
  services: readonly ServiceDay[],
  nowMs: number,
  timeZone: string,
): TimelineMarker | null {
  if (services.length === 0) return null;
  const label = formatTimeInZone(nowMs, timeZone);
  const spans = services
    .map((service) => ({
      id: service.id,
      start: Date.parse(service.start),
      end: Date.parse(service.end),
    }))
    .filter((span) => Number.isFinite(span.start) && Number.isFinite(span.end))
    .sort((a, b) => a.start - b.start);
  if (spans.length === 0) return null;
  if (!Number.isFinite(nowMs)) return null;
  const first = spans[0];
  const last = spans[spans.length - 1];
  if (nowMs < first.start) return { placement: 'before', label };
  if (nowMs >= last.end) return { placement: 'after', label };
  const inside = spans.find((span) => span.start <= nowMs && nowMs < span.end);
  if (inside) {
    const ratio = Math.min(1, Math.max(0, (nowMs - inside.start) / (inside.end - inside.start)));
    return { placement: 'service', serviceId: inside.id, ratio, label };
  }
  for (let index = 0; index < spans.length - 1; index += 1) {
    const after = spans[index];
    const before = spans[index + 1];
    if (after.end <= nowMs && nowMs < before.start) {
      return {
        placement: 'between',
        afterServiceId: after.id,
        beforeServiceId: before.id,
        label,
      };
    }
  }
  return null;
}

/**
 * Construit la frise de la journée d'exploitation complète : un bloc par service (bornes réelles),
 * une colonne par fenêtre (alignée sur `arrivals.windowMinutes`, fenêtres vides rendues vides,
 * aucune plage codée en dur). `nowMs` par défaut = `generatedAt` du serveur (horloge injectable).
 */
export function buildTimelineModel(
  context: ServiceContextResponse,
  nowMs: number = Date.parse(context.generatedAt),
): TimelineModel {
  const timeZone = context.timeZone;
  const blocks: TimelineBlock[] = [];
  const windows: TimelineSlot[] = [];
  let peakCovers: number | null = null;
  let windowMinutes: number | null = null;

  for (const service of context.services) {
    const arrivals = service.arrivals;
    const grid = serviceSlotGrid(service);
    if (!arrivals || !grid) continue;
    if (windowMinutes === null) windowMinutes = grid.windowMinutes;
    const { windowMs, firstBoundaryMs, count } = grid;
    const byIndex = new Map<number, ArrivalWindow>();
    for (const window of arrivals.windows) {
      const index = Math.floor((Date.parse(window.start) - firstBoundaryMs) / windowMs);
      if (index >= 0 && index < count && !byIndex.has(index)) byIndex.set(index, window);
    }
    const slots: TimelineSlot[] = [];
    for (let index = 0; index < count; index += 1) {
      const slotStartMs = firstBoundaryMs + index * windowMs;
      const window = byIndex.get(index) ?? null;
      const slot: TimelineSlot = {
        key: `${service.id}:${index}`,
        serviceId: service.id,
        start: new Date(slotStartMs).toISOString(),
        end: new Date(slotStartMs + windowMs).toISOString(),
        label: formatTimeInZone(slotStartMs, timeZone),
        window,
        tone: windowTone(window, nowMs),
      };
      slots.push(slot);
      if (window) {
        windows.push(slot);
        peakCovers = peakCovers === null ? window.covers : Math.max(peakCovers, window.covers);
      }
    }
    blocks.push({ service, slots });
  }

  return {
    blocks,
    windows,
    peakCovers,
    marker: locateMarker(context.services, nowMs, timeZone),
    windowMinutes,
  };
}

export function slotAriaLabel(slot: TimelineSlot): string {
  const window = slot.window;
  if (!window) return `${slot.label} · aucune arrivée`;
  const parts = [slot.label, coversCount(window.covers), arrivalsCount(window.arrivals)];
  if (window.pendingCovers > 0) parts.push(`${coversCount(window.pendingCovers)} en attente`);
  return parts.join(' · ');
}
