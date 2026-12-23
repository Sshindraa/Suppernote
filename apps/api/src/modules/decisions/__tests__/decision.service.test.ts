import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEffectiveEntitlements: vi.fn(),
  restaurantFindUnique: vi.fn(),
  messageFindMany: vi.fn(),
  reservationFindMany: vi.fn(),
  reputationTaskFindMany: vi.fn(),
  campaignFindMany: vi.fn(),
}));

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurant: { findUnique: mocks.restaurantFindUnique },
    message: { findMany: mocks.messageFindMany },
    reservation: { findMany: mocks.reservationFindMany },
    reputationRecoveryTask: { findMany: mocks.reputationTaskFindMany },
    marketingCampaign: { findMany: mocks.campaignFindMany },
  },
}));

vi.mock('../../entitlements/entitlement.service', () => ({
  getEffectiveEntitlements: mocks.getEffectiveEntitlements,
}));

import { ServiceCopilotService } from '../../floor-plan/service-copilot.service';
import { collectDecisions, getDecisionSummary, listDecisions } from '../decision.service';

const NOW = new Date('2026-12-21T18:00:00.000Z'); // 19:00 à Paris
const RESTAURANT_ID = 'rest-decisions';

const PRO_CAPABILITIES = {
  'voice.inbound': true,
  'reservations.manage': true,
  'floorPlan.manage': true,
  'floorPlan.copilot': true,
  'widget.publish': true,
  'customers.basic': true,
  'customers.advanced': true,
  'analytics.basic': true,
  'agenticReservations.publish': true,
  'customers.vipRecognition': true,
  'reactivation.manage': true,
  'marketing.segments': true,
  'marketing.campaigns': true,
  'marketing.automations': true,
  'marketing.attribution': true,
  'crm.merge': true,
  'pos.connect': true,
  'reservations.payments': true,
  'customers.group': false,
  'reputation.feedback': true,
  'reputation.loyalty': true,
  'experiences.manage': true,
  'events.manage': true,
  'distribution.manage': true,
  'support.priority': true,
  'account.multiSite': false,
} as const;

function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg-1',
    callId: 'call-1',
    status: 'PENDING',
    customerName: 'Client Fictif',
    content: 'Merci de rappeler pour une demande spéciale.',
    createdAt: new Date('2026-12-21T17:30:00.000Z'),
    ...overrides,
  };
}

function reservationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res-1',
    state: 'PENDING',
    isTest: false,
    customerName: 'Client Fictif',
    partySize: 4,
    reservedAt: new Date('2026-12-21T20:00:00.000Z'),
    startsAt: new Date('2026-12-21T20:00:00.000Z'),
    channel: 'WEB',
    createdAt: new Date('2026-12-21T17:00:00.000Z'),
    callId: null,
    auditLog: [{ metadata: { requiresManualValidation: true } }],
    reservationPayments: [],
    ...overrides,
  };
}

function reputationTaskRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    status: 'OPEN',
    priority: 'HIGH',
    assignedToHash: null,
    createdAt: new Date('2026-12-21T16:00:00.000Z'),
    feedback: {
      id: 'fb-1',
      score: 2,
      comment: 'Service un peu lent.',
      submittedAt: new Date('2026-12-20T21:00:00.000Z'),
    },
    ...overrides,
  };
}

function campaignRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'camp-1',
    name: 'Remplir mardi midi',
    objective: 'Remplir un service creux',
    channel: 'EMAIL',
    status: 'READY',
    audienceCount: 24,
    createdAt: new Date('2026-12-21T15:00:00.000Z'),
    targetServiceStart: new Date('2026-12-22T11:00:00.000Z'),
    targetServiceEnd: new Date('2026-12-22T14:00:00.000Z'),
    _count: { automationDispatches: 0 },
    legacyReactivation: null,
    ...overrides,
  };
}

function copilotRec(overrides: Record<string, unknown> = {}) {
  return {
    id: 'uuid-random',
    occurrenceKey: 'late-reservation:res-9:2026-12-21T17:30:00.000Z',
    ruleVersion: 'v1',
    kind: 'late-reservation',
    priority: 'critical',
    title: 'Client Fictif est en retard de 30 min — appeler / marquer absent',
    reason: "Le client n'est pas arrivé et le créneau a débuté il y a 30 minutes.",
    action: { type: 'link', label: 'Ouvrir les réservations', href: '/dashboard/reservations' },
    entityId: 'res-9',
    expiresAt: '2026-12-21T18:30:00.000Z',
    metrics: { minutesLate: 30, customerName: 'Client Fictif' },
    ...overrides,
  } as never;
}

function suggestionRec(overrides: Record<string, unknown> = {}) {
  return copilotRec({
    occurrenceKey: 'table-soon-free:res-8:2026-12-21T17:00:00.000Z',
    kind: 'table-soon-free',
    priority: 'medium',
    title: 'Table 12 (Client Fictif, 2 pers.) devrait se libérer vers 20:05',
    reason: 'Le service a commencé vers 18:05 ; libération estimée à 20:05.',
    action: { type: 'link', label: 'Voir le plan', href: '/dashboard/floor-plan' },
    entityId: 'res-8',
    expiresAt: '2026-12-21T18:05:00.000Z',
    metrics: {
      covers: 2,
      tableName: '12',
      customerName: 'Client Fictif',
      estimatedDurationMinutes: 65,
    },
    ...overrides,
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  delete process.env.MARKETING_SENDS_ENABLED;
  mocks.restaurantFindUnique.mockResolvedValue({ timezone: 'Europe/Paris' });
  mocks.getEffectiveEntitlements.mockResolvedValue({
    id: 'pro',
    capabilities: { ...PRO_CAPABILITIES },
  });
  mocks.messageFindMany.mockResolvedValue([]);
  mocks.reservationFindMany.mockResolvedValue([]);
  mocks.reputationTaskFindMany.mockResolvedValue([]);
  mocks.campaignFindMany.mockResolvedValue([]);
  vi.spyOn(ServiceCopilotService.prototype, 'getActionableRecommendations').mockResolvedValue([]);
  vi.spyOn(ServiceCopilotService.prototype, 'getRecommendations').mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('centre de décisions — agrégation', () => {
  it('aucun élément : compteur 0, sources vides, réponse complète', async () => {
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary).toMatchObject({
      generatedAt: NOW.toISOString(),
      timeZone: 'Europe/Paris',
      complete: true,
      actionRequiredCount: 0,
      priorities: [],
    });
    expect(summary.sources.map((source) => [source.key, source.availability])).toEqual([
      ['calls', 'empty'],
      ['reservations', 'empty'],
      ['reputation', 'empty'],
      ['marketing', 'empty'],
      ['floor_plan', 'empty'],
    ]);
  });

  it('plusieurs sources simultanées : catégories, priorités et compteur cohérent', async () => {
    mocks.messageFindMany.mockResolvedValue([messageRow()]);
    mocks.reservationFindMany.mockResolvedValue([reservationRow()]);
    mocks.reputationTaskFindMany.mockResolvedValue([reputationTaskRow()]);
    mocks.campaignFindMany.mockResolvedValue([campaignRow()]);
    vi.spyOn(ServiceCopilotService.prototype, 'getActionableRecommendations').mockResolvedValue([
      copilotRec(),
      copilotRec({
        occurrenceKey: 'reported-delay:log-1',
        kind: 'reported-delay',
        entityId: 'res-10',
        priority: 'high',
        expiresAt: '2026-12-21T21:00:00.000Z',
        metrics: { minutesLate: 20 },
      }),
    ]);

    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });

    expect(summary.actionRequiredCount).toBe(5); // 1 message, 1 résa, 1 avis, 2 Copilot ; campagne = suggestion
    expect(summary.complete).toBe(true);
    expect(summary.sources).toMatchObject([
      { key: 'calls', availability: 'available', actionRequiredCount: 1 },
      { key: 'reservations', availability: 'available', actionRequiredCount: 1 },
      { key: 'reputation', availability: 'available', actionRequiredCount: 1 },
      { key: 'marketing', availability: 'available', actionRequiredCount: 0 },
      { key: 'floor_plan', availability: 'available', actionRequiredCount: 2, partial: false },
    ]);
    expect(summary.priorities).toHaveLength(3);
    expect(summary.priorities[0]).toMatchObject({
      domain: 'floor_plan',
      type: 'late_reservation',
      priority: 'critical',
    });
    expect(summary.priorities.map((item) => item.priority)).toEqual(['critical', 'high', 'high']);
    // Aucune donnée personnelle superflue dans les décisions Copilot.
    expect(JSON.stringify(summary.priorities)).not.toContain('Client Fictif');
  });

  it('message PENDING → DONE → rouvert : même identifiant, disparition puis retour', async () => {
    mocks.messageFindMany.mockResolvedValue([messageRow()]);
    const first = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(first.actionRequiredCount).toBe(1);
    const id = first.priorities[0].id;
    expect(id).toBe('calls:message_pending:msg-1');

    mocks.messageFindMany.mockResolvedValue([]);
    const done = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(done.actionRequiredCount).toBe(0);

    mocks.messageFindMany.mockResolvedValue([messageRow({ status: 'PENDING' })]);
    const reopened = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(reopened.actionRequiredCount).toBe(1);
    expect(reopened.priorities[0].id).toBe(id);
  });

  it('un outcome MESSAGE sans Message ne crée aucune décision', async () => {
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(0);
    expect(mocks.messageFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { restaurantId: RESTAURANT_ID, status: 'PENDING' },
      }),
    );
  });

  it('réservation PENDING avec validation manuelle : actionnable, action Confirmer disponible', async () => {
    mocks.reservationFindMany.mockResolvedValue([reservationRow()]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(1);
    const decision = summary.priorities[0];
    expect(decision).toMatchObject({
      id: 'reservations:manual_validation:res-1',
      domain: 'reservations',
      type: 'manual_validation',
      category: 'ACTION_REQUIRED',
      priority: 'high', // service dans 2 h
      serviceAt: '2026-12-21T20:00:00.000Z',
      context: { awaitingCardGuarantee: false },
    });
    expect(decision.actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'api', method: 'PATCH', path: '/reservations/res-1' }),
      ]),
    );
  });

  it('réservation PENDING en attente exclusive d’empreinte : exclue', async () => {
    mocks.reservationFindMany.mockResolvedValue([
      reservationRow({
        auditLog: [{ metadata: { requiresManualValidation: false } }],
        reservationPayments: [
          { status: 'REQUIRES_PAYMENT_METHOD', expiresAt: new Date('2026-12-21T19:00:00.000Z') },
        ],
      }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(0);
    expect(summary.sources.find((s) => s.key === 'reservations')?.availability).toBe('empty');
  });

  it('double condition, empreinte ouverte : aucune intervention humaine', async () => {
    mocks.reservationFindMany.mockResolvedValue([
      reservationRow({
        auditLog: [{ metadata: { requiresManualValidation: true, awaitingCardGuarantee: true } }],
        reservationPayments: [
          {
            status: 'REQUIRES_ACTION',
            expiresAt: new Date('2026-12-21T19:00:00.000Z'),
            policySnapshot: { type: 'CARD_GUARANTEE' },
          },
        ],
      }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(0);
    expect(summary.sources.find((s) => s.key === 'reservations')).toMatchObject({
      availability: 'empty',
      actionRequiredCount: 0,
    });
  });

  it('double condition, empreinte satisfaite : exactement une décision à valider', async () => {
    mocks.reservationFindMany.mockResolvedValue([
      reservationRow({
        auditLog: [{ metadata: { requiresManualValidation: true, awaitingCardGuarantee: true } }],
        reservationPayments: [
          {
            status: 'AUTHORIZED',
            expiresAt: null,
            policySnapshot: { type: 'CARD_GUARANTEE' },
          },
        ],
      }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(1);
    const decision = summary.priorities[0];
    expect(decision).toMatchObject({
      id: 'reservations:manual_validation:res-1',
      domain: 'reservations',
      type: 'manual_validation',
      reason: 'Empreinte enregistrée, validation humaine attendue.',
      context: { awaitingCardGuarantee: false, guaranteeSatisfied: true },
    });
    expect(decision.actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'api',
          method: 'PATCH',
          path: '/reservations/res-1',
          body: { status: 'CONFIRMED' },
        }),
      ]),
    );
  });

  it.each(['FAILED', 'EXPIRED', 'CANCELLED'])(
    'double condition, empreinte %s : jamais assimilée à satisfaite, aucune décision',
    async (status) => {
      mocks.reservationFindMany.mockResolvedValue([
        reservationRow({
          auditLog: [{ metadata: { requiresManualValidation: true, awaitingCardGuarantee: true } }],
          reservationPayments: [
            {
              status,
              expiresAt: status === 'EXPIRED' ? new Date('2026-12-21T19:00:00.000Z') : null,
              policySnapshot: { type: 'CARD_GUARANTEE' },
            },
          ],
        }),
      ]);
      const summary = await getDecisionSummary({
        restaurantId: RESTAURANT_ID,
        siteRole: 'MANAGER',
        now: NOW,
      });
      expect(summary.actionRequiredCount).toBe(0);
    },
  );

  it.each(['FAILED', 'EXPIRED', 'CANCELLED'])(
    'demande historique sans clé awaitingCardGuarantee, empreinte %s : aucune décision',
    async (status) => {
      mocks.reservationFindMany.mockResolvedValue([
        reservationRow({
          auditLog: [{ metadata: { requiresManualValidation: true } }],
          reservationPayments: [
            {
              status,
              expiresAt: status === 'EXPIRED' ? new Date('2026-12-21T19:00:00.000Z') : null,
              policySnapshot: { type: 'CARD_GUARANTEE' },
            },
          ],
        }),
      ]);
      const summary = await getDecisionSummary({
        restaurantId: RESTAURANT_ID,
        siteRole: 'MANAGER',
        now: NOW,
      });
      expect(summary.actionRequiredCount).toBe(0);
      expect(summary.sources.find((s) => s.key === 'reservations')).toMatchObject({
        availability: 'empty',
        actionRequiredCount: 0,
      });
    },
  );

  it('exclut réservations de test, annulées, expirées, passées et hors périmètre', async () => {
    mocks.reservationFindMany.mockResolvedValue([
      reservationRow({ id: 'test', isTest: true }),
      reservationRow({ id: 'cancelled', state: 'CANCELLED' }),
      reservationRow({ id: 'expired', state: 'EXPIRED' }),
      reservationRow({
        id: 'past',
        startsAt: new Date('2026-12-21T17:00:00.000Z'),
        reservedAt: new Date('2026-12-21T17:00:00.000Z'),
      }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(0);
  });

  it('utilise la politique de création (audit), pas la politique actuelle', async () => {
    // Audit : validation manuelle true — même si la config actuelle a changé, on garde l'audit.
    mocks.reservationFindMany.mockResolvedValue([reservationRow()]);
    const included = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(included.actionRequiredCount).toBe(1);

    // Audit : validation manuelle false — une politique actuelle true ne crée pas de décision.
    mocks.reservationFindMany.mockResolvedValue([
      reservationRow({ auditLog: [{ metadata: { requiresManualValidation: false } }] }),
    ]);
    const excluded = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(excluded.actionRequiredCount).toBe(0);
  });

  it('campagne READY manuelle = SUGGESTION non comptée ; planifiée, automation, héritée et obsolète exclues', async () => {
    mocks.campaignFindMany.mockResolvedValue([
      campaignRow(),
      campaignRow({ id: 'auto', _count: { automationDispatches: 1 } }),
      campaignRow({ id: 'legacy', legacyReactivation: { id: 'r-1' } }),
      campaignRow({ id: 'obsolete', targetServiceStart: new Date('2026-12-21T17:00:00.000Z') }),
      campaignRow({
        id: 'ended',
        targetServiceStart: new Date('2026-12-21T18:30:00.000Z'),
        targetServiceEnd: new Date('2026-12-21T17:00:00.000Z'),
      }),
      campaignRow({ id: 'scheduled', status: 'SCHEDULED' }),
      campaignRow({ id: 'draft', status: 'DRAFT' }),
      campaignRow({ id: 'empty', audienceCount: 0 }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    // Aucune preuve d'une approbation explicitement demandée en base : jamais ACTION_REQUIRED.
    expect(summary.actionRequiredCount).toBe(0);
    expect(summary.sources.find((s) => s.key === 'marketing')).toMatchObject({
      availability: 'available',
      actionRequiredCount: 0,
    });

    const suggestions = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
      category: 'SUGGESTION',
    });
    expect(suggestions.total).toBe(1);
    expect(suggestions.data[0]).toMatchObject({
      id: 'marketing:campaign_ready:camp-1',
      category: 'SUGGESTION',
      priority: 'low',
      dueAt: null,
      serviceAt: '2026-12-22T11:00:00.000Z',
      expiresAt: '2026-12-22T11:00:00.000Z',
      actions: [{ type: 'link', label: 'Ouvrir les campagnes', href: '/dashboard/marketing' }],
    });
  });

  it('ne propose jamais d’envoi de campagne, même quand MARKETING_SENDS_ENABLED=true', async () => {
    mocks.campaignFindMany.mockResolvedValue([campaignRow()]);
    process.env.MARKETING_SENDS_ENABLED = 'true';
    const suggestions = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
      category: 'SUGGESTION',
    });
    expect(suggestions.data[0].actions.some((action) => action.type === 'api')).toBe(false);
  });

  it('tâche de réputation ouverte/in progress ; résolues exclues et permissions respectées', async () => {
    mocks.reputationTaskFindMany.mockResolvedValue([
      reputationTaskRow({ id: 'open', status: 'OPEN' }),
      reputationTaskRow({
        id: 'progress',
        status: 'IN_PROGRESS',
        priority: 'NORMAL',
        assignedToHash: null,
        feedback: { id: 'fb-2', score: 1, comment: null, submittedAt: NOW },
      }),
      reputationTaskRow({
        id: 'assigned',
        status: 'IN_PROGRESS',
        priority: 'NORMAL',
        assignedToHash: 'actor-hash',
      }),
      reputationTaskRow({ id: 'resolved', status: 'RESOLVED', priority: 'NORMAL' }),
      reputationTaskRow({ id: 'dismissed', status: 'DISMISSED', priority: 'NORMAL' }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(2);

    const orgMember = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'ORG_MEMBER',
      now: NOW,
    });
    expect(orgMember.sources.find((s) => s.key === 'reputation')).toMatchObject({
      availability: 'forbidden',
      actionRequiredCount: null,
      reason: 'role_forbidden',
    });
    expect(orgMember.actionRequiredCount).toBe(0);
  });

  it('recommandation Copilot actionnable expirée exclue ; suggestions hors compteur', async () => {
    vi.spyOn(ServiceCopilotService.prototype, 'getActionableRecommendations').mockResolvedValue([
      copilotRec({ expiresAt: '2026-12-21T17:00:00.000Z' }),
    ]);
    vi.spyOn(ServiceCopilotService.prototype, 'getRecommendations').mockResolvedValue([
      suggestionRec(),
    ]);

    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(0);
    expect(vi.mocked(ServiceCopilotService.prototype.getRecommendations)).not.toHaveBeenCalled();

    const suggestions = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
      category: 'SUGGESTION',
    });
    expect(suggestions.total).toBe(1);
    expect(suggestions.data[0]).toMatchObject({
      domain: 'floor_plan',
      category: 'SUGGESTION',
      title: 'Table bientôt libre',
    });
    expect(JSON.stringify(suggestions.data[0])).not.toContain('Client Fictif');
    expect(suggestions.sources.find((s) => s.key === 'floor_plan')).toMatchObject({
      partial: true,
      reason: 'suggestions_top_3_only',
      actionRequiredCount: 0,
    });
  });

  it('déduplique un identifiant stable répété', async () => {
    mocks.messageFindMany.mockResolvedValue([messageRow(), messageRow()]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(1);
  });

  it('isole par restaurantId dans toutes les sources', async () => {
    await getDecisionSummary({ restaurantId: 'rest-other', siteRole: 'OWNER', now: NOW });
    expect(mocks.messageFindMany.mock.calls[0][0].where.restaurantId).toBe('rest-other');
    expect(mocks.reservationFindMany.mock.calls[0][0].where.restaurantId).toBe('rest-other');
    expect(mocks.reputationTaskFindMany.mock.calls[0][0].where.restaurantId).toBe('rest-other');
    expect(mocks.campaignFindMany.mock.calls[0][0].where.restaurantId).toBe('rest-other');
    expect(
      vi.mocked(ServiceCopilotService.prototype.getActionableRecommendations),
    ).toHaveBeenCalledWith('rest-other', NOW);
  });

  it('source indisponible : les autres répondent, complete=false et pas de faux « tout est traité »', async () => {
    mocks.messageFindMany.mockRejectedValue(new Error('db down'));
    mocks.reputationTaskFindMany.mockResolvedValue([reputationTaskRow()]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.complete).toBe(false);
    expect(summary.actionRequiredCount).toBe(1);
    expect(summary.sources.find((s) => s.key === 'calls')).toMatchObject({
      availability: 'unavailable',
      actionRequiredCount: null,
    });
    expect(summary.sources.find((s) => s.key === 'reputation')?.availability).toBe('available');
  });

  it('capacités indisponibles : sources gardées indisponibles, jamais de faux zéro', async () => {
    mocks.getEffectiveEntitlements.mockRejectedValue(new Error('plan unknown'));
    mocks.messageFindMany.mockResolvedValue([messageRow()]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.complete).toBe(false);
    expect(summary.sources.find((s) => s.key === 'calls')?.availability).toBe('available');
    for (const key of ['reservations', 'reputation', 'marketing', 'floor_plan']) {
      expect(summary.sources.find((s) => s.key === key)).toMatchObject({
        availability: 'unavailable',
        actionRequiredCount: null,
      });
    }
  });

  it('plan sans capacités : sources désactivées sans révéler de compteur', async () => {
    mocks.getEffectiveEntitlements.mockResolvedValue({
      id: 'essential',
      capabilities: {
        ...PRO_CAPABILITIES,
        'marketing.campaigns': false,
        'reputation.feedback': false,
        'floorPlan.copilot': false,
      },
    });
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(summary.complete).toBe(true);
    for (const key of ['reputation', 'marketing', 'floor_plan']) {
      expect(summary.sources.find((s) => s.key === key)).toMatchObject({
        availability: 'disabled',
        actionRequiredCount: null,
        reason: 'capability_not_included',
      });
    }
    expect(mocks.reputationTaskFindMany).not.toHaveBeenCalled();
    expect(mocks.campaignFindMany).not.toHaveBeenCalled();
  });

  it('fuseau du restaurant exposé et heure de Paris conservée dans les dates ISO', async () => {
    mocks.restaurantFindUnique.mockResolvedValue({ timezone: 'America/New_York' });
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.timeZone).toBe('America/New_York');
    expect(summary.generatedAt).toBe('2026-12-21T18:00:00.000Z');
  });

  it('tri stable, pagination par curseur, cohérence compteur/liste et modification concurrente', async () => {
    const messages = Array.from({ length: 5 }, (_, index) =>
      messageRow({
        id: `msg-${index + 1}`,
        createdAt: new Date(`2026-12-21T17:0${index}:00.000Z`),
      }),
    );
    mocks.messageFindMany.mockResolvedValue(messages);
    mocks.reputationTaskFindMany.mockResolvedValue([reputationTaskRow()]);

    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(6);

    const pages = [];
    let cursor: string | undefined;
    do {
      const page = await listDecisions({
        restaurantId: RESTAURANT_ID,
        siteRole: 'OWNER',
        now: NOW,
        limit: 2,
        cursor,
      });
      expect(page.total).toBe(6);
      pages.push(...page.data);
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);
    expect(pages).toHaveLength(6);
    expect(new Set(pages.map((p) => p.id)).size).toBe(6);

    const all = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
      limit: 100,
    });
    expect(all.data.map((d) => d.id)).toEqual(pages.map((d) => d.id));
    expect(all.total).toBe(summary.actionRequiredCount);

    // Résolution concurrente : le message traité disparaît à la lecture suivante.
    mocks.messageFindMany.mockResolvedValue(messages.slice(1).map((m) => ({ ...m })));
    const after = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(after.actionRequiredCount).toBe(5);
  });

  it('pagination robuste quand un élément est résolu entre deux pages', async () => {
    const messages = Array.from({ length: 4 }, (_, index) =>
      messageRow({
        id: `m-${index + 1}`,
        createdAt: new Date(`2026-12-21T16:0${index}:00.000Z`),
      }),
    );
    mocks.messageFindMany.mockResolvedValue(messages);
    const first = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
      limit: 2,
    });
    expect(first.data).toHaveLength(2);
    expect(first.pageInfo.hasMore).toBe(true);
    // Le premier élément de la page suivante reste retrouvé même si un élément précédent a disparu.
    const cursor = first.pageInfo.nextCursor!;
    mocks.messageFindMany.mockResolvedValue(messages.slice(1));
    const second = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
      limit: 10,
      cursor,
    });
    expect(second.data.map((d) => d.id)).toEqual([
      'calls:message_pending:m-3',
      'calls:message_pending:m-4',
    ]);
  });

  it('refuse un curseur invalide', async () => {
    await expect(
      listDecisions({
        restaurantId: RESTAURANT_ID,
        siteRole: 'OWNER',
        now: NOW,
        cursor: 'not-a-cursor',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  });

  it('volume important : lecture unique par source, compteur exact, latence locale bornée', async () => {
    const rows = Array.from({ length: 3000 }, (_, index) =>
      messageRow({
        id: `volume-${String(index).padStart(4, '0')}`,
        createdAt: new Date(NOW.getTime() - index * 60_000),
      }),
    );
    mocks.messageFindMany.mockResolvedValue(rows);
    const started = performance.now();
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    const page = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
      limit: 20,
    });
    const elapsed = performance.now() - started;
    expect(summary.actionRequiredCount).toBe(3000);
    expect(page.total).toBe(3000);
    expect(page.data).toHaveLength(20);
    expect(mocks.messageFindMany).toHaveBeenCalledTimes(2); // summary puis page (une lecture par source et par appel)
    expect(elapsed).toBeLessThan(2500);
    // Mesure locale consignée pour le rapport (aucune donnée personnelle).
    console.info(`[decisions:volume] 3000 messages, summary+page: ${elapsed.toFixed(1)} ms`);
  });

  it('collecte brute : aucune exception ne remonte, sources en statut stable', async () => {
    const collection = await collectDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
      includeSuggestions: false,
    });
    expect(collection.items).toEqual([]);
    expect(collection.sources).toHaveLength(5);
  });

  it('une même réservation avec retard annoncé puis dépassement = une seule décision consolidée', async () => {
    const reported = copilotRec({
      occurrenceKey: 'reported-delay:log-1',
      kind: 'reported-delay',
      entityId: 'res-9',
      priority: 'high',
      expiresAt: '2026-12-21T22:45:00.000Z',
      action: {
        type: 'link',
        label: 'Analyser l’impact',
        href: '/dashboard/floor-plan?reservationId=res-9&delayMinutes=15&delayReportId=log-1',
      },
      metrics: {
        minutesLate: 15,
        initialStartsAt: '2026-12-21T18:20:00.000Z',
        expectedArrivalAt: '2026-12-21T18:35:00.000Z',
        delayReportId: 'log-1',
        reportedDelayMinutes: 15,
      },
    });
    const late = copilotRec({
      occurrenceKey: 'late-reservation:res-9:2026-12-21T18:20:00.000Z',
      kind: 'late-reservation',
      entityId: 'res-9',
      priority: 'critical',
      expiresAt: '2026-12-21T19:20:00.000Z',
      metrics: { minutesLate: 40, initialStartsAt: '2026-12-21T18:20:00.000Z' },
    });
    vi.spyOn(ServiceCopilotService.prototype, 'getActionableRecommendations').mockResolvedValue([
      reported,
      late,
    ]);

    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.actionRequiredCount).toBe(1);
    const decision = summary.priorities[0];
    expect(decision).toMatchObject({
      id: 'floor_plan:reservation_delay:res-9:2026-12-21T18:20:00.000Z',
      type: 'late_reservation',
      category: 'ACTION_REQUIRED',
      priority: 'critical',
      serviceAt: '2026-12-21T18:20:00.000Z',
      context: {
        reservationId: 'res-9',
        minutesLate: 40,
        reportedDelayMinutes: 15,
        initialStartsAt: '2026-12-21T18:20:00.000Z',
        expectedArrivalAt: '2026-12-21T18:35:00.000Z',
        delayReportId: 'log-1',
      },
    });
    expect(decision.title).toContain('malgré un retard annoncé');
    const links = decision.actions
      .filter((action) => action.type === 'link')
      .map((action) => action.href);
    expect(links).toContain('/dashboard/reservations?reservation=res-9&date=2026-12-21');
    expect(links).toContain(
      '/dashboard/floor-plan?reservationId=res-9&delayMinutes=15&delayReportId=log-1',
    );
    expect(new Set(links).size).toBe(links.length);
  });

  it('retard annoncé seul valide reste une décision reported_delay avec heure initiale et attendue', async () => {
    vi.spyOn(ServiceCopilotService.prototype, 'getActionableRecommendations').mockResolvedValue([
      copilotRec({
        occurrenceKey: 'reported-delay:log-2',
        kind: 'reported-delay',
        entityId: 'res-11',
        priority: 'high',
        expiresAt: '2026-12-21T22:00:00.000Z',
        metrics: {
          minutesLate: 20,
          initialStartsAt: '2026-12-21T19:30:00.000Z',
          expectedArrivalAt: '2026-12-21T19:50:00.000Z',
          delayReportId: 'log-2',
          reportedDelayMinutes: 20,
        },
      }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.priorities[0]).toMatchObject({
      id: 'floor_plan:reservation_delay:res-11:2026-12-21T19:30:00.000Z',
      type: 'reported_delay',
      context: {
        minutesLate: 20,
        reportedDelayMinutes: 20,
        initialStartsAt: '2026-12-21T19:30:00.000Z',
        expectedArrivalAt: '2026-12-21T19:50:00.000Z',
        delayReportId: 'log-2',
      },
    });
  });

  it('réservation devenue en retard sans signalement actif = late_reservation', async () => {
    vi.spyOn(ServiceCopilotService.prototype, 'getActionableRecommendations').mockResolvedValue([
      copilotRec({
        occurrenceKey: 'late-reservation:res-12:2026-12-21T18:30:00.000Z',
        kind: 'late-reservation',
        entityId: 'res-12',
        priority: 'high',
        expiresAt: '2026-12-21T19:30:00.000Z',
        metrics: { minutesLate: 30, initialStartsAt: '2026-12-21T18:30:00.000Z' },
      }),
    ]);
    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'MANAGER',
      now: NOW,
    });
    expect(summary.priorities[0]).toMatchObject({
      id: 'floor_plan:reservation_delay:res-12:2026-12-21T18:30:00.000Z',
      type: 'late_reservation',
      serviceAt: '2026-12-21T18:30:00.000Z',
      context: {
        reportedDelayMinutes: null,
        expectedArrivalAt: null,
        delayReportId: null,
        initialStartsAt: '2026-12-21T18:30:00.000Z',
      },
    });
  });

  it('synthèse minimisée (sans contenu ni nom) mais liste autorisée détaillée avec liens profonds', async () => {
    mocks.messageFindMany.mockResolvedValue([
      messageRow({ content: 'Texte sensible laissé par le client au téléphone.' }),
    ]);
    mocks.reservationFindMany.mockResolvedValue([reservationRow()]);

    const summary = await getDecisionSummary({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
    });
    expect(JSON.stringify(summary.priorities)).not.toContain('Client Fictif');
    expect(JSON.stringify(summary.priorities)).not.toContain('Texte sensible');
    for (const priority of summary.priorities) expect(priority.summary).toBeNull();

    const list = await listDecisions({
      restaurantId: RESTAURANT_ID,
      siteRole: 'OWNER',
      now: NOW,
      limit: 10,
    });
    const message = list.data.find((item) => item.domain === 'calls')!;
    expect(message.summary).toBe('Texte sensible laissé par le client au téléphone.');
    expect(message.context).toEqual({ callId: 'call-1' });
    expect(message.actions).toContainEqual({
      type: 'link',
      label: 'Ouvrir les appels',
      href: '/dashboard/calls?appel=call-1',
    });

    const reservation = list.data.find((item) => item.domain === 'reservations')!;
    expect(reservation.actions).toContainEqual({
      type: 'link',
      label: 'Ouvrir la réservation',
      href: '/dashboard/reservations?reservation=res-1&date=2026-12-21',
    });
  });
});
