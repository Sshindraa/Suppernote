import { differenceInMinutes, isAfter, isSameDay, isWithinInterval, parseISO } from 'date-fns';
import { zonedDayKey } from '@/lib/zoned-time';
import type { FloorPlanTable, PlanningReservation } from '@/types/api';

/** Même jour civil au restaurant ; sans fuseau (appelants sans écran horaire), jour de l'appareil. */
const sameDay = (a: Date, b: Date, timeZone?: string) =>
  timeZone ? zonedDayKey(a, timeZone) === zonedDayKey(b, timeZone) : isSameDay(a, b);

export type TableStatus = 'free' | 'reserved' | 'upcoming' | 'late' | 'occupied' | 'inactive';

export function getTableStatus(
  table: FloorPlanTable,
  reservations: PlanningReservation[],
  now: Date,
  timeZone?: string,
): { status: TableStatus; reservation: PlanningReservation | null } {
  if (!table.isActive) {
    return { status: 'inactive', reservation: null };
  }

  const tableRes = reservations.filter(
    (r) => r.tableId === table.id && !['CANCELLED', 'NO_SHOW'].includes(r.state),
  );

  // Une table assise reste occupée après la fin de son créneau : seul le serveur la libère.
  // Installée avant l'heure, elle l'est aussi (le même jour).
  const current = tableRes.find((r) => {
    if (r.state !== 'SEATED') return false;
    const start = parseISO(r.startsAt);
    return !isAfter(start, now) || sameDay(start, now, timeZone);
  });

  if (current) {
    return { status: 'occupied', reservation: current };
  }

  const late = tableRes.find((r) => {
    const start = parseISO(r.startsAt);
    const end = parseISO(r.endsAt);
    return !isAfter(start, now) && isAfter(end, now) && ['PENDING', 'CONFIRMED'].includes(r.state);
  });

  if (late) {
    return { status: 'late', reservation: late };
  }

  const upcoming = tableRes.find((r) => {
    const start = parseISO(r.startsAt);
    const diff = differenceInMinutes(start, now);
    return (
      isAfter(start, now) &&
      diff <= 30 &&
      (sameDay(start, now, timeZone) || diff <= 30) &&
      ['PENDING', 'CONFIRMED'].includes(r.state)
    );
  });

  if (upcoming) {
    return { status: 'upcoming', reservation: upcoming };
  }

  const reserved = tableRes.find((r) => {
    const start = parseISO(r.startsAt);
    return (
      isAfter(start, now) &&
      sameDay(start, now, timeZone) &&
      ['PENDING', 'CONFIRMED'].includes(r.state)
    );
  });

  if (reserved) {
    return { status: 'reserved', reservation: reserved };
  }

  return { status: 'free', reservation: null };
}

/**
 * Prochaine réservation pas encore assise sur la table ; null si rien d'autre aujourd'hui.
 * Une réservation commencée depuis moins d'une heure compte encore : ses clients attendent peut-être.
 */
export function getNextArrival(
  table: FloorPlanTable,
  reservations: PlanningReservation[],
  now: Date,
  timeZone?: string,
): PlanningReservation | null {
  const [next] = reservations
    .filter(
      (r) =>
        r.tableId === table.id &&
        ['PENDING', 'CONFIRMED'].includes(r.state) &&
        isAfter(parseISO(r.startsAt), new Date(now.getTime() - 60 * 60_000)) &&
        sameDay(parseISO(r.startsAt), now, timeZone),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return next ?? null;
}

/** Début de cette prochaine réservation. */
export function getFreeUntil(
  table: FloorPlanTable,
  reservations: PlanningReservation[],
  now: Date,
  timeZone?: string,
): Date | null {
  const next = getNextArrival(table, reservations, now, timeZone);
  return next ? parseISO(next.startsAt) : null;
}

/** La table peut recevoir ce groupe sans réservation pour un repas entier. */
export function fitsWalkIn(
  status: { status: TableStatus; freeUntil: Date | null; now: Date; mealMinutes: number },
  { capacity, minCapacity = 1 }: { capacity: number; minCapacity?: number },
  partySize: number,
): boolean {
  return (
    (status.status === 'free' || status.status === 'reserved') &&
    capacity >= partySize &&
    minCapacity <= partySize &&
    (!status.freeUntil || differenceInMinutes(status.freeUntil, status.now) >= status.mealMinutes)
  );
}

/** Durée d'un repas : la durée médiane des créneaux réservés du jour, 90 min à défaut. */
export function getMealMinutes(reservations: PlanningReservation[]): number {
  const durations = reservations
    .map((r) => differenceInMinutes(parseISO(r.endsAt), parseISO(r.startsAt)))
    .filter((minutes) => minutes > 0)
    .sort((a, b) => a - b);
  return durations.length ? durations[Math.floor(durations.length / 2)] : 90;
}
