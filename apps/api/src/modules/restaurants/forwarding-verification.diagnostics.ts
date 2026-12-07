/**
 * Diagnostics de la vérification du renvoi.
 *
 * Trois causes, jamais plus, et chacune avec une action concrète :
 *   - `call_not_forwarded`     : l'appel est parti mais n'est pas revenu → renvoi absent ou conditionnel ;
 *   - `call_answered_elsewhere`: quelqu'un a décroché, mais pas notre pipeline → mauvais numéro public ;
 *   - `line_unreachable`       : le transporteur refuse l'appel → ligne occupée ou en dérangement.
 *
 * Le diagnostic est calculé à partir de faits observables (la jambe sortante a-t-elle été décrochée ?
 * le transporteur a-t-il rejeté l'appel ?), jamais à partir d'un texte du fournisseur ni d'une
 * correspondance de chaînes devinée : les causes de raccrochage sont une liste fermée, testée.
 */

export type ForwardingVerificationCause =
  | 'call_not_forwarded'
  | 'call_answered_elsewhere'
  | 'line_unreachable';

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
 * Causes de raccrochage Telnyx qui signifient « cette ligne n'accepte pas l'appel ».
 * Liste fermée et volontairement courte : `timeout`, `originator_cancel` et `normal_clearing`
 * décrivent une sonnerie sans réponse, donc « le renvoi n'est pas actif », pas une ligne en panne.
 */
const CARRIER_REJECTION_CAUSES: ReadonlySet<string> = new Set([
  'user_busy',
  'call_rejected',
  'rejected',
  'unallocated_number',
  'network_out_of_order',
  'no_route_destination',
  'normal_temporary_failure',
  'invalid_number_format',
]);

export function isCarrierRejection(hangupCause: string | null | undefined): boolean {
  if (!hangupCause) return false;
  return CARRIER_REJECTION_CAUSES.has(hangupCause.trim().toLowerCase());
}

export interface ForwardingAttemptFacts {
  readonly origin: 'suppernote' | 'manager';
  readonly status: 'pending' | 'verified' | 'no_return' | 'failed';
  /** La jambe sortante a été décrochée : quelqu'un a répondu, mais pas notre pipeline. */
  readonly answered: boolean;
  /** Le transporteur a refusé l'appel : occupé, en dérangement, standard, numéro invalide. */
  readonly rejectedByCarrier: boolean;
  /** Fenêtre de retour écoulée : une tentative encore `pending` est conclue de fait. */
  readonly concluded: boolean;
}

/**
 * Diagnostic d'une tentative. `null` quand il n'y a rien à dire : tentative en cours, tentative du
 * gérant (une sonde, pas un échec de notre appel), ou renvoi déjà vérifié.
 */
export function diagnoseForwardingAttempt(
  facts: ForwardingAttemptFacts,
  context: { readonly consecutiveLineFailures?: number } = {},
): ForwardingVerificationDiagnostic | null {
  // La sonde du gérant ne prouve rien quand elle échoue : il peut simplement ne pas avoir appelé.
  if (facts.origin !== 'suppernote') return null;
  if (facts.status === 'verified') return null;
  if (facts.status === 'pending' && !facts.concluded) return null;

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

  if (facts.answered) {
    return {
      cause: 'call_answered_elsewhere',
      message: "L'appel a été décroché, mais sur un autre numéro que votre ligne Suppernote.",
      action:
        "Le numéro public enregistré n'est pas celui de la ligne renvoyée : corrigez-le, puis relancez la vérification.",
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
