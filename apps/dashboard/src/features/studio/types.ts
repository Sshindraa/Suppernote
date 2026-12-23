/**
 * Suppernote Studio — contrats internes du lot A.
 * Fonctions pures, aucun appel réseau, aucun fournisseur réel.
 */

export type StudioIntent = 'FILL_SERVICE' | 'ANNOUNCE_NEWS';
export type StudioOrigin = 'PROACTIVE' | 'REQUESTED';
export type StudioChannel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type StudioCheckpoint = 'J_MINUS_2' | 'J_MINUS_1' | 'H_MINUS_2';

export type StudioAccess = {
  canView: boolean;
  canWrite: boolean;
  sameScope: boolean;
};

export type StudioServiceFacts = {
  id: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  currentConfirmed: number;
  bookableForTwo: boolean;
  bookingLinkVerified: boolean;
  configurationChanged: boolean;
  closed: boolean;
  isFull: boolean;
};

export type StudioEvidence = {
  ref: string;
  checkpoint: StudioCheckpoint;
  observedAt: string;
  confirmed?: number;
  pending?: number;
  pendingKind?: 'NONE' | 'HUMAN_VALIDATION' | 'CARD_GUARANTEE' | 'MIXED';
  comparableConfirmed?: number[];
  sourceMissing?: boolean;
};

export type StudioOffer = {
  ref: string;
  title: string;
  confirmedFor?: string | null;
  validUntil?: string | null;
  confirmed?: boolean;
  /** Offre de type menu : prix confirmé en centimes, `null` s’il n’est pas confirmé. */
  priceCents?: number | null;
};

export type StudioAudience = {
  channel: StudioChannel;
  eligibleCount: number;
  version: number;
};

export type StudioEquivalentCampaign = {
  status: 'DRAFT' | 'SENT';
  id?: string;
  accessible?: boolean;
};

export type StudioPolicy = {
  canPrepare: boolean;
  frequencyAllowed: boolean;
  hasEquivalent?: boolean;
  dismissed?: boolean;
  dismissedOccurrences?: string[];
  equivalentCampaign?: StudioEquivalentCampaign | null;
};

export type StudioCreativeFacts = {
  generationRequested?: boolean;
  processingConsent?: boolean;
  clientSupplementCents?: number;
  generationIncluded?: boolean;
  visualRights?: Record<
    string,
    { allowed: boolean; rightsValid: boolean; supports?: SupportRights }
  >;
};

/** Support de rendu, distinct du canal : l'affiche est un aperçu d'une campagne e-mail. */
export type VisualSupport = 'email' | 'poster';
export type SupportRight = 'allowed' | 'denied' | 'withdrawn' | 'unknown';
export type SupportRights = Partial<Record<VisualSupport, SupportRight>>;

export type StudioContext = {
  scope: string;
  houseId: string;
  houseName: string;
  intent: StudioIntent;
  origin: StudioOrigin;
  asOf: string;
  channel: StudioChannel;
  access: StudioAccess;
  service: StudioServiceFacts;
  evidence?: StudioEvidence;
  offer?: StudioOffer;
  audience: StudioAudience;
  policy: StudioPolicy;
  houseVersion: number;
  creativeVersion: number;
  creative?: StudioCreativeFacts;
  /** Brouillon/proposition déjà ouverts pour cette occurrence. */
  existingWork?: boolean;
};

export type StudioDecisionState =
  | 'SILENCE'
  | 'ATTENDRE'
  | 'EXAMINER'
  | 'QUESTION'
  | 'REPRENDRE'
  | 'PREPARER'
  | 'RETIRER'
  | 'ACCES_REFUSE'
  | 'ERREUR';

export type StudioDecisionFact = {
  id: string;
  label: string;
  value: string;
  detail?: string;
  sourceRef?: string;
};

export type StudioQuestion = {
  id: string;
  text: string;
  choices: Array<{ id: string; label: string }>;
};

export type StudioDecision = {
  state: StudioDecisionState;
  reasonCode: string;
  reasonLabel: string;
  summary: string;
  facts: StudioDecisionFact[];
  evidenceRefs: string[];
  offerRef: string | null;
  permissions: {
    canView: boolean;
    canWrite: boolean;
    canEditCreative: boolean;
    canRequestGeneration: boolean;
  };
  actions: Array<{ type: string; label: string; draftId?: string; questionId?: string }>;
  question?: StudioQuestion;
  draftId?: string;
  preserveWork: boolean;
  visualAllowed: boolean;
  nextReevaluationAt?: string;
  expiresAt?: string;
};

export type StudioDecisionMetrics = {
  externalCalls: 0;
  internalReads: number;
};
