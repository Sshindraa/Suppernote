/**
 * Clôture du service : ce qui est certain, et les seules situations à demander.
 *
 * Rien n'est déduit. « Venu » n'est pas une transition d'état (CONFIRMED → HONORED n'existe pas) :
 * c'est une ligne au journal d'audit, la dernière réponse valant, donc réversible. « Pas venu » passe
 * par l'écriture habituelle des absences, qui est définitive.
 */
import { ATTENDANCE_EVENT } from '../../shared/reservations/attendance';
import { Prisma, type PrismaClient, type ReservationState } from '@prisma/client';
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
import { rebuildCustomerMetricSnapshot } from '../customers/customer-crm.service';
import { logger } from '../../shared/logger/pino';

export const CLOSE_ANSWERS = [
  'came',
  'counted_walk_in',
  'unknown',
  'ongoing',
  'no_show',
  'left',
  'clear',
] as const;
export type CloseAnswer = (typeof CLOSE_ANSWERS)[number];
/** Réponses conservées au journal (« no_show » et « left » changent l'état, « clear » efface). */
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
  /** Couverts attendus, créneau passé, que rien ni personne n'atteste. */
  unknownCovers: number;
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
    unknownCovers: 0,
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
      if (late && (serviceOver || slotOver)) {
        kind = 'arrival';
        if (answer !== 'came' && answer !== 'counted_walk_in')
          result.unknownCovers += row.partySize;
      } else result.stillOpen += 1;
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

  /** Au mieux : une fiche non recalculée le sera au prochain évènement du client. */
  private async refreshMetrics(restaurantId: string, reservationId: string): Promise<void> {
    try {
      const row = await this.prisma.reservation.findFirst({
        where: { id: reservationId, restaurantId },
        select: { customerId: true },
      });
      if (row?.customerId) {
        await rebuildCustomerMetricSnapshot({ restaurantId, customerId: row.customerId });
      }
    } catch (error) {
      logger.warn(
        { err: error instanceof Error ? error.message : String(error), reservationId },
        '[service-close] customer metrics unavailable',
      );
    }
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
   * `previous`, `startsAt` et `partySize` sont ceux affichés sur l'appareil : si un collègue a
   * répondu ou modifié la réservation entre-temps, rien n'est écrit. Un renvoi de la même réponse
   * (réponse réseau perdue) réussit sans rien réécrire.
   */
  async answer(input: {
    restaurantId: string;
    reservationId: string;
    answer: CloseAnswer;
    startsAt: Date;
    partySize: number;
    previous: StoredAnswer | null;
    actor: string;
    /** Responsable : peut déclarer absent un client dont la venue a été attestée. */
    contradictsPresence?: boolean;
    now?: Date;
  }): Promise<void> {
    const now = input.now ?? new Date();
    const expected: ReservationState =
      input.answer === 'ongoing' || input.answer === 'left' ? 'SEATED' : 'CONFIRMED';
    const written =
      input.answer === 'no_show' ? 'NO_SHOW' : input.answer === 'left' ? 'HONORED' : null;

    /** Sous verrou : lève si l'écran répondait à autre chose ; `done` si c'est déjà écrit. */
    const check = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "reservations" WHERE id = ${input.reservationId} AND restaurant_id = ${input.restaurantId} FOR UPDATE`,
      );
      const row = await tx.reservation.findFirst({
        where: { id: input.reservationId, restaurantId: input.restaurantId, isTest: false },
        select: { state: true, startsAt: true, reservedAt: true, partySize: true },
      });
      const startsAt = row ? (row.startsAt ?? row.reservedAt) : null;
      if (
        !row ||
        !startsAt ||
        startsAt.getTime() !== input.startsAt.getTime() ||
        row.partySize !== input.partySize ||
        startsAt > now
      ) {
        throw new ServiceCloseConflictError();
      }
      if (row.state === written) return { done: true, startsAt };
      // Effacer vaut aussi pour « Toujours à table ».
      if (input.answer !== 'clear' && row.state !== expected) throw new ServiceCloseConflictError();
      const known = currentAnswer(
        { id: input.reservationId, state: row.state, startsAt } as CloseRow,
        await this.attestations(tx, [input.reservationId]),
        now,
      );
      if (known === input.answer || (input.answer === 'clear' && !known)) {
        return { done: true, startsAt };
      }
      if (known !== input.previous) throw new ServiceCloseConflictError();
      return { done: false, startsAt };
    };

    const { done } = await this.prisma.$transaction(async (tx) => {
      const found = await check(tx);
      if (found.done || written) return found;
      await tx.reservationAuditLog.create({
        data: {
          event: ATTENDANCE_EVENT,
          reservationId: input.reservationId,
          actor: input.actor,
          metadata: { answer: input.answer, startsAt: found.startsAt.toISOString() },
        },
      });
      // Le compte de visites en cache ne suit que les réservations : la réponse le périme aussi.
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "customer_visit_cache_revisions" ("customer_id")
        SELECT "customer_id" FROM "reservations"
        WHERE id = ${input.reservationId} AND "customer_id" IS NOT NULL
        ON CONFLICT ("customer_id") DO UPDATE SET "version" = EXCLUDED."version"
      `);
      return found;
    });
    if (!done && !written) await this.refreshMetrics(input.restaurantId, input.reservationId);
    if (done || !written) return;
    // Le contrôle rejoue sous le verrou de l'écriture : aucune réponse ne se glisse entre les deux.
    await ReservationService.update(
      input.reservationId,
      input.restaurantId,
      written === 'NO_SHOW' ? { status: 'NO_SHOW' } : { state: 'HONORED' },
      input.actor,
      { state: expected, startsAt: input.startsAt },
      {
        guard: async (tx) => {
          await check(tx);
        },
        // Un « Venu » arrivé entre-temps est déjà refusé par `check` (`previous` sous verrou).
        contradictsPresence: input.contradictsPresence,
        // Clôture tardive : pas de série de remerciements. « Libérer la table » ne change pas.
        feedbackEmail: false,
      },
    );
  }
}
