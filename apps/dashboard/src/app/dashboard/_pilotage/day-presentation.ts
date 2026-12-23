/**
 * Intelligence temporelle de Pilotage V2 — posture, bandeau journalier, chiffre, observations
 * et priorisation des zones, dérivés exclusivement de `GET /dashboard/service-context`.
 *
 * Aucune plage horaire n'est codée en dur : les bornes, fenêtres et libellés viennent du contrat
 * `service-context`. Aucune règle du moteur de décisions ni du résolveur de services n'est
 * dupliquée ici : la posture ne fait que choisir ce qui mérite d'être montré en premier.
 */
import {
  buildObservations,
  buildReliabilityWarnings,
  buildUnassignedNote,
  computeHeadline,
  coversCount,
  coversReserved,
  formatLocalDateLong,
  formatLocalDateTimeLong,
  isNextCivilDay,
  serviceRange,
  timeFromLocal,
  type Headline,
  type OperationalContext,
  type ServiceContextResponse,
  type ServiceDay,
  type ServiceIndicators,
} from './service-context';

export type DayPosture = 'prepare' | 'accompany' | 'anticipate' | 'understand';

export type DayState =
  | 'before_opening'
  | 'before_service'
  | 'in_service'
  | 'between_services'
  | 'after_service'
  | 'closed'
  | 'hours_unknown';

export type DayTone = 'neutral' | 'progress' | 'closed' | 'unknown';

export type DayAction = { label: string; href: string };

export type DayBanner = {
  state: DayState;
  posture: DayPosture;
  stateLabel: string;
  detail: string | null;
  afterMidnightNote: string | null;
  tone: DayTone;
  action: DayAction | null;
};

/**
 * Détail humain autorisé (anniversaire, chaise haute, groupe, demande, échéance). Aucune source
 * authentique n'existe dans `service-context` aujourd'hui : le tableau reste vide (décision 6,
 * Lot A) ; aucune phrase de remplacement n'est inventée.
 */
export type HumanDetail = {
  kind: 'birthday' | 'high_chair' | 'group' | 'request' | 'deadline';
  label: string;
};

export type DayPresentation = {
  posture: DayPosture;
  banner: DayBanner;
  headline: Headline;
  observations: string[];
  /** Demandes restantes agrégées sur la journée (posture Comprendre, après le service). */
  remainingNote: string | null;
  unassignedNote: string | null;
  warnings: string[];
  humanDetails: HumanDetail[];
  emphasis: {
    /** Pendant un service, les opportunités commerciales non urgentes sont atténuées. */
    opportunities: 'standard' | 'attenuated';
  };
};

export const DAY_STATE_LABELS: Record<DayState, string> = {
  before_opening: 'Avant l’ouverture',
  before_service: 'Avant le service',
  in_service: 'Service en cours',
  between_services: 'Entre deux services',
  after_service: 'Après le service',
  closed: 'Fermé aujourd’hui',
  hours_unknown: 'Horaires indisponibles',
};

type ContextMapping = { posture: DayPosture; state: DayState; tone: DayTone };

const CONTEXT_MAPPING: Record<OperationalContext, ContextMapping> = {
  BEFORE_FIRST_SERVICE: { posture: 'prepare', state: 'before_opening', tone: 'neutral' },
  BEFORE_UPCOMING_SERVICE: { posture: 'prepare', state: 'before_service', tone: 'neutral' },
  SERVICE_IN_PROGRESS: { posture: 'accompany', state: 'in_service', tone: 'progress' },
  BETWEEN_SERVICES: { posture: 'anticipate', state: 'between_services', tone: 'neutral' },
  AFTER_LAST_SERVICE: { posture: 'understand', state: 'after_service', tone: 'neutral' },
  CLOSED_DAY: { posture: 'understand', state: 'closed', tone: 'closed' },
  HOURS_UNKNOWN: { posture: 'understand', state: 'hours_unknown', tone: 'unknown' },
};

const HOURS_SETTINGS_HREF = '/dashboard/settings#settings-hours';

function findDayService(
  context: ServiceContextResponse,
  reference: ServiceDay | null | undefined,
): ServiceDay | null {
  if (!reference) return null;
  return (
    context.services.find((service) => service.id === reference.id) ??
    (context.service?.id === reference.id ? context.service : null)
  );
}

function focusLastService(context: ServiceContextResponse): ServiceDay | null {
  const selected = findDayService(context, context.service);
  if (selected) return selected;
  const previous = findDayService(context, context.previousService);
  if (previous) return previous;
  const past = context.services.filter((service) => service.status === 'PAST');
  return past.length > 0 ? past[past.length - 1] : null;
}

function focusCurrentIndicators(context: ServiceContextResponse): ServiceIndicators | undefined {
  const current = context.currentService ?? context.service;
  return (findDayService(context, current) ?? context.service)?.indicators;
}

function focusNextIndicators(context: ServiceContextResponse): ServiceIndicators | undefined {
  const next = context.nextService ?? context.service;
  return (findDayService(context, next) ?? context.service)?.indicators;
}

function focusOpeningIndicators(context: ServiceContextResponse): ServiceIndicators | undefined {
  const target =
    context.services.find((service) => service.arrivals?.firstWindow) ??
    context.services[0] ??
    null;
  return target?.indicators;
}

function bannerDetail(context: ServiceContextResponse, state: DayState): string | null {
  switch (state) {
    case 'before_opening': {
      const next = context.nextService ?? context.services[0] ?? null;
      return next ? `Premier service : ${serviceRange(next)}.` : null;
    }
    case 'before_service': {
      const next = context.nextService;
      return next ? `Service à venir : ${serviceRange(next)}.` : null;
    }
    case 'in_service': {
      const current = context.currentService ?? context.service;
      return current ? serviceRange(current) : null;
    }
    case 'between_services': {
      const next = context.nextService ?? context.service;
      return next ? `Prochain service : ${serviceRange(next)}.` : null;
    }
    case 'after_service': {
      const last = focusLastService(context);
      return last ? `Dernier service terminé à ${timeFromLocal(last.endLocal)}.` : null;
    }
    default:
      return null;
  }
}

/** Service traversant minuit : `operatingDate` diffère de la date civile du restaurant. */
function afterMidnightNote(context: ServiceContextResponse): string | null {
  if (context.operatingDate === context.civilDate) return null;
  return `Service du ${formatLocalDateLong(context.operatingDate)} (après minuit).`;
}

/** Empreinte expirée ou échouée : faits issus des catégories réelles du service. */
export function guaranteeStateNote(indicators: ServiceIndicators | undefined): string | null {
  if (!indicators) return null;
  const parts: string[] = [];
  const expired = indicators.categories.expired.covers;
  const failed = indicators.categories.failed.covers;
  if (expired > 0) parts.push(`expirée pour ${coversCount(expired)}`);
  if (failed > 0) parts.push(`échouée pour ${coversCount(failed)}`);
  if (parts.length === 0) return null;
  return `Empreinte bancaire ${parts.join(' · ')}.`;
}

function appendGuaranteeNote(lines: string[], indicators: ServiceIndicators | undefined): string[] {
  const trimmed = lines.slice(0, 2);
  const note = guaranteeStateNote(indicators);
  if (!note) return trimmed;
  if (trimmed.length === 0) return [note];
  // Une attente en cours reste prioritaire ; sinon l'empreinte expirée/échouée remplace le pic.
  if (trimmed.some((line) => line.includes('en attente'))) return trimmed;
  return [trimmed[0], note];
}

function previousBilanNote(context: ServiceContextResponse): string | null {
  const previous = findDayService(context, context.previousService);
  if (!previous || previous.status !== 'PAST' || !previous.indicators) return null;
  return `Service de ${serviceRange(previous)} terminé : ${coversReserved(previous.indicators.covers.confirmedForService)}.`;
}

function remainingPendingNote(context: ServiceContextResponse): string | null {
  let human = 0;
  let card = 0;
  let other = 0;
  for (const service of context.services) {
    if (!service.indicators) continue;
    human += service.indicators.categories.awaitingHumanValidation.covers;
    card += service.indicators.categories.awaitingCardGuarantee.covers;
    other += service.indicators.categories.otherPending.covers;
  }
  const parts: string[] = [];
  if (human > 0) parts.push(`${coversCount(human)} en attente de votre réponse`);
  if (card > 0) parts.push(`${coversCount(card)} en attente d’empreinte bancaire`);
  if (other > 0) parts.push(`${coversCount(other)} en attente, non classé${other > 1 ? 's' : ''}`);
  if (parts.length === 0) return null;
  const partial = context.services.some((service) => !service.indicators);
  return `Demandes restantes${partial ? ' (partiel)' : ''} : ${parts.join(' · ')}.`;
}

function nextServiceNote(context: ServiceContextResponse): string | null {
  const next = context.nextService;
  if (!next) return null;
  if (isNextCivilDay(context.civilDate, next.operatingDate)) {
    return `Prochain service demain : ${serviceRange(next)}.`;
  }
  return `Prochain service : ${formatLocalDateTimeLong(next.startLocal)}.`;
}

type AnchoredRequest = { serviceId: string; partySize: number };

function buildDayObservations(
  context: ServiceContextResponse,
  state: DayState,
  anchored: AnchoredRequest | null,
): string[] {
  switch (state) {
    case 'before_opening':
    case 'before_service':
      return appendGuaranteeNote(
        buildObservations(context, anchored),
        focusOpeningIndicators(context),
      );
    case 'in_service':
      return appendGuaranteeNote(
        buildObservations(context, anchored),
        focusCurrentIndicators(context),
      );
    case 'between_services': {
      const base = buildObservations(context, anchored);
      const bilan = previousBilanNote(context);
      const pendingLine = base.find((line) => line.includes('en attente'));
      const nextLine = pendingLine ?? base[0] ?? null;
      const lines = bilan ? (nextLine ? [bilan, nextLine] : [bilan]) : base;
      return appendGuaranteeNote(lines.slice(0, 2), focusNextIndicators(context));
    }
    case 'after_service': {
      const lines: string[] = [];
      const last = focusLastService(context);
      if (last) {
        const covers = last.indicators?.covers.confirmedForService;
        lines.push(
          covers === undefined
            ? `Service de ${serviceRange(last)} terminé.`
            : `Service de ${serviceRange(last)} terminé : ${coversReserved(covers)}.`,
        );
      }
      const next = nextServiceNote(context);
      if (next) lines.push(next);
      return lines.slice(0, 2);
    }
    default:
      return [];
  }
}

function buildDayWarnings(context: ServiceContextResponse): string[] {
  const warnings = buildReliabilityWarnings(context);
  const services = context.services;
  const missing = services.filter((service) => !service.indicators).length;
  if (services.length > 0 && missing > 0 && missing < services.length) {
    warnings.push('Indicateurs partiels : certains services n’ont pas fourni leurs couverts.');
  }
  if (context.hoursStatus === 'PARTIAL' && warnings.length === 0) {
    warnings.push('Horaires d’ouverture partiels : certaines périodes ne sont pas exploitables.');
  }
  return warnings;
}

function bannerAction(context: ServiceContextResponse, state: DayState): DayAction | null {
  if (state === 'hours_unknown') {
    return { label: 'Renseigner les horaires', href: HOURS_SETTINGS_HREF };
  }
  if (context.hoursStatus === 'PARTIAL') {
    return { label: 'Vérifier les horaires', href: HOURS_SETTINGS_HREF };
  }
  return null;
}

/**
 * Présentation complète de la journée pour un contexte `service-context` donné :
 * posture (préparer / accompagner / anticiper / comprendre), état du bandeau journalier,
 * chiffre + libellé exacts, observations, notes, avertissements et priorisation des zones.
 */
export function resolveDayPresentation(
  context: ServiceContextResponse,
  anchored: AnchoredRequest | null = null,
): DayPresentation {
  const mapping = CONTEXT_MAPPING[context.operationalContext] ?? CONTEXT_MAPPING.HOURS_UNKNOWN;
  const banner: DayBanner = {
    state: mapping.state,
    posture: mapping.posture,
    stateLabel: DAY_STATE_LABELS[mapping.state],
    detail: bannerDetail(context, mapping.state),
    afterMidnightNote: afterMidnightNote(context),
    tone: mapping.tone,
    action: bannerAction(context, mapping.state),
  };
  return {
    posture: mapping.posture,
    banner,
    headline: computeHeadline(context),
    observations: buildDayObservations(context, mapping.state, anchored),
    remainingNote: mapping.state === 'after_service' ? remainingPendingNote(context) : null,
    unassignedNote: buildUnassignedNote(context),
    warnings: buildDayWarnings(context),
    humanDetails: [],
    emphasis: {
      opportunities: mapping.state === 'in_service' ? 'attenuated' : 'standard',
    },
  };
}
