import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeApp, getApp } from '../../../test/helpers';

const mocks = vi.hoisted(() => ({
  getDecisionSummary: vi.fn(),
  listDecisions: vi.fn(),
}));

vi.mock('../decision.service', () => ({
  getDecisionSummary: mocks.getDecisionSummary,
  listDecisions: mocks.listDecisions,
}));

import { DecisionCursorError, type Decision } from '../decision.types';

const AUTH = { authorization: 'Bearer test' };

const decision: Decision = {
  id: 'calls:message_pending:msg-1',
  domain: 'calls',
  type: 'message_pending',
  category: 'ACTION_REQUIRED',
  priority: 'medium',
  title: 'Demande laissée par téléphone',
  summary: 'Rappeler pour une demande spéciale.',
  reason: 'Un message laissé par un client attend un traitement humain.',
  createdAt: '2026-12-21T17:30:00.000Z',
  serviceAt: null,
  dueAt: null,
  expiresAt: null,
  source: { type: 'message', id: 'msg-1' },
  actions: [
    {
      type: 'api',
      label: 'Marquer comme traitée',
      method: 'PATCH',
      path: '/calls/messages/msg-1',
      body: { status: 'DONE' },
      requiresConfirmation: false,
    },
  ],
  context: { callId: 'call-1', customerName: 'Client Fictif' },
};

const summaryPayload = {
  generatedAt: '2026-12-21T18:00:00.000Z',
  timeZone: 'Europe/Paris',
  complete: true,
  actionRequiredCount: 1,
  priorities: [decision],
  sources: [
    {
      key: 'calls',
      availability: 'available',
      actionRequiredCount: 1,
      reason: null,
      partial: false,
    },
    {
      key: 'reservations',
      availability: 'empty',
      actionRequiredCount: 0,
      reason: null,
      partial: false,
    },
    {
      key: 'reputation',
      availability: 'disabled',
      actionRequiredCount: null,
      reason: 'capability_not_included',
      partial: false,
    },
    {
      key: 'marketing',
      availability: 'disabled',
      actionRequiredCount: null,
      reason: 'capability_not_included',
      partial: false,
    },
    {
      key: 'floor_plan',
      availability: 'disabled',
      actionRequiredCount: null,
      reason: 'capability_not_included',
      partial: false,
    },
  ],
};

const listPayload = {
  generatedAt: '2026-12-21T18:00:00.000Z',
  timeZone: 'Europe/Paris',
  complete: true,
  total: 1,
  count: 1,
  data: [decision],
  pageInfo: { limit: 20, hasMore: false, nextCursor: null },
  sources: summaryPayload.sources,
};

describe('routes /decisions', () => {
  afterAll(closeApp);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDecisionSummary.mockResolvedValue(summaryPayload);
    mocks.listDecisions.mockResolvedValue(listPayload);
  });

  it('refuse sans authentification', async () => {
    const app = await getApp();
    expect((await app.inject({ method: 'GET', url: '/decisions/summary' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/decisions' })).statusCode).toBe(401);
  });

  it('sert la synthèse au propriétaire avec le restaurant de la session', async () => {
    const app = await getApp();
    const response = await app.inject({
      method: 'GET',
      url: '/decisions/summary',
      headers: { ...AUTH, 'x-test-restaurant-id': 'rest-session' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      actionRequiredCount: 1,
      complete: true,
      priorities: [expect.objectContaining({ id: decision.id })],
    });
    expect(mocks.getDecisionSummary).toHaveBeenCalledWith({
      restaurantId: 'rest-session',
      siteRole: 'OWNER',
    });
  });

  it.each([
    ['STAFF', 'x-test-enforce-role-policy'],
    ['READ_ONLY', 'x-test-enforce-role-policy'],
    ['STAFF', undefined],
    ['READ_ONLY', undefined],
  ] as const)('refuse le rôle %s (role policy : %s)', async (role, enforce) => {
    const app = await getApp();
    const headers: Record<string, string> = {
      ...AUTH,
      'x-test-site-role': role,
      ...(enforce ? { [enforce]: '1' } : {}),
    };
    const response = await app.inject({ method: 'GET', url: '/decisions/summary', headers });
    expect(response.statusCode).toBe(403);
    expect(mocks.getDecisionSummary).not.toHaveBeenCalled();
  });

  it('autorise ORG_MEMBER (compte historique) et MANAGER', async () => {
    const app = await getApp();
    for (const role of ['MANAGER', 'ORG_MEMBER'] as const) {
      const response = await app.inject({
        method: 'GET',
        url: '/decisions/summary',
        headers: { ...AUTH, 'x-test-site-role': role },
      });
      expect(response.statusCode).toBe(200);
    }
    expect(mocks.getDecisionSummary).toHaveBeenLastCalledWith({
      restaurantId: 'test-rest-1',
      siteRole: 'ORG_MEMBER',
    });
  });

  it('passe les filtres et la pagination à la liste, avec les valeurs par défaut', async () => {
    const app = await getApp();
    const first = await app.inject({ method: 'GET', url: '/decisions', headers: AUTH });
    expect(first.statusCode).toBe(200);
    expect(mocks.listDecisions).toHaveBeenCalledWith({
      restaurantId: 'test-rest-1',
      siteRole: 'OWNER',
      category: undefined,
      domain: undefined,
      limit: 20,
      cursor: undefined,
    });

    const filtered = await app.inject({
      method: 'GET',
      url: '/decisions?category=SUGGESTION&domain=floor_plan&limit=5&cursor=abc',
      headers: AUTH,
    });
    expect(filtered.statusCode).toBe(200);
    expect(mocks.listDecisions).toHaveBeenLastCalledWith({
      restaurantId: 'test-rest-1',
      siteRole: 'OWNER',
      category: 'SUGGESTION',
      domain: 'floor_plan',
      limit: 5,
      cursor: 'abc',
    });
  });

  it('valide les paramètres de requête', async () => {
    const app = await getApp();
    expect(
      (await app.inject({ method: 'GET', url: '/decisions?category=WRONG', headers: AUTH }))
        .statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'GET', url: '/decisions?limit=101', headers: AUTH })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'GET', url: '/decisions?domain=other', headers: AUTH }))
        .statusCode,
    ).toBe(400);
  });

  it('renvoie 400 pour un curseur invalide', async () => {
    mocks.listDecisions.mockRejectedValue(new DecisionCursorError());
    const app = await getApp();
    const response = await app.inject({
      method: 'GET',
      url: '/decisions?cursor=bad',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'INVALID_CURSOR' });
  });
});
