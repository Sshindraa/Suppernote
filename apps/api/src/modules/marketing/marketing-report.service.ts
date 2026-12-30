import { MarketingMessageStatus, MarketingConversionType, Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import { ACTIVE_RESERVATION_STATES } from '../../shared/reservations/capacity';
import {
  HOLDOUT_INCLUSION_REASON,
  STOPPED_SERVICE_CODES,
  messageOutcome,
} from './marketing-campaign.service';
import { HOLDOUT_MIN_CUSTOMERS } from './fill-service.service';
import { TIER_PROBABILITY, type FillTier } from './fill-targeting';

/**
 * Revenu des visites honorées **associées** à une invitation : une association, jamais la preuve
 * que la campagne a provoqué la vente.
 */
export type MarketingRevenueCoverage = {
  visits: number;
  pricedVisits: number;
  /** Tickets de caisse, sinon montant confirmé sur la réservation. `null` : inconnu, pas zéro. */
  amount: number | null;
  /** Part encaissée : tickets de caisse seuls, nets des remboursements. `null` sans ticket. */
  collectedAmount: number | null;
  status: 'NO_VISIT' | 'NOT_REPORTED' | 'PARTIAL' | 'COMPLETE';
};

export type DeliveryOutcome =
  | 'delivered'
  /** Accepté, le retour du fournisseur peut encore arriver. */
  | 'awaiting'
  /** Accepté, aucun retour à attendre : on ignore si le client l'a reçu. */
  | 'untracked'
  /** Accepté, puis rejeté par la messagerie du client. */
  | 'rejected'
  | 'complained'
  /** On ignore si le fournisseur l'a pris en charge. */
  | 'uncertain'
  | 'refused'
  | 'excluded'
  | 'waiting';

export type MarketingCampaignReport = {
  campaign: {
    id: string;
    name: string;
    channel: string;
    status: string;
    createdAt: Date;
    completedAt: Date | null;
  };
  audience: {
    captured: number;
    eligible: number;
    excludedBeforeSend: number;
    /** Pourquoi elles ont été écartées au départ, en clair ; le plus fréquent d'abord. */
    excludedReasons: Array<{ label: string; count: number }>;
  };
  delivery: {
    pending: number;
    accepted: number;
    sent: number;
    delivered: number;
    failed: number;
    cancelled: number;
    bounced: number;
    complained: number;
    clicked: number;
    unsubscribed: number;
    /** Chaque message une seule fois : la somme est le nombre de messages préparés. */
    outcomes: Record<DeliveryOutcome, number>;
  };
  attribution: {
    reservationsCreated: number;
    /** Couverts de ces réservations, chacune comptée une fois. */
    covers: number;
    visitsHonored: number;
    activeConversions: number;
    estimatedRevenue: number;
    confirmedRevenue: number;
    /**
     * Revenu réel des visites honorées, dont les deux champs ci-dessus ne disent pas s'il manque.
     * Un ticket de caisse rapproché, net des remboursements, sinon le montant confirmé. `amount` est
     * `null` quand aucune visite n'est chiffrée : ce n'est pas zéro.
     */
    revenueCoverage: MarketingRevenueCoverage;
  };
  cost: {
    amount: number | null;
    currency: 'EUR';
    status: 'NOT_AVAILABLE' | 'UNPRICED' | 'PARTIAL' | 'PRICED';
  };
  /** Présent seulement pour une campagne de remplissage (service visé). */
  serviceFill?: ServiceFillReport;
};

function csvCell(value: string | number | null): string {
  const raw = value === null ? '' : String(value);
  // Prefix spreadsheet formula-like values so a campaign name cannot become
  // an executable formula when an operator opens the export.
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function marketingCampaignReportToCsv(report: MarketingCampaignReport): string {
  const rows: Array<[string, string | number | null]> = [
    ['campaign_id', report.campaign.id],
    ['campaign_name', report.campaign.name],
    ['channel', report.campaign.channel],
    ['status', report.campaign.status],
    ['created_at', report.campaign.createdAt.toISOString()],
    ['completed_at', report.campaign.completedAt?.toISOString() ?? null],
    ['audience_captured', report.audience.captured],
    ['audience_eligible', report.audience.eligible],
    ['audience_excluded_before_send', report.audience.excludedBeforeSend],
    ...report.audience.excludedReasons.map(({ label, count }): [string, number] => [
      `excluded: ${label}`,
      count,
    ]),
    ['delivery_pending', report.delivery.pending],
    ['delivery_accepted', report.delivery.accepted],
    ['delivery_sent', report.delivery.sent],
    ['delivery_delivered', report.delivery.delivered],
    ['delivery_failed', report.delivery.failed],
    ['delivery_cancelled', report.delivery.cancelled],
    ['delivery_bounced', report.delivery.bounced],
    ['delivery_complained', report.delivery.complained],
    ['delivery_clicked', report.delivery.clicked],
    ['unsubscribed', report.delivery.unsubscribed],
    ['reservations_created', report.attribution.reservationsCreated],
    ['visits_honored', report.attribution.visitsHonored],
    ['active_conversions', report.attribution.activeConversions],
    ['estimated_revenue_eur', report.attribution.estimatedRevenue],
    ['confirmed_revenue_eur', report.attribution.confirmedRevenue],
    ['cost_eur', report.cost.amount],
    ['cost_status', report.cost.status],
    ['visits_priced', report.attribution.revenueCoverage.pricedVisits],
    ['visits_priced_revenue_eur', report.attribution.revenueCoverage.amount],
    ['visits_priced_status', report.attribution.revenueCoverage.status],
    ['visits_collected_revenue_eur', report.attribution.revenueCoverage.collectedAmount],
    ['delivery_awaiting_confirmation', report.delivery.outcomes.awaiting],
    ['delivery_tracking_unavailable', report.delivery.outcomes.untracked],
    ['delivery_uncertain', report.delivery.outcomes.uncertain],
    ['delivery_refused', report.delivery.outcomes.refused],
    ['delivery_waiting', report.delivery.outcomes.waiting],
    ['reservations_covers', report.attribution.covers],
  ];
  return `\uFEFFmetric,value\n${rows.map(([metric, value]) => `${csvCell(metric)},${csvCell(value)}`).join('\n')}\n`;
}

function amount(value: Prisma.Decimal | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const EXCLUSION_LABELS: Record<string, string> = {
  SOLICITED: 'Déjà contactés récemment',
  FREQUENCY_CAP: 'Déjà contactés récemment',
  ALREADY_BOOKED: 'Déjà attendus',
  BOOKED_NEARBY: 'Attendus à quelques jours près',
  ALREADY_RELAUNCHED: 'Déjà relancés depuis leur dernière visite',
  DUPLICATE: 'Même adresse qu’un autre destinataire',
  BOOKING_BLOCKED: 'Réservation en ligne bloquée',
  CUSTOMER_INACTIVE: 'Fiche supprimée ou modifiée',
  OPTED_OUT: 'Désinscrits ou opposés',
  OPTED_OUT_REGISTER: 'Désinscrits ou opposés',
  UNKNOWN: 'Accord non recueilli',
  NO_LEGACY_CONSENT: 'Accord non recueilli',
  NO_CONTACT: 'Sans coordonnées',
  REACTIVATION_NO_LONGER_ELIGIBLE: 'Ne sont plus à relancer',
  NOT_IN_TEST_ALLOWLIST: 'Hors liste d’essai',
};

/** shortcut: passé ce délai sans retour, on cesse d'attendre ; à revoir avec les retours réels. */
const DELIVERY_FEEDBACK_MS = 72 * 3_600_000;

function awaitsFeedback(acceptedAt: Date | null | undefined): boolean {
  return (
    !!process.env.RESEND_WEBHOOK_SECRET &&
    !!acceptedAt &&
    Date.now() - acceptedAt.getTime() < DELIVERY_FEEDBACK_MS
  );
}

function deliveryOutcomes(
  messages: Array<Parameters<typeof messageOutcome>[0]>,
  campaignStatus: string,
): Record<DeliveryOutcome, number> {
  const counts: Record<DeliveryOutcome, number> = {
    delivered: 0,
    awaiting: 0,
    untracked: 0,
    rejected: 0,
    complained: 0,
    uncertain: 0,
    refused: 0,
    excluded: 0,
    waiting: 0,
  };
  for (const message of messages) {
    const { status } = message;
    const outcome = messageOutcome(message);
    if (status === MarketingMessageStatus.DELIVERED) counts.delivered++;
    else if (status === MarketingMessageStatus.COMPLAINED) counts.complained++;
    else if (status === MarketingMessageStatus.BOUNCED) counts.rejected++;
    else if (status === MarketingMessageStatus.CANCELLED) counts.excluded++;
    else if (outcome === 'accepted') {
      counts[
        status === MarketingMessageStatus.FAILED
          ? 'rejected'
          : awaitsFeedback(message.acceptedAt)
            ? 'awaiting'
            : 'untracked'
      ]++;
    } else if (
      status === MarketingMessageStatus.PENDING ||
      // Pris par l'envoi en cours ; une fois l'envoi arrêté, on ne sait plus ce qu'il est devenu.
      (status === MarketingMessageStatus.SENDING && campaignStatus === 'SENDING')
    ) {
      counts.waiting++;
    } else counts[outcome === 'toVerify' ? 'uncertain' : 'refused']++;
  }
  return counts;
}

function excludedReasons(messages: Array<{ status: string; errorCode?: string | null }>) {
  const counts: Record<string, number> = {};
  for (const { status, errorCode } of messages) {
    if (status !== MarketingMessageStatus.CANCELLED) continue;
    const label = errorCode?.startsWith('SUPPRESSED_')
      ? 'Désinscrits ou opposés'
      : (EXCLUSION_LABELS[errorCode ?? ''] ?? 'Autre motif');
    increment(counts, label);
  }
  return Object.entries(counts)
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Mêmes tickets que le suivi des réservations web (`web-booking-metrics.ts`). */
const visitRevenueSelect = (restaurantId: string) => ({
  isTest: true,
  confirmedRevenue: true,
  reservationCheckMatches: {
    where: {
      restaurantId,
      status: 'MATCHED',
      posCheck: { restaurantId, closedAt: { not: null }, currency: 'EUR' },
    },
    select: { posCheck: { select: { id: true, total: true, refundedAmount: true } } },
  },
});

/**
 * Revenu unique de toutes les campagnes : chaque réservation et chaque ticket une seule fois.
 * Ne jamais additionner les rapports de campagne, qui comptent chacun le ticket entier.
 */
export async function getMarketingRevenueSummary(args: {
  restaurantId: string;
}): Promise<MarketingRevenueCoverage> {
  const reservations = await db.reservation.findMany({
    where: {
      restaurantId: args.restaurantId,
      marketingConversions: {
        some: {
          active: true,
          conversionType: MarketingConversionType.RESERVATION_HONORED,
          campaign: { restaurantId: args.restaurantId },
        },
      },
    },
    select: { id: true, ...visitRevenueSelect(args.restaurantId) },
  });
  return revenueCoverage(
    reservations.map((reservation) => ({
      customerId: reservation.id,
      reservationId: reservation.id,
      conversionType: MarketingConversionType.RESERVATION_HONORED,
      active: true,
      reservation,
    })),
  );
}

type VisitRevenue = {
  isTest?: boolean;
  confirmedRevenue: Prisma.Decimal | null;
  reservationCheckMatches?: {
    posCheck: { id: string; total: Prisma.Decimal; refundedAmount: Prisma.Decimal };
  }[];
};

function revenueCoverage(
  conversions: {
    customerId: string;
    reservationId: string | null;
    conversionType: MarketingConversionType;
    active: boolean;
    reservation: VisitRevenue | null;
  }[],
): MarketingRevenueCoverage {
  const visits = new Map<string, VisitRevenue | null>();
  for (const { active, conversionType, reservationId, customerId, reservation } of conversions) {
    if (reservation?.isTest) continue;
    if (active && conversionType === MarketingConversionType.RESERVATION_HONORED) {
      visits.set(reservationId ?? customerId, reservation);
    }
  }
  // Un ticket partagé par deux visites les chiffre toutes les deux, mais ne compte qu'une fois.
  const checks = new Map<string, Prisma.Decimal>();
  let total = new Prisma.Decimal(0);
  let pricedVisits = 0;
  for (const visit of visits.values()) {
    const matches = visit?.reservationCheckMatches ?? [];
    for (const { posCheck } of matches) {
      checks.set(posCheck.id, posCheck.total.minus(posCheck.refundedAmount));
    }
    const confirmed = matches.length ? null : (visit?.confirmedRevenue ?? null);
    if (confirmed !== null) total = total.plus(confirmed);
    if (matches.length || confirmed !== null) pricedVisits++;
  }
  let collected = new Prisma.Decimal(0);
  for (const net of checks.values()) collected = collected.plus(net);
  total = total.plus(collected);
  return {
    visits: visits.size,
    pricedVisits,
    amount: pricedVisits ? Number(total.toFixed(2)) : null,
    collectedAmount: checks.size ? Number(collected.toFixed(2)) : null,
    status: !visits.size
      ? 'NO_VISIT'
      : !pricedVisits
        ? 'NOT_REPORTED'
        : pricedVisits < visits.size
          ? 'PARTIAL'
          : 'COMPLETE',
  };
}

function increment(target: Record<string, number>, key: string): void {
  target[key] = (target[key] ?? 0) + 1;
}

function isPricedUsage(metadata: unknown, estimatedCost: Prisma.Decimal): boolean {
  if (metadata && typeof metadata === 'object') {
    const status = (metadata as Record<string, unknown>).costStatus;
    if (status === 'PRICED') return true;
    if (status === 'UNPRICED') return false;
  }
  return !estimatedCost.isZero();
}

/**
 * Rebuilds the campaign view from immutable audience, message, link and
 * conversion rows. The result contains counters only; no contact data leaves
 * this service.
 */
/** Réservations et couverts associés, pour plusieurs campagnes en une lecture. Même règle que le rapport. */
export async function getCampaignReservationTotals(
  restaurantId: string,
  campaignIds: string[],
): Promise<Map<string, { reservations: number; covers: number }>> {
  const conversions = await db.marketingConversion.findMany({
    where: {
      campaignId: { in: campaignIds },
      active: true,
      conversionType: MarketingConversionType.RESERVATION_CREATED,
      OR: [{ reservationId: null }, { reservation: { is: { restaurantId } } }],
    },
    select: { campaignId: true, reservationId: true, reservation: { select: { partySize: true } } },
  });
  const totals = new Map<string, { reservations: number; covers: number }>();
  const counted = new Set<string>();
  for (const conversion of conversions) {
    if (!conversion.campaignId) continue;
    const total = totals.get(conversion.campaignId) ?? { reservations: 0, covers: 0 };
    total.reservations++;
    const key = `${conversion.campaignId}:${conversion.reservationId}`;
    if (conversion.reservationId && !counted.has(key)) {
      counted.add(key);
      total.covers += conversion.reservation?.partySize ?? 0;
    }
    totals.set(conversion.campaignId, total);
  }
  return totals;
}

export async function getMarketingCampaignReport(args: {
  restaurantId: string;
  campaignId: string;
}): Promise<MarketingCampaignReport> {
  const campaign = await db.marketingCampaign.findFirst({
    where: { id: args.campaignId, restaurantId: args.restaurantId },
    select: {
      id: true,
      name: true,
      channel: true,
      status: true,
      audienceCount: true,
      createdAt: true,
      completedAt: true,
      startedAt: true,
      targetServiceStart: true,
      targetServiceEnd: true,
      segmentId: true,
      lastErrorCode: true,
    },
  });
  if (!campaign) throw new Error('CAMPAIGN_NOT_FOUND');

  const [audience, messages, links, conversions] = await Promise.all([
    db.campaignAudienceMember.findMany({
      where: { campaignId: campaign.id },
      select: { customerId: true, inclusionReason: true, snapshot: true },
    }),
    db.campaignMessage.findMany({
      where: { campaignId: campaign.id },
      select: { id: true, status: true, errorCode: true, acceptedAt: true },
    }),
    db.marketingAttributionLink.findMany({
      where: { campaignId: campaign.id },
      select: { clickedAt: true },
    }),
    db.marketingConversion.findMany({
      where: {
        campaignId: campaign.id,
        OR: [{ reservationId: null }, { reservation: { is: { restaurantId: args.restaurantId } } }],
      },
      select: {
        customerId: true,
        reservationId: true,
        conversionType: true,
        active: true,
        reservation: {
          select: {
            estimatedRevenue: true,
            partySize: true,
            ...visitRevenueSelect(args.restaurantId),
          },
        },
      },
    }),
  ]);

  const statusCounts: Record<string, number> = {};
  for (const message of messages ?? []) increment(statusCounts, message.status);
  const customerIds = (audience ?? []).map((member) => member.customerId);
  const optOutEvents =
    customerIds.length === 0
      ? []
      : await db.marketingPermissionEvent.findMany({
          where: {
            restaurantId: args.restaurantId,
            customerId: { in: customerIds },
            status: 'OPTED_OUT',
            occurredAt: { gte: campaign.createdAt },
          },
          select: { customerId: true },
        });
  const unsubscribed = new Set((optOutEvents ?? []).map((event) => event.customerId)).size;

  let reservationsCreated = 0;
  let visitsHonored = 0;
  let activeConversions = 0;
  const coversByReservation = new Map<string, number>();
  let estimatedRevenue = 0;
  let confirmedRevenue = 0;
  const revenueByReservation = new Map<string, { estimated: number; confirmed: number }>();
  for (const conversion of conversions ?? []) {
    if (conversion.active) activeConversions++;
    if (
      conversion.active &&
      conversion.conversionType === MarketingConversionType.RESERVATION_CREATED
    ) {
      reservationsCreated++;
      if (conversion.reservationId) {
        coversByReservation.set(conversion.reservationId, conversion.reservation?.partySize ?? 0);
      }
    }
    if (
      conversion.active &&
      conversion.conversionType === MarketingConversionType.RESERVATION_HONORED
    ) {
      visitsHonored++;
    }
    if (conversion.active) {
      // A reservation can have both CREATED and HONORED conversions. Revenue
      // belongs to the reservation and must be counted once in the report.
      const revenueKey =
        conversion.reservationId ?? `${conversion.customerId}:${conversion.conversionType}`;
      const currentRevenue = revenueByReservation.get(revenueKey);
      const estimated = amount(conversion.reservation?.estimatedRevenue);
      const confirmed = amount(conversion.reservation?.confirmedRevenue);
      revenueByReservation.set(revenueKey, {
        estimated: Math.max(currentRevenue?.estimated ?? 0, estimated),
        confirmed: Math.max(currentRevenue?.confirmed ?? 0, confirmed),
      });
    }
  }
  for (const revenue of revenueByReservation.values()) {
    estimatedRevenue += revenue.estimated;
    confirmedRevenue += revenue.confirmed;
  }

  const clicked = (links ?? []).filter((link) => link.clickedAt !== null).length;
  const pending =
    (statusCounts[MarketingMessageStatus.PENDING] ?? 0) +
    (statusCounts[MarketingMessageStatus.SENDING] ?? 0);
  const excludedBeforeSend = statusCounts[MarketingMessageStatus.CANCELLED] ?? 0;

  const messageIds = (messages ?? []).map((message) => message.id);
  const usageEvents = messageIds.length
    ? await db.usageEvent.findMany({
        where: {
          restaurantId: args.restaurantId,
          sourceType: 'marketing_campaign',
          sourceId: { in: messageIds },
        },
        select: { estimatedCost: true, metadata: true },
      })
    : [];
  const usageCost = (usageEvents ?? []).reduce(
    (sum, event) => sum.add(event.estimatedCost),
    new Prisma.Decimal(0),
  );
  const pricedUsage = (usageEvents ?? []).filter((event) =>
    isPricedUsage(event.metadata, event.estimatedCost),
  ).length;
  const unpricedUsage = (usageEvents ?? []).length - pricedUsage;
  const costStatus: MarketingCampaignReport['cost']['status'] =
    usageEvents.length === 0
      ? 'NOT_AVAILABLE'
      : unpricedUsage === 0
        ? 'PRICED'
        : pricedUsage === 0
          ? 'UNPRICED'
          : 'PARTIAL';

  // Une annonce à un groupe choisi vise aussi un service, mais n'a pas de témoin à comparer.
  const serviceFill = campaign.segmentId
    ? undefined
    : await serviceFillReport({
        restaurantId: args.restaurantId,
        startedAt: campaign.startedAt,
        targetServiceStart: campaign.targetServiceStart,
        targetServiceEnd: campaign.targetServiceEnd,
        truncated: (STOPPED_SERVICE_CODES as readonly (string | null)[]).includes(
          campaign.lastErrorCode,
        ),
        members: audience ?? [],
      });

  return {
    campaign: {
      id: campaign.id,
      name: campaign.name,
      channel: campaign.channel,
      status: campaign.status,
      createdAt: campaign.createdAt,
      completedAt: campaign.completedAt,
    },
    audience: {
      captured: audience?.length ?? 0,
      eligible: campaign.audienceCount,
      excludedBeforeSend,
      excludedReasons: excludedReasons(messages ?? []),
    },
    delivery: {
      pending,
      accepted: statusCounts[MarketingMessageStatus.ACCEPTED] ?? 0,
      sent: statusCounts[MarketingMessageStatus.SENT] ?? 0,
      delivered: statusCounts[MarketingMessageStatus.DELIVERED] ?? 0,
      failed: statusCounts[MarketingMessageStatus.FAILED] ?? 0,
      cancelled: excludedBeforeSend,
      bounced: statusCounts[MarketingMessageStatus.BOUNCED] ?? 0,
      complained: statusCounts[MarketingMessageStatus.COMPLAINED] ?? 0,
      clicked,
      unsubscribed,
      outcomes: deliveryOutcomes(messages ?? [], campaign.status),
    },
    attribution: {
      reservationsCreated,
      covers: [...coversByReservation.values()].reduce((sum, covers) => sum + covers, 0),
      visitsHonored,
      activeConversions,
      estimatedRevenue: Number(estimatedRevenue.toFixed(2)),
      confirmedRevenue: Number(confirmedRevenue.toFixed(2)),
      revenueCoverage: revenueCoverage(conversions ?? []),
    },
    cost: {
      amount: pricedUsage > 0 ? Number(usageCost.toFixed(6)) : null,
      currency: 'EUR',
      status: costStatus,
    },
    ...(serviceFill ? { serviceFill } : {}),
  };
}

export type ServiceFillGroup = {
  customers: number;
  covers: number;
  coversPerCustomer: number;
  /** Clients distincts ayant réservé le service visé. */
  reservedCustomers: number;
};

type TierGroup = { customers: number; reservedCustomers: number };

export type ServiceFillReport = {
  service: { start: Date; end: Date };
  treated: ServiceFillGroup;
  holdout: ServiceFillGroup;
  /** Couverts par client : destinataires moins témoin. */
  difference: number;
  /** Faux sous HOLDOUT_MIN_CUSTOMERS clients dans le témoin, ou si l'envoi a été tronqué. */
  conclusive: boolean;
  /** Preuve d'effet : conclusif, non tronqué, marge à 95 % au-dessus de 0 et 5 réservants par groupe. */
  proven: boolean;
  /** Part des clients qui ont réservé, destinataires moins témoin, en points (marge à 95 %). */
  effect: { difference: number; margin95: number } | null;
  /** Anciennes campagnes : les membres sans palier valide n'y figurent pas. */
  byTier: Partial<Record<FillTier, { treated: TierGroup; holdout: TierGroup }>>;
  /** Couverts par client sur 30 jours après l'envoi, tous services ; null avant l'échéance. */
  netEffect30d: {
    treatedCoversPerCustomer: number;
    holdoutCoversPerCustomer: number;
    difference: number;
  } | null;
  /** Envoi réduit : il s'est arrêté avant la fin. */
  truncated: boolean;
};

const NET_EFFECT_DAYS = 30;

const MIN_RESERVED_FOR_PROOF = 5;

function tierOfSnapshot(snapshot: unknown): FillTier | null {
  const tier = (snapshot as { tier?: unknown } | null)?.tier;
  return typeof tier === 'string' && Object.hasOwn(TIER_PROBABILITY, tier)
    ? (tier as FillTier)
    : null;
}

/**
 * Couverts réservés pour le service visé, par client, pour les destinataires et pour le témoin. Les
 * réservations comptées sont celles créées entre l'envoi et la fin du service ; téléphone compris.
 */
async function serviceFillReport(args: {
  restaurantId: string;
  startedAt: Date | null;
  targetServiceStart: Date | null;
  targetServiceEnd: Date | null;
  truncated: boolean;
  members: Array<{ customerId: string; inclusionReason: string; snapshot?: unknown }>;
}): Promise<ServiceFillReport | undefined> {
  const { startedAt, targetServiceStart: start, targetServiceEnd: end } = args;
  if (!start || !end) return undefined;
  const isHoldout = (member: { inclusionReason: string }) =>
    member.inclusionReason === HOLDOUT_INCLUSION_REASON;
  const treatedIds = new Set(
    args.members.filter((member) => !isHoldout(member)).map((member) => member.customerId),
  );
  const holdoutIds = new Set(args.members.filter(isHoldout).map((member) => member.customerId));
  const states = [...ACTIVE_RESERVATION_STATES, 'HONORED'] as const;
  const customerIds = args.members.map((member) => member.customerId);
  // Pas encore envoyée : aucune réservation ne peut être attribuée à l'envoi.
  const rows =
    startedAt && args.members.length > 0
      ? await db.reservation.findMany({
          where: {
            restaurantId: args.restaurantId,
            isTest: false,
            customerId: { in: customerIds },
            state: { in: [...states] },
            reservedAt: { gte: start, lt: end },
            createdAt: { gte: startedAt, lt: end },
          },
          select: { customerId: true, partySize: true },
        })
      : [];
  const reserved = new Set(rows.flatMap((row) => (row.customerId ? [row.customerId] : [])));
  const group = (ids: Set<string>): ServiceFillGroup => {
    const covers = rows.reduce(
      (sum, row) => (row.customerId && ids.has(row.customerId) ? sum + row.partySize : sum),
      0,
    );
    const coversPerCustomer = ids.size === 0 ? 0 : covers / ids.size;
    return {
      customers: ids.size,
      covers,
      coversPerCustomer: Number(coversPerCustomer.toFixed(2)),
      reservedCustomers: [...ids].filter((id) => reserved.has(id)).length,
    };
  };
  const treated = group(treatedIds);
  const holdout = group(holdoutIds);

  let effect: ServiceFillReport['effect'] = null;
  let aboveZero = false;
  // Brouillon (jamais envoyé) : aucun effet à mesurer, ni « entre 0 et 0 points ».
  if (startedAt && treated.customers > 0 && holdout.customers > 0) {
    const p1 = treated.reservedCustomers / treated.customers;
    const p2 = holdout.reservedCustomers / holdout.customers;
    const margin =
      1.96 * Math.sqrt((p1 * (1 - p1)) / treated.customers + (p2 * (1 - p2)) / holdout.customers);
    aboveZero = (p1 - p2) * 100 - margin * 100 > 0;
    effect = {
      difference: Number(((p1 - p2) * 100).toFixed(1)),
      margin95: Number((margin * 100).toFixed(1)),
    };
  }

  const byTier: ServiceFillReport['byTier'] = {};
  for (const member of args.members) {
    const tier = tierOfSnapshot(member.snapshot);
    if (!tier) continue;
    const entry = (byTier[tier] ??= {
      treated: { customers: 0, reservedCustomers: 0 },
      holdout: { customers: 0, reservedCustomers: 0 },
    });
    const side = isHoldout(member) ? entry.holdout : entry.treated;
    side.customers += 1;
    if (reserved.has(member.customerId)) side.reservedCustomers += 1;
  }

  // Effet net : mêmes clients, tous services, 30 jours après l'envoi, une fois l'échéance passée.
  // Une campagne tronquée (service rempli) ne sert pas de mesure.
  let netEffect30d: ServiceFillReport['netEffect30d'] = null;
  if (startedAt && !args.truncated && treated.customers > 0 && holdout.customers > 0) {
    const deadline = new Date(startedAt.getTime() + NET_EFFECT_DAYS * 24 * 3600_000);
    if (deadline <= new Date()) {
      const netRows = await db.reservation.findMany({
        where: {
          restaurantId: args.restaurantId,
          isTest: false,
          customerId: { in: customerIds },
          state: { in: [...states] },
          reservedAt: { gte: startedAt, lt: deadline },
          createdAt: { gte: startedAt },
        },
        select: { customerId: true, partySize: true },
      });
      const perCustomer = (ids: Set<string>) =>
        Number(
          (
            netRows.reduce(
              (sum, row) => (row.customerId && ids.has(row.customerId) ? sum + row.partySize : sum),
              0,
            ) / ids.size
          ).toFixed(2),
        );
      const treatedCovers = perCustomer(treatedIds);
      const holdoutCovers = perCustomer(holdoutIds);
      netEffect30d = {
        treatedCoversPerCustomer: treatedCovers,
        holdoutCoversPerCustomer: holdoutCovers,
        difference: Number((treatedCovers - holdoutCovers).toFixed(2)),
      };
    }
  }

  const conclusive = holdout.customers >= HOLDOUT_MIN_CUSTOMERS && !args.truncated;
  return {
    service: { start, end },
    treated,
    holdout,
    difference: Number((treated.coversPerCustomer - holdout.coversPerCustomer).toFixed(2)),
    conclusive,
    proven:
      conclusive &&
      aboveZero &&
      treated.reservedCustomers >= MIN_RESERVED_FOR_PROOF &&
      holdout.reservedCustomers >= MIN_RESERVED_FOR_PROOF,
    effect,
    byTier,
    netEffect30d,
    truncated: args.truncated,
  };
}
