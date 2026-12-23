/**
 * Répartition des arrivées d'un service par fenêtres de 30 minutes, bornes [début, fin[.
 *
 * - Le volume « confirmé » regroupe les réservations CONFIRMED, SEATED et HONORED (le plan
 *   d'arrivée d'un service ne change pas quand l'équipe marque une installation) ;
 * - les réservations PENDING sont exposées à part (`pendingArrivals`/`pendingCovers`), jamais
 *   ajoutées au volume confirmé ;
 * - les fenêtres sont alignées sur les demi-heures murales du restaurant et avancées en temps
 *   réel : après minuit et les nuits de changement d'heure restent continus et sans doublon.
 */
import { utcToZonedParts } from '../../shared/timezone/restaurant-time';
import { normalizeRestaurantTimeZone } from '../../shared/timezone/restaurant-day';
import type { IndicatorRow } from './service-indicators';

export const ARRIVAL_WINDOW_MINUTES = 30;
export const ARRIVAL_HORIZON_MINUTES = 120;

const MAX_WINDOWS = 96;

const CONFIRMED_ARRIVAL_STATES = new Set(['CONFIRMED', 'SEATED', 'HONORED']);
const PENDING_ARRIVAL_STATES = new Set(['PENDING']);

export type ArrivalWindow = {
  start: Date;
  end: Date;
  startLocal: string;
  endLocal: string;
  arrivals: number;
  covers: number;
  pendingArrivals: number;
  pendingCovers: number;
};

export type ArrivalPeakWindow = {
  start: Date;
  end: Date;
  startLocal: string;
  endLocal: string;
  arrivals: number;
  covers: number;
};

export type ServiceArrivals = {
  windowMinutes: number;
  /** Fenêtres non vides uniquement (arrivées confirmées ou en attente), triées par début. */
  windows: ArrivalWindow[];
  firstWindow: ArrivalWindow | null;
  peak: { covers: number; windows: ArrivalPeakWindow[]; tied: boolean } | null;
  nextArrival: { at: Date; localDateTime: string; arrivals: number; covers: number } | null;
  nextPendingArrival: { at: Date; localDateTime: string; arrivals: number; covers: number } | null;
  remaining: { arrivals: number; covers: number; pendingArrivals: number; pendingCovers: number };
  nextTwoHours: {
    from: Date;
    to: Date;
    arrivals: number;
    covers: number;
    pendingArrivals: number;
    pendingCovers: number;
  };
};

function localKey(instant: Date, timeZone: string): string {
  const parts = utcToZonedParts(instant, timeZone);
  return `${parts.date}T${parts.time}`;
}

function alignStart(serviceStart: Date, timeZone: string, windowMinutes: number): number {
  const parts = utcToZonedParts(serviceStart, timeZone);
  const [hours, minutes] = parts.time.split(':').map(Number);
  const intoWindow = (hours * 60 + minutes) % windowMinutes;
  return serviceStart.getTime() - intoWindow * 60_000;
}

export function computeServiceArrivals(input: {
  rows: readonly IndicatorRow[];
  serviceStart: Date;
  serviceEnd: Date;
  timeZone: string;
  now: Date;
  windowMinutes?: number;
}): ServiceArrivals {
  const timeZone = normalizeRestaurantTimeZone(input.timeZone);
  const windowMinutes = input.windowMinutes ?? ARRIVAL_WINDOW_MINUTES;
  const windowMs = windowMinutes * 60_000;
  const startMs = input.serviceStart.getTime();
  const endMs = input.serviceEnd.getTime();
  const nowMs = input.now.getTime();
  const horizonEndMs = nowMs + ARRIVAL_HORIZON_MINUTES * 60_000;

  const firstBoundaryMs = alignStart(input.serviceStart, timeZone, windowMinutes);
  const windowIndex = (instantMs: number) => Math.floor((instantMs - firstBoundaryMs) / windowMs);
  const bucketCount = Math.min(
    MAX_WINDOWS,
    Math.max(1, Math.ceil((endMs - firstBoundaryMs) / windowMs)),
  );

  const buckets = new Map<
    number,
    { arrivals: number; covers: number; pendingArrivals: number; pendingCovers: number }
  >();
  const bump = (
    index: number,
    key: 'arrivals' | 'covers' | 'pendingArrivals' | 'pendingCovers',
    value: number,
  ) => {
    if (index < 0 || index >= bucketCount) return;
    const entry = buckets.get(index) ?? {
      arrivals: 0,
      covers: 0,
      pendingArrivals: 0,
      pendingCovers: 0,
    };
    entry[key] += value;
    buckets.set(index, entry);
  };

  const remaining = { arrivals: 0, covers: 0, pendingArrivals: 0, pendingCovers: 0 };
  const horizon = { arrivals: 0, covers: 0, pendingArrivals: 0, pendingCovers: 0 };

  type NextAggregate = { at: number; arrivals: number; covers: number };
  let nextConfirmed: NextAggregate | null = null;
  let nextPending: NextAggregate | null = null;
  const considerNext = (
    current: NextAggregate | null,
    atMs: number,
    partySize: number,
  ): NextAggregate => {
    if (!current || atMs < current.at) return { at: atMs, arrivals: 1, covers: partySize };
    if (atMs === current.at) {
      return { at: atMs, arrivals: current.arrivals + 1, covers: current.covers + partySize };
    }
    return current;
  };

  for (const row of input.rows) {
    const atMs = row.reservedAt.getTime();
    if (atMs < startMs || atMs >= endMs) continue;
    const inConfirmed = CONFIRMED_ARRIVAL_STATES.has(row.state);
    const inPending = PENDING_ARRIVAL_STATES.has(row.state);
    if (!inConfirmed && !inPending) continue;

    const index = windowIndex(atMs);
    if (inConfirmed) {
      bump(index, 'arrivals', 1);
      bump(index, 'covers', row.partySize);
    } else {
      bump(index, 'pendingArrivals', 1);
      bump(index, 'pendingCovers', row.partySize);
    }

    if (row.state === 'CONFIRMED') {
      remaining.arrivals += 1;
      remaining.covers += row.partySize;
      if (atMs >= nowMs) nextConfirmed = considerNext(nextConfirmed, atMs, row.partySize);
      if (atMs >= nowMs && atMs < horizonEndMs) {
        horizon.arrivals += 1;
        horizon.covers += row.partySize;
      }
    } else if (inPending) {
      remaining.pendingArrivals += 1;
      remaining.pendingCovers += row.partySize;
      if (atMs >= nowMs) nextPending = considerNext(nextPending, atMs, row.partySize);
      if (atMs >= nowMs && atMs < horizonEndMs) {
        horizon.pendingArrivals += 1;
        horizon.pendingCovers += row.partySize;
      }
    }
  }

  const windows: ArrivalWindow[] = [...buckets.entries()]
    .filter(
      ([, entry]) =>
        entry.arrivals > 0 ||
        entry.covers > 0 ||
        entry.pendingArrivals > 0 ||
        entry.pendingCovers > 0,
    )
    .sort((a, b) => a[0] - b[0])
    .map(([index, entry]) => {
      const start = new Date(firstBoundaryMs + index * windowMs);
      const end = new Date(start.getTime() + windowMs);
      return {
        start,
        end,
        startLocal: localKey(start, timeZone),
        endLocal: localKey(end, timeZone),
        arrivals: entry.arrivals,
        covers: entry.covers,
        pendingArrivals: entry.pendingArrivals,
        pendingCovers: entry.pendingCovers,
      };
    });

  const maxCovers = windows.reduce((max, window) => Math.max(max, window.covers), 0);
  const peakWindows =
    maxCovers > 0
      ? windows
          .filter((window) => window.covers === maxCovers)
          .map((window) => ({
            start: window.start,
            end: window.end,
            startLocal: window.startLocal,
            endLocal: window.endLocal,
            arrivals: window.arrivals,
            covers: window.covers,
          }))
      : [];
  const peak =
    peakWindows.length > 0
      ? { covers: maxCovers, windows: peakWindows, tied: peakWindows.length > 1 }
      : null;

  const toNext = (aggregate: NextAggregate | null) =>
    aggregate
      ? {
          at: new Date(aggregate.at),
          localDateTime: localKey(new Date(aggregate.at), timeZone),
          arrivals: aggregate.arrivals,
          covers: aggregate.covers,
        }
      : null;

  return {
    windowMinutes,
    windows,
    firstWindow: windows[0] ?? null,
    peak,
    nextArrival: toNext(nextConfirmed),
    nextPendingArrival: toNext(nextPending),
    remaining,
    nextTwoHours: {
      from: new Date(nowMs),
      to: new Date(horizonEndMs),
      arrivals: horizon.arrivals,
      covers: horizon.covers,
      pendingArrivals: horizon.pendingArrivals,
      pendingCovers: horizon.pendingCovers,
    },
  };
}
