import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

// File BullMQ réelle : les doublures globales de `src/test/setup.ts` sont retirées pour ce fichier.
vi.unmock('bullmq');
vi.unmock('ioredis');

import { Queue, type Worker } from 'bullmq';
import Redis from 'ioredis';

const url = process.env.REDIS_ONBOARDING_TEST_URL;
if (url && !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('Onboarding deferral tests require local Redis');
}

const sendEmail = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const loggedOutcomes = vi.hoisted(() => [] as Array<Record<string, unknown>>);

const PARIS = 'Europe/Paris';

function parisFields(at: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: PARIS,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  return Object.fromEntries(
    parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]),
  );
}

/** Attend que le job atteigne l'état voulu, sans dormir plus que nécessaire. */
async function waitForState(
  queue: Queue,
  jobId: string,
  state: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = await queue.getJob(jobId);
    if (job && (await job.getState()) === state) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`job ${jobId} did not reach "${state}" within ${timeoutMs} ms`);
}

describe.skipIf(!url)('report anti-collision sur une file BullMQ réelle', () => {
  let connection: Redis;
  let queue: Queue;
  let worker: Worker;
  let guard: typeof import('../../../email/lifecycle-guard');
  let db: typeof import('../../../db/client').db;
  const restaurantIds: string[] = [];

  function restaurantId(): string {
    const id = `rest-${randomUUID()}`;
    restaurantIds.push(id);
    return id;
  }

  function mockRestaurant(id: string): void {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      id,
      name: 'Chez Suppernote',
      managerEmail: 'gerant@example.com',
      phoneNumber: '+000chez-sokar',
      firstCallAt: null,
      onboardingLastSeenAt: null,
      onboardingTasks: {},
    } as never);
  }

  beforeAll(async () => {
    connection = new Redis(url!, { maxRetriesPerRequest: null });
    queue = new Queue('onboarding', {
      connection,
      // Mêmes options que la file de production (`defaultReliableJobOptions`).
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: false,
      },
    });
    await queue.obliterate({ force: true });

    vi.doMock('../../../redis/client', () => ({
      redisQueue: connection,
      redisCache: connection,
      redisSession: connection,
      getCachedContext: vi.fn().mockResolvedValue(null),
      setCachedContext: vi.fn().mockResolvedValue(undefined),
    }));
    vi.doMock('../../queues', () => ({
      queues: {
        onboarding: queue,
        deadLetter: { add: vi.fn().mockResolvedValue({}) },
      },
    }));
    vi.doMock('../../../email', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../../email')>()),
      sendEmail,
    }));
    vi.doMock('../../../logger/pino', () => {
      const capture = (payload: Record<string, unknown>) => loggedOutcomes.push(payload);
      const child = { info: capture, warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
      return {
        logger: {
          info: capture,
          warn: vi.fn(),
          error: vi.fn(),
          debug: vi.fn(),
          child: vi.fn(() => child),
        },
      };
    });

    // Registre neuf : le test et le worker partagent les mêmes instances mockées (Redis de test).
    vi.resetModules();
    guard = await import('../../../email/lifecycle-guard');
    db = (await import('../../../db/client')).db;

    // Le worker de production : il consomme la file « onboarding » via la connexion de test.
    const workerModule = await import('../reengagement.worker');
    worker = workerModule.reengagementWorker;
    await worker.waitUntilReady();
  });

  afterAll(async () => {
    for (const id of restaurantIds) {
      await connection
        .keys(`lifecycle-email:${id}:*`)
        .then((keys) => (keys.length ? connection.del(...keys) : 0));
    }
    if (worker) await worker.close();
    if (queue) await queue.obliterate({ force: true });
    if (queue) await queue.close();
    connection?.disconnect();
  });

  beforeEach(() => {
    sendEmail.mockClear();
    loggedOutcomes.length = 0;
  });

  it('conserve le report : collision → un job delayed au lendemain 09:00 Paris, puis envoi unique', async () => {
    const id = restaurantId();
    mockRestaurant(id);

    // Collision : un autre message de cycle de vie a déjà réservé le jour Paris courant.
    expect(await guard.claimLifecycleEmailSlot({ restaurantId: id, kind: 'welcome' })).toBe(true);

    const delayedBefore = (await queue.getDelayed()).length;
    expect(delayedBefore).toBe(0);

    const jobId = `welcome-${id}`;
    const job = await queue.add(jobId, { restaurantId: id, type: 'welcome' }, { jobId });
    await waitForState(queue, jobId, 'completed');

    // Compteurs BullMQ avant/après : delayed passe de 0 à 1 (le bug laissait 0).
    const delayed = await queue.getDelayed();
    expect(delayed).toHaveLength(delayedBefore + 1);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(loggedOutcomes).toContainEqual(
      expect.objectContaining({ type: 'welcome', outcome: 'deferred-collision' }),
    );

    const deferred = delayed[0];
    const at = new Date(deferred.timestamp + (deferred.opts.delay ?? 0));
    expect(String(deferred.id)).toBe(`welcome-${id}-deferred-${guard.parisDayKey(at)}`);
    expect(String(deferred.id)).not.toBe(jobId);

    const fields = parisFields(at);
    expect({ hour: fields.hour, minute: fields.minute }).toEqual({ hour: '09', minute: '00' });
    // Lendemain calendaire Paris : le jour du report diffère de celui d'aujourd'hui.
    expect(guard.parisDayKey(at)).not.toBe(guard.parisDayKey(new Date()));
    expect(deferred.data).toEqual({ restaurantId: id, type: 'welcome' });

    // Le créneau se libère : le report s'exécute et n'envoie qu'une fois.
    await connection.del(`lifecycle-email:${id}:${guard.parisDayKey(new Date())}`);
    await deferred.promote();
    await waitForState(queue, String(deferred.id), 'completed');

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      to: 'gerant@example.com',
      usage: { restaurantId: id, sourceType: 'welcome' },
    });
    expect(await job.getState()).toBe('completed');
  });

  it('sans collision, envoie immédiatement et ne crée aucun report', async () => {
    const id = restaurantId();
    mockRestaurant(id);

    const jobId = `welcome-${id}`;
    await queue.add(jobId, { restaurantId: id, type: 'welcome' }, { jobId });
    await waitForState(queue, jobId, 'completed');

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: 'gerant@example.com' });

    const delayedForRestaurant = (await queue.getDelayed()).filter(
      (delayedJob) => delayedJob.data?.restaurantId === id,
    );
    expect(delayedForRestaurant).toHaveLength(0);
  });
});
