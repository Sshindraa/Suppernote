import type {
  StudioContext,
  StudioDecision,
  StudioDecisionFact,
  StudioDecisionState,
  StudioEvidence,
} from './types';
import { formatPrice, servicePeriod } from './invitation';

const FILL_REASON_LABELS: Record<string, string> = {
  SOUS_FOURCHETTE: 'Sous la fourchette historique',
  MEMOIRE_ABSENTE: 'Aucun relevé exploitable',
  HISTORIQUE_INSUFFISANT: 'Historique insuffisant',
  CONSTAT_DESCRIPTIF: 'Constat descriptif seulement',
  DANS_LA_FOURCHETTE: 'Dans le rythme habituel',
  CARNET_REVENU_DANS_LA_FOURCHETTE: 'Le carnet est revenu dans la fourchette',
  ATTENTE_COUVERTS_EN_ATTENTE: 'Des couverts sont encore en attente',
  CRENEAU_INDISPONIBLE: 'Créneau non réservable',
  LIEN_RESERVATION_DEFAILLANT: 'Lien de réservation à vérifier',
  OFFRE_A_CONFIRMER: 'Plat à confirmer',
  AUDIENCE_ELIGIBLE_VIDE: 'Aucun contact éligible',
  FREQUENCE_NON_AUTORISEE: 'Fréquence de contact atteinte',
  PREPARATION_NON_AUTORISEE: 'Préparation non autorisée',
  CAMPAGNE_EQUIVALENTE_ENVOYEE: 'Campagne équivalente déjà envoyée',
  CAMPAGNE_EQUIVALENTE: 'Campagne équivalente déjà prévue',
  BROUILLON_EXISTANT: 'Brouillon existant à reprendre',
  BROUILLON_INACCESSIBLE: 'Brouillon existant inaccessible',
  REFUS_OCCURRENCE: 'Refus enregistré pour ce jeudi',
  ECHEANCE_H_MINUS_2: 'Trop tard pour une suggestion spontanée',
  SERVICE_PASSE: 'Service passé',
  SERVICE_FERME: 'Service fermé',
  SERVICE_COMPLET: 'Service complet',
  CONFIGURATION_MODIFIEE: 'Horaires modifiés depuis le relevé',
  ACTUALITE_DEMANDEE: 'Annonce demandée par la maison',
  DONNEES_MANQUANTES: 'Données insuffisantes pour vérifier',
  ACCES_REFUSE: 'Accès refusé',
};

function reasonLabel(code: string): string {
  return FILL_REASON_LABELS[code] ?? code;
}

export function formatStudioDate(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function sortedComparables(evidence: StudioEvidence | undefined): number[] {
  if (!evidence || !Array.isArray(evidence.comparableConfirmed)) return [];
  return evidence.comparableConfirmed
    .filter((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
}

export function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function baseDecision(
  context: StudioContext,
  state: StudioDecisionState,
  reasonCode: string,
  summary: string,
): StudioDecision {
  return {
    state,
    reasonCode,
    reasonLabel: reasonLabel(reasonCode),
    summary,
    facts: [],
    evidenceRefs: [],
    offerRef: null,
    permissions: {
      canView: context.access.canView,
      canWrite: context.access.canWrite,
      canEditCreative: context.access.canWrite,
      canRequestGeneration: false,
    },
    actions: [],
    preserveWork: true,
    visualAllowed: context.channel === 'EMAIL',
    expiresAt: context.service.endsAt,
  };
}

function accessDecision(context: StudioContext): StudioDecision | null {
  if (!context.access.sameScope || !context.access.canView) {
    const decision = baseDecision(
      context,
      'ACCES_REFUSE',
      'ACCES_REFUSE',
      'Cet établissement ne fait pas partie de votre périmètre.',
    );
    decision.permissions = {
      canView: false,
      canWrite: false,
      canEditCreative: false,
      canRequestGeneration: false,
    };
    decision.facts = [];
    return decision;
  }
  return null;
}

function relevantServiceDecision(context: StudioContext): StudioDecision | null {
  const now = new Date(context.asOf).getTime();
  const startsAt = new Date(context.service.startsAt).getTime();
  if (Number.isFinite(startsAt) && startsAt <= now) {
    return baseDecision(
      context,
      'RETIRER',
      'SERVICE_PASSE',
      'Ce service est passé. Votre texte est conservé, mais cette date ne peut plus être proposée.',
    );
  }
  if (context.service.closed) {
    return baseDecision(
      context,
      'RETIRER',
      'SERVICE_FERME',
      'Ce service est fermé. Votre texte est conservé ; choisissez une autre date pour continuer.',
    );
  }
  if (context.service.isFull) {
    return baseDecision(
      context,
      'RETIRER',
      'SERVICE_COMPLET',
      'Ce service est complet. Votre texte est conservé ; choisissez une autre date pour continuer.',
    );
  }
  if (context.service.configurationChanged) {
    return baseDecision(
      context,
      'EXAMINER',
      'CONFIGURATION_MODIFIEE',
      'Les horaires de ce service ont changé depuis le relevé. Vérifiez la date avant de préparer une invitation.',
    );
  }
  return null;
}

function offerFacts(context: StudioContext): StudioDecisionFact[] {
  if (!context.offer?.title) return [];
  const isMenu = context.offer.priceCents !== undefined;
  const facts: StudioDecisionFact[] = [
    {
      id: 'offer',
      label: isMenu ? 'Menu' : 'Plat mis en avant',
      value: context.offer.title,
      detail:
        context.offer.confirmedFor === context.service.id
          ? 'Confirmé pour ce service'
          : 'Confirmation à vérifier',
      sourceRef: context.offer.ref,
    },
  ];
  if (isMenu) {
    facts.push({
      id: 'price',
      label: 'Formule',
      value: formatPrice(context.offer.priceCents) ?? 'Prix non confirmé',
      sourceRef: context.offer.ref,
    });
  }
  return facts;
}

function audienceFacts(context: StudioContext): StudioDecisionFact[] {
  return [
    {
      id: 'audience',
      label: 'Contacts éligibles',
      value: `${context.audience.eligibleCount}`,
      detail: `Version d'audience ${context.audience.version} · canal ${context.audience.channel}`,
    },
  ];
}

function offerQuestion(context: StudioContext): StudioDecision {
  const period = servicePeriod(context.service.startsAt, context.service.timezone);
  const isMenu = context.offer?.priceCents !== undefined;
  const decision = baseDecision(
    context,
    'QUESTION',
    'OFFRE_A_CONFIRMER',
    context.offer?.title
      ? `Une seule question : ${context.offer.title} est-il confirmé pour ce service ?`
      : 'Une seule question : quel plat est confirmé pour ce service ?',
  );
  decision.facts = offerFacts(context);
  decision.offerRef = context.offer?.ref ?? null;
  decision.question = {
    id: `offer:${context.service.id}`,
    text: !context.offer?.title
      ? `Quel plat souhaitez-vous mettre en avant ce jeudi ${period} ?`
      : isMenu
        ? `Le menu « ${context.offer.title} » sera-t-il servi ce jeudi ${period} ?`
        : `Les ${context.offer.title.toLowerCase()} seront-ils à la carte ce jeudi ${period} ?`,
    choices: [
      { id: 'CONFIRM', label: 'Oui, pour ce service' },
      { id: 'OTHER', label: isMenu ? 'Choisir un autre menu' : 'Choisir un autre plat' },
      { id: 'SKIP', label: 'Laisser de côté' },
    ],
  };
  decision.actions = [
    { type: 'ANSWER_QUESTION', label: 'Répondre à la question', questionId: decision.question.id },
  ];
  decision.permissions.canRequestGeneration = false;
  return decision;
}

function fillEvidenceDecision(context: StudioContext): StudioDecision {
  const evidence = context.evidence;
  const service = context.service;
  const asOf = new Date(context.asOf).getTime();

  if (context.origin === 'PROACTIVE' && evidence?.checkpoint === 'H_MINUS_2') {
    return baseDecision(
      context,
      'SILENCE',
      'ECHEANCE_H_MINUS_2',
      'Trop tard pour une suggestion spontanée de campagne de masse.',
    );
  }

  const dismissed =
    context.policy.dismissed === true ||
    (context.policy.dismissedOccurrences ?? []).includes(service.id);
  if (dismissed) {
    return baseDecision(
      context,
      'SILENCE',
      'REFUS_OCCURRENCE',
      'Ce jeudi a déjà été écarté. Aucun rappel ne sera proposé pour cette occurrence.',
    );
  }

  if (
    !evidence ||
    evidence.sourceMissing === true ||
    typeof evidence.confirmed !== 'number' ||
    !Number.isFinite(evidence.confirmed) ||
    !Array.isArray(evidence.comparableConfirmed)
  ) {
    return baseDecision(
      context,
      'SILENCE',
      'MEMOIRE_ABSENTE',
      'Aucun relevé exploitable pour ce service. La création libre reste disponible.',
    );
  }

  const observed = evidence.confirmed;
  const comparables = sortedComparables(evidence);
  const min = comparables[0] ?? null;
  const max = comparables[comparables.length - 1] ?? null;
  const median = computeMedian(comparables);
  const pending =
    typeof evidence.pending === 'number' && evidence.pending > 0 ? evidence.pending : 0;

  if (comparables.length < 4) {
    return baseDecision(
      context,
      'SILENCE',
      'HISTORIQUE_INSUFFISANT',
      'Historique insuffisant : moins de quatre services comparables.',
    );
  }

  if (comparables.length < 8) {
    if (min !== null && observed >= min) {
      return baseDecision(
        context,
        'SILENCE',
        'DANS_LA_FOURCHETTE',
        'Le carnet est dans la fourchette des services comparables.',
      );
    }
    const decision = baseDecision(
      context,
      'EXAMINER',
      'CONSTAT_DESCRIPTIF',
      'Constat descriptif seulement : moins de huit services comparables, aucune invitation n’est proposée.',
    );
    decision.facts = [
      {
        id: 'confirmed',
        label: 'Couverts confirmés au relevé',
        value: `${observed}`,
        detail: formatStudioDate(evidence.observedAt, service.timezone),
        sourceRef: evidence.ref,
      },
      ...(pending > 0
        ? [
            {
              id: 'pending',
              label: 'Couverts en attente (exclus du calcul)',
              value: `${pending}`,
              sourceRef: evidence.ref,
            },
          ]
        : []),
      {
        id: 'range',
        label: 'Comparables',
        value: `${comparables.length}`,
        detail:
          min !== null && max !== null
            ? `de ${min} à ${max} couverts, médiane ${median ?? '—'}`
            : undefined,
        sourceRef: evidence.ref,
      },
    ];
    decision.evidenceRefs = [evidence.ref];
    return decision;
  }

  // À partir de 8 comparables : le carnet actuel est comparé à la fourchette historique.
  if (min !== null && service.currentConfirmed >= min) {
    if (observed < min && context.existingWork) {
      return baseDecision(
        context,
        'RETIRER',
        'CARNET_REVENU_DANS_LA_FOURCHETTE',
        'Le carnet est revenu dans la fourchette historique. Le conseil est retiré, le travail est conservé.',
      );
    }
    return baseDecision(
      context,
      'SILENCE',
      'DANS_LA_FOURCHETTE',
      'Le carnet est dans la fourchette des services comparables ; aucune action n’est proposée.',
    );
  }

  if (min !== null && observed < min && pending > 0 && observed + pending >= min) {
    const decision = baseDecision(
      context,
      'ATTENDRE',
      'ATTENTE_COUVERTS_EN_ATTENTE',
      `Des couverts sont encore en attente : ${observed} confirmés et ${pending} en attente. Les couverts en attente ne sont pas comptés comme confirmés.`,
    );
    decision.summary = `Mardi à 16 h, ${observed} couverts étaient confirmés pour jeudi soir, et ${pending} sont en attente. Les couverts en attente ne sont pas ajoutés aux confirmés ; attendons leur confirmation.`;
    decision.facts = [
      {
        id: 'confirmed',
        label: 'Couverts confirmés au relevé',
        value: `${observed}`,
        detail: formatStudioDate(evidence.observedAt, service.timezone),
        sourceRef: evidence.ref,
      },
      {
        id: 'pending',
        label: 'Couverts en attente (non comptés)',
        value: `${pending}`,
        sourceRef: evidence.ref,
      },
      {
        id: 'range',
        label: 'Comparables',
        value: `${comparables.length}`,
        detail:
          min !== null && max !== null
            ? `de ${min} à ${max} couverts, médiane ${median ?? '—'}`
            : undefined,
        sourceRef: evidence.ref,
      },
    ];
    decision.evidenceRefs = [evidence.ref];
    return decision;
  }

  if (min !== null && observed < min && !service.bookableForTwo) {
    const decision = baseDecision(
      context,
      'EXAMINER',
      'CRENEAU_INDISPONIBLE',
      'Le créneau n’est pas réservable pour deux personnes. Vérifiez les disponibilités avant de solliciter.',
    );
    decision.facts = [
      {
        id: 'confirmed',
        label: 'Couverts confirmés au relevé',
        value: `${observed}`,
        detail: formatStudioDate(evidence.observedAt, service.timezone),
        sourceRef: evidence.ref,
      },
    ];
    decision.evidenceRefs = [evidence.ref];
    return decision;
  }

  if (min !== null && observed < min && !service.bookingLinkVerified) {
    const decision = baseDecision(
      context,
      'EXAMINER',
      'LIEN_RESERVATION_DEFAILLANT',
      'Le lien de réservation doit être vérifié avant de préparer une invitation. Aucune dépense n’est engagée.',
    );
    decision.facts = [
      {
        id: 'confirmed',
        label: 'Couverts confirmés au relevé',
        value: `${observed}`,
        detail: formatStudioDate(evidence.observedAt, service.timezone),
        sourceRef: evidence.ref,
      },
    ];
    decision.evidenceRefs = [evidence.ref];
    return decision;
  }

  if (!context.policy.canPrepare) {
    return baseDecision(
      context,
      'SILENCE',
      'PREPARATION_NON_AUTORISEE',
      'La préparation d’une invitation n’est pas autorisée pour ce rôle.',
    );
  }

  const equivalent = context.policy.equivalentCampaign;
  if (equivalent?.status === 'SENT') {
    return baseDecision(
      context,
      'SILENCE',
      'CAMPAGNE_EQUIVALENTE_ENVOYEE',
      'Une campagne équivalente a déjà été envoyée pour ce service.',
    );
  }
  if (equivalent?.status === 'DRAFT') {
    if (equivalent.accessible === false) {
      return baseDecision(
        context,
        'SILENCE',
        'BROUILLON_INACCESSIBLE',
        'Un brouillon équivalent existe mais n’est pas accessible avec votre rôle.',
      );
    }
    const decision = baseDecision(
      context,
      'REPRENDRE',
      'BROUILLON_EXISTANT',
      'Un brouillon existe déjà pour ce service. Reprenez-le au lieu d’en créer un second.',
    );
    decision.draftId = equivalent.id;
    decision.actions = [
      {
        type: 'RESUME_DRAFT',
        label: 'Reprendre le brouillon',
        ...(equivalent.id ? { draftId: equivalent.id } : {}),
      },
    ];
    decision.evidenceRefs = [evidence.ref];
    return decision;
  }
  if (context.policy.hasEquivalent === true) {
    return baseDecision(
      context,
      'SILENCE',
      'CAMPAGNE_EQUIVALENTE',
      'Une campagne équivalente existe déjà pour ce service.',
    );
  }

  if (!context.policy.frequencyAllowed) {
    return baseDecision(
      context,
      'SILENCE',
      'FREQUENCE_NON_AUTORISEE',
      'La fréquence de contact est atteinte pour ces clients.',
    );
  }
  if (context.audience.eligibleCount <= 0) {
    return baseDecision(
      context,
      'SILENCE',
      'AUDIENCE_ELIGIBLE_VIDE',
      'Aucun contact éligible pour ce canal : aucune invitation à envoyer.',
    );
  }

  const offerConfirmed =
    context.offer?.confirmed === true &&
    context.offer.confirmedFor === service.id &&
    (!context.offer.validUntil || new Date(context.offer.validUntil).getTime() >= asOf);
  if (!offerConfirmed) {
    return offerQuestion(context);
  }

  const decision = baseDecision(
    context,
    'PREPARER',
    'SOUS_FOURCHETTE',
    'Ce service mérite une invitation : le carnet est sous la fourchette historique et les contrôles sont réunis.',
  );
  const rangeDetail =
    min !== null && max !== null
      ? `entre ${min} et ${max} couverts, médiane ${median ?? '—'}`
      : undefined;
  decision.summary =
    `Mardi à 16 h, ${observed} couverts étaient confirmés pour jeudi soir. ` +
    `Les ${comparables.length} jeudis comparables en comptaient entre ${min} et ${max}.` +
    (pending > 0 ? ` ${pending} couverts en attente, exclus du calcul.` : '');
  decision.facts = [
    {
      id: 'confirmed',
      label: 'Couverts confirmés au relevé',
      value: `${observed}`,
      detail: formatStudioDate(evidence.observedAt, service.timezone),
      sourceRef: evidence.ref,
    },
    ...(pending > 0
      ? [
          {
            id: 'pending',
            label: 'Couverts en attente (exclus du calcul)',
            value: `${pending}`,
            sourceRef: evidence.ref,
          },
        ]
      : []),
    {
      id: 'range',
      label: `Comparables (${comparables.length})`,
      value: min !== null && max !== null ? `${min} – ${max}` : '—',
      detail: `Médiane ${median ?? '—'}${rangeDetail ? ` · ${rangeDetail}` : ''}`,
      sourceRef: evidence.ref,
    },
    ...(median !== null
      ? [
          {
            id: 'gap',
            label: 'Écart avec la médiane historique',
            value: `${Math.abs(observed - median)}`,
            detail: 'Écart historique, jamais un nombre de places disponibles ni une prévision.',
            sourceRef: evidence.ref,
          },
        ]
      : []),
    ...offerFacts(context),
    ...audienceFacts(context),
  ];
  decision.evidenceRefs = [evidence.ref];
  decision.offerRef = context.offer?.ref ?? null;
  decision.actions = [{ type: 'PREPARE_INVITATION', label: 'Préparer une invitation' }];
  decision.permissions = {
    canView: true,
    canWrite: context.access.canWrite,
    canEditCreative: context.access.canWrite,
    canRequestGeneration: false,
  };
  decision.visualAllowed = context.channel === 'EMAIL';
  return decision;
}

function requestedAnnouncementDecision(context: StudioContext): StudioDecision {
  const service = context.service;
  const dismissed =
    context.policy.dismissed === true ||
    (context.policy.dismissedOccurrences ?? []).includes(service.id);
  if (dismissed) {
    return baseDecision(
      context,
      'SILENCE',
      'REFUS_OCCURRENCE',
      'Cette occurrence a été écartée. Aucune relance ne sera proposée pour ce jeudi.',
    );
  }
  if (!service.bookableForTwo) {
    return baseDecision(
      context,
      'EXAMINER',
      'CRENEAU_INDISPONIBLE',
      'Le créneau n’est pas réservable pour deux personnes. Vérifiez les disponibilités avant de solliciter.',
    );
  }
  if (!service.bookingLinkVerified) {
    return baseDecision(
      context,
      'EXAMINER',
      'LIEN_RESERVATION_DEFAILLANT',
      'Le lien de réservation doit être vérifié avant de préparer une invitation.',
    );
  }
  if (!context.policy.canPrepare) {
    return baseDecision(
      context,
      'SILENCE',
      'PREPARATION_NON_AUTORISEE',
      'La préparation d’une invitation n’est pas autorisée pour ce rôle.',
    );
  }
  const equivalent = context.policy.equivalentCampaign;
  if (equivalent?.status === 'SENT') {
    return baseDecision(
      context,
      'SILENCE',
      'CAMPAGNE_EQUIVALENTE_ENVOYEE',
      'Une campagne équivalente a déjà été envoyée pour ce service.',
    );
  }
  if (equivalent?.status === 'DRAFT' && equivalent.accessible !== false) {
    const decision = baseDecision(
      context,
      'REPRENDRE',
      'BROUILLON_EXISTANT',
      'Un brouillon existe déjà pour ce service. Reprenez-le au lieu d’en créer un second.',
    );
    decision.draftId = equivalent.id;
    decision.actions = [
      {
        type: 'RESUME_DRAFT',
        label: 'Reprendre le brouillon',
        ...(equivalent.id ? { draftId: equivalent.id } : {}),
      },
    ];
    return decision;
  }
  if (!context.policy.frequencyAllowed) {
    return baseDecision(
      context,
      'SILENCE',
      'FREQUENCE_NON_AUTORISEE',
      'La fréquence de contact est atteinte pour ces clients.',
    );
  }
  if (context.audience.eligibleCount <= 0) {
    return baseDecision(
      context,
      'SILENCE',
      'AUDIENCE_ELIGIBLE_VIDE',
      'Aucun contact éligible pour ce canal : aucune invitation à envoyer.',
    );
  }
  const asOf = new Date(context.asOf).getTime();
  const offerConfirmed =
    context.offer?.confirmed === true &&
    context.offer.confirmedFor === service.id &&
    (!context.offer.validUntil || new Date(context.offer.validUntil).getTime() >= asOf);
  if (!offerConfirmed) return offerQuestion(context);

  const decision = baseDecision(
    context,
    'PREPARER',
    'ACTUALITE_DEMANDEE',
    'Annonce demandée par la maison : les faits sont confirmés, aucun comparatif historique n’est nécessaire.',
  );
  decision.summary =
    'Annonce demandée par la maison, sans comparatif historique. Les faits et contrôles sont valables.';
  decision.facts = [
    {
      id: 'requested',
      label: 'Origine',
      value: 'Annonce demandée par la maison',
      detail: 'Aucun comparatif historique affiché',
    },
    ...offerFacts(context),
    ...audienceFacts(context),
  ];
  decision.evidenceRefs = context.evidence?.ref ? [context.evidence.ref] : [];
  decision.offerRef = context.offer?.ref ?? null;
  decision.actions = [{ type: 'PREPARE_INVITATION', label: 'Préparer une invitation' }];
  decision.permissions = {
    canView: true,
    canWrite: context.access.canWrite,
    canEditCreative: context.access.canWrite,
    canRequestGeneration: false,
  };
  decision.visualAllowed = context.channel === 'EMAIL';
  return decision;
}

/**
 * Fonction de décision déterministe et explicable. Une même entrée donne exactement la même
 * décision. L'accès est contrôlé avant toute construction de contenu. Aucun appel externe.
 */
export function decideStudio(context: StudioContext): StudioDecision {
  if (!context.service?.id || !context.asOf || Number.isNaN(new Date(context.asOf).getTime())) {
    return baseDecision(
      context,
      'ERREUR',
      'DONNEES_MANQUANTES',
      'Suppernote ne dispose pas des informations nécessaires pour vérifier ce service. Réessayez dans un instant.',
    );
  }
  const denied = accessDecision(context);
  if (denied) return denied;

  const relevance = relevantServiceDecision(context);
  if (relevance) return relevance;

  if (context.origin === 'REQUESTED' || context.intent === 'ANNOUNCE_NEWS') {
    return requestedAnnouncementDecision(context);
  }
  return fillEvidenceDecision(context);
}
