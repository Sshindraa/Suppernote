import { isValidE164Phone, normalizePhone } from '@suppernote/shared';
import { db } from '../../../shared/db/client';
import { logger } from '../../../shared/logger/pino';
import { utcToZonedParts, zonedTimeToUtc } from '../../../shared/timezone/restaurant-time';
import { AuditLogService } from '../../agentic-reservations/core/audit-log.service';
import type { CallSession } from './types';

export type DelayCandidate = {
  id: string;
  startsAt: Date;
  customerName: string | null;
  customerPhone: string | null;
};

export type DelayMatch =
  | { reservationId: string; strategy: 'caller_phone' | 'name_and_time'; startsAt: Date }
  | { reservationId: null; reason: 'missing_identity' | 'ambiguous' | 'not_found' };

export type DelayReportOutcome = { recorded: boolean; fact: string };

/** Les réservations d'il y a plus de 2 h ne sont plus « en retard » mais manquées. */
const LOOKBACK_MS = 2 * 60 * 60_000;

function phoneKey(raw: string | null): string | null {
  if (!raw) return null;
  const normalized = normalizePhone(raw);
  return isValidE164Phone(normalized) ? normalized : null;
}

function nameKey(raw: string | null): string {
  return (raw ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Numéro appelant unique, sinon nom ET heure donnés par l'appelant. Le nom seul ne suffit
 * jamais : il permettrait à un inconnu de viser la réservation d'un autre.
 */
export function matchDelayReservation(
  candidates: readonly DelayCandidate[],
  input: { callerPhone: string; customerName: string; time: string; timeZone: string },
): DelayMatch {
  const caller = phoneKey(input.callerPhone);
  const byPhone = caller ? candidates.filter((c) => phoneKey(c.customerPhone) === caller) : [];
  const name = nameKey(input.customerName);
  const time = input.time.trim();
  // Un nom ou une heure donnés qui contredisent la réservation du numéro : c'est celle d'un autre.
  const contradicts = (c: DelayCandidate) =>
    (time !== '' && utcToZonedParts(c.startsAt, input.timeZone).time !== time) ||
    (name !== '' &&
      !nameKey(c.customerName).includes(name) &&
      !name.includes(nameKey(c.customerName)));
  if (byPhone.length === 1 && !contradicts(byPhone[0])) {
    return {
      reservationId: byPhone[0].id,
      strategy: 'caller_phone',
      startsAt: byPhone[0].startsAt,
    };
  }

  if (!name || !time) {
    return { reservationId: null, reason: byPhone.length > 1 ? 'ambiguous' : 'missing_identity' };
  }
  const byName = candidates.filter(
    (c) =>
      c.customerName &&
      nameKey(c.customerName) === name &&
      utcToZonedParts(c.startsAt, input.timeZone).time === time,
  );
  if (byName.length === 1) {
    return { reservationId: byName[0].id, strategy: 'name_and_time', startsAt: byName[0].startsAt };
  }
  return { reservationId: null, reason: byName.length > 1 ? 'ambiguous' : 'not_found' };
}

function fallbackOffer(session: CallSession): string {
  return session.managerPhone?.trim()
    ? 'propose de laisser un message au gérant ou de le joindre'
    : 'propose de laisser un message au gérant';
}

function unidentifiedFact(session: CallSession, reason: string): string {
  const failures = (session.delayReportFailures ?? 0) + 1;
  session.delayReportFailures = failures;
  if (failures >= 2) {
    return `RETARD NON ENREGISTRÉ : réservation toujours non identifiée. Ne redemande rien ; ${fallbackOffer(session)}.`;
  }
  const why =
    reason === 'not_found'
      ? 'aucune réservation du jour ne correspond'
      : reason === 'ambiguous'
        ? 'plusieurs réservations du jour correspondent'
        : 'réservation du jour non identifiée';
  return `RETARD NON ENREGISTRÉ : ${why}. Demande le nom et l'heure de la réservation.`;
}

/**
 * Exécute l'action `report_delay` : retrouve la réservation du jour, écrit
 * `reservation_delay_reported` (lu par le planning, le carnet et le Service Copilot) et rend le
 * fait que le second passage formule. La réservation n'est jamais modifiée.
 */
export async function recordReportedDelay(
  session: CallSession,
  input: { delayMinutes: number; customerName: string; time: string },
  deps: { prisma?: typeof db; now?: () => Date } = {},
): Promise<DelayReportOutcome> {
  if (session.demo) {
    return {
      recorded: false,
      fact: "APPEL DE DÉMONSTRATION : aucun retard n'est enregistré. Dis que le retard serait transmis à l'équipe.",
    };
  }
  const prisma = deps.prisma ?? db;
  const now = deps.now?.() ?? new Date();
  const timeZone = session.timezone;

  try {
    const today = utcToZonedParts(now, timeZone).date;
    const dayEnd = new Date(zonedTimeToUtc(today, '23:59', timeZone).getTime() + 59_999);
    const candidates = await prisma.reservation.findMany({
      where: {
        restaurantId: session.restaurantId,
        state: { in: ['PENDING', 'CONFIRMED'] },
        startsAt: { gte: new Date(now.getTime() - LOOKBACK_MS), lte: dayEnd },
      },
      select: { id: true, startsAt: true, customerName: true, customerPhone: true },
      orderBy: { startsAt: 'asc' },
      take: 200,
    });
    const match = matchDelayReservation(
      candidates.flatMap((c) => (c.startsAt ? [{ ...c, startsAt: c.startsAt }] : [])),
      {
        callerPhone: session.from,
        customerName: input.customerName,
        time: input.time,
        timeZone,
      },
    );
    if (match.reservationId === null) {
      return { recorded: false, fact: unidentifiedFact(session, match.reason) };
    }

    await new AuditLogService(prisma).record({
      event: 'reservation_delay_reported',
      reservationId: match.reservationId,
      actor: 'voice:caller',
      actorHash: AuditLogService.hashActor(`voice:${session.callLegId}`),
      correlationId: session.callLegId,
      metadata: { delayMinutes: input.delayMinutes, source: 'voice' },
    });
    logger.info(
      {
        callId: session.callControlId,
        reservationId: match.reservationId,
        strategy: match.strategy,
      },
      '[voice] retard annoncé enregistré',
    );
    session.delayReportFailures = 0;
    const settled =
      "La réservation n'est pas modifiée ; l'équipe voit le retard sur la réservation. Ne promets pas de garder la table.";
    return {
      recorded: true,
      fact:
        match.strategy === 'caller_phone'
          ? `RETARD ENREGISTRÉ : ${input.delayMinutes} min sur la réservation de ${utcToZonedParts(match.startsAt, timeZone).time}, retrouvée par le numéro de l'appelant. ${settled}`
          : `RETARD ENREGISTRÉ : ${input.delayMinutes} min, réservation retrouvée par le nom et l'heure donnés par l'appelant. ${settled} N'annonce aucune donnée de la réservation que l'appelant n'a pas dite.`,
    };
  } catch (err: unknown) {
    logger.error({ err, callId: session.callControlId }, '[voice] retard annoncé non enregistré');
    return {
      recorded: false,
      fact: `RETARD NON ENREGISTRÉ : erreur technique, le retard n'a pas été transmis à l'équipe. Dis-le simplement et ${fallbackOffer(session)}.`,
    };
  }
}
