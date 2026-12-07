import { describe, expect, it } from 'vitest';
import {
  diagnoseForwardingAttempt,
  isCarrierRejection,
  MANAGER_CALL_MIN_LINE_FAILURES,
  managerCallInstructions,
  type ForwardingAttemptFacts,
} from '../forwarding-verification.diagnostics';

/**
 * Les trois diagnostics du renvoi, en test unitaire pur : aucun accès base, aucun appel.
 * Chaque cause doit produire un message compréhensible et UNE action, jamais un code technique.
 */

function facts(overrides: Partial<ForwardingAttemptFacts> = {}): ForwardingAttemptFacts {
  return {
    origin: 'suppernote',
    status: 'no_return',
    answered: false,
    rejectedByCarrier: false,
    concluded: true,
    ...overrides,
  };
}

describe('diagnostic du renvoi — trois causes distinctes', () => {
  it('« l’appel n’est pas arrivé » : sonnerie sans réponse ni retour', () => {
    const diagnostic = diagnoseForwardingAttempt(facts());
    expect(diagnostic).toMatchObject({
      cause: 'call_not_forwarded',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('jamais revenu');
    expect(diagnostic?.action).toContain('renvoi inconditionnel');
  });

  it('« l’appel est arrivé sur un autre numéro » : décroché, mais pas par le pipeline', () => {
    const diagnostic = diagnoseForwardingAttempt(facts({ answered: true }));
    expect(diagnostic).toMatchObject({
      cause: 'call_answered_elsewhere',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('autre numéro');
    expect(diagnostic?.action).toContain('numéro public enregistré');
  });

  it('« aucun appel possible » : le transporteur refuse la ligne', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ rejectedByCarrier: true, status: 'failed' }),
      { consecutiveLineFailures: 1 },
    );
    expect(diagnostic).toMatchObject({
      cause: 'line_unreachable',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('en dérangement');
    expect(diagnostic?.action).toContain('réessayez');
  });

  it('ne confond jamais une ligne refusée avec un renvoi absent, même si l’appel a sonné', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ rejectedByCarrier: true, answered: true }),
    );
    expect(diagnostic?.cause).toBe('line_unreachable');
  });

  it('propose le secours gérant à partir de deux échecs de ligne consécutifs', () => {
    const first = diagnoseForwardingAttempt(facts({ rejectedByCarrier: true }), {
      consecutiveLineFailures: MANAGER_CALL_MIN_LINE_FAILURES - 1,
    });
    const second = diagnoseForwardingAttempt(facts({ rejectedByCarrier: true }), {
      consecutiveLineFailures: MANAGER_CALL_MIN_LINE_FAILURES,
    });

    expect(first?.managerCallSuggested).toBe(false);
    expect(second?.managerCallSuggested).toBe(true);
    expect(second?.action).toContain('depuis votre mobile');
  });

  it('ne dit rien quand il n’y a rien à dire', () => {
    // Fenêtre encore ouverte : on attend, on n’alarme pas.
    expect(diagnoseForwardingAttempt(facts({ status: 'pending', concluded: false }))).toBeNull();
    // Renvoi déjà prouvé.
    expect(diagnoseForwardingAttempt(facts({ status: 'verified' }))).toBeNull();
    // La sonde du gérant n’est pas un échec de notre appel : il peut simplement ne pas avoir appelé.
    expect(diagnoseForwardingAttempt(facts({ origin: 'manager' }))).toBeNull();
  });

  it('n’expose aucun code technique au restaurateur', () => {
    const messages = [
      diagnoseForwardingAttempt(facts()),
      diagnoseForwardingAttempt(facts({ answered: true })),
      diagnoseForwardingAttempt(facts({ rejectedByCarrier: true }), { consecutiveLineFailures: 2 }),
    ]
      .flatMap((diagnostic) => [diagnostic?.message ?? '', diagnostic?.action ?? ''])
      .join(' ');

    expect(messages).not.toMatch(/[A-Z_]{4,}|user_busy|no_return|E164|HTTP \d/);
    expect(messages).not.toMatch(/\b(tu|ton|ta)\b/i);
  });
});

describe('lecture de la cause de raccrochage Telnyx', () => {
  it('reconnaît une ligne occupée, en dérangement ou rejetée', () => {
    for (const cause of [
      'user_busy',
      'unallocated_number',
      'network_out_of_order',
      'call_rejected',
      'invalid_number_format',
    ]) {
      expect(isCarrierRejection(cause)).toBe(true);
    }
  });

  it('ne prend pas une sonnerie sans réponse pour une ligne en panne', () => {
    for (const cause of ['timeout', 'normal_clearing', 'originator_cancel', 'call_ended', null]) {
      expect(isCarrierRejection(cause)).toBe(false);
    }
  });
});

describe('consigne du secours gérant', () => {
  it('demande de composer le numéro public depuis le mobile et annonce la fenêtre', () => {
    const instructions = managerCallInstructions({
      publicPhone: '+331****0002',
      suppernotePhone: '+339****0001',
    });
    expect(instructions).toContain('Depuis votre mobile');
    expect(instructions).toContain('+331****0002');
    expect(instructions).toContain('5 minutes');
  });
});
