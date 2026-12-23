import { randomUUID } from 'node:crypto';
import type { PrismaClient, Reservation, WaitingListEntry } from '@prisma/client';
import { TableAllocationService } from './table-allocation.service';
import { resolveServiceDurationMinutes } from './floor-plan.types';
import {
  ServiceTurnPredictionService,
  type TurnPrediction,
} from './service-turn-prediction.service';

export interface ServiceCopilotRecommendation {
  id: string;
  occurrenceKey: string;
  ruleVersion: string;
  kind:
    | 'reported-delay'
    | 'late-reservation'
    | 'table-soon-free'
    | 'waiting-list-compatible'
    | 'server-rebalance';
  priority: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  reason: string;
  action: {
    type: 'link' | 'call' | 'api';
    label: string;
    href?: string;
    method?: 'PATCH' | 'POST' | 'DELETE';
    path?: string;
    body?: Record<string, unknown>;
  };
  entityId?: string;
  expiresAt: string;
  metrics?: {
    minutesLate?: number;
    estimatedFreeAt?: string;
    covers?: number;
    tableName?: string;
    customerName?: string;
    estimatedDurationMinutes?: number;
    predictionConfidence?: 'high' | 'medium' | 'low';
    predictionSource?: 'historical-table' | 'historical-restaurant' | 'scheduled';
    predictionSampleSize?: number;
    fromServer?: string;
    toServer?: string;
    activeTables?: number;
    /** Heure initiale de la réservation (début prévu avant tout retard annoncé). */
    initialStartsAt?: string;
    /** Heure d'arrivée attendue après un retard annoncé (max(début, signalement) + minutes annoncées). */
    expectedArrivalAt?: string;
    /** Identifiant du signalement de retard à l'origine de la recommandation. */
    delayReportId?: string;
    /** Minutes de retard annoncées par le client (reported-delay uniquement). */
    reportedDelayMinutes?: number;
  };
}

type Priority = ServiceCopilotRecommendation['priority'];

export const SERVICE_COPILOT_RULE_VERSION = 'v1';

const PRIORITY_RANK: Record<Priority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const LATE_THRESHOLD_MINUTES = 15;
const LATE_CRITICAL_MINUTES = 30;
const LATE_WINDOW_AFTER_STARTS_MINUTES = 60;
const SOON_FREE_WINDOW_MINUTES = 15;
const WAITING_LIST_WINDOW_MINUTES = 30;
const WAITING_LIST_URGENCY_MINUTES = 10;

type ReservationWithTable = Pick<
  Reservation,
  'id' | 'restaurantId' | 'customerName' | 'partySize' | 'state' | 'startsAt' | 'endsAt' | 'tableId'
> & { table: { name: string } | null };

type WaitingListEntryMinimal = Pick<
  WaitingListEntry,
  | 'id'
  | 'restaurantId'
  | 'partySize'
  | 'customerFirstName'
  | 'customerLastName'
  | 'customerPhone'
  | 'slotStart'
  | 'slotEnd'
  | 'preferredSectionId'
  | 'status'
  | 'position'
>;

function minutesBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / 60_000);
}

function formatTime(date: Date, timeZone: string): string {
  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  });
}

function formatLocalDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(date);
}

/**
 * Service Copilot — moteur de recommandations déterministes, explicables et
 * actionnables pour l'équipe de salle.
 *
 * Règles métier implémentées :
 * 1. Client en retard (> 15 min) sur une réservation CONFIRMED.
 * 2. Table bientôt libre (dans les 15 min) parmi les réservations SEATED.
 * 3. Entrée de file d'attente compatible avec une table disponible dans les 30 min.
 *
 * Aucune mutation de la DB n'est effectuée ici : ce sont des suggestions.
 */
export class ServiceCopilotService {
  private get tableAllocation(): TableAllocationService {
    return new TableAllocationService(this.prisma);
  }

  constructor(private readonly prisma: PrismaClient) {}

  async getRecommendations(
    restaurantId: string,
    now = new Date(),
  ): Promise<ServiceCopilotRecommendation[]> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        timezone: true,
        exposureSettings: { select: { capacitySpecials: true } },
      },
    });

    const timeZone = restaurant?.timezone ?? 'Europe/Paris';
    const serviceDurationMinutes = resolveServiceDurationMinutes(
      restaurant?.exposureSettings?.capacitySpecials,
    );

    const lateThreshold = new Date(now.getTime() - LATE_THRESHOLD_MINUTES * 60_000);
    const lateWindowStart = new Date(now.getTime() - LATE_WINDOW_AFTER_STARTS_MINUTES * 60_000);
    const soonFreeMax = new Date(now.getTime() + SOON_FREE_WINDOW_MINUTES * 60_000);
    const waitingListMax = new Date(now.getTime() + WAITING_LIST_WINDOW_MINUTES * 60_000);
    const waitingListUrgent = new Date(now.getTime() + WAITING_LIST_URGENCY_MINUTES * 60_000);

    const [lateReservations, seatedReservations, waitingListEntries] = await Promise.all([
      this.fetchLateReservations(restaurantId, lateWindowStart, lateThreshold),
      this.fetchSeatedReservations(restaurantId, now),
      this.fetchWaitingListEntries(restaurantId, now, waitingListMax),
    ]);
    const reportedDelays = await this.fetchReportedDelays(restaurantId, now);
    const serverRebalance = await this.findServerRebalance(restaurantId, now);

    const seatedAtByReservation = await this.buildSeatedAtMap(seatedReservations.map((r) => r.id));
    const turnPredictions = await new ServiceTurnPredictionService(
      this.prisma,
    ).predictForReservations({
      restaurantId,
      scheduledDurationMinutes: serviceDurationMinutes,
      now,
      targets: seatedReservations.map((reservation) => ({
        reservationId: reservation.id,
        tableId: reservation.tableId,
        partySize: reservation.partySize,
      })),
    });

    const recommendations: ServiceCopilotRecommendation[] = [];
    const seen = new Set<string>();

    for (const delay of reportedDelays) {
      this.addUnique(recommendations, seen, this.buildReportedDelayRecommendation(delay, timeZone));
    }
    if (serverRebalance) this.addUnique(recommendations, seen, serverRebalance);

    // Un client qui a prévenu n'est « en retard » qu'au-delà de l'arrivée annoncée + le seuil habituel.
    const announcedArrivalLimit = new Map<string, number>();
    for (const delay of reportedDelays) {
      const startsAt = delay.reservation?.startsAt;
      if (!delay.reservationId || !startsAt) continue;
      const delayMinutes = (delay.metadata as { delayMinutes: number }).delayMinutes;
      const announcedAt = Math.max(startsAt.getTime(), delay.createdAt.getTime());
      const limit = announcedAt + (delayMinutes + LATE_THRESHOLD_MINUTES) * 60_000;
      const previous = announcedArrivalLimit.get(delay.reservationId) ?? 0;
      announcedArrivalLimit.set(delay.reservationId, Math.max(previous, limit));
    }

    for (const reservation of lateReservations) {
      const limit = announcedArrivalLimit.get(reservation.id);
      if (limit !== undefined && now.getTime() < limit) continue;
      const rec = this.buildLateReservationRecommendation(reservation, now, timeZone);
      if (rec) this.addUnique(recommendations, seen, rec);
    }

    for (const reservation of seatedReservations) {
      // TODO(id:seated-audit-log): idéalement on lit l'audit log ; en attendant,
      // on utilise startsAt comme approximation si seatedAt n'est pas connu.
      const seatedAt = seatedAtByReservation.get(reservation.id) ?? reservation.startsAt ?? now;
      const prediction = turnPredictions.get(reservation.id);
      const rec = this.buildTableSoonFreeRecommendation(
        reservation,
        seatedAt,
        prediction ?? {
          durationMinutes: serviceDurationMinutes,
          lowerBoundMinutes: serviceDurationMinutes,
          upperBoundMinutes: serviceDurationMinutes,
          confidence: 'low',
          source: 'scheduled',
          sampleSize: 0,
        },
        now,
        soonFreeMax,
        timeZone,
      );
      if (rec) this.addUnique(recommendations, seen, rec);
    }

    for (const entry of waitingListEntries) {
      const compatible = await this.isWaitingListEntryCompatible(entry, restaurantId);
      if (!compatible) continue;
      const rec = this.buildWaitingListRecommendation(entry, now, waitingListUrgent, timeZone);
      if (rec) this.addUnique(recommendations, seen, rec);
    }

    const currentRecommendations = recommendations.filter(
      (recommendation) => new Date(recommendation.expiresAt).getTime() > now.getTime(),
    );

    currentRecommendations.sort((a, b) => {
      const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (priorityDiff !== 0) return priorityDiff;
      return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
    });

    return currentRecommendations.slice(0, 3);
  }

  /**
   * Recommandations qui exigent réellement une intervention humaine immédiate :
   * retard annoncé et réservation en retard. Contrairement à `getRecommendations`,
   * ce sous-ensemble n'est pas plafonné à 3 et ne calcule ni les tables bientôt
   * libres, ni la file d'attente, ni le rééquilibrage (suggestions facultatives).
   * Les règles et l'expiration sont exactement celles de `getRecommendations`.
   */
  async getActionableRecommendations(
    restaurantId: string,
    now = new Date(),
  ): Promise<ServiceCopilotRecommendation[]> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true },
    });
    const timeZone = restaurant?.timezone ?? 'Europe/Paris';
    const lateThreshold = new Date(now.getTime() - LATE_THRESHOLD_MINUTES * 60_000);
    const lateWindowStart = new Date(now.getTime() - LATE_WINDOW_AFTER_STARTS_MINUTES * 60_000);

    const [lateReservations, reportedDelays] = await Promise.all([
      this.fetchLateReservations(restaurantId, lateWindowStart, lateThreshold),
      this.fetchReportedDelays(restaurantId, now),
    ]);

    const recommendations: ServiceCopilotRecommendation[] = [];
    const seen = new Set<string>();
    for (const delay of reportedDelays) {
      this.addUnique(recommendations, seen, this.buildReportedDelayRecommendation(delay, timeZone));
    }

    // Un client qui a prévenu n'est « en retard » qu'au-delà de l'arrivée annoncée + le seuil habituel.
    const announcedArrivalLimit = new Map<string, number>();
    for (const delay of reportedDelays) {
      const startsAt = delay.reservation?.startsAt;
      if (!delay.reservationId || !startsAt) continue;
      const delayMinutes = (delay.metadata as { delayMinutes: number }).delayMinutes;
      const announcedAt = Math.max(startsAt.getTime(), delay.createdAt.getTime());
      const limit = announcedAt + (delayMinutes + LATE_THRESHOLD_MINUTES) * 60_000;
      const previous = announcedArrivalLimit.get(delay.reservationId) ?? 0;
      announcedArrivalLimit.set(delay.reservationId, Math.max(previous, limit));
    }

    for (const reservation of lateReservations) {
      const limit = announcedArrivalLimit.get(reservation.id);
      if (limit !== undefined && now.getTime() < limit) continue;
      const rec = this.buildLateReservationRecommendation(reservation, now, timeZone);
      if (rec) this.addUnique(recommendations, seen, rec);
    }

    return recommendations
      .filter((recommendation) => new Date(recommendation.expiresAt).getTime() > now.getTime())
      .sort((a, b) => {
        const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (priorityDiff !== 0) return priorityDiff;
        return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
      });
  }

  private async fetchReportedDelays(restaurantId: string, now: Date) {
    const logs = await this.prisma.reservationAuditLog.findMany({
      where: {
        event: 'reservation_delay_reported',
        createdAt: { gte: new Date(now.getTime() - 4 * 60 * 60_000) },
        reservation: { restaurantId, state: 'CONFIRMED', isTest: false },
      },
      select: {
        id: true,
        reservationId: true,
        createdAt: true,
        metadata: true,
        reservation: { select: { customerName: true, startsAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const reported = logs.filter(
      (log) =>
        log.reservationId &&
        typeof (log.metadata as { delayMinutes?: unknown } | null | undefined)?.delayMinutes ===
          'number',
    );
    const reservationIds = reported.flatMap((log) =>
      log.reservationId ? [log.reservationId] : [],
    );
    if (reservationIds.length === 0) return reported;
    const recovered = await this.prisma.reservationAuditLog.findMany({
      where: {
        event: 'reservation_delay_recovered',
        reservationId: { in: reservationIds },
        reservation: { restaurantId, isTest: false },
      },
      orderBy: { createdAt: 'asc' },
      select: { reservationId: true, createdAt: true },
    });
    // Plusieurs récupérations possibles : seule la plus récente compte pour décider si un
    // signalement postérieur reste actif.
    const recoveredAt = new Map<string, number>();
    for (const log of recovered) {
      if (!log.reservationId) continue;
      const previous = recoveredAt.get(log.reservationId) ?? 0;
      const at = log.createdAt.getTime();
      if (at > previous) recoveredAt.set(log.reservationId, at);
    }
    return reported.filter((log) => {
      const recovery = log.reservationId ? recoveredAt.get(log.reservationId) : undefined;
      return recovery === undefined || recovery < log.createdAt.getTime();
    });
  }

  private buildReportedDelayRecommendation(
    delay: Awaited<ReturnType<ServiceCopilotService['fetchReportedDelays']>>[number],
    timeZone: string,
  ): ServiceCopilotRecommendation {
    const delayMinutes = (delay.metadata as { delayMinutes: number }).delayMinutes;
    const reservationId = delay.reservationId!;
    return {
      id: randomUUID(),
      occurrenceKey: `reported-delay:${delay.id}`,
      ruleVersion: SERVICE_COPILOT_RULE_VERSION,
      kind: 'reported-delay',
      priority: delayMinutes >= 30 ? 'critical' : 'high',
      title: `${delay.reservation?.customerName ?? 'Client'} annonce ${delayMinutes} min de retard`,
      reason:
        'Signalé par téléphone. Analysez l’impact avant de déplacer une table ou de proposer une attente.',
      action: {
        type: 'link',
        label: 'Analyser l’impact',
        href: `/dashboard/floor-plan?reservationId=${encodeURIComponent(reservationId)}&delayMinutes=${delayMinutes}&delayReportId=${encodeURIComponent(delay.id)}${delay.reservation?.startsAt ? `&serviceDate=${formatLocalDate(delay.reservation.startsAt, timeZone)}` : ''}`,
      },
      entityId: reservationId,
      expiresAt: new Date(delay.createdAt.getTime() + 4 * 60 * 60_000).toISOString(),
      metrics: {
        minutesLate: delayMinutes,
        customerName: delay.reservation?.customerName ?? undefined,
        ...(delay.reservation?.startsAt
          ? { initialStartsAt: delay.reservation.startsAt.toISOString() }
          : {}),
        expectedArrivalAt: new Date(
          Math.max(
            delay.createdAt.getTime(),
            delay.reservation?.startsAt?.getTime() ?? delay.createdAt.getTime(),
          ) +
            delayMinutes * 60_000,
        ).toISOString(),
        delayReportId: delay.id,
        reportedDelayMinutes: delayMinutes,
      },
    };
  }

  private async findServerRebalance(
    restaurantId: string,
    now: Date,
  ): Promise<ServiceCopilotRecommendation | null> {
    const table = (
      this.prisma as unknown as {
        table?: { findMany: (args: unknown) => Promise<unknown> };
      }
    ).table;
    if (!table) return null;
    const windowEnd = new Date(now.getTime() + 30 * 60_000);
    const tables = (await table.findMany({
      where: {
        isActive: true,
        assignedServer: { not: null },
        floorPlan: { restaurantId, isActive: true },
      },
      select: {
        id: true,
        name: true,
        assignedServer: true,
        reservations: {
          where: {
            isTest: false,
            state: { in: ['CONFIRMED', 'SEATED'] },
            startsAt: { lte: windowEnd },
            endsAt: { gt: now },
          },
          select: { partySize: true, state: true },
        },
      },
    })) as Array<{
      id: string;
      name: string;
      assignedServer: string | null;
      reservations: Array<{ partySize: number; state: string }>;
    }>;
    const byServer = new Map<string, { tables: typeof tables; covers: number }>();
    for (const item of tables) {
      if (!item.assignedServer) continue;
      const load = byServer.get(item.assignedServer) ?? { tables: [], covers: 0 };
      load.tables.push(item);
      load.covers += item.reservations.reduce((sum, reservation) => sum + reservation.partySize, 0);
      byServer.set(item.assignedServer, load);
    }
    if (byServer.size < 2) return null;
    const ranked = [...byServer.entries()].sort(
      ([, a], [, b]) => b.tables.length * 3 + b.covers - (a.tables.length * 3 + a.covers),
    );
    const [fromServer, fromLoad] = ranked[0];
    const [toServer, toLoad] = ranked[ranked.length - 1];
    const imbalance =
      fromLoad.tables.length * 3 + fromLoad.covers - (toLoad.tables.length * 3 + toLoad.covers);
    const candidate = fromLoad.tables.find((item) =>
      item.reservations.some((reservation) => reservation.state === 'CONFIRMED'),
    );
    if (imbalance < 4 || !candidate) return null;
    return {
      id: randomUUID(),
      occurrenceKey: `server-rebalance:${candidate.id}:${fromServer}:${toServer}`,
      ruleVersion: SERVICE_COPILOT_RULE_VERSION,
      kind: 'server-rebalance',
      priority: imbalance >= 8 ? 'high' : 'medium',
      title: `Rééquilibrer ${candidate.name} : ${fromServer} → ${toServer}`,
      reason: `${fromServer} gère ${fromLoad.tables.length} tables et ${fromLoad.covers} couverts sur les 30 prochaines minutes, contre ${toLoad.tables.length} table${toLoad.tables.length > 1 ? 's' : ''} et ${toLoad.covers} couvert${toLoad.covers > 1 ? 's' : ''} pour ${toServer}.`,
      action: {
        type: 'api',
        label: `Confier ${candidate.name} à ${toServer}`,
        method: 'PATCH',
        path: `/restaurants/${restaurantId}/floor-plan/tables/${candidate.id}`,
        body: { assignedServer: toServer },
      },
      entityId: candidate.id,
      expiresAt: windowEnd.toISOString(),
      metrics: {
        fromServer,
        toServer,
        activeTables: fromLoad.tables.length,
        covers: fromLoad.covers,
        tableName: candidate.name,
      },
    };
  }

  private addUnique(
    list: ServiceCopilotRecommendation[],
    seen: Set<string>,
    rec: ServiceCopilotRecommendation,
  ): void {
    const key = `${rec.kind}:${rec.entityId ?? rec.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(rec);
  }

  private async fetchLateReservations(
    restaurantId: string,
    lateWindowStart: Date,
    lateThreshold: Date,
  ): Promise<ReservationWithTable[]> {
    const rows = (await this.prisma.reservation.findMany({
      where: {
        restaurantId,
        isTest: false,
        state: 'CONFIRMED',
        startsAt: { not: null, gte: lateWindowStart, lt: lateThreshold },
      },
      select: {
        id: true,
        restaurantId: true,
        customerName: true,
        partySize: true,
        state: true,
        isTest: true,
        startsAt: true,
        endsAt: true,
        tableId: true,
        table: { select: { name: true } },
      },
      orderBy: { startsAt: 'asc' },
    })) as Array<ReservationWithTable & { isTest?: boolean }>;
    return rows.filter((row) => row.isTest !== true);
  }

  private fetchSeatedReservations(
    restaurantId: string,
    now: Date,
  ): Promise<ReservationWithTable[]> {
    return this.prisma.reservation.findMany({
      where: {
        restaurantId,
        state: 'SEATED',
        tableId: { not: null },
        startsAt: { not: null, lte: now },
      },
      select: {
        id: true,
        restaurantId: true,
        customerName: true,
        partySize: true,
        state: true,
        startsAt: true,
        endsAt: true,
        tableId: true,
        table: { select: { name: true } },
      },
      orderBy: { startsAt: 'asc' },
    }) as Promise<ReservationWithTable[]>;
  }

  private async buildSeatedAtMap(reservationIds: string[]): Promise<Map<string, Date>> {
    const seatedLogs = await this.prisma.reservationAuditLog.findMany({
      where: {
        reservationId: { in: reservationIds },
        event: 'reservation_seated',
      },
      orderBy: { createdAt: 'asc' },
      select: { reservationId: true, createdAt: true },
    });

    const map = new Map<string, Date>();
    for (const log of seatedLogs) {
      if (log.reservationId && !map.has(log.reservationId)) {
        map.set(log.reservationId, log.createdAt);
      }
    }
    return map;
  }

  private buildLateReservationRecommendation(
    reservation: ReservationWithTable,
    now: Date,
    _timeZone: string,
  ): ServiceCopilotRecommendation | null {
    if (!reservation.startsAt) return null;

    const minutesLate = Math.max(0, minutesBetween(reservation.startsAt, now));
    const priority: Priority = minutesLate > LATE_CRITICAL_MINUTES ? 'critical' : 'high';
    const expiresAt = new Date(
      reservation.startsAt.getTime() + LATE_WINDOW_AFTER_STARTS_MINUTES * 60_000,
    );

    return {
      id: randomUUID(),
      occurrenceKey: `late-reservation:${reservation.id}:${reservation.startsAt.toISOString()}`,
      ruleVersion: SERVICE_COPILOT_RULE_VERSION,
      kind: 'late-reservation',
      priority,
      title: `${reservation.customerName} est en retard de ${minutesLate} min — appeler / marquer absent`,
      reason: `Le client n'est pas arrivé et le créneau a débuté il y a ${minutesLate} minutes.`,
      action: {
        type: 'link',
        label: 'Ouvrir les réservations',
        href: '/dashboard/reservations',
      },
      entityId: reservation.id,
      expiresAt: expiresAt.toISOString(),
      metrics: {
        minutesLate,
        customerName: reservation.customerName,
        initialStartsAt: reservation.startsAt.toISOString(),
      },
    };
  }

  private buildTableSoonFreeRecommendation(
    reservation: ReservationWithTable,
    seatedAt: Date,
    prediction: TurnPrediction,
    now: Date,
    soonFreeMax: Date,
    timeZone: string,
  ): ServiceCopilotRecommendation | null {
    const estimatedFreeAt = new Date(seatedAt.getTime() + prediction.durationMinutes * 60_000);
    if (
      estimatedFreeAt.getTime() <= now.getTime() ||
      estimatedFreeAt.getTime() > soonFreeMax.getTime()
    ) {
      return null;
    }

    const tableName = reservation.table?.name ?? '—';
    return {
      id: randomUUID(),
      occurrenceKey: `table-soon-free:${reservation.id}:${seatedAt.toISOString()}`,
      ruleVersion: SERVICE_COPILOT_RULE_VERSION,
      kind: 'table-soon-free',
      priority: 'medium',
      title: `Table ${tableName} (${reservation.customerName}, ${reservation.partySize} pers.) devrait se libérer vers ${formatTime(estimatedFreeAt, timeZone)}`,
      reason:
        prediction.source === 'scheduled'
          ? `Le service a commencé vers ${formatTime(seatedAt, timeZone)} ; libération estimée à ${formatTime(estimatedFreeAt, timeZone)} selon la durée configurée.`
          : `Le service a commencé vers ${formatTime(seatedAt, timeZone)} ; libération estimée à ${formatTime(estimatedFreeAt, timeZone)} d'après ${prediction.sampleSize} services comparables.`,
      action: {
        type: 'link',
        label: 'Voir le plan',
        href: '/dashboard/floor-plan',
      },
      entityId: reservation.id,
      expiresAt: estimatedFreeAt.toISOString(),
      metrics: {
        estimatedFreeAt: estimatedFreeAt.toISOString(),
        covers: reservation.partySize,
        tableName,
        customerName: reservation.customerName,
        estimatedDurationMinutes: prediction.durationMinutes,
        predictionConfidence: prediction.confidence,
        predictionSource: prediction.source,
        predictionSampleSize: prediction.sampleSize,
      },
    };
  }

  private fetchWaitingListEntries(
    restaurantId: string,
    now: Date,
    waitingListMax: Date,
  ): Promise<WaitingListEntryMinimal[]> {
    return this.prisma.waitingListEntry.findMany({
      where: {
        restaurantId,
        status: 'PENDING',
        slotStart: { gte: now, lte: waitingListMax },
      },
      select: {
        id: true,
        restaurantId: true,
        partySize: true,
        customerFirstName: true,
        customerLastName: true,
        customerPhone: true,
        slotStart: true,
        slotEnd: true,
        preferredSectionId: true,
        status: true,
        position: true,
      },
      orderBy: { slotStart: 'asc' },
      take: 20,
    }) as Promise<WaitingListEntryMinimal[]>;
  }

  private async isWaitingListEntryCompatible(
    entry: WaitingListEntryMinimal,
    restaurantId: string,
  ): Promise<boolean> {
    const suggestions = await this.tableAllocation.suggest(
      {
        restaurantId,
        partySize: entry.partySize,
        startsAt: entry.slotStart,
        endsAt: entry.slotEnd,
        preferredSectionId: entry.preferredSectionId ?? undefined,
      },
      1,
    );
    return suggestions.length > 0;
  }

  private buildWaitingListRecommendation(
    entry: WaitingListEntryMinimal,
    _now: Date,
    waitingListUrgent: Date,
    timeZone: string,
  ): ServiceCopilotRecommendation | null {
    const fullName = `${entry.customerFirstName}${
      entry.customerLastName ? ` ${entry.customerLastName}` : ''
    }`.trim();
    const priority: Priority =
      entry.slotStart.getTime() < waitingListUrgent.getTime() ? 'high' : 'medium';

    return {
      id: randomUUID(),
      occurrenceKey: `waiting-list-compatible:${entry.id}`,
      ruleVersion: SERVICE_COPILOT_RULE_VERSION,
      kind: 'waiting-list-compatible',
      priority,
      title: `Une table se libère vers ${formatTime(entry.slotStart, timeZone)} pour ${fullName} (${entry.partySize} pers.) — lui proposer`,
      reason: `Une table est disponible vers ${formatTime(entry.slotStart, timeZone)} pour ${entry.partySize} couverts.`,
      action: {
        type: 'link',
        label: 'Ouvrir la Salle',
        href: '/dashboard/floor-plan',
      },
      entityId: entry.id,
      expiresAt: entry.slotStart.toISOString(),
      metrics: {
        covers: entry.partySize,
        customerName: fullName,
      },
    };
  }
}
