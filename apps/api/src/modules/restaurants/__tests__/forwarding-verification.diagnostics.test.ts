import { describe, expect, it } from 'vitest';
import {
  diagnoseForwardingAttempt,
  isCarrierRejection,
  isInvalidNumberCause,
  MANAGER_CALL_MIN_LINE_FAILURES,
  managerCallInstructions,
  type ForwardingAttemptFacts,
} from '../forwarding-verification.diagnostics';

/**
 * Les quatre diagnostics du renvoi, en test unitaire pur : aucun accès base, aucun appel.
 * Chaque cause doit produire un message compréhensible et UNE action, jamais un code technique.
 */

function facts(overrides: Partial<ForwardingAttemptFacts> = {}): ForwardingAttemptFacts {
  return {
    origin: 'suppernote',
    status: 'no_return',
    rejectedByCarrier: false,
    outboundHangupCause: null,
    concluded: true,
    ...overrides,
  };
}

describe('diagnostic du renvoi — quatre causes distinctes', () => {
  it('« l’appel n’est pas arrivé » : sonnerie sans réponse ni retour', () => {
    const diagnostic = diagnoseForwardingAttempt(facts());
    expect(diagnostic).toMatchObject({
      cause: 'call_not_forwarded',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('jamais revenu');
    expect(diagnostic?.action).toContain('renvoi inconditionnel');
  });

  it('décroché puis expiré : renvoi absent/conditionnel, jamais « un autre numéro »', () => {
    // `outboundAnsweredAt` reste en base pour l'audit mais ne fait pas partie des faits : une
    // tentative conclue sans retour est toujours un renvoi absent ou conditionnel.
    const diagnostic = diagnoseForwardingAttempt(facts({ status: 'no_return' }));
    expect(diagnostic).toMatchObject({ cause: 'call_not_forwarded', managerCallSuggested: false });
    expect(diagnostic?.message).not.toContain('autre numéro');
  });

  it('« le numéro n’est pas attribué » : cause invalid_number, action sur la fiche', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ outboundHangupCause: 'unallocated_number' }),
    );
    expect(diagnostic).toMatchObject({
      cause: 'invalid_number',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('pas attribué');
    expect(diagnostic?.action).toContain('fiche établissement');
  });

  it('reconnaît aussi un format de numéro invalide comme invalid_number', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ outboundHangupCause: 'invalid_number_format' }),
    );
    expect(diagnostic?.cause).toBe('invalid_number');
  });

  it('« la ligne est occupée » : cause line_unreachable', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ rejectedByCarrier: true, outboundHangupCause: 'user_busy' }),
      { consecutiveLineFailures: 1 },
    );
    expect(diagnostic).toMatchObject({
      cause: 'line_unreachable',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('en dérangement');
    expect(diagnostic?.action).toContain('réessayez');
  });

  it('« le retour est arrivé sur la ligne d’un autre établissement » : wrong_destination', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ status: 'wrong_destination', outboundHangupCause: 'normal_clearing' }),
    );
    expect(diagnostic).toMatchObject({
      cause: 'wrong_destination',
      managerCallSuggested: false,
    });
    expect(diagnostic?.message).toContain('autre établissement');
    expect(diagnostic?.action).toContain('votre numéro Suppernote');
  });

  it('ne confond jamais une ligne refusée avec un renvoi absent', () => {
    const diagnostic = diagnoseForwardingAttempt(
      facts({ rejectedByCarrier: true, outboundHangupCause: 'call_rejected' }),
    );
    expect(diagnostic?.cause).toBe('line_unreachable');
  });

  it('propose le secours gérant uniquement pour un échec de ligne', () => {
    const first = diagnoseForwardingAttempt(
      facts({ rejectedByCarrier: true, outboundHangupCause: 'user_busy' }),
      { consecutiveLineFailures: MANAGER_CALL_MIN_LINE_FAILURES - 1 },
    );
    const second = diagnoseForwardingAttempt(
      facts({ rejectedByCarrier: true, outboundHangupCause: 'user_busy' }),
      { consecutiveLineFailures: MANAGER_CALL_MIN_LINE_FAILURES },
    );
    expect(first?.managerCallSuggested).toBe(false);
    expect(second?.managerCallSuggested).toBe(true);
    expect(second?.action).toContain('depuis votre mobile');

    // Un numéro invalide ou un retour égaré ne sont pas des échecs de ligne : pas de secours.
    expect(
      diagnoseForwardingAttempt(facts({ outboundHangupCause: 'unallocated_number' }), {
        consecutiveLineFailures: MANAGER_CALL_MIN_LINE_FAILURES,
      })?.managerCallSuggested,
    ).toBe(false);
    expect(
      diagnoseForwardingAttempt(facts({ status: 'wrong_destination' }), {
        consecutiveLineFailures: MANAGER_CALL_MIN_LINE_FAILURES,
      })?.managerCallSuggested,
    ).toBe(false);
  });

  it('la priorité invalid_number > line_unreachable > wrong_destination > call_not_forwarded', () => {
    // Un numéro non attribué prime sur tout le reste : corriger le numéro est la seule action.
    expect(
      diagnoseForwardingAttempt(
        facts({
          status: 'wrong_destination',
          rejectedByCarrier: true,
          outboundHangupCause: 'unallocated_number',
        }),
      )?.cause,
    ).toBe('invalid_number');
    expect(
      diagnoseForwardingAttempt(
        facts({
          status: 'wrong_destination',
          rejectedByCarrier: true,
          outboundHangupCause: 'user_busy',
        }),
      )?.cause,
    ).toBe('line_unreachable');
  });

  it('ne dit rien quand il n’y a rien à dire', () => {
    // Fenêtre encore ouverte : on attend, on n’alarme pas.
    expect(diagnoseForwardingAttempt(facts({ status: 'pending', concluded: false }))).toBeNull();
    // Renvoi déjà prouvé.
    expect(diagnoseForwardingAttempt(facts({ status: 'verified' }))).toBeNull();
    // La sonde du gérant n’est pas un échec de notre appel : il peut simplement ne pas avoir appelé.
    expect(diagnoseForwardingAttempt(facts({ origin: 'manager' }))).toBeNull();
  });

  it('les quatre causes produisent quatre messages et quatre actions différentes', () => {
    const diagnostics = [
      diagnoseForwardingAttempt(facts({ outboundHangupCause: 'unallocated_number' })),
      diagnoseForwardingAttempt(
        facts({ rejectedByCarrier: true, outboundHangupCause: 'user_busy' }),
      ),
      diagnoseForwardingAttempt(facts({ status: 'wrong_destination' })),
      diagnoseForwardingAttempt(facts()),
    ];
    const causes = diagnostics.map((diagnostic) => diagnostic?.cause);
    const messages = diagnostics.map((diagnostic) => diagnostic?.message);
    const actions = diagnostics.map((diagnostic) => diagnostic?.action);

    expect(new Set(causes)).toEqual(
      new Set(['invalid_number', 'line_unreachable', 'wrong_destination', 'call_not_forwarded']),
    );
    expect(new Set(messages).size).toBe(4);
    expect(new Set(actions).size).toBe(4);
  });

  it('n’expose aucun code technique au restaurateur', () => {
    const messages = [
      diagnoseForwardingAttempt(facts({ outboundHangupCause: 'unallocated_number' })),
      diagnoseForwardingAttempt(
        facts({ rejectedByCarrier: true, outboundHangupCause: 'user_busy' }),
        {
          consecutiveLineFailures: 2,
        },
      ),
      diagnoseForwardingAttempt(facts({ status: 'wrong_destination' })),
      diagnoseForwardingAttempt(facts()),
    ]
      .flatMap((diagnostic) => [diagnostic?.message ?? '', diagnostic?.action ?? ''])
      .join(' ');

    expect(messages).not.toMatch(/[A-Z_]{4,}|user_busy|no_return|E164|HTTP \d|unallocated/);
    expect(messages).not.toMatch(/\b(tu|ton|ta)\b/i);
  });
});

describe('lecture de la cause de raccrochage Telnyx', () => {
  it('reconnaît une ligne occupée, en dérangement ou rejetée comme échec de ligne', () => {
    for (const cause of [
      'user_busy',
      'call_rejected',
      'rejected',
      'network_out_of_order',
      'no_route_destination',
      'normal_temporary_failure',
    ]) {
      expect(isCarrierRejection(cause)).toBe(true);
      expect(isInvalidNumberCause(cause)).toBe(false);
    }
  });

  it('ne compte plus un numéro invalide comme un échec de ligne', () => {
    for (const cause of ['unallocated_number', 'invalid_number_format']) {
      expect(isInvalidNumberCause(cause)).toBe(true);
      expect(isCarrierRejection(cause)).toBe(false);
    }
  });

  it('ne prend pas une sonnerie sans réponse pour une ligne en panne', () => {
    for (const cause of ['timeout', 'normal_clearing', 'originator_cancel', 'call_ended', null]) {
      expect(isCarrierRejection(cause)).toBe(false);
      expect(isInvalidNumberCause(cause)).toBe(false);
    }
  });
});

describe('consigne du secours gérant', () => {
  it('demande de composer le numéro public depuis le mobile et annonce la fenêtre', () => {
    const instructions = managerCallInstructions({
      publicPhone: '+33123450002',
      suppernotePhone: '+33912340001',
    });
    expect(instructions).toContain('Depuis votre mobile');
    expect(instructions).toContain('+33123450002');
    expect(instructions).toContain('5 minutes');
  });
});
