import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../db/client', () => ({ db: { restaurant: { findMany: vi.fn() } } }));
vi.mock('../../redis/client', () => ({ redisCache: { get: async () => String(Date.now()) } }));
vi.mock('../../logger/pino', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../observability/alert-dispatcher', () => ({
  alertEnvironmentLabel: vi.fn(),
  dispatchAlert: vi.fn(),
}));

import { db } from '../../db/client';
import { alertEnvironmentLabel } from '../../observability/alert-dispatcher';

import {
  checkPhoneLine,
  readWorkerHeartbeatAgeMs,
  reportIncident,
  reportPhoneLine,
  runWatchtower,
  WORKER_HEARTBEAT_KEY,
  type WatchtowerDependencies,
} from '../watchtower';

function makeDependencies() {
  const latched = new Set<string>();
  const dispatch = vi.fn().mockResolvedValue([]);
  const dependencies: WatchtowerDependencies = {
    latch: {
      set: vi.fn(async (key: string) => (latched.has(key) ? null : (latched.add(key), 'OK'))),
      del: vi.fn(async (key: string) => (latched.delete(key) ? 1 : 0)),
    },
    dispatch,
  };
  return { dependencies, dispatch };
}

const incident = (failing: boolean) => ({
  key: 'workers',
  failing,
  summary: 'down',
  detail: 'detail',
  recovered: 'up',
});

describe('reportIncident', () => {
  it('alerte une fois à l’ouverture, puis au rétablissement', async () => {
    const { dependencies, dispatch } = makeDependencies();
    expect(await reportIncident(incident(true), dependencies)).toBe('opened');
    expect(await reportIncident(incident(true), dependencies)).toBe('ongoing');
    expect(await reportIncident(incident(false), dependencies)).toBe('recovered');
    expect(await reportIncident(incident(false), dependencies)).toBe('ok');
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: 'watchtower_workers', severity: 'critical' }),
    );
    expect(dispatch).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: 'watchtower_workers_recovered', severity: 'info' }),
    );
  });
});

describe('readWorkerHeartbeatAgeMs', () => {
  it('mesure l’âge du dernier battement', async () => {
    const get = vi.fn(async (key: string) => (key === WORKER_HEARTBEAT_KEY ? '1000' : null));
    expect(await readWorkerHeartbeatAgeMs({ get }, 61_000)).toBe(60_000);
    expect(await readWorkerHeartbeatAgeMs({ get: async () => null }, 61_000)).toBeNull();
  });
});

describe('checkPhoneLine', () => {
  const ok = (data: unknown) => ({ ok: true, status: 200, data });

  it('valide un numéro actif relié à une application active qui pointe sur l’API', async () => {
    const get = vi.fn(async (path: string) =>
      path.startsWith('/v2/phone_numbers/')
        ? ok({ status: 'active', connection_id: 'app_1' })
        : ok({ active: true, webhook_event_url: 'https://api.suppernote.com/voice/telnyx' }),
    );
    await expect(checkPhoneLine('num_1', 'https://api.suppernote.com', get)).resolves.toEqual({
      ok: true,
    });
  });

  it('signale un webhook qui pointe ailleurs', async () => {
    const get = vi.fn(async (path: string) =>
      path.startsWith('/v2/phone_numbers/')
        ? ok({ status: 'active', connection_id: 'app_1' })
        : ok({
            active: true,
            webhook_event_url: 'https://api-staging.suppernote.com/voice/telnyx',
          }),
    );
    const result = await checkPhoneLine('num_1', 'https://api.suppernote.com', get);
    expect(result.ok).toBe(false);
  });

  it('signale un numéro suspendu ou sans application', async () => {
    const suspended = vi.fn(async () => ok({ status: 'suspended', connection_id: 'app_1' }));
    expect((await checkPhoneLine('num_1', 'https://api.suppernote.com', suspended)).ok).toBe(false);
    const orphan = vi.fn(async () => ok({ status: 'active', connection_id: null }));
    expect((await checkPhoneLine('num_1', 'https://api.suppernote.com', orphan)).ok).toBe(false);
  });
});

describe('classification du contrôle Telnyx', () => {
  it.each([401, 403, 429, 503])(
    'traite HTTP %i comme un contrôle non concluant',
    async (status) => {
      const get = vi.fn(async () => ({ ok: false, status, data: null }));
      await expect(checkPhoneLine('num_1', 'https://api.suppernote.com', get)).resolves.toEqual({
        ok: false,
        indeterminate: true,
        reason: `API Telnyx : HTTP ${status}`,
      });
    },
  );

  it('conserve les numéros introuvables dans les pannes de ligne', async () => {
    const get = vi.fn(async () => ({ ok: false, status: 404, data: null }));
    await expect(checkPhoneLine('num_1', 'https://api.suppernote.com', get)).resolves.toEqual({
      ok: false,
      reason: 'numéro introuvable (HTTP 404)',
    });
  });

  it('détecte le même 503 sur la lecture de l’application d’appel', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { status: 'active', connection_id: 'app_1' },
      })
      .mockResolvedValueOnce({ ok: false, status: 503, data: null });
    await expect(checkPhoneLine('num_1', 'https://api.suppernote.com', get)).resolves.toMatchObject(
      {
        ok: false,
        indeterminate: true,
      },
    );
  });

  it('ne prend pas une panne de contrôle pour une coupure ni pour un rétablissement', async () => {
    const { dependencies, dispatch } = makeDependencies();
    const line = { id: '1', name: 'Chez Suppernote' };
    await reportPhoneLine(line, { ok: false, reason: 'numéro introuvable' }, dependencies);
    await reportPhoneLine(line, { ok: false, indeterminate: true, reason: '503' }, dependencies);
    await reportPhoneLine(line, { ok: false, indeterminate: true, reason: '503' }, dependencies);
    expect(dispatch.mock.calls.map(([alert]) => [alert.kind, alert.severity])).toEqual([
      ['watchtower_phone-line:1', 'critical'],
      ['watchtower_phone-check:1', 'warning'],
    ]);
    await reportPhoneLine(line, { ok: true }, dependencies);
    expect(dispatch.mock.calls.slice(2).map(([alert]) => alert.kind)).toEqual([
      'watchtower_phone-check:1_recovered',
      'watchtower_phone-line:1_recovered',
    ]);
  });
});

describe('numéro partagé avec le staging', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it.each([
    ['STAGING', ['dedicated']],
    [undefined, ['shared', 'dedicated']],
  ] as const)(
    'isole uniquement la copie déclarée en staging (%s)',
    async (environment, monitored) => {
      vi.stubEnv('API_URL', 'https://api.suppernote.com');
      vi.stubEnv('TELNYX_API_KEY', 'unit-test-only');
      vi.stubEnv('WATCHTOWER_STAGING_SHARED_TELNYX_NUMBER_ID', 'shared');
      vi.mocked(alertEnvironmentLabel).mockReturnValue(environment);
      vi.mocked(db.restaurant.findMany).mockResolvedValue([
        { id: '1', name: 'Partagé', telnyxPhoneNumberId: 'shared' },
        { id: '2', name: 'Dédié', telnyxPhoneNumberId: 'dedicated' },
      ] as Awaited<ReturnType<typeof db.restaurant.findMany>>);
      const get = vi.fn(async () => new Response(null, { status: 404 }));
      vi.stubGlobal('fetch', get);
      const { dependencies } = makeDependencies();
      await runWatchtower(dependencies);
      expect(get.mock.calls.map(([url]: unknown[]) => String(url).split('/').at(-1))).toEqual(
        monitored,
      );
    },
  );
});
