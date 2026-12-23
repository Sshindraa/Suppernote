import type {
  StudioChannel,
  StudioContext,
  SupportRight,
  SupportRights,
  VisualSupport,
} from './types';
import type { StudioHouseProfile } from './fixtures';

export type VisualDirectionId = 'affiche' | 'gravure' | 'assiette' | 'texte';

export type VisualOption = {
  id: VisualDirectionId;
  label: string;
  kind: 'illustration' | 'photo-study' | 'text';
  description: string;
  provenance: string;
  allowed: boolean;
  reason?: string;
  recommended: boolean;
};

export type CreativePlan = {
  visualAllowed: boolean;
  recommendedId: VisualDirectionId;
  selectedDefaultId: VisualDirectionId;
  options: VisualOption[];
  blockedIds: VisualDirectionId[];
  /** Ressources de la maison et du plat, sans droit établi sur ce support. */
  restricted: Partial<Record<VisualDirectionId, SupportRight>>;
  fallbackId: 'texte';
  invalidationMessage: string | null;
};

const DEFAULT_VISUALS: Array<{
  id: VisualDirectionId;
  label: string;
  kind: VisualOption['kind'];
  description: string;
  provenance: string;
}> = [
  {
    id: 'affiche',
    label: 'Affiche',
    kind: 'illustration',
    description: 'Fourchette et pâtes en deux encres, vermillon et papier crème.',
    provenance: 'Illustration de démonstration.',
  },
  {
    id: 'gravure',
    label: 'Gravure',
    kind: 'illustration',
    description: 'Truffe en coupe sur papier crème, trait fin et beaucoup de blanc.',
    provenance: 'Illustration de démonstration.',
  },
  {
    id: 'assiette',
    label: 'Assiette',
    kind: 'photo-study',
    description: 'Étude graphique de démonstration, sans texte, pour juger le cadrage.',
    provenance: 'Étude de démonstration — ne représente pas la photo du plat servi.',
  },
  {
    id: 'texte',
    label: 'Texte',
    kind: 'text',
    description: 'Invitation typographique sans photo, lisible même images bloquées.',
    provenance: 'Invitation sans image.',
  },
];

/**
 * Origine et autorisations déclarées de chaque ressource : la maison qui peut l'employer, les
 * plats qu'elle représente et le droit sur chaque support. Sans les trois, elle n'est pas montée.
 */
const CARMELO_TAGLIOLINI = {
  houseId: 'demo-carmelo',
  dishes: ['Tagliolini à la truffe blanche'],
  supports: { email: 'allowed', poster: 'allowed' } as SupportRights,
};
const VISUAL_RESOURCES: Record<
  Exclude<VisualDirectionId, 'texte'>,
  { houseId: string; dishes: string[]; supports: SupportRights }
> = {
  affiche: CARMELO_TAGLIOLINI,
  gravure: CARMELO_TAGLIOLINI,
  assiette: CARMELO_TAGLIOLINI,
};

function depictsOffer(id: VisualDirectionId, context: StudioContext): boolean {
  if (id === 'texte') return true;
  const resource = VISUAL_RESOURCES[id];
  const dish = context.offer?.title.trim().toLocaleLowerCase('fr-FR');
  return (
    resource.houseId === context.houseId &&
    resource.dishes.some((item) => item.toLocaleLowerCase('fr-FR') === dish)
  );
}

/** La préférence de maison ne s'applique qu'après consentement explicite et reste modifiable. */
export function buildCreativePlan(args: {
  house: StudioHouseProfile;
  context: StudioContext;
  housePreference?: VisualDirectionId | null;
  support?: VisualSupport;
}): CreativePlan {
  const { house, context, support = 'email' } = args;
  const visualAllowed = context.channel === 'EMAIL';
  const rights = context.creative?.visualRights ?? {};
  const blockedIds: VisualDirectionId[] = [];
  const restricted: CreativePlan['restricted'] = {};
  const compatible = DEFAULT_VISUALS.filter((visual) => {
    if (!depictsOffer(visual.id, context)) return false;
    if (visual.id === 'texte') return true;
    const declared = rights[visual.id]?.supports ?? VISUAL_RESOURCES[visual.id].supports;
    const right = declared[support] ?? 'unknown';
    if (right === 'allowed') return true;
    restricted[visual.id] = right;
    return false;
  });
  const candidates: VisualOption[] = compatible.map((visual) => {
    const override = rights[visual.id];
    let allowed = visual.id === 'texte' ? true : visualAllowed;
    let reason: string | undefined;
    if (visual.id !== 'texte' && !visualAllowed) {
      reason = 'Ce canal accepte le texte seul.';
    }
    if (override && (!override.allowed || !override.rightsValid)) {
      allowed = false;
      reason =
        override.rightsValid === false
          ? 'Droits d’usage expirés ou retirés : ce visuel ne peut pas être utilisé.'
          : 'Visuel non autorisé pour cette maison.';
    }
    if (!allowed && visual.id !== 'texte') blockedIds.push(visual.id);
    return {
      ...visual,
      allowed,
      ...(reason ? { reason } : {}),
      recommended: false,
    };
  });

  // Une ressource refusée (droits, canal) n'est ni proposée ni chargée.
  const options = candidates.filter((option) => option.allowed);

  const preferenceAllowed =
    args.housePreference &&
    options.some((option) => option.id === args.housePreference && option.allowed);
  const houseDefaultAllowed = options.some(
    (option) => option.id === house.defaultVisualId && option.allowed,
  );
  const recommendedId: VisualDirectionId = preferenceAllowed
    ? args.housePreference!
    : // Une préférence sans droit sur ce support donne le texte, pas une autre image.
      args.housePreference && restricted[args.housePreference]
      ? 'texte'
      : houseDefaultAllowed
        ? house.defaultVisualId
        : 'texte';
  const selectedDefaultId = recommendedId;
  const withRecommended = options.map((option) => ({
    ...option,
    recommended: option.id === recommendedId,
  }));

  return {
    visualAllowed,
    recommendedId,
    selectedDefaultId,
    options: withRecommended,
    blockedIds,
    restricted,
    fallbackId: 'texte',
    invalidationMessage:
      blockedIds.length > 0
        ? 'Certains visuels ne sont plus utilisables. Le repli typographique reste disponible ; les supports qui en dépendaient sont à revoir.'
        : null,
  };
}

export function resolveVisualSelection(args: {
  plan: CreativePlan;
  requestedId: VisualDirectionId | null | undefined;
}): { selectedId: VisualDirectionId; invalidated: boolean } {
  if (!args.requestedId) return { selectedId: args.plan.selectedDefaultId, invalidated: false };
  const option = args.plan.options.find((item) => item.id === args.requestedId);
  if (!option || !option.allowed) return { selectedId: 'texte', invalidated: true };
  return { selectedId: option.id, invalidated: false };
}

export function visualLabel(id: VisualDirectionId): string {
  return DEFAULT_VISUALS.find((item) => item.id === id)?.label ?? 'Texte';
}

export function visualProvenance(id: VisualDirectionId, plan: CreativePlan): string {
  return plan.options.find((item) => item.id === id)?.provenance ?? 'Invitation sans image.';
}

// ─── Contrôle de contenu / mise en page ──────────────────────────────────

export type ContentWarning = 'LIGNE_TRES_LONGUE' | 'MOT_TRES_LONG' | 'OBJET_LONG';

export type ContentValidation = {
  valid: boolean;
  warnings: ContentWarning[];
  message: string | null;
  longestLine: number;
  longestWord: number;
};

export function validateStudioContent(args: {
  subject: string;
  body: string;
  channel: StudioChannel;
  /** Vrai quand l'invitation écrit déjà les faits : le mot du gérant est facultatif. */
  bodyOptional?: boolean;
}): ContentValidation {
  const subject = args.subject.trim();
  const body = args.body.trim();
  const lines = args.body.split(/\r?\n/);
  const longestLine = Math.max(0, ...lines.map((line) => line.length));
  const words = args.body.split(/\s+/).filter(Boolean);
  const longestWord = Math.max(0, ...words.map((word) => word.length));
  const warnings: ContentWarning[] = [];
  if (longestLine >= 200) warnings.push('LIGNE_TRES_LONGUE');
  if (longestWord > 50) warnings.push('MOT_TRES_LONG');
  if (args.channel === 'EMAIL' && subject.length > 140) warnings.push('OBJET_LONG');
  const valid = subject.length > 0 && (args.bodyOptional === true || body.length > 0);
  return {
    valid,
    warnings,
    message:
      warnings.length === 0
        ? null
        : warnings.some((warning) => warning === 'LIGNE_TRES_LONGUE' || warning === 'MOT_TRES_LONG')
          ? 'Certaines lignes sont très longues : vérifiez la lisibilité sur téléphone. Le texte n’est pas coupé.'
          : 'L’objet est long : vérifiez qu’il reste lisible dans la boîte de réception.',
    longestLine,
    longestWord,
  };
}

// ─── Frontière fournisseur simulée (aucun réseau, aucun SDK) ──────────────

export type PublicCreativeStateName =
  | 'IDLE'
  | 'PREPARING'
  | 'READY'
  | 'FAILED'
  | 'UNCERTAIN'
  | 'CONSENT_REQUIRED';

export type PublicCreativeState = {
  creativeId: string;
  state: PublicCreativeStateName;
  canEditText: boolean;
  canRequestAnother: boolean;
  currentAssetId: string | null;
  supportRef: string;
  messageKey: string;
};

export type SimulatedProviderOutcome =
  | 'success'
  | 'pending'
  | 'failure'
  | 'lost_response'
  | 'late_old';

type InternalProviderJob = {
  providerName: string;
  providerUrl: string;
  providerJobId: string;
  rawError?: string;
  state: 'PENDING' | 'READY' | 'FAILED';
  assetId: string | null;
  baseVersion: number;
  selectionVersion: number;
  intentId: string;
};

export interface CreativeProvider {
  readonly internalProviderId: string;
  submit(input: {
    intentId: string;
    directionId: VisualDirectionId;
    baseVersion: number;
    selectionVersion: number;
    outcome: SimulatedProviderOutcome;
  }): Promise<InternalProviderJob>;
  findByIntent(intentId: string): Promise<InternalProviderJob | null>;
}

function opaqueRef(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `assist-${hash.toString(16).padStart(8, '0')}`;
}

export class SimulatedCreativeProvider implements CreativeProvider {
  /** Identifiant interne : jamais projeté vers l'écran. */
  readonly internalProviderId: string;
  private readonly jobs = new Map<string, InternalProviderJob>();
  private submitCount = 0;
  readonly internalProviderName: string;
  readonly internalProviderUrl: string;

  constructor(options: { id?: 'A' | 'B'; name?: string; url?: string } = {}) {
    this.internalProviderId = options.id ?? 'A';
    this.internalProviderName =
      options.name ?? (this.internalProviderId === 'A' ? 'provider-alpha' : 'provider-beta');
    this.internalProviderUrl = options.url ?? 'https://internal-provider.invalid/jobs';
  }

  get submissions(): number {
    return this.submitCount;
  }

  async submit(input: {
    intentId: string;
    directionId: VisualDirectionId;
    baseVersion: number;
    selectionVersion: number;
    outcome: SimulatedProviderOutcome;
  }): Promise<InternalProviderJob> {
    const existing = this.jobs.get(input.intentId);
    if (existing) return existing;
    this.submitCount += 1;
    const providerJobId = `${this.internalProviderId.toLowerCase()}-job-${this.submitCount}`;
    const base: InternalProviderJob = {
      providerName: this.internalProviderName,
      providerUrl: this.internalProviderUrl,
      providerJobId,
      state: 'PENDING',
      assetId: null,
      baseVersion: input.baseVersion,
      selectionVersion: input.selectionVersion,
      intentId: input.intentId,
    };
    if (input.outcome === 'success') {
      base.state = 'READY';
      base.assetId = `demo-${input.directionId}-${input.selectionVersion}`;
    } else if (input.outcome === 'failure') {
      base.state = 'FAILED';
      base.rawError = `${this.internalProviderName}: HTTP 502 upstream model timeout (${providerJobId}) ${this.internalProviderUrl}`;
    } else if (input.outcome === 'lost_response') {
      // La réponse réseau est perdue : le job existe côté fournisseur, l'état local reste inconnu.
      base.state = 'PENDING';
    }
    this.jobs.set(input.intentId, base);
    return base;
  }

  async findByIntent(intentId: string): Promise<InternalProviderJob | null> {
    return this.jobs.get(intentId) ?? null;
  }

  /** Résultat tardif d'une ancienne version, simulé côté prestataire. */
  resolveLate(job: InternalProviderJob, state: 'READY' | 'FAILED'): InternalProviderJob {
    return {
      ...job,
      state,
      assetId: state === 'READY' ? `demo-late-${job.providerJobId}` : null,
    };
  }
}

/** Projection stricte vers l'écran : liste blanche de champs, aucun nom/URL/erreur brute. */
export function toPublicCreativeState(input: {
  intentId: string;
  publicState: PublicCreativeStateName;
  currentAssetId: string | null;
  canEditText?: boolean;
  canRequestAnother?: boolean;
}): PublicCreativeState {
  const messageKeyByState: Record<PublicCreativeStateName, string> = {
    IDLE: 'visual.idle',
    PREPARING: 'visual.preparing',
    READY: 'visual.ready',
    FAILED: 'visual.failed',
    UNCERTAIN: 'visual.uncertain',
    CONSENT_REQUIRED: 'visual.consent',
  };
  return {
    creativeId: `studio-${opaqueRef(input.intentId)}`,
    state: input.publicState,
    canEditText: input.canEditText ?? true,
    canRequestAnother:
      input.canRequestAnother ??
      (input.publicState !== 'PREPARING' && input.publicState !== 'UNCERTAIN'),
    currentAssetId: input.currentAssetId,
    supportRef: opaqueRef(input.intentId),
    messageKey: messageKeyByState[input.publicState],
  };
}

export const CREATIVE_PUBLIC_MESSAGES: Record<string, string> = {
  'visual.idle': 'Aucune nouvelle création en cours.',
  'visual.preparing': 'Votre visuel est en préparation. Vous pouvez continuer à écrire.',
  'visual.ready': 'Votre visuel est prêt. Vous pouvez le vérifier avant de continuer.',
  'visual.failed': 'Le nouveau visuel est indisponible. Votre brouillon est conservé.',
  'visual.uncertain': 'Nous vérifions si votre visuel est prêt.',
  'visual.consent': 'Votre accord est nécessaire avant toute création supplémentaire.',
};

export type GenerationGate = {
  allowed: boolean;
  state: 'ALLOWED' | 'CONSENT_REQUIRED' | 'SUPPLEMENT_CONFIRMATION_REQUIRED';
  clientSupplement: { amountCents: number; currency: string } | null;
  reason: string | null;
};

/**
 * Contrôle AA : aucun transfert ni dépense sans autorisation explicite. Aucun coût interne
 * fournisseur n'entre dans cette décision ; seul un supplément client éventuel est présenté.
 */
export function checkGenerationGate(args: {
  context: StudioContext;
  supplementAcknowledged: boolean;
}): GenerationGate {
  const creative = args.context.creative;
  if (!creative?.generationRequested) {
    return {
      allowed: false,
      state: 'CONSENT_REQUIRED',
      clientSupplement: null,
      reason: 'NO_REQUEST',
    };
  }
  if (!creative.processingConsent) {
    return {
      allowed: false,
      state: 'CONSENT_REQUIRED',
      clientSupplement: null,
      reason: 'Autorisation de traitement absente.',
    };
  }
  const supplementCents = creative.clientSupplementCents ?? 0;
  if (supplementCents > 0 && !args.supplementAcknowledged) {
    return {
      allowed: false,
      state: 'SUPPLEMENT_CONFIRMATION_REQUIRED',
      clientSupplement: { amountCents: supplementCents, currency: 'EUR' },
      reason: 'Un supplément vous sera facturé uniquement après votre accord.',
    };
  }
  return {
    allowed: true,
    state: 'ALLOWED',
    clientSupplement:
      supplementCents > 0 ? { amountCents: supplementCents, currency: 'EUR' } : null,
    reason: null,
  };
}

export type CreativeRunSnapshot = {
  publicState: PublicCreativeState;
  ignoredLateResult: boolean;
};

/**
 * Machine d'état locale d'une création simulée : idempotence par intention, protection contre
 * le double clic, résultat incertain et résultat tardif d'une ancienne version ignoré.
 */
export class StudioCreativeRun {
  private active: {
    intentId: string;
    baseVersion: number;
    selectionVersion: number;
    job: InternalProviderJob | null;
    publicState: PublicCreativeStateName;
    currentAssetId: string | null;
  } | null = null;

  constructor(private readonly provider: CreativeProvider) {}

  get activeJobForTests(): InternalProviderJob | null {
    return this.active?.job ?? null;
  }

  async submit(args: {
    intentId: string;
    directionId: VisualDirectionId;
    baseVersion: number;
    selectionVersion: number;
    outcome: SimulatedProviderOutcome;
    context: StudioContext;
    supplementAcknowledged?: boolean;
  }): Promise<CreativeRunSnapshot> {
    const gate = checkGenerationGate({
      context: args.context,
      supplementAcknowledged: args.supplementAcknowledged ?? false,
    });
    if (!gate.allowed) {
      return {
        publicState: toPublicCreativeState({
          intentId: args.intentId,
          publicState: 'CONSENT_REQUIRED',
          currentAssetId: this.active?.currentAssetId ?? null,
          canRequestAnother: false,
        }),
        ignoredLateResult: false,
      };
    }
    if (this.active && this.active.intentId === args.intentId && this.active.job) {
      return {
        publicState: toPublicCreativeState({
          intentId: args.intentId,
          publicState: this.active.publicState,
          currentAssetId: this.active.currentAssetId,
          canRequestAnother:
            this.active.publicState === 'READY' || this.active.publicState === 'FAILED',
        }),
        ignoredLateResult: false,
      };
    }
    const job = await this.provider.submit({
      intentId: args.intentId,
      directionId: args.directionId,
      baseVersion: args.baseVersion,
      selectionVersion: args.selectionVersion,
      outcome: args.outcome,
    });
    const publicStateName: PublicCreativeStateName =
      args.outcome === 'lost_response'
        ? 'UNCERTAIN'
        : job.state === 'READY'
          ? 'READY'
          : job.state === 'FAILED'
            ? 'FAILED'
            : 'PREPARING';
    const currentAssetId =
      publicStateName === 'READY' && job.assetId
        ? job.assetId
        : (this.active?.currentAssetId ?? null);
    this.active = {
      intentId: args.intentId,
      baseVersion: args.baseVersion,
      selectionVersion: args.selectionVersion,
      job,
      publicState: publicStateName,
      currentAssetId,
    };
    return {
      publicState: toPublicCreativeState({
        intentId: args.intentId,
        publicState: publicStateName,
        currentAssetId,
        canRequestAnother: publicStateName === 'READY' || publicStateName === 'FAILED',
      }),
      ignoredLateResult: false,
    };
  }

  /** Réconciliation après perte de réponse : retrouve le job sans nouvelle soumission. */
  async reconcile(intentId: string): Promise<CreativeRunSnapshot> {
    const active = this.active;
    if (!active || active.intentId !== intentId) {
      return {
        publicState: toPublicCreativeState({
          intentId,
          publicState: 'IDLE',
          currentAssetId: null,
        }),
        ignoredLateResult: false,
      };
    }
    const job = await this.provider.findByIntent(intentId);
    if (job) {
      active.job = job;
      if (job.state === 'READY') active.publicState = 'READY';
      if (job.state === 'FAILED') active.publicState = 'FAILED';
      if (job.state === 'READY' && job.assetId) active.currentAssetId = job.assetId;
    }
    return {
      publicState: toPublicCreativeState({
        intentId,
        publicState: active.publicState,
        currentAssetId: active.currentAssetId,
        canRequestAnother: active.publicState === 'READY' || active.publicState === 'FAILED',
      }),
      ignoredLateResult: false,
    };
  }

  /** Résultat tardif : accepté seulement si la version et la sélection correspondent encore. */
  applyResult(args: {
    baseVersion: number;
    selectionVersion: number;
    state: 'READY' | 'FAILED';
    assetId: string | null;
  }): CreativeRunSnapshot {
    const active = this.active;
    if (!active || !active.job) {
      return {
        publicState: toPublicCreativeState({
          intentId: 'unknown',
          publicState: 'IDLE',
          currentAssetId: null,
        }),
        ignoredLateResult: true,
      };
    }
    if (
      args.baseVersion !== active.baseVersion ||
      args.selectionVersion !== active.selectionVersion
    ) {
      return {
        publicState: toPublicCreativeState({
          intentId: active.intentId,
          publicState: active.publicState,
          currentAssetId: active.currentAssetId,
          canRequestAnother: active.publicState === 'READY' || active.publicState === 'FAILED',
        }),
        ignoredLateResult: true,
      };
    }
    active.publicState = args.state;
    if (args.state === 'READY' && args.assetId) active.currentAssetId = args.assetId;
    return {
      publicState: toPublicCreativeState({
        intentId: active.intentId,
        publicState: active.publicState,
        currentAssetId: active.currentAssetId,
        canRequestAnother: active.publicState === 'READY' || active.publicState === 'FAILED',
      }),
      ignoredLateResult: false,
    };
  }
}
