/**
 * Ce que recevrait la future page Marketing. Tout est calculé à la lecture depuis les campagnes
 * existantes : aucun état n'est enregistré ici, la campagne reste la seule source de vérité.
 */

/** Un obstacle certain, un changement à relire, une vérification impossible, ou un simple constat. */
export type Level = 'OBSTACLE' | 'A_RELIRE' | 'INVERIFIABLE' | 'OBSERVATION';

export type DecisionKind = 'PRIX' | 'DATES';

/** Le point précis qu'un « Garder » réglerait, et l'empreinte de ce que le gérant a sous les yeux. */
export type DecisionRef = { kind: DecisionKind; subject: string; circumstances: string };

/** Un choix « Garder » encore valable, montré sur son annonce. */
export type Kept = { kind: DecisionKind; subject: string; label: string; decidedAt: string };

export type Finding = {
  code: string;
  level: Level;
  fact: string;
  /** Ce qui ferait tomber ce constat. */
  obsoleteWhen: string;
  /** `PRIX_DIFFERENT` : les montants écrits et celui de la carte en ligne. */
  price?: {
    dish: string;
    current: string;
    written: string[];
    /** Ce que la correction changerait ; `null` quand elle n'est pas sûre. */
    changes?: Array<{ label: string; before: string; after: string }> | null;
  };
  /** Présent quand « Garder » est possible. */
  decision?: DecisionRef;
};

export type EngagementState =
  | 'EN_PREPARATION'
  | 'PRETE'
  | 'DECISION_EN_ATTENTE'
  | 'PROGRAMMEE'
  | 'EN_ENVOI'
  | 'SUSPENDUE'
  | 'A_REPROGRAMMER'
  | 'OBSOLETE'
  | 'TERMINEE'
  | 'EN_ECHEC'
  | 'ABANDONNEE';

/** Uniquement des routes qui existent déjà. */
export type Action = {
  code: 'MODIFIER' | 'PROGRAMMER' | 'DEPROGRAMMER' | 'REPRENDRE' | 'ABANDONNER' | 'VOIR_RESULTATS';
  label: string;
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
};

export type Source = {
  type: 'marketing_campaign';
  id: string;
  status: string;
  lastErrorCode: string | null;
};

export type Engagement = {
  id: string;
  title: string;
  state: EngagementState;
  source: Source;
  plannedSendAt: string | null;
  service: { date: string; service: 'midi' | 'soir' } | null;
  /** Dernier moment utile pour agir, quand on le connaît. */
  deadline: { at: string; reason: string } | null;
  /** `expected` : une fois partis les envois programmés avant celui-ci (un par client sur 7 jours). */
  audience: {
    captured: number;
    reachable: number;
    expected?: number;
    /** Annonces programmées qui partent avant et prennent une partie de ce public. */
    takenBy?: string[];
    excluded: Record<string, number>;
  } | null;
  /** Le recoupement qui réduit la prévision, même une fois la décision prise. */
  limit?: Conflict;
  /** Envoi arrêté : ce que sont devenus ses messages. */
  delivery?: { accepted: number; toVerify: number; notSent: number };
  findings: Finding[];
  actions: Action[];
  kept?: Kept[];
};

export type ArbitrationOption = {
  code: 'PRIVILEGIER_A' | 'PRIVILEGIER_B' | 'PARTAGER' | 'REPORTER' | 'REUNIR';
  label: string;
  /** `REPORTER` : la date proposée. */
  at?: string;
  /** Destinataires de chaque annonce ; `null` quand l'option est impossible. */
  reach: { a: number; b: number; people: number } | null;
  consequence: string;
};

export type Conflict = {
  id: string;
  a: { id: string; title: string; sendAt: string; alone: number };
  b: { id: string; title: string; sendAt: string; alone: number };
  shared: number;
  /** Vrai : sans choix, l'une des deux n'atteint presque personne. */
  significant: boolean;
  /** Ce qui se passe si personne ne choisit : la règle d'envoi existante. */
  withoutChoice: string;
  options: ArbitrationOption[];
  /** Présent quand « Garder les dates » est possible. */
  decision?: DecisionRef;
};

export type Proposal = {
  /** Stable d'un jour à l'autre : campagne et motif. */
  id: string;
  title: string;
  facts: string[];
  deadline: Engagement['deadline'];
  source: Source | { type: 'audience_overlap' | 'shared_cause'; ids: string[] };
  kind: 'BLOCAGE' | 'ECHEANCE' | 'FACULTATIF' | 'ANCIENNE';
  actions: Action[];
  obsoleteWhen: string[];
  /** Explication détaillée, affichée sur demande. */
  details: { findings?: Finding[]; conflict?: Conflict };
};

export type Result = {
  id: string;
  title: string;
  status: string;
  accepted: number;
  notSent: number;
  reservations: number;
  covers: number;
};

export type StudioReading = {
  asOf: string;
  sendsOpen: boolean;
  main: Proposal | null;
  decisions: Proposal[];
  /** Annonces programmées, sans rien à décider. */
  upcoming: Engagement[];
  drafts: Engagement[];
  /** Annonces que le Studio laisse tranquilles. */
  untouched: string[];
  attention: Array<Finding & { engagementId: string }>;
  abandoned: Array<{ id: string; title: string; at: string }>;
  results: Result[];
  /** Une phrase quand il n'y a rien à faire ; jamais une recommandation. */
  quiet: string | null;
  /** Ce que les données actuelles ne permettent pas de vérifier. */
  notCovered: string[];
};
