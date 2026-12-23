/**
 * Feuille de service Pilotage — calculs purs à partir des seules lectures autorisées :
 * - `service-context` : totaux et fenêtres d'arrivée par demi-heure (source agrégée) ;
 * - `GET /v2/reservations/day?date=` (lecture existante) : groupes, tailles, heures exactes,
 *   noms autorisés et retards annoncés.
 *
 * Aucun groupe, horaire précis, nom ou capacité n'est déduit d'un total. Quand le détail par
 * groupe manque ou ne couvre pas le total agrégé, le modèle le signale (`groupsStatus`) et
 * l'interface retombe sur le niveau fiable (totaux par demi-heure).
 */
import { slotMs } from '@/lib/day-reservations';
import type { Reservation } from '@/types/api';
import type { Decision } from './decisions';
import {
  formatTimeInZone,
  locateServiceSlot,
  serviceRange,
  serviceSlotGrid,
  type ArrivalWindow,
  type ServiceContextResponse,
  type ServiceDay,
} from './service-context';

export type SheetReservationStatus = 'idle' | 'loading' | 'ready' | 'error';

export type SheetReservationsState = {
  status: SheetReservationStatus;
  rows: Reservation[] | null;
  error?: string | null;
};

export type SheetGroup = {
  id: string;
  timeMs: number;
  timeLabel: string;
  partySize: number;
  name: string | null;
  state: string;
  isPending: boolean;
  reportedDelay: Reservation['reportedDelay'] | null;
};

export type SheetSlotDetail = {
  slotKey: string;
  serviceId: string;
  index: number;
  startMs: number;
  endMs: number;
  startLabel: string;
  endLabel: string;
  window: ArrivalWindow | null;
  confirmedGroups: SheetGroup[];
  pendingGroups: SheetGroup[];
  groupsStatus: 'complete' | 'partial' | 'unavailable';
  missingConfirmedCovers: number;
};

export type ServiceSheetModel = {
  detailsByKey: Map<string, SheetSlotDetail>;
  reservationsStatus: SheetReservationStatus;
  reservationsError: string | null;
};

export type ServiceSheetRequest = {
  decisionId: string;
  reservationId: string | null;
  partySize: number;
  serviceId: string;
  serviceLabel: string;
  originalTimeMs: number;
  originalTimeLabel: string;
  originalSlotIndex: number;
  originalSlotKey: string;
  coversBefore: number;
};

export type ServiceSheetProjection = {
  request: ServiceSheetRequest;
  serviceId: string;
  serviceLabel: string;
  originalSlotIndex: number;
  compareSlotIndex: number;
  isAlternative: boolean;
  originalTimeLabel: string;
  compareTimeLabel: string;
  compareSlotLabel: string;
  compareSlotStartMs: number;
  compareSlotEndMs: number;
  coversBefore: number;
  coversAfter: number;
  windowBefore: number;
  windowAfter: number;
  peak: { covers: number; times: string[]; changed: boolean } | null;
  /** Personnes arrivant à la minute exacte du groupe, lui compris ; null si les minutes manquent. */
  sameMinuteCovers: number | null;
  hour: {
    startLabel: string;
    endLabel: string;
    coversBefore: number;
    coversAfter: number;
  } | null;
  alternatives: Array<{ index: number; label: string; startMs: number }>;
  detailComplete: boolean;
  timeline: { serviceId: string; slotIndex: number; covers: number };
};

const CONFIRMED_GROUP_STATES = new Set(['CONFIRMED', 'SEATED', 'HONORED']);
const PENDING_GROUP_STATE = 'PENDING';

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function reservationState(row: Reservation): string {
  return String(row.state ?? row.status ?? '').toUpperCase();
}

function reservationGroup(
  row: Reservation,
  timeZone: string,
  allowGuestNames: boolean,
): SheetGroup | null {
  const state = reservationState(row);
  const isPending = state === PENDING_GROUP_STATE;
  if (!isPending && !CONFIRMED_GROUP_STATES.has(state)) return null;
  const timeMs = slotMs(row);
  if (!Number.isFinite(timeMs)) return null;
  const runtimeRow = row as Reservation & { isTest?: boolean; source?: string | null };
  if (runtimeRow.isTest === true) return null;
  if (runtimeRow.source === 'WALK_IN') return null;
  const partySize = positiveInt(row.partySize);
  if (!partySize) return null;
  const rawName = typeof row.customerName === 'string' ? row.customerName.trim() : '';
  return {
    id: row.id,
    timeMs,
    timeLabel: formatTimeInZone(timeMs, timeZone),
    partySize,
    name: allowGuestNames && rawName.length > 0 ? rawName : null,
    state,
    isPending,
    reportedDelay: row.reportedDelay ?? null,
  };
}

export function buildServiceSheetModel(
  context: ServiceContextResponse,
  reservations: SheetReservationsState | null,
  options: { allowGuestNames?: boolean } = {},
): ServiceSheetModel {
  const allowGuestNames = options.allowGuestNames === true;
  const rows =
    reservations?.status === 'ready' && Array.isArray(reservations.rows) ? reservations.rows : null;
  const detailsByKey = new Map<string, SheetSlotDetail>();

  for (const service of context.services) {
    const arrivals = service.arrivals;
    const grid = serviceSlotGrid(service);
    if (!arrivals || !grid) continue;
    const groups = rows
      ? rows
          .map((row) => reservationGroup(row, context.timeZone, allowGuestNames))
          .filter((group): group is SheetGroup => group !== null)
          .map((group) => {
            const located = locateServiceSlot(service, group.timeMs);
            return located ? { group, index: located.index } : null;
          })
          .filter((entry): entry is { group: SheetGroup; index: number } => entry !== null)
      : [];

    const windowsByIndex = new Map<number, ArrivalWindow>();
    for (const window of arrivals.windows) {
      const index = Math.floor((Date.parse(window.start) - grid.firstBoundaryMs) / grid.windowMs);
      if (index >= 0 && index < grid.count && !windowsByIndex.has(index)) {
        windowsByIndex.set(index, window);
      }
    }

    for (let index = 0; index < grid.count; index += 1) {
      const startMs = grid.firstBoundaryMs + index * grid.windowMs;
      const endMs = startMs + grid.windowMs;
      const window = windowsByIndex.get(index) ?? null;
      const confirmedGroups = groups
        .filter((entry) => entry.index === index && !entry.group.isPending)
        .map((entry) => entry.group)
        .sort((a, b) => a.timeMs - b.timeMs || a.id.localeCompare(b.id));
      const pendingGroups = groups
        .filter((entry) => entry.index === index && entry.group.isPending)
        .map((entry) => entry.group)
        .sort((a, b) => a.timeMs - b.timeMs || a.id.localeCompare(b.id));

      const confirmedSum = confirmedGroups.reduce((sum, group) => sum + group.partySize, 0);
      const windowCovers = window?.covers ?? 0;
      const groupsStatus: SheetSlotDetail['groupsStatus'] =
        rows === null ? 'unavailable' : confirmedSum === windowCovers ? 'complete' : 'partial';

      detailsByKey.set(`${service.id}:${index}`, {
        slotKey: `${service.id}:${index}`,
        serviceId: service.id,
        index,
        startMs,
        endMs,
        startLabel: formatTimeInZone(startMs, context.timeZone),
        endLabel: formatTimeInZone(endMs, context.timeZone),
        window,
        confirmedGroups,
        pendingGroups,
        groupsStatus,
        missingConfirmedCovers: Math.max(0, windowCovers - confirmedSum),
      });
    }
  }

  return {
    detailsByKey,
    reservationsStatus: reservations?.status ?? 'idle',
    reservationsError: reservations?.error ?? null,
  };
}

/**
 * Affichage seulement : même minute réelle (instants), donc les deux 02 h 30 d'un changement
 * d'heure restent distinctes. La précondition du serveur, elle, compare l'instant exact.
 */
export function isSameMinute(first: number, second: number): boolean {
  return Math.floor(first / 60_000) === Math.floor(second / 60_000);
}

/**
 * Une demande éligible est une décision `reservations/manual_validation` du moteur existant,
 * portant une taille et une heure dans un service du contexte. L'identifiant de décision est
 * conservé tel quel pour ne jamais créer de doublon avec le centre de décisions.
 */
export function findServiceSheetRequest(
  decision: Decision | null | undefined,
  context: ServiceContextResponse | null,
): ServiceSheetRequest | null {
  if (!context || !decision) return null;
  if (decision.domain !== 'reservations' || decision.type !== 'manual_validation') return null;
  const partySize = positiveInt(decision.context.partySize);
  const atMs = decision.serviceAt ? Date.parse(decision.serviceAt) : NaN;
  if (!partySize || !Number.isFinite(atMs)) return null;
  const service = context.services.find((candidate) => {
    const start = Date.parse(candidate.start);
    const end = Date.parse(candidate.end);
    return Number.isFinite(start) && Number.isFinite(end) && atMs >= start && atMs < end;
  });
  if (!service || !service.indicators || !service.arrivals) return null;
  const located = locateServiceSlot(service, atMs);
  if (!located) return null;
  const coversBefore = service.indicators.covers.confirmedForService;
  if (!Number.isFinite(coversBefore)) return null;
  return {
    decisionId: decision.id,
    reservationId:
      decision.source?.type === 'reservation' && typeof decision.source.id === 'string'
        ? decision.source.id
        : null,
    partySize,
    serviceId: service.id,
    serviceLabel: serviceRange(service),
    originalTimeMs: atMs,
    originalTimeLabel: formatTimeInZone(atMs, context.timeZone),
    originalSlotIndex: located.index,
    originalSlotKey: `${service.id}:${located.index}`,
    coversBefore,
  };
}

function slotStartMs(
  service: ServiceDay,
  index: number,
): {
  grid: NonNullable<ReturnType<typeof serviceSlotGrid>>;
  startMs: number;
  endMs: number;
} | null {
  const grid = serviceSlotGrid(service);
  if (!grid || index < 0 || index >= grid.count) return null;
  const startMs = grid.firstBoundaryMs + index * grid.windowMs;
  return { grid, startMs, endMs: startMs + grid.windowMs };
}

export function buildServiceSheetProjection(args: {
  request: ServiceSheetRequest;
  context: ServiceContextResponse;
  reservations?: SheetReservationsState | null;
  compareSlotIndex?: number | null;
  nowMs?: number;
}): ServiceSheetProjection | null {
  const { request, context } = args;
  const service = context.services.find((candidate) => candidate.id === request.serviceId);
  if (!service || !service.indicators || !service.arrivals) return null;
  const original = slotStartMs(service, request.originalSlotIndex);
  if (!original) return null;
  const located = locateServiceSlot(service, request.originalTimeMs);
  if (!located || located.index !== request.originalSlotIndex) return null;

  const { grid } = original;
  // Un créneau devenu introuvable invalide l'aperçu : jamais de repli silencieux sur l'origine,
  // qui rendrait la confirmation possible par surprise.
  const compareSlotIndex = args.compareSlotIndex ?? request.originalSlotIndex;
  const compareSlot = slotStartMs(service, compareSlotIndex);
  if (!compareSlot) return null;
  const compareTimeMs =
    compareSlotIndex === request.originalSlotIndex ? request.originalTimeMs : compareSlot.startMs;

  const windows = service.arrivals.windows;
  const windowByIndex = new Map<number, ArrivalWindow>();
  for (const window of windows) {
    const index = Math.floor((Date.parse(window.start) - grid.firstBoundaryMs) / grid.windowMs);
    if (index >= 0 && index < grid.count && !windowByIndex.has(index)) {
      windowByIndex.set(index, window);
    }
  }
  const coversByIndex = new Map<number, number>();
  for (const [index, window] of windowByIndex) coversByIndex.set(index, window.covers);
  const windowBefore = coversByIndex.get(compareSlotIndex) ?? 0;
  const windowAfter = windowBefore + request.partySize;

  let peak: ServiceSheetProjection['peak'] = null;
  if (windows.length > 0) {
    let oldPeak = 0;
    for (const covers of coversByIndex.values()) oldPeak = Math.max(oldPeak, covers);
    const afterBySlot = new Map(coversByIndex);
    afterBySlot.set(compareSlotIndex, windowBefore + request.partySize);
    const newPeak = Math.max(...afterBySlot.values());
    const times = [...afterBySlot.entries()]
      .filter(([, covers]) => covers === newPeak)
      .sort(([a], [b]) => a - b)
      .map(([index]) =>
        formatTimeInZone(grid.firstBoundaryMs + index * grid.windowMs, context.timeZone),
      );
    peak = { covers: newPeak, times, changed: newPeak > oldPeak };
  }

  const model = buildServiceSheetModel(context, args.reservations ?? null, {
    allowGuestNames: false,
  });
  const detail = model.detailsByKey.get(`${service.id}:${compareSlotIndex}`) ?? null;
  const baseGroupsKnown =
    detail?.groupsStatus === 'complete' ||
    (windowBefore === 0 && detail?.groupsStatus === 'unavailable');
  const groups = detail?.confirmedGroups ?? [];
  const sameMinuteCovers = baseGroupsKnown
    ? groups.reduce(
        (sum, group) => (isSameMinute(group.timeMs, compareTimeMs) ? sum + group.partySize : sum),
        request.partySize,
      )
    : null;

  const minuteInHour = Number(
    new Intl.DateTimeFormat('en-GB', { minute: 'numeric', timeZone: context.timeZone }).format(
      new Date(compareSlot.startMs),
    ),
  );
  const hourStartMs = compareSlot.startMs - minuteInHour * 60_000;
  const hourEndMs = hourStartMs + 60 * 60_000;
  let hourBefore = 0;
  for (const window of windows) {
    const start = Date.parse(window.start);
    if (Number.isFinite(start) && start >= hourStartMs && start < hourEndMs) {
      hourBefore += window.covers;
    }
  }
  const hour = {
    startLabel: formatTimeInZone(hourStartMs, context.timeZone),
    endLabel: formatTimeInZone(hourEndMs, context.timeZone),
    coversBefore: hourBefore,
    coversAfter: hourBefore + request.partySize,
  };

  const nowMs = args.nowMs ?? Date.parse(context.generatedAt);
  const effectiveNow = Number.isFinite(nowMs) ? nowMs : 0;
  const lastBookingMs = service.lastBookingAt ? Date.parse(service.lastBookingAt) : Infinity;
  const alternatives: ServiceSheetProjection['alternatives'] = [];
  for (let index = 0; index < grid.count; index += 1) {
    if (index === request.originalSlotIndex) continue;
    const startMs = grid.firstBoundaryMs + index * grid.windowMs;
    if (startMs < effectiveNow || startMs > lastBookingMs) continue;
    alternatives.push({
      index,
      label: formatTimeInZone(startMs, context.timeZone),
      startMs,
    });
  }

  return {
    request,
    serviceId: service.id,
    serviceLabel: serviceRange(service),
    originalSlotIndex: request.originalSlotIndex,
    compareSlotIndex,
    isAlternative: compareSlotIndex !== request.originalSlotIndex,
    originalTimeLabel: request.originalTimeLabel,
    compareTimeLabel: formatTimeInZone(compareTimeMs, context.timeZone),
    compareSlotLabel: formatTimeInZone(compareSlot.startMs, context.timeZone),
    compareSlotStartMs: compareSlot.startMs,
    compareSlotEndMs: compareSlot.endMs,
    coversBefore: request.coversBefore,
    coversAfter: request.coversBefore + request.partySize,
    windowBefore,
    windowAfter,
    peak,
    sameMinuteCovers,
    hour,
    alternatives,
    detailComplete: baseGroupsKnown,
    timeline: {
      serviceId: service.id,
      slotIndex: compareSlotIndex,
      covers: request.partySize,
    },
  };
}
