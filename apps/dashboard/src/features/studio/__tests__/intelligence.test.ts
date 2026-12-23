import { describe, expect, it } from 'vitest';
import { decideStudio, computeMedian } from '../intelligence';
import { baseStudioContext, houseContext, scenarioById } from '../fixtures';

function decisionFor(id: string) {
  return decideStudio(scenarioById(id).context);
}

describe('Suppernote Studio — intelligence explicable (cas A à V)', () => {
  it('déterministe : même entrée, même décision, sans appel externe', () => {
    const context = baseStudioContext();
    const first = decideStudio(context);
    const second = decideStudio(context);
    expect(first).toEqual(second);
    expect(first.state).toBe('PREPARER');
  });

  it('A — 24 confirmés, 2 en attente, 8 références 30–46, plat confirmé : PREPARER', () => {
    const decision = decisionFor('reference');
    expect(decision.state).toBe('PREPARER');
    expect(decision.reasonCode).toBe('SOUS_FOURCHETTE');
    expect(decision.evidenceRefs).toEqual(['book-01']);
    expect(decision.offerRef).toBe('chef-01');
    expect(decision.facts.find((fact) => fact.id === 'range')).toMatchObject({
      value: '30 – 46',
      detail: expect.stringContaining('Médiane 38'),
    });
    expect(decision.facts.find((fact) => fact.id === 'gap')).toMatchObject({
      value: '14',
      detail: expect.stringContaining('historique'),
    });
    expect(decision.summary).toContain('24 couverts');
    expect(decision.summary).not.toMatch(/places disponibles|perte|prévision|promesse/i);
    expect(decision.actions).toEqual([
      { type: 'PREPARE_INVITATION', label: 'Préparer une invitation' },
    ]);
  });

  it('B — source de mémoire absente, suggestion proactive : SILENCE', () => {
    const decision = decisionFor('no-history-proactive');
    expect(decision.state).toBe('SILENCE');
    expect(decision.reasonCode).toBe('MEMOIRE_ABSENTE');
    expect(decision.facts).toEqual([]);
  });

  it('C — même absence, annonce demandée : PREPARER sans comparatif', () => {
    const decision = decisionFor('no-history-requested');
    expect(decision.state).toBe('PREPARER');
    expect(decision.reasonCode).toBe('ACTUALITE_DEMANDEE');
    expect(decision.summary).toContain('sans comparatif');
    expect(decision.facts.some((fact) => fact.id === 'range')).toBe(false);
    expect(decision.evidenceRefs).toEqual([]);
  });

  it('D — 3, 4 puis 7 références : silence proactif, constat consultable à partir de 4', () => {
    expect(decisionFor('three-comparables')).toMatchObject({
      state: 'SILENCE',
      reasonCode: 'HISTORIQUE_INSUFFISANT',
    });
    for (const id of ['four-comparables', 'seven-comparables']) {
      const decision = decisionFor(id);
      expect(decision.state).toBe('EXAMINER');
      expect(decision.reasonCode).toBe('CONSTAT_DESCRIPTIF');
      expect(decision.actions.some((action) => action.type === 'PREPARE_INVITATION')).toBe(false);
      expect(decision.facts.find((fact) => fact.id === 'range')?.value).toMatch(/^\d+$/);
    }
  });

  it('E — 24 confirmés et 6 en attente : ATTENDRE, sans additionner les confirmés', () => {
    const decision = decisionFor('pending-enough');
    expect(decision.state).toBe('ATTENDRE');
    expect(decision.reasonCode).toBe('ATTENTE_COUVERTS_EN_ATTENTE');
    expect(decision.summary).toContain('24 couverts');
    expect(decision.summary).toContain('6 sont en attente');
    expect(decision.summary).not.toContain('30 couverts');
    expect(decision.facts.find((fact) => fact.id === 'confirmed')?.value).toBe('24');
    expect(decision.facts.find((fact) => fact.id === 'pending')?.value).toBe('6');
  });

  it('F — 30 confirmés, minimum historique 30 : pas d’examen automatique', () => {
    const decision = decisionFor('in-range');
    expect(decision.state).toBe('SILENCE');
    expect(decision.reasonCode).toBe('DANS_LA_FOURCHETTE');
  });

  it('G — créneau indisponible malgré le retard : EXAMINER', () => {
    const decision = decisionFor('slot-unavailable');
    expect(decision.state).toBe('EXAMINER');
    expect(decision.reasonCode).toBe('CRENEAU_INDISPONIBLE');
  });

  it('H — plat non confirmé : QUESTION, une seule question, aucun plat inventé', () => {
    const decision = decisionFor('offer-unconfirmed');
    expect(decision.state).toBe('QUESTION');
    expect(decision.reasonCode).toBe('OFFRE_A_CONFIRMER');
    expect(decision.question?.text).toBe(
      'Les tagliolini à la truffe blanche seront-ils à la carte ce jeudi soir ?',
    );
    expect(decision.question?.choices).toHaveLength(3);
    expect(decision.actions).toHaveLength(1);
  });

  it('I — lien défaillant et offre non confirmée : priorité au parcours de réservation', () => {
    const decision = decisionFor('link-broken');
    expect(decision.state).toBe('EXAMINER');
    expect(decision.reasonCode).toBe('LIEN_RESERVATION_DEFAILLANT');
    expect(decision.preserveWork).toBe(true);
  });

  it('J — service complet pendant la relecture : RETIRER, travail conservé', () => {
    const decision = decisionFor('service-full');
    expect(decision.state).toBe('RETIRER');
    expect(decision.reasonCode).toBe('SERVICE_COMPLET');
    expect(decision.preserveWork).toBe(true);
  });

  it('K — audience vide ou fréquence dépassée : aucune invitation, motif compréhensible', () => {
    const empty = decisionFor('audience-empty');
    expect(empty.state).toBe('SILENCE');
    expect(empty.reasonCode).toBe('AUDIENCE_ELIGIBLE_VIDE');
    expect(empty.reasonLabel).toContain('contact');
    const frequency = decisionFor('frequency-reached');
    expect(frequency.state).toBe('SILENCE');
    expect(frequency.reasonCode).toBe('FREQUENCE_NON_AUTORISEE');
  });

  it('L — campagne équivalente : REPRENDRE un brouillon accessible, silence si déjà envoyée', () => {
    const draft = decisionFor('equivalent-draft');
    expect(draft.state).toBe('REPRENDRE');
    expect(draft.reasonCode).toBe('BROUILLON_EXISTANT');
    expect(draft.draftId).toBe('draft-demo-1');
    expect(draft.actions[0]).toMatchObject({ type: 'RESUME_DRAFT', draftId: 'draft-demo-1' });
    const sent = decisionFor('equivalent-sent');
    expect(sent.state).toBe('SILENCE');
    expect(sent.reasonCode).toBe('CAMPAGNE_EQUIVALENTE_ENVOYEE');
  });

  it('P — rôle sans écriture : consultation seule ; autre établissement : aucun contenu', () => {
    const readOnly = decisionFor('read-only');
    expect(readOnly.state).toBe('PREPARER');
    expect(readOnly.permissions).toMatchObject({ canView: true, canWrite: false });
    const other = decisionFor('other-scope');
    expect(other.state).toBe('ACCES_REFUSE');
    expect(other.facts).toEqual([]);
    expect(other.evidenceRefs).toEqual([]);
    expect(other.offerRef).toBeNull();
    expect(JSON.stringify(other)).not.toContain('Tagliolini');
  });

  it('S — refus « Pas pour ce jeudi » limité à cette occurrence', () => {
    const refused = decisionFor('dismissed');
    expect(refused.state).toBe('SILENCE');
    expect(refused.reasonCode).toBe('REFUS_OCCURRENCE');
    const otherThursday = baseStudioContext({
      service: {
        ...baseStudioContext().service,
        id: 'svc:2026-12-17:1',
        startsAt: '2026-12-17T19:00:00+01:00',
        endsAt: '2026-12-17T23:00:00+01:00',
      },
      offer: {
        ...baseStudioContext().offer!,
        confirmedFor: 'svc:2026-12-17:1',
        validUntil: '2026-12-17T23:00:00+01:00',
      },
      evidence: {
        ...baseStudioContext().evidence!,
        ref: 'book-02',
        observedAt: '2026-12-15T16:00:00+01:00',
      },
      policy: {
        ...baseStudioContext().policy,
        dismissedOccurrences: ['svc:2026-12-10:1'],
      },
    });
    expect(decideStudio(otherThursday).state).toBe('PREPARER');
  });

  it('T — H−2 : aucune suggestion spontanée, une demande manuelle reste contrôlée', () => {
    const proactive = decisionFor('h-minus-2');
    expect(proactive.state).toBe('SILENCE');
    expect(proactive.reasonCode).toBe('ECHEANCE_H_MINUS_2');
    const requested = decideStudio(
      baseStudioContext({
        asOf: '2026-12-10T17:05:00+01:00',
        origin: 'REQUESTED',
        evidence: { ...baseStudioContext().evidence!, checkpoint: 'H_MINUS_2' },
      }),
    );
    expect(requested.state).toBe('PREPARER');
  });

  it('U — SMS sélectionné : parcours texte conservé, aucun visuel annoncé', () => {
    const decision = decisionFor('sms');
    expect(decision.state).toBe('PREPARER');
    expect(decision.visualAllowed).toBe(false);
  });

  it('médiane exacte, y compris paire', () => {
    expect(computeMedian([30, 32, 34, 36, 40, 41, 44, 46])).toBe(38);
    expect(computeMedian([10, 20, 30, 40])).toBe(25);
  });

  it('données requises absentes : erreur explicite, jamais un silence favorable', () => {
    const broken = { ...baseStudioContext(), asOf: 'invalide' };
    expect(decideStudio(broken)).toMatchObject({
      state: 'ERREUR',
      reasonCode: 'DONNEES_MANQUANTES',
    });
  });

  it('isole le contexte d’une seconde maison fictive', () => {
    const cantine = houseContext('cantine', scenarioById('reference'));
    expect(cantine.houseName).toBe('La Cantine du Coin');
    expect(cantine.scope).toBe('demo-cantine');
    expect(cantine.offer?.title).toBe('Soupe du jour');
    expect(decideStudio(cantine).state).toBe('PREPARER');
  });
});
