/**
 * Contrat partagé du centre de décisions V1 (agrégation en lecture, sans table).
 *
 * Une décision n'est jamais créée ici : elle est dérivée d'une source de vérité
 * (Message, Reservation, ReputationRecoveryTask, MarketingCampaign, recommandation
 * Service Copilot). L'identifiant est stable et dérivé de la source, pour qu'une
 * nouvelle lecture après résolution retrouve le même objet ou le voie disparaître.
 */

export const DECISION_CATEGORIES = ['ACTION_REQUIRED', 'SUGGESTION', 'INFORMATION'] as const;
export type DecisionCategory = (typeof DECISION_CATEGORIES)[number];

export const DECISION_DOMAINS = [
  'calls',
  'reservations',
  'reputation',
  'marketing',
  'floor_plan',
] as const;
export type DecisionDomain = (typeof DECISION_DOMAINS)[number];

export const DECISION_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type DecisionPriority = (typeof DECISION_PRIORITIES)[number];

export type DecisionAction =
  | {
      type: 'link';
      label: string;
      href: string;
    }
  | {
      type: 'api';
      label: string;
      method: 'POST' | 'PATCH' | 'DELETE';
      path: string;
      body?: Record<string, unknown>;
      /** Une action qui modifie l'état source demande une confirmation explicite côté UI. */
      requiresConfirmation: boolean;
    };

/** Valeurs de contexte strictement scalaires : pas d'objet libre, pas de PII inutile. */
export type DecisionContextValue = string | number | boolean | null;
export type DecisionContext = Record<string, DecisionContextValue>;

export interface Decision {
  /** Identifiant stable dérivé de la source (`domaine:type:clé`). */
  id: string;
  domain: DecisionDomain;
  /** Type métier stable dans le domaine (ex. `message_pending`, `campaign_ready`). */
  type: string;
  category: DecisionCategory;
  priority: DecisionPriority;
  title: string;
  summary: string | null;
  /** Pourquoi cette situation remonte, en une phrase factuelle. */
  reason: string;
  /** Date de création de la situation (source, ou dérivée explicitement documentée). */
  createdAt: string;
  /** Date/heure de service concernée, si elle existe. */
  serviceAt: string | null;
  /** Échéance réelle pour agir, si elle existe (jamais inventée). */
  dueAt: string | null;
  /** Date à partir de laquelle la situation n'est plus pertinente, si elle existe. */
  expiresAt: string | null;
  source: {
    type:
      | 'message'
      | 'reservation'
      | 'reputation_recovery_task'
      | 'marketing_campaign'
      | 'service_copilot_recommendation';
    id: string;
  };
  actions: DecisionAction[];
  context: DecisionContext;
}

export type DecisionSourceKey =
  | 'calls'
  | 'reservations'
  | 'reputation'
  | 'marketing'
  | 'floor_plan';

export type DecisionSourceAvailability =
  | 'available'
  | 'empty'
  | 'unavailable'
  | 'disabled'
  | 'forbidden';

export interface DecisionSourceStatus {
  key: DecisionSourceKey;
  availability: DecisionSourceAvailability;
  /** Nombre d'interventions nécessaires accessibles (null si source non disponible). */
  actionRequiredCount: number | null;
  /** Raison stable et courte pour disabled/forbidden/unavailable/partial. */
  reason: string | null;
  /** Vrai si une partie seulement de la source a pu être lue. */
  partial: boolean;
}

export interface DecisionSummary {
  generatedAt: string;
  timeZone: string;
  /** Vrai si toutes les sources accessibles ont répondu (une source désactivée par formule ne rend pas incomplet). */
  complete: boolean;
  actionRequiredCount: number;
  /** Premières décisions prioritaires de catégorie ACTION_REQUIRED (max 3). */
  priorities: Decision[];
  sources: DecisionSourceStatus[];
}

export interface DecisionList {
  generatedAt: string;
  timeZone: string;
  complete: boolean;
  /** Nombre total de décisions correspondant au filtre (avant pagination). */
  total: number;
  count: number;
  data: Decision[];
  pageInfo: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
  };
  sources: DecisionSourceStatus[];
}

export class DecisionCursorError extends Error {
  readonly code = 'INVALID_CURSOR';
  constructor() {
    super('INVALID_CURSOR');
    this.name = 'DecisionCursorError';
  }
}
