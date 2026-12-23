import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApp, closeApp } from '../../../test/helpers';
import { CallPeriodError } from '../call-period';

const service = vi.hoisted(() => ({
  getCallHistory: vi.fn(),
  getCallPerformance: vi.fn(),
  getCallRequests: vi.fn(),
  getCallDetail: vi.fn(),
}));

vi.mock('../call-insights', () => service);

const auth = { authorization: 'Bearer test' };

describe('routes Appels V1', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await closeApp();
  });

  it('refuse l’absence d’authentification sur les nouvelles routes', async () => {
    const app = await getApp();
    for (const url of [
      '/calls/history',
      '/calls/performance',
      '/calls/requests',
      '/calls/call-1/detail',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
    }
    expect(service.getCallHistory).not.toHaveBeenCalled();
  });

  it('passe le restaurant de l’authentification, les filtres et la pagination à l’historique', async () => {
    const app = await getApp();
    service.getCallHistory.mockResolvedValue({ data: [], total: 0 });

    const res = await app.inject({
      method: 'GET',
      url: '/calls/history?periode=custom&du=2026-12-01&au=2026-12-03&page=2&limit=10&motif=CANCEL&resultat=INFO&reservation=1&message=1&transcription=1&enregistrement=1',
      headers: { ...auth, 'x-test-restaurant-id': 'rest-other' },
    });

    expect(res.statusCode).toBe(200);
    expect(service.getCallHistory).toHaveBeenCalledWith('rest-other', {
      periodInput: { periode: 'custom', du: '2026-12-01', au: '2026-12-03' },
      page: 2,
      limit: 10,
      filters: {
        motif: 'CANCEL',
        resultat: 'INFO',
        reservation: true,
        message: true,
        transcription: true,
        enregistrement: true,
      },
      q: undefined,
    });
  });

  it('lit la recherche uniquement dans X-Calls-Query et jamais dans l’URL', async () => {
    const app = await getApp();
    service.getCallHistory.mockResolvedValue({ data: [], total: 0 });

    const viaUrl = await app.inject({
      method: 'GET',
      url: '/calls/history?periode=7d&q=SecretURL',
      headers: auth,
    });
    expect(viaUrl.statusCode).toBe(200);
    expect(service.getCallHistory).toHaveBeenLastCalledWith(
      'test-rest-1',
      expect.objectContaining({ q: undefined }),
    );

    const viaHeader = await app.inject({
      method: 'GET',
      url: '/calls/history?periode=7d',
      headers: {
        ...auth,
        'x-calls-query': encodeURIComponent('Camille 06 12'),
      },
    });
    expect(viaHeader.statusCode).toBe(200);
    expect(service.getCallHistory).toHaveBeenLastCalledWith(
      'test-rest-1',
      expect.objectContaining({ q: 'Camille 06 12' }),
    );
  });

  it('rejette une recherche d’en-tête mal encodée ou trop longue sans exposer son contenu', async () => {
    const app = await getApp();

    const bad = await app.inject({
      method: 'GET',
      url: '/calls/history',
      headers: { ...auth, 'x-calls-query': '%E0%A4%A' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain('%E0%A4%A');

    const long = await app.inject({
      method: 'GET',
      url: '/calls/history',
      headers: { ...auth, 'x-calls-query': 'a'.repeat(101) },
    });
    expect(long.statusCode).toBe(400);
    expect(service.getCallHistory).not.toHaveBeenCalled();
  });

  it('rejette une période personnalisée invalide avec un code 400', async () => {
    const app = await getApp();
    service.getCallHistory.mockRejectedValue(
      new CallPeriodError('La date de début doit précéder la date de fin.'),
    );

    const res = await app.inject({
      method: 'GET',
      url: '/calls/history?periode=custom&du=2026-12-05&au=2026-12-01',
      headers: auth,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'La date de début doit précéder la date de fin.' });
  });

  it('passe la période aux performances et respecte la politique de rôle', async () => {
    const app = await getApp();
    service.getCallPerformance.mockResolvedValue({ summary: { callsReceived: 0 } });
    const enforce = { ...auth, 'x-test-enforce-role-policy': '1' };

    const readOnly = await app.inject({
      method: 'GET',
      url: '/calls/performance?periode=30d',
      headers: { ...enforce, 'x-test-site-role': 'READ_ONLY' },
    });
    expect(readOnly.statusCode).toBe(200);
    expect(service.getCallPerformance).toHaveBeenCalledWith(
      'test-rest-1',
      { periode: '30d', du: undefined, au: undefined },
      expect.any(Date),
    );

    const staff = await app.inject({
      method: 'GET',
      url: '/calls/performance?periode=30d',
      headers: { ...enforce, 'x-test-site-role': 'STAFF' },
    });
    expect(staff.statusCode).toBe(403);
    expect(service.getCallPerformance).toHaveBeenCalledTimes(1);
  });

  it('sert les demandes paginées filtrées par statut et restaurant', async () => {
    const app = await getApp();
    service.getCallRequests.mockResolvedValue({ data: [], pending: 0, done: 0 });

    const res = await app.inject({
      method: 'GET',
      url: '/calls/requests?statut=done&page=3&limit=10',
      headers: { ...auth, 'x-test-restaurant-id': 'rest-other' },
    });

    expect(res.statusCode).toBe(200);
    expect(service.getCallRequests).toHaveBeenCalledWith('rest-other', {
      statut: 'done',
      page: 3,
      limit: 10,
    });
  });

  it('retourne 404 si le détail n’appartient pas au restaurant', async () => {
    const app = await getApp();
    service.getCallDetail.mockResolvedValue(null);

    const res = await app.inject({
      method: 'GET',
      url: '/calls/call-other/detail',
      headers: auth,
    });
    expect(res.statusCode).toBe(404);
    expect(service.getCallDetail).toHaveBeenCalledWith(
      'test-rest-1',
      'call-other',
      expect.objectContaining({ siteRole: 'OWNER', context: undefined }),
    );
  });

  it('transmet le contexte filtré, le rôle et la recherche au détail', async () => {
    const app = await getApp();
    service.getCallDetail.mockResolvedValue({ call: { id: 'call-1' } });

    const res = await app.inject({
      method: 'GET',
      url: '/calls/call-1/detail?context=1&periode=custom&du=2026-12-01&au=2026-12-03&motif=RESERVATION&resultat=INFO&reservation=1&message=1&transcription=1&enregistrement=1',
      headers: {
        ...auth,
        'x-test-enforce-role-policy': '1',
        'x-test-site-role': 'READ_ONLY',
        'x-calls-query': encodeURIComponent('Camille'),
      },
    });

    expect(res.statusCode).toBe(200);
    expect(service.getCallDetail).toHaveBeenCalledWith('test-rest-1', 'call-1', {
      siteRole: 'READ_ONLY',
      context: {
        periodInput: { periode: 'custom', du: '2026-12-01', au: '2026-12-03' },
        filters: {
          motif: 'RESERVATION',
          resultat: 'INFO',
          reservation: true,
          message: true,
          transcription: true,
          enregistrement: true,
        },
        q: 'Camille',
      },
    });
  });

  it('rejette une valeur de filtre inconnue avant de toucher au service', async () => {
    const app = await getApp();
    const res = await app.inject({
      method: 'GET',
      url: '/calls/history?motif=INCONNU',
      headers: auth,
    });
    expect(res.statusCode).toBe(400);
    expect(service.getCallHistory).not.toHaveBeenCalled();
  });
});
