/**
 * Clôture du service : ce qui est certain, et les seules situations à demander.
 *
 * Rien n'est déduit. « Venu » n'est pas une transition d'état (CONFIRMED → HONORED n'existe pas) :
 * c'est une ligne au journal d'audit, la dernière réponse valant, donc réversible. « Pas venu » passe
 * par l'écriture habituelle des absences, qui est définitive.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '../../shared/db/client';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
  startOfRestaurantDay,
} from '../../shared/timezone/restaurant-day';
import { ReservationService } from '../reservations/reservation.service';
import {
  resolveOperatingDay,
  resolveScheduleForInstant,
  type ResolvedService,
} from '../service-context/service-resolution';
import { isWalkInReservation } from '../service-context/service-indicators';

export const ATTENDANCE_EVENT = 'attendance_attested';
export const CLOSE_ANSWERS = [
  'came',
  'counted_walk_in',
  'unknown',
  'ongoing',
  'no_show',
  'clear',
] as const;
export type CloseAnswer = (typeof CLOSE_ANSWERS)[number];
/** Réponses conservées au journal (« no_show » change l'état, « clear » efface). */
export type StoredAnswer = 'came' | 'counted_walk_in' | 'unknown' | 'ongoing';

/** « Toujours à table » : la question revient après ce délai. */
const ONGOING_MS = 60 * 60_000;
/** Attendu depuis moins que cela : un retard, pas encore une question. */
const LATE_GRACE_MS = 30 * 60_000;
const DEFAULT_MEAL_MS = 2 * 60 * 60_000;

export type CloseRow = {
  id: string;
  state: string;
  source: string | null;
  partySize: number;
  customerName: string | null;
  startsAt: Date;
  endsAt: Date | null;
  tableName: string | null;
};
export type Attestation = { reservationId: string; answer: string; startsAt: string; at: Date };

export type CloseItem = {
  id: string;
  /** `arrival` : venu ou non ? `table` : encore à table ? `pending` : demande jamais traitée. */
  kind: 'arrival' | 'table' | 'pending';
  customerName: string | null;
  partySize: number;
  startsAt: string;
  tableName: string | null;
  answer: StoredAnswer | null;
};

export type ServiceClose = {
  operatingDate: string;
  welcomedCovers: number;
  walkInCovers: number;
  noShows: number;
  /** Situations sans réponse. */
  toVerify: CloseItem[];
  /** Déjà répondues, donc corrigeables. */
  answered: CloseItem[];
  /** Attendus ou à table dans un service pas encore fini : rien à demander. */
  stillOpen: number;
};

function currentAnswer(row: CloseRow, log: readonly Attestation[], now: Date): StoredAnswer | null {
  const last = log.filter((entry) => entry.reservationId === row.id).at(-1);
  // Une réservation déplacée depuis la réponse redevient une question.
  if (!last || last.startsAt !== row.startsAt.toISOString()) return null;
  if (last.answer === 'ongoing') {
    return row.state === 'SEATED' && now.getTime() - last.at.getTime() < ONGOING_MS
      ? 'ongoing'
      : null;
  }
  if (row.state !== 'CONFIRMED') return null;
  return last.answer === 'came' || last.answer === 'counted_walk_in' || last.answer === 'unknown'
    ? last.answer
    : null;
}

/** Pur : `log` est trié du plus ancien au plus récent. */
export function summarizeClose(input: {
  operatingDate: string;
  rows: readonly CloseRow[];
  services: readonly Pick<ResolvedService, 'start' | 'end'>[];
  log: readonly Attestation[];
  now: Date;
}): ServiceClose {
  const { rows, services, log, now } = input;
  const result: ServiceClose = {
    operatingDate: input.operatingDate,
    welcomedCovers: 0,
    walkInCovers: 0,
    noShows: 0,
    toVerify: [],
    answered: [],
    stillOpen: 0,
  };

  for (const row of rows) {
    const answer = currentAnswer(row, log, now);
    if (row.state === 'SEATED' || row.state === 'HONORED' || answer === 'came') {
      result.welcomedCovers += row.partySize;
      if (isWalkInReservation(row)) result.walkInCovers += row.partySize;
    }
    if (row.state === 'NO_SHOW') result.noShows += 1;

    const service = services.find((s) => s.start <= row.startsAt && row.startsAt < s.end);
    const serviceOver = service ? service.end <= now : false;
    const slotOver =
      (row.endsAt?.getTime() ?? row.startsAt.getTime() + DEFAULT_MEAL_MS) <= now.getTime();

    let kind: CloseItem['kind'] | null = null;
    if (row.state === 'SEATED') {
      // Pendant le service, une table qui dure n'est pas un oubli.
      if (serviceOver || (!service && slotOver)) kind = 'table';
      else result.stillOpen += 1;
    } else if (row.state === 'CONFIRMED') {
      const late = now.getTime() - row.startsAt.getTime() >= LATE_GRACE_MS;
      if (late && (serviceOver || slotOver)) kind = 'arrival';
      else result.stillOpen += 1;
    } else if (row.state === 'PENDING') {
      if (row.startsAt <= now) kind = 'pending';
    }
    if (!kind) continue;
    (answer ? result.answered : result.toVerify).push({
      id: row.id,
      kind,
      customerName: row.customerName,
      partySize: row.partySize,
      startsAt: row.startsAt.toISOString(),
      tableName: row.tableName,
      answer,
    });
  }
  return result;
}

export class ServiceCloseConflictError extends Error {
  constructor() {
    super('Cette réservation a changé entre-temps. Rien n’a été modifié.');
    this.name = 'ServiceCloseConflictError';
  }
}

export class ServiceCloseService {
  constructor(private readonly prisma: PrismaClient = db) {}

  /** Journée d'exploitation à clôturer : celle en cours, ou la précédente tant que rien n'a ouvert. */
  async get(restaurantId: string, now = new Date()): Promise<ServiceClose> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { timezone: true, openingHours: true, closures: true },
    });
    const config = {
      timeZone: normalizeRestaurantTimeZone(restaurant.timezone),
      openingHours: restaurant.openingHours,
      closures: restaurant.closures,
      now,
    };
    const day = (date: string) => resolveOperatingDay({ ...config, date });
    const schedule = resolveScheduleForInstant(config);
    let date = schedule.operatingDate;
    const first = day(date).services[0];
    const hoursKnown = schedule.hoursStatus === 'CONFIGURED' || schedule.hoursStatus === 'PARTIAL';
    // shortcut: sans horaires, la journée change à 6 h ; à revoir si une maison sert jusqu'à l'aube.
    if (hoursKnown ? !first || now < first.start : Number(schedule.civilTime.slice(0, 2)) < 6) {
      date = addDaysToDateKey(date, -1);
    }

    const services = day(date).services;
    const lastEnd = (list: readonly ResolvedService[]) =>
      Math.max(0, ...list.map((s) => s.end.getTime()));
    const midnight = (key: string) => startOfRestaurantDay(key, config.timeZone).getTime();
    const window = {
      gte: new Date(Math.max(midnight(date), lastEnd(day(addDaysToDateKey(date, -1)).services))),
      lt: new Date(Math.max(midnight(addDaysToDateKey(date, 1)), lastEnd(services))),
    };

    const found = await this.prisma.reservation.findMany({
      where: {
        restaurantId,
        isTest: false,
        state: { in: ['PENDING', 'CONFIRMED', 'SEATED', 'HONORED', 'NO_SHOW'] },
        OR: [{ startsAt: window }, { startsAt: null, reservedAt: window }],
      },
      select: {
        id: true,
        state: true,
        source: true,
        partySize: true,
        customerName: true,
        startsAt: true,
        reservedAt: true,
        endsAt: true,
        table: { select: { name: true } },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
    const rows = found.map(({ table, reservedAt, startsAt, ...row }) => ({
      ...row,
      startsAt: startsAt ?? reservedAt,
      tableName: table?.name ?? null,
    }));
    return summarizeClose({
      operatingDate: date,
      rows,
      services,
      log: await this.attestations(
        this.prisma,
        rows.map((row) => row.id),
      ),
      now,
    });
  }

  private async attestations(
    client: Pick<Prisma.TransactionClient, 'reservationAuditLog'>,
    reservationIds: string[],
  ): Promise<Attestation[]> {
    // tenant-scoping: identifiants déjà lus ou verrouillés pour ce restaurant.
    const logs = await client.reservationAuditLog.findMany({
      where: { reservationId: { in: reservationIds }, event: ATTENDANCE_EVENT },
      orderBy: { createdAt: 'asc' },
      select: { reservationId: true, metadata: true, createdAt: true },
    });
    return logs.map(({ reservationId, metadata, createdAt }) => {
      const meta = (metadata ?? {}) as { answer?: string; startsAt?: string };
      return {
        reservationId: reservationId!,
        answer: meta.answer ?? '',
        startsAt: meta.startsAt ?? '',
        at: createdAt,
      };
    });
  }

  /**
   * `previous` est la réponse affichée sur l'appareil : si un collègue a répondu entre-temps,
   * rien n'est écrit.
   */
  async answer(input: {
    restaurantId: string;
    reservationId: string;
    answer: CloseAnswer;
    startsAt: Date;
    previous: StoredAnswer | null;
    actor: string;
    now?: Date;
  }): Promise<void> {
    const now = input.now ?? new Date();
    const state = input.answer === 'ongoing' ? 'SEATED' : 'CONFIRMED';
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "reservations" WHERE id = ${input.reservationId} AND restaurant_id = ${input.restaurantId} FOR UPDATE`,
      );
      const row = await tx.reservation.findFirst({
        where: { id: input.reservationId, restaurantId: input.restaurantId, isTest: false },
        select: { state: true, startsAt: true, reservedAt: true },
      });
      const startsAt = row ? (row.startsAt ?? row.reservedAt) : null;
      if (
        !row ||
        !startsAt ||
        startsAt.getTime() !== input.startsAt.getTime() ||
        startsAt > now ||
        (input.answer !== 'clear' && row.state !== state)
      ) {
        throw new ServiceCloseConflictError();
      }
      const known = currentAnswer(
        { id: input.reservationId, state: row.state, startsAt } as CloseRow,
        await this.attestations(tx, [input.reservationId]),
        now,
      );
      if (known !== input.previous && known !== input.answer) {
        throw new ServiceCloseConflictError();
      }
      if (input.answer === 'no_show' || known === input.answer) return;
      await tx.reservationAuditLog.create({
        data: {
          event: ATTENDANCE_EVENT,
          reservationId: input.reservationId,
          actor: input.actor,
          metadata: { answer: input.answer, startsAt: startsAt.toISOString() },
        },
      });
    });
    // shortcut: l'absence s'écrit après la vérification, hors de son verrou ; la précondition
    // d'état et d'heure reste vérifiée par l'écriture elle-même.
    if (input.answer === 'no_show') {
      await ReservationService.update(
        input.reservationId,
        input.restaurantId,
        { status: 'NO_SHOW' },
        undefined,
        { state: 'CONFIRMED', startsAt: input.startsAt },
      );
    }
  }
}
