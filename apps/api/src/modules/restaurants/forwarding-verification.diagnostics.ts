/**
 * Diagnostics de la vérification du renvoi.
 *
 * Quatre causes, jamais plus, et chacune avec une action concrète :
 *   - `invalid_number`    : l'opérateur ne connaît pas le numéro public (numéro non attribué) ;
 *   - `line_unreachable`  : le transporteur refuse l'appel → ligne occupée ou en dérangement ;
 *   - `wrong_destination` : le retour est arrivé sur la ligne Suppernote d'un autre établissement ;
 *   - `call_not_forwarded`: l'appel est parti mais n'est pas revenu → renvoi absent ou conditionnel.
 *
 * Le diagnostic est calculé à partir de faits observables (statut de la tentative, cause de
 * raccrochage brute du transporteur, refus transporteur), jamais à partir d'un texte du
 * fournisseur ni d'une correspondance de chaînes devinée : les causes de raccrochage sont une
 * liste fermée, testée. `outboundAnsweredAt` reste en base pour l'audit mais ne choisit plus la
 * cause : un appel décroché puis expiré reste un renvoi absent/conditionnel.
 */

export type ForwardingVerificationCause =
  | 'call_not_forwarded'
  | 'wrong_destination'
  | 'line_unreachable'
  | 'invalid_number';

export interface ForwardingVerificationDiagnostic {
  readonly cause: ForwardingVerificationCause;
  /** Ce qui s'est passé, en une phrase compréhensible par un restaurateur. */
  readonly message: string;
  /** La seule action utile ensuite. */
  readonly action: string;
  /** Secours « le gérant appelle » : vrai seulement après deux échecs de ligne consécutifs. */
  readonly managerCallSuggested: boolean;
}

/** Nombre d'échecs de ligne consécutifs à partir duquel le secours gérant est proposé. */
export const MANAGER_CALL_MIN_LINE_FAILURES = 2;

/**
 * Causes de raccrochage qui signifient « ce numéro public n'est pas attribué » : ce n'est pas un
 * échec de ligne, c'est une erreur de saisie du numéro. Elles ne comptent donc pas dans les échecs
 * de ligne consécutifs.
 */
const INVALID_NUMBER_CAUSES: ReadonlySet<string> = new Set([
  'unallocated_number',
  'invalid_number_format',
]);

/**
 * Causes de raccrochage Telnyx qui signifient « cette ligne n'accepte pas l'appel ».
 * Liste fermée et volontairement courte : `timeout`, `originator_cancel` et `normal_clearing`
 * décrivent une sonnerie sans réponse, donc « le renvoi n'est pas actif », pas une ligne en panne.
 * Les causes de numéro invalide sont volontairement absentes : voir `INVALID_NUMBER_CAUSES`.
 */
const CARRIER_REJECTION_CAUSES: ReadonlySet<string> = new Set([
  'user_busy',
  'call_rejected',
  'rejected',
  'network_out_of_order',
  'no_route_destination',
  'normal_temporary_failure',
]);

export function isInvalidNumberCause(hangupCause: string | null | undefined): boolean {
  if (!hangupCause) return false;
  return INVALID_NUMBER_CAUSES.has(hangupCause.trim().toLowerCase());
}

export function isCarrierRejection(hangupCause: string | null | undefined): boolean {
  if (!hangupCause) return false;
  return CARRIER_REJECTION_CAUSES.has(hangupCause.trim().toLowerCase());
}

export type ForwardingAttemptState =
  | 'pending'
  | 'verified'
  | 'no_return'
  | 'failed'
  | 'wrong_destination';

export interface ForwardingAttemptFacts {
  readonly origin: 'suppernote' | 'manager';
  readonly status: ForwardingAttemptState;
  /** Le transporteur a refusé l'appel : occupé, en dérangement, standard. */
  readonly rejectedByCarrier: boolean;
  /** Cause de raccrochage brute du transporteur, conservée telle quelle pour le diagnostic. */
  readonly outboundHangupCause: string | null | undefined;
  /** Fenêtre de retour écoulée : une tentative encore `pending` est conclue de fait. */
  readonly concluded: boolean;
}

/**
 * Diagnostic d'une tentative. `null` quand il n'y a rien à dire : tentative en cours, tentative du
 * gérant (une sonde, pas un échec de notre appel), ou renvoi déjà vérifié.
 *
 * Priorité d'évaluation : `invalid_number` > `line_unreachable` > `wrong_destination` >
 * `call_not_forwarded`.
 */
export function diagnoseForwardingAttempt(
  facts: ForwardingAttemptFacts,
  context: { readonly consecutiveLineFailures?: number } = {},
): ForwardingVerificationDiagnostic | null {
  // La sonde du gérant ne prouve rien quand elle échoue : il peut simplement ne pas avoir appelé.
  if (facts.origin !== 'suppernote') return null;
  if (facts.status === 'verified') return null;
  if (facts.status === 'pending' && !facts.concluded) return null;

  if (isInvalidNumberCause(facts.outboundHangupCause)) {
    return {
      cause: 'invalid_number',
      message:
        "Le numéro public enregistré n'est pas attribué : l'opérateur ne connaît pas ce numéro.",
      action:
        'Corrigez le numéro public dans la fiche établissement, puis relancez la vérification.',
      managerCallSuggested: false,
    };
  }

  if (facts.rejectedByCarrier) {
    const suggested = (context.consecutiveLineFailures ?? 1) >= MANAGER_CALL_MIN_LINE_FAILURES;
    return {
      cause: 'line_unreachable',
      message:
        "Nous n'arrivons pas à joindre votre ligne : elle est occupée, en dérangement, ou un standard refuse l'appel.",
      action: suggested
        ? "Vérifiez que le numéro public est correct et que la ligne sonne, puis réessayez — ou appelez vous-même votre numéro Suppernote depuis votre mobile, c'est gratuit."
        : 'Vérifiez que le numéro public est correct et que la ligne sonne, puis réessayez.',
      managerCallSuggested: suggested,
    };
  }

  if (facts.status === 'wrong_destination') {
    return {
      cause: 'wrong_destination',
      message:
        "L'appel de vérification est arrivé sur la ligne Suppernote d'un autre établissement.",
      action:
        'Vérifiez que le renvoi pointe bien vers votre numéro Suppernote, puis relancez la vérification.',
      managerCallSuggested: false,
    };
  }

  return {
    cause: 'call_not_forwarded',
    message:
      "L'appel est parti mais n'est jamais revenu sur votre ligne Suppernote : le renvoi n'est pas actif, ou il est conditionnel (seulement si occupé ou sans réponse).",
    action:
      'Activez le renvoi inconditionnel vers votre numéro Suppernote, puis relancez la vérification.',
    managerCallSuggested: false,
  };
}

/** Consigne du secours « le gérant appelle » : le mobile du gérant compose le numéro public. */
export function managerCallInstructions(input: {
  readonly publicPhone: string | null;
  readonly suppernotePhone: string;
}): string {
  const target = input.publicPhone ?? input.suppernotePhone;
  return `Depuis votre mobile, appelez le ${target}. Si le renvoi est actif, l'appel arrive sur votre ligne Suppernote ${input.suppernotePhone} et nous validons la vérification automatiquement. Vous avez 5 minutes.`;
}
