import { describe, expect, it, vi } from 'vitest';
import {
  buildImpactSimulation,
  canUseDecisionActions,
  decisionDomainLabel,
  decisionDueLabel,
  decisionPriorityLabel,
  decisionRequestLabel,
  executeDecisionApiAction,
  isDecisionListResponse,
  isDecisionSummaryResponse,
  reservationConfirmAction,
  type DecisionApiAction,
} from '../decisions';
import type { ServiceContextResponse } from '../service-context';
import { iso, makeWindow } from './fixtures';
import {
  MESSAGE_ID,
  OWNER_ACTOR,
  RESERVATION_ID,
  campaignSuggestion,
  impactContext,
  makeDecisionList,
  makeDecisionSummary,
  messageDecision,
  reservationDecision,
} from './decision-fixtures';

function reservationAt(overrides: { partySize?: unknown; serviceAt?: string | null } = {}) {
  return reservationDecision({
    serviceAt: overrides.serviceAt === undefined ? iso('2026-12-21T20:00') : overrides.serviceAt,
    context: {
      ...reservationDecision().context,
      partySize:
        overrides.partySize === undefined ? 8 : (overrides.partySize as string | number | null),
    },
  });
}

describe('decisions.ts — gardes de contrat', () => {
  it('accepte les réponses summary et list du moteur et rejette le reste', () => {
    expect(isDecisionSummaryResponse(makeDecisionSummary())).toBe(true);
    expect(isDecisionSummaryResponse({})).toBe(false);
    expect(isDecisionSummaryResponse({ ...makeDecisionSummary(), priorities: [{ id: 1 }] })).toBe(
      false,
    );
    expect(isDecisionListResponse(makeDecisionList([reservationDecision()]))).toBe(true);
    expect(isDecisionListResponse({ ...makeDecisionList([]), data: 'nope' })).toBe(false);
    expect(
      isDecisionListResponse({
        ...makeDecisionList([]),
        pageInfo: { limit: 10, hasMore: 'yes', nextCursor: null },
      }),
    ).toBe(false);
  });

  it('libellés de lecture : domaine, priorité, demande et échéance sans recalcul', () => {
    expect(decisionDomainLabel('reservations')).toBe('Réservations');
    expect(decisionPriorityLabel('high')).toBe('haute');
    expect(decisionRequestLabel(reservationDecision(), 'Europe/Paris')).toBe(
      'Demande pour 8 personnes à 20 h',
    );
    expect(decisionRequestLabel(messageDecision(), 'Europe/Paris')).toBeNull();
    expect(decisionDueLabel(reservationDecision(), 'Europe/Paris')).toBe(
      'Échéance : lundi 21 décembre à 20 h',
    );
    expect(decisionDueLabel(messageDecision(), 'Europe/Paris')).toBeNull();
  });
});

describe('decisions.ts — permissions et actions du contrat', () => {
  it('fail-closed : rôle bloqué ou capability non confirmée ⇒ aucune action', () => {
    const reservation = reservationDecision();
    expect(canUseDecisionActions(reservation, OWNER_ACTOR)).toBe(true);
    expect(
      canUseDecisionActions(reservation, {
        role: 'READ_ONLY',
        capabilities: OWNER_ACTOR.capabilities,
      }),
    ).toBe(false);
    expect(
      canUseDecisionActions(reservation, { role: 'STAFF', capabilities: OWNER_ACTOR.capabilities }),
    ).toBe(false);
    expect(canUseDecisionActions(reservation, { role: 'OWNER', capabilities: null })).toBe(false);
    expect(canUseDecisionActions(reservation, { role: 'OWNER', capabilities: {} })).toBe(false);
    // Les appels n'ont pas de capability dédiée : le rôle autorisé suffit.
    expect(canUseDecisionActions(messageDecision(), { role: 'OWNER', capabilities: null })).toBe(
      true,
    );
  });

  it('extrait l’action de confirmation de réservation sans en inventer', () => {
    const action = reservationConfirmAction(reservationDecision());
    expect(action).toMatchObject({
      method: 'PATCH',
      path: `/reservations/${RESERVATION_ID}`,
      body: { status: 'CONFIRMED' },
      requiresConfirmation: true,
    });
    expect(reservationConfirmAction(messageDecision())).toBeNull();
    expect(reservationConfirmAction(campaignSuggestion())).toBeNull();
  });

  it('exécute strictement la méthode, le chemin et le corps du contrat', async () => {
    const client = {
      post: vi.fn().mockResolvedValue(undefined),
      patch: vi.fn().mockResolvedValue(undefined),
      del: vi.fn().mockResolvedValue(undefined),
    };
    const patchAction: DecisionApiAction = {
      type: 'api',
      label: 'Marquer comme traitée',
      method: 'PATCH',
      path: `/calls/messages/${MESSAGE_ID}`,
      body: { status: 'DONE' },
      requiresConfirmation: false,
    };
    await executeDecisionApiAction(client, messageDecision(), patchAction);
    expect(client.patch).toHaveBeenCalledWith(`/calls/messages/${MESSAGE_ID}`, { status: 'DONE' });
    expect(client.post).not.toHaveBeenCalled();
    expect(client.del).not.toHaveBeenCalled();

    await executeDecisionApiAction(client, messageDecision(), {
      ...patchAction,
      method: 'POST',
      path: '/x',
    });
    expect(client.post).toHaveBeenCalledWith('/x', { status: 'DONE' });
    await executeDecisionApiAction(client, messageDecision(), {
      ...patchAction,
      method: 'DELETE',
      path: '/y',
    });
    expect(client.del).toHaveBeenCalledWith('/y');
  });
});

describe('decisions.ts — simulation « Voir l’impact » (dérivée, sans écriture)', () => {
  it('34 → 42 couverts, +8 au créneau 20 h, nouveau pic, sans double comptage de l’attente', () => {
    const context = impactContext();
    const decision = reservationAt();
    const impact = buildImpactSimulation(decision, context);

    expect(impact).not.toBeNull();
    expect(impact!.partySize).toBe(8);
    expect(impact!.timeLabel).toBe('20 h');
    expect(impact!.serviceId).toBe('svc:2026-12-21:1');
    expect(impact!.serviceLabel).toBe('18 h 15 – 22 h 15');
    expect(impact!.coversBefore).toBe(34);
    expect(impact!.coversAfter).toBe(42);
    // 4 couverts réservés dans la fenêtre + 8 simulés (les 8 en attente ne sont pas recomptés).
    expect(impact!.windowBefore).toBe(4);
    expect(impact!.windowAfter).toBe(12);
    expect(impact!.slotIndex).toBe(4);
    expect(impact!.peak).toEqual({ covers: 12, times: ['20 h'], changed: true });
    expect(impact!.timeline).toEqual({
      serviceId: 'svc:2026-12-21:1',
      slotIndex: 4,
      covers: 8,
      originalSlotIndex: 4,
      selectableSlotIndexes: [5, 6],
    });
    // Aucune donnée de capacité/disponibilité n'est déduite.
    expect(Object.keys(impact!)).not.toContain('available');
    expect(Object.keys(impact!)).not.toContain('capacity');
  });

  it('pic inchangé quand l’ajout ne dépasse pas le pic existant', () => {
    const impact = buildImpactSimulation(reservationAt({ partySize: 1 }), impactContext());
    expect(impact).not.toBeNull();
    expect(impact!.windowAfter).toBe(5);
    expect(impact!.peak).toEqual({ covers: 10, times: ['19 h 30'], changed: false });
  });

  it('créneau sans fenêtre existante : +N dans une fenêtre simulée, pic recalculé', () => {
    const base = impactContext();
    const service = base.services[1];
    const context: ServiceContextResponse = {
      ...base,
      services: [
        base.services[0],
        {
          ...service,
          arrivals: {
            ...service.arrivals!,
            windows: [makeWindow('2026-12-21T19:30', 10, { arrivals: 2 })],
          },
        },
      ],
      service: base.services[1],
    };
    const impact = buildImpactSimulation(
      reservationDecision({ serviceAt: iso('2026-12-21T20:30') }),
      context,
    );
    expect(impact).not.toBeNull();
    expect(impact!.windowBefore).toBe(0);
    expect(impact!.windowAfter).toBe(8);
    expect(impact!.slotIndex).toBe(5);
    expect(impact!.peak).toEqual({ covers: 10, times: ['19 h 30'], changed: false });
  });

  it('aucune fenêtre d’arrivée : pas de pic inventé, total calculable conservé', () => {
    const base = impactContext();
    const service = base.services[1];
    const context: ServiceContextResponse = {
      ...base,
      services: [
        base.services[0],
        { ...service, arrivals: { ...service.arrivals!, windows: [], peak: null } },
      ],
      service: base.services[1],
    };
    const impact = buildImpactSimulation(reservationAt(), context);
    expect(impact).not.toBeNull();
    expect(impact!.peak).toBeNull();
    expect(impact!.coversAfter).toBe(42);
    expect(impact!.timeline).toMatchObject({ slotIndex: 4, covers: 8 });
  });

  it('renvoie null si les données nécessaires manquent (jamais de chiffre inventé)', () => {
    const context = impactContext();
    expect(buildImpactSimulation(reservationAt(), null)).toBeNull();
    expect(buildImpactSimulation(messageDecision(), context)).toBeNull();
    expect(buildImpactSimulation(reservationAt({ partySize: 'huit' }), context)).toBeNull();
    expect(buildImpactSimulation(reservationAt({ partySize: 0 }), context)).toBeNull();
    expect(buildImpactSimulation(reservationAt({ serviceAt: null }), context)).toBeNull();
    expect(
      buildImpactSimulation(reservationDecision({ serviceAt: iso('2026-12-22T20:00') }), context),
    ).toBeNull();
    const withoutIndicators: ServiceContextResponse = {
      ...context,
      services: context.services.map((service) => ({ ...service, indicators: undefined })),
    };
    expect(buildImpactSimulation(reservationAt(), withoutIndicators)).toBeNull();
  });

  it('ne touche jamais au réseau : aucune dépendance client dans le helper', () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    buildImpactSimulation(reservationAt(), impactContext());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
