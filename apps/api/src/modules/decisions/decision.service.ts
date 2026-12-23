/**
 * Moteur transversal de décisions V1 — agrégation en lecture, déterministe.
 *
 * Aucune table, aucun cache persistant, aucune écriture : chaque appel relit les
 * sources de vérité et recalcule ce qui mérite l'attention. Les mutations restent
 * dans les domaines d'origine ; une résolution est visible à la lecture suivante.
 *
 * Règles d'inclusion, de priorité et de permissions : voir
 * docs/architecture/decision-center.md.
 */
import { MarketingCampaignStatus, ReputationRecoveryTaskStatus } from '@prisma/client';
import { db } from '../../shared/db/client';
import { getEffectiveEntitlements } from '../entitlements/entitlement.service';
import type { EffectiveEntitlements } from '../entitlements/entitlement.types';
import {
  dayKeyInRestaurantTimeZone,
  normalizeRestaurantTimeZone,
} from '../../shared/timezone/restaurant-day';
import {
  ServiceCopilotService,
  type ServiceCopilotRecommendation,
} from '../floor-plan/service-copilot.service';
import {
  DECISION_CATEGORIES,
  DECISION_PRIORITIES,
  DecisionCursorError,
  type Decision,
  type DecisionAction,
  type DecisionCategory,
  type DecisionContext,
  type DecisionDomain,
  type DecisionList,
  type DecisionPriority,
  type DecisionSourceAvailability,
  type DecisionSourceKey,
  type DecisionSourceStatus,
  type DecisionSummary,
} from './decision.types';
import {
  resolveConfirmationConditions,
  type ConfirmationConditionPayment,
} from '../reservations/reservation-confirmation-conditions';

type CapabilityMap = EffectiveEntitlements['capabilities'];

interface CollectContext {
  restaurantId: string;
  siteRole: string;
  now: Date;
  timeZone: string;
  capabilities: CapabilityMap | null;
  includeSuggestions: boolean;
}

interface SourceLoadResult {
  availability: 'ok' | 'disabled' | 'forbidden' | 'unavailable';
  items: Decision[];
  partial?: boolean;
  reason?: string;
}

export interface DecisionCollection {
  generatedAt: string;
  timeZone: string;
  complete: boolean;
  items: Decision[];
  actionRequiredCount: number;
  sources: DecisionSourceStatus[];
}

const CATEGORY_RANK: Record<DecisionCategory, number> = {
  ACTION_REQUIRED: 0,
  SUGGESTION: 1,
  INFORMATION: 2,
};
const PRIORITY_RANK: Record<DecisionPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};
const NULL_DUE_SORT = '9999-12-31T23:59:59.999Z';
const HOUR_MS = 60 * 60 * 1000;
const SOURCE_KEYS: readonly DecisionSourceKey[] = [
  'calls',
  'reservations',
  'reputation',
  'marketing',
  'floor_plan',
];

function excerpt(value: string | null | undefined, max = 200): string | null {
  const text = value?.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function metadataOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isoOrNull(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function reservationPriority(serviceAt: Date, now: Date): DecisionPriority {
  const remaining = serviceAt.getTime() - now.getTime();
  if (remaining <= 4 * HOUR_MS) return 'high';
  if (remaining <= 24 * HOUR_MS) return 'medium';
  return 'low';
}

function campaignChannelLabel(channel: string): string {
  switch (channel) {
    case 'EMAIL':
      return 'E-mail';
    case 'SMS':
      return 'SMS';
    case 'WHATSAPP':
      return 'WhatsApp';
    default:
      return channel;
  }
}

function mapCopilotAction(recommendation: ServiceCopilotRecommendation): DecisionAction[] {
  const action = recommendation.action;
  if (action.type === 'link' && action.href) {
    return [{ type: 'link', label: action.label, href: action.href }];
  }
  if (action.type === 'api' && action.method && action.path) {
    return [
      {
        type: 'api',
        label: action.label,
        method: action.method,
        path: action.path,
        body: action.body,
        requiresConfirmation: true,
      },
    ];
  }
  return [];
}

function copilotCreatedAt(recommendation: ServiceCopilotRecommendation): string {
  const expires = new Date(recommendation.expiresAt).getTime();
  switch (recommendation.kind) {
    case 'reported-delay':
      // Fenêtre de 4 h de la règle, calée sur l'audit reservation_delay_reported.
      return new Date(expires - 4 * HOUR_MS).toISOString();
    case 'late-reservation':
      // expire = début + 60 min ; le seuil de retard est 15 min.
      return new Date(expires - 45 * 60_000).toISOString();
    case 'table-soon-free': {
      const duration = recommendation.metrics?.estimatedDurationMinutes;
      return new Date(expires - (duration ?? 0) * 60_000).toISOString();
    }
    case 'server-rebalance':
      return new Date(expires - 30 * 60_000).toISOString();
    default:
      return new Date(expires).toISOString();
  }
}

function sameAction(a: DecisionAction, b: DecisionAction): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'link' && b.type === 'link') return a.href === b.href;
  if (a.type === 'api' && b.type === 'api') return a.path === b.path && a.method === b.method;
  return false;
}

function uniqueActions(actions: DecisionAction[]): DecisionAction[] {
  const result: DecisionAction[] = [];
  for (const action of actions) {
    if (!result.some((existing) => sameAction(existing, action))) result.push(action);
  }
  return result;
}

function stringMetric(value: string | undefined | null): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function numberMetric(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function reservationDeepLink(
  reservationId: string,
  startsAt: string | null,
  timeZone: string,
): string {
  const base = `/dashboard/reservations?reservation=${encodeURIComponent(reservationId)}`;
  if (!startsAt) return base;
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return base;
  return `${base}&date=${encodeURIComponent(dayKeyInRestaurantTimeZone(date, timeZone))}`;
}

/**
 * Une réservation ne produit qu'une situation actionnable pour le problème « retard / absence » :
 * un retard annoncé encore valide et une réservation devenue en retard sont la même situation.
 * L'état courant décide de la représentation ; les informations du retard annoncé (heure initiale,
 * heure attendue, signalement) restent dans le contexte.
 */
function buildReservationDelayDecision(
  reported: ServiceCopilotRecommendation | null,
  late: ServiceCopilotRecommendation | null,
  timeZone: string,
): Decision | null {
  const primary = late ?? reported;
  if (!primary?.entityId) return null;

  const reservationId = primary.entityId;
  const initialStartsAt =
    stringMetric(late?.metrics?.initialStartsAt) ??
    stringMetric(reported?.metrics?.initialStartsAt);
  const reportedDelayMinutes =
    numberMetric(reported?.metrics?.reportedDelayMinutes) ??
    numberMetric(reported?.metrics?.minutesLate);
  const expectedArrivalAt = stringMetric(reported?.metrics?.expectedArrivalAt);
  const delayReportId = stringMetric(reported?.metrics?.delayReportId);
  const lateMinutes = numberMetric(late?.metrics?.minutesLate);

  const reportedActions = (reported ? [reported] : []).flatMap(mapCopilotAction);
  const lateLink: DecisionAction[] = late
    ? [
        {
          type: 'link',
          label: 'Ouvrir la réservation',
          href: reservationDeepLink(reservationId, initialStartsAt, timeZone),
        },
      ]
    : [];
  const actions = uniqueActions([...lateLink, ...reportedActions]);

  const baseContext: DecisionContext = {
    reservationId,
    minutesLate: lateMinutes ?? reportedDelayMinutes,
    initialStartsAt,
    expectedArrivalAt,
    reportedDelayMinutes,
    delayReportId,
  };

  if (late && reported) {
    const priorityRank: Record<DecisionPriority, number> = {
      critical: 0,
      high: 1,
      medium: 2,
      low: 3,
    };
    const priority =
      priorityRank[reported.priority] < priorityRank[late.priority]
        ? reported.priority
        : late.priority;
    const lateAt = lateMinutes ?? numberMetric(late.metrics?.minutesLate) ?? 0;
    return {
      id: `floor_plan:reservation_delay:${reservationId}:${initialStartsAt ?? 'unknown'}`,
      domain: 'floor_plan',
      type: 'late_reservation',
      category: 'ACTION_REQUIRED',
      priority,
      title: `Réservation en retard malgré un retard annoncé (${lateAt} min)`,
      summary: null,
      reason: `Le client avait annoncé ${reportedDelayMinutes ?? 0} min de retard ; l’arrivée attendue est dépassée de ${lateAt} min.`,
      createdAt: copilotCreatedAt(reported),
      serviceAt: initialStartsAt,
      dueAt: null,
      expiresAt: new Date(
        Math.max(new Date(reported.expiresAt).getTime(), new Date(late.expiresAt).getTime()),
      ).toISOString(),
      source: {
        type: 'service_copilot_recommendation',
        id: reported.occurrenceKey,
      },
      actions,
      context: baseContext,
    };
  }

  if (late) {
    const minutes = lateMinutes ?? 0;
    return {
      id: `floor_plan:reservation_delay:${reservationId}:${initialStartsAt ?? 'unknown'}`,
      domain: 'floor_plan',
      type: 'late_reservation',
      category: 'ACTION_REQUIRED',
      priority: late.priority,
      title: `Réservation en retard (${minutes} min)`,
      summary: null,
      reason: late.reason,
      createdAt: copilotCreatedAt(late),
      serviceAt: initialStartsAt,
      dueAt: null,
      expiresAt: new Date(late.expiresAt).toISOString(),
      source: { type: 'service_copilot_recommendation', id: late.occurrenceKey },
      actions,
      context: baseContext,
    };
  }

  if (!reported) return null;
  const minutes = reportedDelayMinutes ?? 0;
  return {
    id: `floor_plan:reservation_delay:${reservationId}:${initialStartsAt ?? 'unknown'}`,
    domain: 'floor_plan',
    type: 'reported_delay',
    category: 'ACTION_REQUIRED',
    priority: reported.priority,
    title: `Retard annoncé (${minutes} min)`,
    summary: null,
    reason: reported.reason,
    createdAt: copilotCreatedAt(reported),
    serviceAt: initialStartsAt,
    dueAt: null,
    expiresAt: new Date(reported.expiresAt).toISOString(),
    source: { type: 'service_copilot_recommendation', id: reported.occurrenceKey },
    actions,
    context: baseContext,
  };
}

function suggestionToDecision(recommendation: ServiceCopilotRecommendation): Decision | null {
  const actions = mapCopilotAction(recommendation);
  const occurredAt = copilotCreatedAt(recommendation);
  const expiresAt = new Date(recommendation.expiresAt).toISOString();
  const metrics = recommendation.metrics;
  const context: DecisionContext = {};
  if (typeof metrics?.covers === 'number') context.covers = metrics.covers;
  if (typeof metrics?.tableName === 'string') context.tableName = metrics.tableName;
  if (typeof metrics?.fromServer === 'string') context.fromServer = metrics.fromServer;
  if (typeof metrics?.toServer === 'string') context.toServer = metrics.toServer;
  if (typeof metrics?.estimatedFreeAt === 'string')
    context.estimatedFreeAt = metrics.estimatedFreeAt;
  if (recommendation.entityId) context.entityId = recommendation.entityId;

  const titles: Record<string, string> = {
    'table-soon-free': 'Table bientôt libre',
    'waiting-list-compatible': 'Groupe en liste d’attente compatible',
    'server-rebalance': recommendation.title,
  };

  return {
    id: `floor_plan:${recommendation.kind.replace(/-/g, '_')}:${recommendation.occurrenceKey}`,
    domain: 'floor_plan',
    type: recommendation.kind.replace(/-/g, '_'),
    category: 'SUGGESTION',
    priority: recommendation.priority,
    title: titles[recommendation.kind] ?? 'Suggestion du service',
    summary: null,
    reason: recommendation.reason,
    createdAt: occurredAt,
    serviceAt: null,
    dueAt: null,
    expiresAt,
    actions,
    source: {
      type: 'service_copilot_recommendation',
      id: recommendation.occurrenceKey,
    },
    context,
  };
}

async function collectCalls(ctx: CollectContext): Promise<SourceLoadResult> {
  const rows = await db.message.findMany({
    where: { restaurantId: ctx.restaurantId, status: 'PENDING' },
    select: {
      id: true,
      callId: true,
      status: true,
      customerName: true,
      content: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  return {
    availability: 'ok',
    items: rows
      .filter((row) => row.status === 'PENDING')
      .map((row) => ({
        id: `calls:message_pending:${row.id}`,
        domain: 'calls' as const,
        type: 'message_pending',
        category: 'ACTION_REQUIRED' as const,
        priority: 'medium' as const,
        title: 'Demande laissée par téléphone',
        summary: excerpt(row.content, 200),
        reason: 'Un message laissé par un client attend un traitement humain.',
        createdAt: row.createdAt.toISOString(),
        serviceAt: null,
        dueAt: null,
        expiresAt: null,
        source: { type: 'message' as const, id: row.id },
        actions: [
          {
            type: 'api' as const,
            label: 'Marquer comme traitée',
            method: 'PATCH' as const,
            path: `/calls/messages/${row.id}`,
            body: { status: 'DONE' },
            requiresConfirmation: false,
          },
          {
            type: 'link' as const,
            label: 'Ouvrir les appels',
            href: row.callId
              ? `/dashboard/calls?appel=${encodeURIComponent(row.callId)}`
              : '/dashboard/calls',
          },
        ],
        context: {
          callId: row.callId ?? null,
        },
      })),
  };
}

async function collectReservations(ctx: CollectContext): Promise<SourceLoadResult> {
  if (ctx.capabilities === null) {
    return { availability: 'unavailable', reason: 'entitlements_unavailable', items: [] };
  }
  if (!ctx.capabilities['reservations.manage']) {
    return { availability: 'disabled', reason: 'capability_not_included', items: [] };
  }

  const rows = await db.reservation.findMany({
    where: {
      restaurantId: ctx.restaurantId,
      isTest: false,
      state: 'PENDING',
      OR: [{ startsAt: { gt: ctx.now } }, { startsAt: null, reservedAt: { gt: ctx.now } }],
    },
    select: {
      id: true,
      state: true,
      isTest: true,
      customerName: true,
      partySize: true,
      reservedAt: true,
      startsAt: true,
      channel: true,
      createdAt: true,
      callId: true,
      auditLog: {
        where: { event: 'reservation_created' },
        orderBy: { createdAt: 'asc' },
        take: 1,
        select: { metadata: true },
      },
      reservationPayments: {
        where: { restaurantId: ctx.restaurantId },
        orderBy: { createdAt: 'desc' },
        select: {
          status: true,
          expiresAt: true,
          policySnapshot: true,
          createdAt: true,
          policy: { select: { type: true } },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const items: Decision[] = [];
  for (const row of rows) {
    if (row.isTest === true || row.state !== 'PENDING') continue;
    const serviceAt = row.startsAt ?? row.reservedAt;
    if (serviceAt.getTime() <= ctx.now.getTime()) continue;
    // Politique de création (audit) + empreinte : jamais la configuration actuelle.
    const conditions = resolveConfirmationConditions({
      auditMetadata: metadataOf(row.auditLog[0]?.metadata),
      payments: row.reservationPayments as readonly ConfirmationConditionPayment[],
      now: ctx.now,
    });
    if (!conditions.requiresManualValidation) {
      // PENDING sans validation manuelle démontrable : attente exclusive du client (empreinte)
      // ou cas historique non attribuable. Aucune action humaine inventée.
      continue;
    }
    if (conditions.requiresCardGuarantee && !conditions.guaranteeSatisfied) {
      // Empreinte attendue, échouée, expirée ou annulée : jamais assimilée à satisfaite.
      // Aucune action Confirmer tant que l'empreinte n'est pas enregistrée.
      continue;
    }

    const actions: DecisionAction[] = [
      {
        type: 'api',
        label: 'Confirmer la réservation',
        method: 'PATCH',
        path: `/reservations/${row.id}`,
        body: { status: 'CONFIRMED' },
        requiresConfirmation: true,
      },
      {
        type: 'link',
        label: 'Ouvrir la réservation',
        href: reservationDeepLink(row.id, serviceAt.toISOString(), ctx.timeZone),
      },
    ];

    items.push({
      id: `reservations:manual_validation:${row.id}`,
      domain: 'reservations',
      type: 'manual_validation',
      category: 'ACTION_REQUIRED',
      priority: reservationPriority(serviceAt, ctx.now),
      title: `Réservation à valider (${row.partySize} pers.)`,
      summary: null,
      reason: conditions.requiresCardGuarantee
        ? 'Empreinte enregistrée, validation humaine attendue.'
        : 'Validation manuelle demandée à la création ; la réservation est toujours en attente.',
      createdAt: row.createdAt.toISOString(),
      serviceAt: serviceAt.toISOString(),
      dueAt: serviceAt.toISOString(),
      expiresAt: serviceAt.toISOString(),
      source: { type: 'reservation', id: row.id },
      actions,
      context: {
        partySize: row.partySize,
        channel: row.channel,
        reservedAt: row.reservedAt.toISOString(),
        awaitingCardGuarantee: conditions.awaitingGuarantee,
        ...(conditions.requiresCardGuarantee && conditions.guaranteeSatisfied
          ? { guaranteeSatisfied: true }
          : {}),
        callId: row.callId ?? null,
      },
    });
  }

  return { availability: 'ok', items };
}

async function collectReputation(ctx: CollectContext): Promise<SourceLoadResult> {
  if (ctx.capabilities === null) {
    return { availability: 'unavailable', reason: 'entitlements_unavailable', items: [] };
  }
  if (!ctx.capabilities['reputation.feedback']) {
    return { availability: 'disabled', reason: 'capability_not_included', items: [] };
  }
  if (ctx.siteRole !== 'OWNER' && ctx.siteRole !== 'MANAGER') {
    return { availability: 'forbidden', reason: 'role_forbidden', items: [] };
  }

  const rows = await db.reputationRecoveryTask.findMany({
    where: {
      restaurantId: ctx.restaurantId,
      status: {
        in: [ReputationRecoveryTaskStatus.OPEN, ReputationRecoveryTaskStatus.IN_PROGRESS],
      },
    },
    select: {
      id: true,
      status: true,
      priority: true,
      assignedToHash: true,
      createdAt: true,
      feedback: { select: { id: true, score: true, comment: true, submittedAt: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  return {
    availability: 'ok',
    items: rows
      .filter(
        (task) =>
          task.status === ReputationRecoveryTaskStatus.OPEN ||
          (task.status === ReputationRecoveryTaskStatus.IN_PROGRESS && !task.assignedToHash),
      )
      .map((task) => ({
        id: `reputation:recovery_task:${task.id}`,
        domain: 'reputation' as const,
        type: 'recovery_task',
        category: 'ACTION_REQUIRED' as const,
        priority: task.priority === 'HIGH' ? ('high' as const) : ('medium' as const),
        title: `Avis ${task.feedback.score}/5 à traiter`,
        summary: excerpt(task.feedback.comment, 200),
        reason:
          task.status === 'IN_PROGRESS'
            ? 'Une tâche de récupération est en cours sur un avis négatif.'
            : 'Un avis négatif a créé une tâche de récupération ouverte.',
        createdAt: task.createdAt.toISOString(),
        serviceAt: task.feedback.submittedAt.toISOString(),
        dueAt: null,
        expiresAt: null,
        source: { type: 'reputation_recovery_task' as const, id: task.id },
        actions: [
          { type: 'link' as const, label: 'Ouvrir la réputation', href: '/dashboard/reputation' },
        ],
        context: {
          taskStatus: task.status,
          score: task.feedback.score,
          feedbackId: task.feedback.id,
        },
      })),
  };
}

async function collectMarketing(ctx: CollectContext): Promise<SourceLoadResult> {
  if (ctx.capabilities === null) {
    return { availability: 'unavailable', reason: 'entitlements_unavailable', items: [] };
  }
  if (!ctx.capabilities['marketing.campaigns']) {
    return { availability: 'disabled', reason: 'capability_not_included', items: [] };
  }

  const rows = await db.marketingCampaign.findMany({
    where: {
      restaurantId: ctx.restaurantId,
      status: MarketingCampaignStatus.READY,
      audienceCount: { gt: 0 },
      // Les campagnes créées par une automation ou la réactivation héritée partent
      // automatiquement (worker) : ce ne sont pas des validations humaines en attente.
      automationDispatches: { none: {} },
      legacyReactivation: { is: null },
      OR: [{ targetServiceStart: null }, { targetServiceStart: { gt: ctx.now } }],
    },
    select: {
      id: true,
      name: true,
      objective: true,
      channel: true,
      status: true,
      audienceCount: true,
      createdAt: true,
      targetServiceStart: true,
      targetServiceEnd: true,
      _count: { select: { automationDispatches: true } },
      legacyReactivation: { select: { id: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  return {
    availability: 'ok',
    items: rows
      .filter(
        (campaign) =>
          campaign.status === MarketingCampaignStatus.READY &&
          campaign.audienceCount > 0 &&
          campaign._count.automationDispatches === 0 &&
          campaign.legacyReactivation === null &&
          (!campaign.targetServiceStart ||
            campaign.targetServiceStart.getTime() > ctx.now.getTime()) &&
          (!campaign.targetServiceEnd || campaign.targetServiceEnd.getTime() > ctx.now.getTime()),
      )
      .map((campaign) => {
        const targetStart = campaign.targetServiceStart;
        // READY = campagne préparée, sans preuve d'une approbation explicitement demandée :
        // SUGGESTION, jamais comptée, jamais priorisée selon la proximité du service.
        // Aucun envoi n'est proposé ici (le flag d'envoi et les prérequis sont vérifiés côté marketing).
        return {
          id: `marketing:campaign_ready:${campaign.id}`,
          domain: 'marketing' as const,
          type: 'campaign_ready',
          category: 'SUGGESTION' as const,
          priority: 'low' as const,
          title: `Campagne prête : ${campaign.name}`,
          summary: `${campaignChannelLabel(campaign.channel)} · ${campaign.audienceCount} destinataire${campaign.audienceCount > 1 ? 's' : ''} · ${campaign.objective}`,
          reason: targetStart
            ? 'Campagne préparée pour un service à venir ; elle peut être envoyée ou planifiée si le restaurant le décide.'
            : 'Campagne préparée et figée ; elle peut être envoyée ou planifiée si le restaurant le décide.',
          createdAt: campaign.createdAt.toISOString(),
          serviceAt: targetStart ? targetStart.toISOString() : null,
          dueAt: null,
          expiresAt: targetStart ? targetStart.toISOString() : null,
          source: { type: 'marketing_campaign' as const, id: campaign.id },
          actions: [
            { type: 'link' as const, label: 'Ouvrir les campagnes', href: '/dashboard/marketing' },
          ],
          context: {
            campaignId: campaign.id,
            channel: campaign.channel,
            audienceCount: campaign.audienceCount,
            targetServiceStart: targetStart ? targetStart.toISOString() : null,
            targetServiceEnd: isoOrNull(campaign.targetServiceEnd),
          },
        };
      }),
  };
}

async function collectFloorPlan(ctx: CollectContext): Promise<SourceLoadResult> {
  if (ctx.capabilities === null) {
    return { availability: 'unavailable', reason: 'entitlements_unavailable', items: [] };
  }
  if (!ctx.capabilities['floorPlan.copilot']) {
    return { availability: 'disabled', reason: 'capability_not_included', items: [] };
  }

  const copilot = new ServiceCopilotService(db);
  let actionable: ServiceCopilotRecommendation[];
  try {
    actionable = await copilot.getActionableRecommendations(ctx.restaurantId, ctx.now);
  } catch {
    return { availability: 'unavailable', reason: 'source_error', items: [] };
  }

  const reportedByReservation = new Map<string, ServiceCopilotRecommendation>();
  const lateByReservation = new Map<string, ServiceCopilotRecommendation>();
  for (const recommendation of actionable) {
    if (new Date(recommendation.expiresAt).getTime() <= ctx.now.getTime()) continue;
    if (!recommendation.entityId) continue;
    if (recommendation.kind === 'reported-delay') {
      // Plusieurs signalements valides pour une même réservation : le plus récent gagne.
      const existing = reportedByReservation.get(recommendation.entityId);
      if (
        !existing ||
        new Date(recommendation.expiresAt).getTime() > new Date(existing.expiresAt).getTime()
      ) {
        reportedByReservation.set(recommendation.entityId, recommendation);
      }
    } else if (recommendation.kind === 'late-reservation') {
      const existing = lateByReservation.get(recommendation.entityId);
      if (
        !existing ||
        new Date(recommendation.expiresAt).getTime() > new Date(existing.expiresAt).getTime()
      ) {
        lateByReservation.set(recommendation.entityId, recommendation);
      }
    }
  }

  const items: Decision[] = [];
  const reservationIds = new Set([...reportedByReservation.keys(), ...lateByReservation.keys()]);
  for (const reservationId of reservationIds) {
    const decision = buildReservationDelayDecision(
      reportedByReservation.get(reservationId) ?? null,
      lateByReservation.get(reservationId) ?? null,
      ctx.timeZone,
    );
    if (decision) items.push(decision);
  }

  let partial = false;
  let partialReason: string | undefined;
  if (ctx.includeSuggestions) {
    try {
      const recommendations = await copilot.getRecommendations(ctx.restaurantId, ctx.now);
      for (const recommendation of recommendations) {
        if (new Date(recommendation.expiresAt).getTime() <= ctx.now.getTime()) continue;
        if (
          recommendation.kind === 'reported-delay' ||
          recommendation.kind === 'late-reservation'
        ) {
          continue; // déjà couvert par le sous-ensemble actionnable consolidé
        }
        const decision = suggestionToDecision(recommendation);
        if (decision) items.push(decision);
      }
      // getRecommendations est plafonné aux 3 meilleures recommandations : les suggestions
      // sont un extrait borné, jamais présenté comme exhaustif.
      partial = true;
      partialReason = 'suggestions_top_3_only';
    } catch {
      partial = true;
      partialReason = 'suggestions_unavailable';
    }
  }

  return { availability: 'ok', items, partial, reason: partialReason };
}

function capabilityFailureReason(ctx: CollectContext): string {
  return ctx.capabilities === null ? 'entitlements_unavailable' : 'source_error';
}

async function loadCapabilities(restaurantId: string): Promise<CapabilityMap | null> {
  try {
    const entitlements = await getEffectiveEntitlements(restaurantId);
    return entitlements.capabilities;
  } catch {
    return null;
  }
}

async function timeZoneOf(restaurantId: string): Promise<string> {
  try {
    const restaurant = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true },
    });
    return normalizeRestaurantTimeZone(restaurant?.timezone);
  } catch {
    return normalizeRestaurantTimeZone(null);
  }
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface CursorKey {
  c: DecisionCategory;
  p: DecisionPriority;
  d: string;
  t: string;
  i: string;
}

function cursorKeyOf(decision: Decision): CursorKey {
  return {
    c: decision.category,
    p: decision.priority,
    d: decision.dueAt ?? NULL_DUE_SORT,
    t: decision.createdAt,
    i: decision.id,
  };
}

function compareCursorKeys(a: CursorKey, b: CursorKey): number {
  return (
    CATEGORY_RANK[a.c] - CATEGORY_RANK[b.c] ||
    PRIORITY_RANK[a.p] - PRIORITY_RANK[b.p] ||
    compareStrings(a.d, b.d) ||
    compareStrings(a.t, b.t) ||
    compareStrings(a.i, b.i)
  );
}

export function compareDecisions(a: Decision, b: Decision): number {
  return compareCursorKeys(cursorKeyOf(a), cursorKeyOf(b));
}

export function encodeDecisionCursor(decision: Decision): string {
  return Buffer.from(JSON.stringify(cursorKeyOf(decision)), 'utf8').toString('base64url');
}

export function decodeDecisionCursor(cursor: string): CursorKey {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new DecisionCursorError();
    }
    const candidate = parsed as Partial<CursorKey>;
    if (
      !DECISION_CATEGORIES.includes(candidate.c as DecisionCategory) ||
      !DECISION_PRIORITIES.includes(candidate.p as DecisionPriority) ||
      typeof candidate.d !== 'string' ||
      typeof candidate.t !== 'string' ||
      typeof candidate.i !== 'string'
    ) {
      throw new DecisionCursorError();
    }
    return candidate as CursorKey;
  } catch (error) {
    if (error instanceof DecisionCursorError) throw error;
    throw new DecisionCursorError();
  }
}

export async function collectDecisions(options: {
  restaurantId: string;
  siteRole: string;
  now?: Date;
  includeSuggestions?: boolean;
}): Promise<DecisionCollection> {
  const now = options.now ?? new Date();
  const [timeZone, capabilities] = await Promise.all([
    timeZoneOf(options.restaurantId),
    loadCapabilities(options.restaurantId),
  ]);
  const ctx: CollectContext = {
    restaurantId: options.restaurantId,
    siteRole: options.siteRole,
    now,
    timeZone,
    capabilities,
    includeSuggestions: options.includeSuggestions === true,
  };

  const loaders: Record<DecisionSourceKey, () => Promise<SourceLoadResult>> = {
    calls: () => collectCalls(ctx),
    reservations: () => collectReservations(ctx),
    reputation: () => collectReputation(ctx),
    marketing: () => collectMarketing(ctx),
    floor_plan: () => collectFloorPlan(ctx),
  };

  const loaded = await Promise.all(
    SOURCE_KEYS.map(async (key): Promise<[DecisionSourceKey, SourceLoadResult]> => {
      try {
        return [key, await loaders[key]()];
      } catch {
        return [
          key,
          {
            availability: 'unavailable',
            reason: capabilityFailureReason(ctx),
            items: [],
          },
        ];
      }
    }),
  );

  const byId = new Map<string, Decision>();
  for (const [, result] of loaded) {
    for (const item of result.items) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
  }
  const items = [...byId.values()].sort(compareDecisions);

  const sourceDomain: Record<DecisionSourceKey, DecisionDomain> = {
    calls: 'calls',
    reservations: 'reservations',
    reputation: 'reputation',
    marketing: 'marketing',
    floor_plan: 'floor_plan',
  };

  const sources: DecisionSourceStatus[] = loaded.map(([key, result]) => {
    if (result.availability !== 'ok') {
      return {
        key,
        availability: result.availability,
        actionRequiredCount: null,
        reason: result.reason ?? null,
        partial: false,
      };
    }
    const sourceItems = items.filter((item) => item.domain === sourceDomain[key]);
    const actionRequiredCount = sourceItems.filter(
      (item) => item.category === 'ACTION_REQUIRED',
    ).length;
    const availability: DecisionSourceAvailability =
      sourceItems.length === 0 ? 'empty' : 'available';
    return {
      key,
      availability,
      actionRequiredCount,
      reason: result.reason ?? null,
      partial: result.partial === true,
    };
  });

  const actionRequiredCount = items.filter((item) => item.category === 'ACTION_REQUIRED').length;
  const complete = sources.every((source) => source.availability !== 'unavailable');

  return {
    generatedAt: now.toISOString(),
    timeZone,
    complete,
    items,
    actionRequiredCount,
    sources,
  };
}

export async function getDecisionSummary(options: {
  restaurantId: string;
  siteRole: string;
  now?: Date;
}): Promise<DecisionSummary> {
  const collection = await collectDecisions({ ...options, includeSuggestions: false });
  // La synthèse est destinée au compteur et au bloc Pilotage : on retire le contenu
  // (message, commentaire d'avis) et le nom du client ; la liste autorisée les conserve.
  const sanitizePriority = (item: Decision): Decision => {
    const context = { ...item.context };
    delete context.customerName;
    return { ...item, summary: null, context };
  };
  return {
    generatedAt: collection.generatedAt,
    timeZone: collection.timeZone,
    complete: collection.complete,
    actionRequiredCount: collection.actionRequiredCount,
    priorities: collection.items
      .filter((item) => item.category === 'ACTION_REQUIRED')
      .slice(0, 3)
      .map(sanitizePriority),
    sources: collection.sources,
  };
}

export interface ListDecisionsOptions {
  restaurantId: string;
  siteRole: string;
  now?: Date;
  category?: DecisionCategory;
  domain?: DecisionDomain;
  limit?: number;
  cursor?: string;
}

export async function listDecisions(options: ListDecisionsOptions): Promise<DecisionList> {
  const now = options.now ?? new Date();
  const category = options.category ?? 'ACTION_REQUIRED';
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const cursor = options.cursor ? decodeDecisionCursor(options.cursor) : null;
  const collection = await collectDecisions({
    restaurantId: options.restaurantId,
    siteRole: options.siteRole,
    now,
    includeSuggestions: category === 'SUGGESTION',
  });

  let filtered = collection.items.filter((item) => item.category === category);
  if (options.domain) filtered = filtered.filter((item) => item.domain === options.domain);
  const total = filtered.length;

  if (cursor) {
    filtered = filtered.filter((item) => compareCursorKeys(cursorKeyOf(item), cursor) > 0);
  }

  const page = filtered.slice(0, limit);
  const hasMore = filtered.length > limit;
  const last = page.at(-1);

  return {
    generatedAt: collection.generatedAt,
    timeZone: collection.timeZone,
    complete: collection.complete,
    total,
    count: page.length,
    data: page,
    pageInfo: {
      limit,
      hasMore,
      nextCursor: hasMore && last ? encodeDecisionCursor(last) : null,
    },
    sources: collection.sources,
  };
}
