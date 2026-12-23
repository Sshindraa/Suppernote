import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeApp, getApp } from '../../../test/helpers';

const mocks = vi.hoisted(() => ({
  getServiceContext: vi.fn(),
}));

vi.mock('../service-context.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../service-context.service')>();
  return { ...actual, getServiceContext: mocks.getServiceContext };
});

import {
  InvalidServiceDateError,
  RestaurantNotFoundError,
  ServiceNotFoundError,
  buildServiceContext,
} from '../service-context.service';
import { restaurantWallTimeToInstant } from '../service-resolution';
import { DEUX_SERVICES_HOURS } from './fixtures';

const AUTH = { authorization: 'Bearer test' };

const payload = {
  generatedAt: '2026-12-22T09:00:00.000Z',
  timeZone: 'Europe/Paris',
  civilDate: '2026-12-22',
  operatingDate: '2026-12-22',
  consultedDate: '2026-12-22',
  operationalContext: 'BEFORE_FIRST_SERVICE',
  selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: 'svc:2026-12-22:0' },
  services: [],
  service: null,
};

describe('routes GET /dashboard/service-context', () => {
  afterAll(closeApp);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getServiceContext.mockResolvedValue(payload);
  });

  it('refuse sans authentification', async () => {
    const app = await getApp();
    const response = await app.inject({ method: 'GET', url: '/dashboard/service-context' });
    expect(response.statusCode).toBe(401);
    expect(mocks.getServiceContext).not.toHaveBeenCalled();
  });

  it('sert le contexte au propriétaire avec le restaurant de la session', async () => {
    const app = await getApp();
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/service-context',
      headers: { ...AUTH, 'x-test-restaurant-id': 'rest-session' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      operationalContext: 'BEFORE_FIRST_SERVICE',
      selection: { serviceId: 'svc:2026-12-22:0' },
    });
    expect(mocks.getServiceContext).toHaveBeenCalledWith({
      restaurantId: 'rest-session',
      date: null,
      serviceId: null,
      now: expect.any(Date),
    });
  });

  it('transmet date et serviceId explicitement demandés', async () => {
    const app = await getApp();
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/service-context?date=2026-12-22&serviceId=svc:2026-12-22:1',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(200);
    expect(mocks.getServiceContext).toHaveBeenCalledWith({
      restaurantId: 'test-rest-1',
      date: '2026-12-22',
      serviceId: 'svc:2026-12-22:1',
      now: expect.any(Date),
    });
  });

  it('autorise MANAGER et ORG_MEMBER', async () => {
    const app = await getApp();
    for (const role of ['MANAGER', 'ORG_MEMBER'] as const) {
      const response = await app.inject({
        method: 'GET',
        url: '/dashboard/service-context',
        headers: { ...AUTH, 'x-test-site-role': role },
      });
      expect(response.statusCode, role).toBe(200);
    }
  });

  it.each(['STAFF', 'READ_ONLY'] as const)(
    'refuse le rôle %s avec 403 SERVICE_CONTEXT_FORBIDDEN',
    async (role) => {
      const app = await getApp();
      const response = await app.inject({
        method: 'GET',
        url: '/dashboard/service-context',
        headers: { ...AUTH, 'x-test-site-role': role },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: 'SERVICE_CONTEXT_FORBIDDEN' });
      expect(mocks.getServiceContext).not.toHaveBeenCalled();
    },
  );

  it.each(['STAFF', 'READ_ONLY'] as const)(
    'refuse aussi le rôle %s quand la politique de rôles s’applique avant la route',
    async (role) => {
      const app = await getApp();
      const response = await app.inject({
        method: 'GET',
        url: '/dashboard/service-context',
        headers: { ...AUTH, 'x-test-site-role': role, 'x-test-enforce-role-policy': '1' },
      });
      expect(response.statusCode).toBe(403);
      expect(mocks.getServiceContext).not.toHaveBeenCalled();
    },
  );

  it('date invalide → 400 INVALID_DATE', async () => {
    const app = await getApp();
    mocks.getServiceContext.mockRejectedValueOnce(new InvalidServiceDateError());
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/service-context?date=2026-02-30',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'INVALID_DATE' });
  });

  it('serviceId inconnu → 404 SERVICE_NOT_FOUND sans repli', async () => {
    const app = await getApp();
    mocks.getServiceContext.mockRejectedValueOnce(new ServiceNotFoundError());
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/service-context?serviceId=svc:2026-12-22:9',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'SERVICE_NOT_FOUND' });
  });

  it('restaurant introuvable → 404 RESTAURANT_NOT_FOUND', async () => {
    const app = await getApp();
    mocks.getServiceContext.mockRejectedValueOnce(new RestaurantNotFoundError());
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/service-context',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'RESTAURANT_NOT_FOUND' });
  });

  it('renvoie la forme existante avec indicators/arrivals par service (ajout Lot B, sans PII)', async () => {
    const now = restaurantWallTimeToInstant('2026-12-22', '20:00', 'Europe/Paris');
    const realPayload = buildServiceContext({
      restaurant: { timezone: 'Europe/Paris', openingHours: DEUX_SERVICES_HOURS, closures: [] },
      now,
      reservations: [
        {
          id: 'lunch-1',
          reservedAt: restaurantWallTimeToInstant('2026-12-22', '12:30', 'Europe/Paris'),
          partySize: 2,
          state: 'CONFIRMED',
        },
        {
          id: 'dinner-1',
          reservedAt: restaurantWallTimeToInstant('2026-12-22', '20:00', 'Europe/Paris'),
          partySize: 4,
          state: 'CONFIRMED',
        },
      ],
    });
    mocks.getServiceContext.mockResolvedValueOnce(realPayload);
    const app = await getApp();
    const response = await app.inject({
      method: 'GET',
      url: '/dashboard/service-context',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as typeof realPayload;
    // Aucune clé racine retirée ni renommée par l'ajout additif.
    expect(Object.keys(body).sort()).toEqual(
      [
        'generatedAt',
        'timeZone',
        'civilDate',
        'civilTime',
        'weekday',
        'operatingDate',
        'consultedDate',
        'operationalContext',
        'hoursStatus',
        'services',
        'currentService',
        'nextService',
        'previousService',
        'nextTransition',
        'selection',
        'service',
        'unassigned',
        'reliability',
      ].sort(),
    );
    expect(body.services).toHaveLength(2);
    for (const service of body.services) {
      expect(service.indicators.balanced).toBe(true);
      expect(service.arrivals.windowMinutes).toBe(30);
    }
    expect(body.services[0].indicators.covers.confirmedForService).toBe(2);
    expect(body.services[1].indicators.covers.confirmedForService).toBe(4);
    expect(body.service).toEqual(body.services[1]);
    expect(JSON.stringify(body)).not.toMatch(/customerName|customerPhone|customerEmail|\+33\d{8,}/);
  });

  it('valide la forme de la requête (paramètre trop long → 400)', async () => {
    const app = await getApp();
    const response = await app.inject({
      method: 'GET',
      url: `/dashboard/service-context?date=${'2'.repeat(40)}`,
      headers: AUTH,
    });
    expect(response.statusCode).toBe(400);
    expect(mocks.getServiceContext).not.toHaveBeenCalled();
  });
});
