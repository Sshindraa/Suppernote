import type { Reservation } from '@/types/api';
import type { Decision } from '../decisions';
import type { ServiceContextResponse } from '../service-context';
import { findServiceSheetRequest, type ServiceSheetRequest } from '../service-sheet';
import {
  baseContext,
  iso,
  makeArrivals,
  makeIndicators,
  makeService,
  makeWindow,
} from './fixtures';
import { reservationDecision } from './decision-fixtures';

export const SHEET_FRIDAY = '2026-12-21';

function nextLocal(at: string): string {
  const time = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Paris',
  }).format(new Date(at));
  return `${SHEET_FRIDAY}T${time}`;
}

export function referenceSheetContext(
  options: {
    windows?: number[];
    generatedAt?: string;
    status?: 'IN_PROGRESS' | 'PAST' | 'UPCOMING';
    /** Aucune réservation acquise ; la demande de huit personnes reste en attente. */
    empty?: boolean;
    /** Aucune demande en attente. */
    noRequest?: boolean;
    /** Lignes du jour correspondant aux fenêtres (référence par défaut). */
    rows?: Reservation[];
  } = {},
): ServiceContextResponse {
  const windows = options.empty
    ? [0, 0, 0, 0, 0, 0, 0, 0]
    : (options.windows ?? [4, 6, 4, 2, 8, 6, 2, 2]);
  const generatedLocal = options.generatedAt ?? `${SHEET_FRIDAY}T19:45`;
  const pendingCovers = options.noRequest ? 0 : 8;
  const confirmed = windows.reduce((sum, value) => sum + value, 0);
  const labels = ['19:00', '19:30', '20:00', '20:30', '21:00', '21:30', '22:00', '22:30'];
  const arrivals = windows
    .map((covers, index) =>
      makeWindow(`${SHEET_FRIDAY}T${labels[index]}`, covers, {
        arrivals: covers > 0 ? Math.max(1, Math.ceil(covers / 2)) : 0,
        ...(index === 2 && pendingCovers > 0 ? { pendingArrivals: 1, pendingCovers } : {}),
      }),
    )
    .filter((window) => window.covers > 0 || window.pendingCovers > 0);
  // Cohérent avec le détail : la prochaine arrivée n'est jamais déjà passée.
  const coming = options.empty
    ? []
    : (options.rows ?? referenceSheetReservations()).filter(
        (row) =>
          row.state !== 'PENDING' && Date.parse(row.reservedAt) >= Date.parse(iso(generatedLocal)),
      );
  const next = coming[0];
  const peakCovers = windows.length > 0 ? Math.max(...windows) : 0;
  const dinner = makeService({
    id: `svc:${SHEET_FRIDAY}:1`,
    index: 1,
    operatingDate: SHEET_FRIDAY,
    startLocal: `${SHEET_FRIDAY}T19:00`,
    endLocal: `${SHEET_FRIDAY}T23:00`,
    status: options.status ?? 'IN_PROGRESS',
    lastBookingTime: '22:30',
    indicators: makeIndicators({
      confirmedForService: confirmed,
      awaitingHumanValidation: pendingCovers,
      // Les groupes déjà passés sont installés (ou partis si le service est terminé).
      [options.status === 'PAST' ? 'honored' : 'seated']:
        confirmed - coming.reduce((sum, row) => sum + row.partySize, 0),
    }),
    arrivals: makeArrivals(arrivals, {
      peak:
        peakCovers > 0
          ? {
              covers: peakCovers,
              windows: arrivals
                .filter((window) => window.covers === peakCovers)
                .map((window) => ({
                  start: window.start,
                  end: window.end,
                  startLocal: window.startLocal,
                  endLocal: window.endLocal,
                  arrivals: window.arrivals,
                  covers: window.covers,
                })),
              tied: false,
            }
          : null,
      nextArrival: next
        ? {
            at: next.reservedAt,
            localDateTime: nextLocal(next.reservedAt),
            arrivals: 1,
            covers: next.partySize,
          }
        : null,
      remaining: {
        arrivals: coming.length,
        covers: coming.reduce((sum, row) => sum + row.partySize, 0),
        pendingArrivals: pendingCovers > 0 ? 1 : 0,
        pendingCovers,
      },
    }),
  });
  return baseContext({
    generatedAt: iso(generatedLocal),
    civilDate: SHEET_FRIDAY,
    civilTime: generatedLocal.slice(11),
    operatingDate: SHEET_FRIDAY,
    consultedDate: SHEET_FRIDAY,
    operationalContext: options.status === 'PAST' ? 'AFTER_LAST_SERVICE' : 'SERVICE_IN_PROGRESS',
    services: [dinner],
    currentService: options.status === 'PAST' ? null : dinner,
    nextService: null,
    previousService: options.status === 'PAST' ? dinner : null,
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: dinner.id },
    service: dinner,
  });
}

function row(
  id: string,
  timeLocal: string,
  partySize: number,
  options: {
    state?: string;
    name?: string;
    delayMinutes?: number;
  } = {},
): Reservation {
  const state = options.state ?? 'CONFIRMED';
  return {
    id,
    restaurantId: 'rest-1',
    reservedAt: iso(`${SHEET_FRIDAY}T${timeLocal}`),
    partySize,
    customerName: options.name ?? `Client ${id}`,
    customerPhone: null,
    status: state as Reservation['status'],
    state: state as Reservation['state'],
    estimatedRevenue: null,
    tableId: null,
    reportedDelay: options.delayMinutes
      ? {
          minutes: options.delayMinutes,
          reportedAt: iso(`${SHEET_FRIDAY}T19:40`),
          expectedAt: iso(`${SHEET_FRIDAY}T${timeLocal}`),
        }
      : null,
  } as Reservation;
}

export function referenceSheetReservations(): Reservation[] {
  return [
    row('g-1900a', '19:00', 2, { state: 'SEATED', name: 'Alice Martin' }),
    row('g-1900b', '19:05', 2, { state: 'SEATED', name: 'Hugo Lambert' }),
    row('g-1930a', '19:30', 2, { state: 'SEATED', name: 'Inès Moreau' }),
    row('g-1930b', '19:35', 2, { state: 'SEATED', name: 'Paul Girard' }),
    row('g-1930c', '19:45', 2, { name: 'Nora Lefèvre' }),
    row('g-2000a', '20:00', 2, { name: 'Camille Durand' }),
    row('g-2000b', '20:05', 2, { name: 'Louis Perrin' }),
    row('g-2030a', '20:30', 2, { name: 'Emma Colin' }),
    row('g-2100a', '21:00', 2, { name: 'Jules Marchand' }),
    row('g-2100b', '21:05', 2, { name: 'Léna Roche' }),
    row('g-2100c', '21:10', 2, { name: 'Victor Blanc' }),
    row('g-2100d', '21:15', 2, { name: 'Chloé Renaud' }),
    row('g-2130a', '21:30', 2, { name: 'Adam Faure' }),
    row('g-2130b', '21:35', 2, { name: 'Zoé Gauthier' }),
    row('g-2130c', '21:45', 2, { name: 'Marc Vidal' }),
    row('g-2200a', '22:00', 2, { name: 'Jeanne Morel' }),
    row('g-2230a', '22:30', 2, { name: 'Théo Brunet' }),
    row('res-1', '20:00', 8, { state: 'PENDING', name: 'Sarah Benali' }),
  ];
}

/** Service chargé : 126 couverts en groupes de 2 à 6, demande de huit à 20 h. */
export const BUSY_WINDOWS = [14, 22, 18, 24, 20, 16, 8, 4];

export function busySheetReservations(): Reservation[] {
  const sizes = [2, 4, 2, 6, 2, 4];
  const rows = BUSY_WINDOWS.flatMap((covers, window) => {
    const groups: Reservation[] = [];
    for (let left = covers, index = 0; left > 0; index += 1) {
      const size = Math.min(left, sizes[index % sizes.length] ?? 2);
      const minutes = 19 * 60 + window * 30 + ((index * 5) % 30);
      const time = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
      groups.push(
        row(`b-${window}-${index}`, time, size, {
          state: minutes < 19 * 60 + 45 ? 'SEATED' : 'CONFIRMED',
          name: `Client ${window}${index}`,
        }),
      );
      left -= size;
    }
    return groups;
  });
  return [...rows, row('res-1', '20:00', 8, { state: 'PENDING', name: 'Sarah Benali' })];
}

export function referenceDecision(overrides: Partial<Decision> = {}): Decision {
  return reservationDecision({
    serviceAt: iso(`${SHEET_FRIDAY}T20:00`),
    ...overrides,
  });
}

export function referenceRequest(context: ServiceContextResponse): ServiceSheetRequest {
  const request = findServiceSheetRequest(referenceDecision(), context);
  if (!request) throw new Error('reference request expected');
  return request;
}
