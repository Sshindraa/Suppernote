/**
 * Contrat et helpers purs du centre de décisions V1 (moteur existant).
 *
 * Source exclusive : `GET /decisions/summary` et `GET /decisions` (règles, priorités,
 * déduplication et permissions restent côté API). Aucune règle de priorité n'est recalculée ici :
 * ces helpers ne font que lire le contrat, présenter les libellés et dériver la simulation
 * « Voir l'impact » à partir des données déjà chargées (aucun appel réseau, aucune écriture).
 */
import {
  CONFIRMATION_UNAVAILABLE,
  CONFIRMATION_UNKNOWN,
  REQUEST_CHANGED,
  staleConfirmationMessage,
  unconfirmedMessage,
} from '@/lib/reservation-confirmation';
import {
  buildServiceSheetProjection,
  findServiceSheetRequest,
  type SheetReservationsState,
} from './service-sheet';
import { formatTimeInZone, serviceRange, type ServiceContextResponse } from './service-context';

export type DecisionPriority = 'critical' | 'high' | 'medium' | 'low';
export type DecisionCategory = 'ACTION_REQUIRED' | 'SUGGESTION' | 'INFORMATION';
export type DecisionDomain = 'calls' | 'reservations' | 'reputation' | 'marketing' | 'floor_plan';

export type DecisionLinkAction = { type: 'link'; label: string; href: string };
export type DecisionApiAction = {
  type: 'api';
  label: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  requiresConfirmation: boolean;
};
export type DecisionAction = DecisionLinkAction | DecisionApiAction;

export type Decision = {
  id: string;
  domain: DecisionDomain;
  type: string;
  category: DecisionCategory;
  priority: DecisionPriority;
  title: string;
  summary: string | null;
  reason: string;
  createdAt: string;
  serviceAt: string | null;
  dueAt: string | null;
  expiresAt: string | null;
  source: { type: string; id: string };
  actions: DecisionAction[];
  context: Record<string, string | number | boolean | null>;
};

export type DecisionSourceStatus = {
  key: string;
  availability: 'available' | 'empty' | 'unavailable' | 'disabled' | 'forbidden';
  actionRequiredCount: number | null;
  reason: string | null;
  partial: boolean;
};

export type DecisionSummary = {
  generatedAt: string;
  timeZone: string;
  complete: boolean;
  actionRequiredCount: number;
  priorities: Decision[];
  sources: DecisionSourceStatus[];
};

export type DecisionList = {
  generatedAt: string;
  timeZone: string;
  complete: boolean;
  total: number;
  count: number;
  data: Decision[];
  pageInfo: { limit: number; hasMore: boolean; nextCursor: string | null };
  sources: DecisionSourceStatus[];
};

const CATEGORIES: readonly DecisionCategory[] = ['ACTION_REQUIRED', 'SUGGESTION', 'INFORMATION'];
const PRIORITIES: readonly DecisionPriority[] = ['critical', 'high', 'medium', 'low'];
const DOMAINS: readonly DecisionDomain[] = [
  'calls',
  'reservations',
  'reputation',
  'marketing',
  'floor_plan',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isAction(value: unknown): value is DecisionAction {
  if (!isRecord(value) || typeof value.label !== 'string') return false;
  if (value.type === 'link') return typeof value.href === 'string';
  if (value.type === 'api') {
    return (
      (value.method === 'POST' || value.method === 'PATCH' || value.method === 'DELETE') &&
      typeof value.path === 'string' &&
      value.path.length > 0 &&
      typeof value.requiresConfirmation === 'boolean'
    );
  }
  return false;
}

function isDecision(value: unknown): value is Decision {
  if (!isRecord(value)) return false;
  const context = value.context;
  if (!isRecord(context)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.type === 'string' &&
    typeof value.title === 'string' &&
    typeof value.reason === 'string' &&
    typeof value.createdAt === 'string' &&
    (value.summary === null || typeof value.summary === 'string') &&
    (value.serviceAt === null || typeof value.serviceAt === 'string') &&
    (value.dueAt === null || typeof value.dueAt === 'string') &&
    (value.expiresAt === null || typeof value.expiresAt === 'string') &&
    DOMAINS.includes(value.domain as DecisionDomain) &&
    CATEGORIES.includes(value.category as DecisionCategory) &&
    PRIORITIES.includes(value.priority as DecisionPriority) &&
    isRecord(value.source) &&
    typeof value.source.type === 'string' &&
    typeof value.source.id === 'string' &&
    Array.isArray(value.actions) &&
    value.actions.every(isAction) &&
    Object.values(context).every(
      (item) =>
        item === null ||
        typeof item === 'string' ||
        typeof item === 'number' ||
        typeof item === 'boolean',
    )
  );
}

function isSourceStatus(value: unknown): value is DecisionSourceStatus {
  return (
    isRecord(value) &&
    typeof value.key === 'string' &&
    typeof value.availability === 'string' &&
    (value.actionRequiredCount === null || typeof value.actionRequiredCount === 'number') &&
    typeof value.partial === 'boolean'
  );
}

export function isDecisionSummaryResponse(value: unknown): value is DecisionSummary {
  return (
    isRecord(value) &&
    typeof value.generatedAt === 'string' &&
    typeof value.timeZone === 'string' &&
    typeof value.complete === 'boolean' &&
    typeof value.actionRequiredCount === 'number' &&
    Array.isArray(value.priorities) &&
    value.priorities.every(isDecision) &&
    Array.isArray(value.sources) &&
    value.sources.every(isSourceStatus)
  );
}

export function isDecisionListResponse(value: unknown): value is DecisionList {
  return (
    isRecord(value) &&
    typeof value.generatedAt === 'string' &&
    typeof value.timeZone === 'string' &&
    typeof value.complete === 'boolean' &&
    typeof value.total === 'number' &&
    typeof value.count === 'number' &&
    Array.isArray(value.data) &&
    value.data.every(isDecision) &&
    isRecord(value.pageInfo) &&
    typeof value.pageInfo.hasMore === 'boolean' &&
    (value.pageInfo.nextCursor === null || typeof value.pageInfo.nextCursor === 'string') &&
    Array.isArray(value.sources) &&
    value.sources.every(isSourceStatus)
  );
}

// — Libellés (lecture du contrat uniquement) ————————————————————————————————————————

const DOMAIN_LABELS: Record<DecisionDomain, string> = {
  calls: 'Appels',
  reservations: 'Réservations',
  reputation: 'Réputation',
  marketing: 'Campagnes',
  floor_plan: 'Salle',
};

export function decisionDomainLabel(domain: DecisionDomain): string {
  return DOMAIN_LABELS[domain];
}

/** « Demande pour 8 personnes à 20 h » quand le contrat porte le nombre et l'heure. */
export function decisionRequestLabel(
  decision: Decision,
  timeZone: string,
  guestName: string | null = null,
): string | null {
  if (decision.domain !== 'reservations' || decision.type !== 'manual_validation') return null;
  const partySize = positiveInt(decision.context.partySize);
  const atMs = decision.serviceAt ? Date.parse(decision.serviceAt) : NaN;
  if (!partySize || !Number.isFinite(atMs)) return null;
  const people = `${partySize} personne${partySize > 1 ? 's' : ''} à ${formatTimeInZone(atMs, timeZone)}`;
  return guestName ? `${guestName}, ${people}` : `Demande pour ${people}`;
}

const PRIORITY_LABELS: Record<DecisionPriority, string> = {
  critical: 'critique',
  high: 'haute',
  medium: 'moyenne',
  low: 'basse',
};

export function decisionPriorityLabel(priority: DecisionPriority): string {
  return PRIORITY_LABELS[priority];
}

export function isActionRequired(decision: Decision): boolean {
  return decision.category === 'ACTION_REQUIRED';
}

/** « Échéance : lundi 21 décembre à 20:00 » si le contrat porte une échéance. */
export function decisionDueLabel(decision: Decision, timeZone: string): string | null {
  if (!decision.dueAt) return null;
  const ms = Date.parse(decision.dueAt);
  if (!Number.isFinite(ms)) return null;
  const date = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone,
  }).format(new Date(ms));
  return `Échéance : ${date} à ${formatTimeInZone(ms, timeZone)}`;
}

// — Permissions (l'API reste le garde-fou ; l'UI n'offre aucune action hors rôle/capability) ——

export type DecisionActor = {
  role?: string | null;
  capabilities: Record<string, boolean> | null;
};

const DOMAIN_CAPABILITY: Partial<Record<DecisionDomain, string>> = {
  reservations: 'reservations.manage',
  reputation: 'reputation.feedback',
  marketing: 'marketing.campaigns',
  floor_plan: 'floorPlan.copilot',
};

export function isDecisionRoleBlocked(role: string | null | undefined): boolean {
  return role === 'STAFF' || role === 'READ_ONLY';
}

/** Fail-closed : rôle autorisé ET capability confirmée par `GET /entitlements` si requise. */
export function canUseDecisionActions(decision: Decision, actor: DecisionActor): boolean {
  if (isDecisionRoleBlocked(actor.role)) return false;
  const capability = DOMAIN_CAPABILITY[decision.domain];
  if (!capability) return true;
  return actor.capabilities !== null && actor.capabilities[capability] === true;
}

// — Actions du contrat ————————————————————————————————————————————————————————————

export function linkActions(decision: Decision): DecisionLinkAction[] {
  return decision.actions.filter((action): action is DecisionLinkAction => action.type === 'link');
}

export function apiActions(decision: Decision): DecisionApiAction[] {
  return decision.actions.filter((action): action is DecisionApiAction => action.type === 'api');
}

/**
 * La confirmation telle que le moteur l'annonce (`PATCH /reservations/:id`, gardé pour les anciens
 * clients) : rend l'identifiant de la réservation, ou `null` au moindre écart avec sa source.
 */
function confirmationId(decision: Decision, action: DecisionApiAction): string | null {
  const id = decision.source.id;
  const body = action.body ?? {};
  return decision.domain === 'reservations' &&
    decision.type === 'manual_validation' &&
    decision.source.type === 'reservation' &&
    /^[\w-]+$/.test(id) &&
    decision.id === `reservations:manual_validation:${id}` &&
    action.method === 'PATCH' &&
    action.path === `/reservations/${id}` &&
    Object.keys(body).length === 1 &&
    body.status === 'CONFIRMED'
    ? id
    : null;
}

export function reservationConfirmAction(decision: Decision): DecisionApiAction | null {
  return apiActions(decision).find((action) => confirmationId(decision, action)) ?? null;
}

/** L'action annonce l'heure qu'elle confirme : « Confirmer à 20 h 05 ». */
export function decisionActionLabel(
  decision: Decision,
  action: DecisionApiAction,
  timeZone: string,
): string {
  const atMs = decision.serviceAt ? Date.parse(decision.serviceAt) : NaN;
  if (action !== reservationConfirmAction(decision) || !Number.isFinite(atMs)) return action.label;
  return `Confirmer à ${formatTimeInZone(atMs, timeZone)}`;
}

/** Ce que le restaurateur a sous les yeux : si l'un de ces éléments change, il doit relire. */
export function requestFingerprint(decision: Decision): string {
  return [decision.id, decision.serviceAt, decision.context.partySize].join('|');
}

/**
 * Seule porte de la confirmation depuis la feuille de service, partagée par l'affichage du bouton
 * et par son gestionnaire : heure demandée affichée, droits acquis, heure encore à venir.
 */
export function confirmableAction(
  decision: Decision,
  impact: ImpactSimulation | null,
  options: { canAct: boolean; nowMs: number },
): DecisionApiAction | null {
  const atMs = decision.serviceAt ? Date.parse(decision.serviceAt) : NaN;
  if (!impact || impact.isAlternative || !options.canAct) return null;
  if (!Number.isFinite(atMs) || atMs <= options.nowMs) return null;
  return reservationConfirmAction(decision);
}

export type DecisionApiClient = {
  post: <T = unknown>(path: string, body?: unknown) => Promise<T>;
  patch: <T = unknown>(path: string, body?: unknown) => Promise<T>;
  del: <T = unknown>(path: string) => Promise<T>;
};

export const REQUEST_GONE = 'Cette demande n’attend plus de réponse. Rien n’a été confirmé.';

export {
  CONFIRMATION_UNAVAILABLE,
  CONFIRMATION_UNKNOWN,
  REQUEST_CHANGED,
  staleConfirmationMessage,
};

export function readRequiredMessage(decision: Decision, error: unknown): string | null {
  return decision.domain === 'reservations' ? unconfirmedMessage(error) : null;
}

/**
 * Exécute l'action telle que le contrat la décrit. Tout ce qui touche à une réservation passe par
 * la confirmation dédiée, avec les faits que la personne a lus (`decision`) : jamais de PATCH.
 */
export async function executeDecisionApiAction(
  client: DecisionApiClient,
  decision: Decision,
  action: DecisionApiAction,
): Promise<void> {
  if (decision.domain === 'reservations' || /^\/*reservations\b/.test(action.path)) {
    const id = confirmationId(decision, action);
    const partySize = positiveInt(decision.context.partySize);
    if (!id || !decision.serviceAt || !partySize) {
      throw new Error('Impossible de vérifier la demande. Rien n’a été confirmé.');
    }
    await client.post(`/reservations/${id}/confirm`, {
      expected: { startsAt: decision.serviceAt, partySize },
    });
    return;
  }
  if (action.method === 'POST') await client.post(action.path, action.body);
  else if (action.method === 'PATCH') await client.patch(action.path, action.body);
  else await client.del(action.path);
}

export function decisionResolvedMessage(decision: Decision): string {
  if (decision.domain === 'reservations') return 'Réservation confirmée.';
  if (decision.domain === 'calls') return 'Message marqué comme traité.';
  return 'Action enregistrée.';
}

export function decisionAffectsServiceContext(decision: Decision): boolean {
  return decision.domain === 'reservations';
}

// — Simulation « Voir l'impact » (dérivée côté client, sans écriture) ————————————————

export type TimelineSimulation = {
  serviceId: string;
  slotIndex: number;
  covers: number;
  originalSlotIndex: number;
  /** Autres heures encore proposables, choisies directement sur la frise. */
  selectableSlotIndexes: number[];
};

export type ImpactPeak = {
  covers: number;
  times: string[];
  changed: boolean;
};

export type ImpactSimulation = {
  decisionId: string;
  reservationId: string | null;
  partySize: number;
  timeLabel: string;
  serviceId: string;
  serviceLabel: string;
  coversBefore: number;
  coversAfter: number;
  windowBefore: number;
  windowAfter: number;
  slotIndex: number;
  slotLabel: string;
  originalSlotIndex: number;
  compareSlotIndex: number;
  isAlternative: boolean;
  originalTimeLabel: string;
  compareTimeLabel: string;
  compareSlotLabel: string;
  peak: ImpactPeak | null;
  sameMinuteCovers: number | null;
  hour: {
    startLabel: string;
    endLabel: string;
    coversBefore: number;
    coversAfter: number;
  } | null;
  alternatives: Array<{ index: number; label: string; startMs: number }>;
  detailComplete: boolean;
  timeline: TimelineSimulation;
};

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Calcule l'impact d'accepter une demande de réservation à partir des seules données déjà
 * chargées (`decision.context.partySize`, `serviceAt`, `service-context.services[]`, et le
 * détail optionnel des réservations du jour pour les groupes et les heures exactes).
 *
 * - `coversBefore` = couverts réservés du service (`confirmedForService`) : la demande `PENDING`
 *   n'y figure pas, elle est ajoutée une seule fois (aucun double comptage).
 * - Le pic est recalculé uniquement depuis les fenêtres d'arrivée réelles ; sans fenêtres, il est
 *   omis (aucune ligne inventée).
 * - Les arrivées à la même minute ne sont calculées que si les minutes exactes sont connues et que
 *   le détail des groupes couvre la fenêtre ; sinon elles restent `null`.
 * - Une comparaison à un autre horaire ne modifie jamais l'heure d'origine de la demande.
 * - Aucune capacité/disponibilité n'est déduite ni affichée : c'est une variation arithmétique
 *   hors vérification de disponibilité. Aucun réseau, aucune écriture.
 */
export function buildImpactSimulation(
  decision: Decision,
  context: ServiceContextResponse | null,
  options: {
    reservations?: SheetReservationsState | null;
    compareSlotIndex?: number | null;
    nowMs?: number;
  } = {},
): ImpactSimulation | null {
  const request = findServiceSheetRequest(decision, context);
  if (!context || !request) return null;
  const projection = buildServiceSheetProjection({
    request,
    context,
    reservations: options.reservations,
    compareSlotIndex: options.compareSlotIndex,
    nowMs: options.nowMs,
  });
  if (!projection) return null;

  return {
    decisionId: projection.request.decisionId,
    reservationId: projection.request.reservationId,
    partySize: projection.request.partySize,
    timeLabel: projection.originalTimeLabel,
    serviceId: projection.serviceId,
    serviceLabel: projection.serviceLabel,
    coversBefore: projection.coversBefore,
    coversAfter: projection.coversAfter,
    windowBefore: projection.windowBefore,
    windowAfter: projection.windowAfter,
    slotIndex: projection.compareSlotIndex,
    slotLabel: projection.compareSlotLabel,
    originalSlotIndex: projection.originalSlotIndex,
    compareSlotIndex: projection.compareSlotIndex,
    isAlternative: projection.isAlternative,
    originalTimeLabel: projection.originalTimeLabel,
    compareTimeLabel: projection.compareTimeLabel,
    compareSlotLabel: projection.compareSlotLabel,
    peak: projection.peak,
    sameMinuteCovers: projection.sameMinuteCovers,
    hour: projection.hour,
    alternatives: projection.alternatives,
    detailComplete: projection.detailComplete,
    timeline: {
      serviceId: projection.timeline.serviceId,
      slotIndex: projection.timeline.slotIndex,
      covers: projection.timeline.covers,
      originalSlotIndex: projection.originalSlotIndex,
      selectableSlotIndexes: projection.alternatives.map((slot) => slot.index),
    },
  };
}
