import { describe, expect, it } from 'vitest';
import {
  LIVE_DEMO_DAILY_LIMIT,
  acquireLiveDemoSlot,
  buildLiveDemoWsUrl,
  consumeLiveDemoTicket,
  issueLiveDemoTicket,
  liveDemoUnavailableReason,
  refundLiveDemoTry,
  releaseLiveDemoSlot,
} from '../live-demo';

/** Redis minimal en mémoire : juste les commandes utilisées par le module. */
function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    async set(key: string, value: string, ...args: Array<string | number>) {
      if (args.includes('NX') && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    },
    async getdel(key: string) {
      const value = store.get(key) ?? null;
      store.delete(key);
      return value;
    },
    async incr(key: string) {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, String(next));
      return next;
    },
    async decr(key: string) {
      const next = Number(store.get(key) ?? 0) - 1;
      store.set(key, String(next));
      return next;
    },
    async expire() {
      return 1;
    },
    async eval(_script: string, _n: number, key: string, owner: string) {
      if (store.get(key) === owner) {
        store.delete(key);
        return 1;
      }
      return 0;
    },
  };
}

describe('liveDemoUnavailableReason', () => {
  const configured = { DEEPGRAM_API_KEY: 'k', CARTESIA_API_KEY: 'k' } as NodeJS.ProcessEnv;

  it('est disponible quand les fournisseurs sont configurés', () => {
    expect(liveDemoUnavailableReason(configured)).toBeNull();
  });

  it('respecte le kill switch voix', () => {
    expect(liveDemoUnavailableReason({ ...configured, VOICE_DISABLED: 'true' })).toBe(
      'voice_disabled',
    );
  });

  it('exige la clé Deepgram', () => {
    expect(liveDemoUnavailableReason({ CARTESIA_API_KEY: 'k' } as NodeJS.ProcessEnv)).toBe(
      'stt_unconfigured',
    );
    expect(
      liveDemoUnavailableReason({
        DEEPGRAM_API_KEY: 'k',
        CARTESIA_API_KEY: 'k',
      } as NodeJS.ProcessEnv),
    ).toBeNull();
  });

  it('exige la clé Cartesia', () => {
    expect(liveDemoUnavailableReason({ DEEPGRAM_API_KEY: 'k' } as NodeJS.ProcessEnv)).toBe(
      'tts_unconfigured',
    );
  });
});

describe('tickets de démonstration', () => {
  it('un ticket ne sert qu’une fois et reste lié à son restaurant', async () => {
    const redis = fakeRedis();
    const issued = await issueLiveDemoTicket(redis as never, 'rest-1', {});
    if (!issued.ok) throw new Error('ticket attendu');

    expect(await consumeLiveDemoTicket(redis as never, issued.ticket)).toBe('rest-1');
    expect(await consumeLiveDemoTicket(redis as never, issued.ticket)).toBeNull();
  });

  it('rejette un ticket mal formé sans interroger Redis', async () => {
    const redis = fakeRedis();
    expect(await consumeLiveDemoTicket(redis as never, 'court')).toBeNull();
    expect(await consumeLiveDemoTicket(redis as never, '../../etc/passwd-aaaaaaaaaaaa')).toBeNull();
  });

  const day = new Date('2027-01-06T10:00:00Z');
  const take = (redis: ReturnType<typeof fakeRedis>, site: string, owner = {}, now = day) =>
    issueLiveDemoTicket(redis as never, site, owner, now);

  it('limite à trois essais par jour, quel que soit l’établissement du compte', async () => {
    const redis = fakeRedis();
    const owner = { accountId: 'acc-1', userId: 'user-1' };
    expect(LIVE_DEMO_DAILY_LIMIT).toBe(3);
    expect(await take(redis, 'rest-1', owner)).toMatchObject({ ok: true, remaining: 2 });
    expect(await take(redis, 'rest-2', owner)).toMatchObject({ ok: true, remaining: 1 });
    expect(await take(redis, 'rest-3', owner)).toMatchObject({ ok: true, remaining: 0 });
    expect(await take(redis, 'rest-4', owner)).toEqual({ ok: false, reason: 'daily_limit' });
    // Le lendemain repart de zéro.
    const tomorrow = new Date('2027-01-07T10:00:00Z');
    expect((await take(redis, 'rest-1', owner, tomorrow)).ok).toBe(true);
  });

  it('suit aussi la personne : créer d’autres comptes ne rend aucun essai', async () => {
    const redis = fakeRedis();
    for (const account of ['acc-1', 'acc-2', 'acc-3']) {
      expect((await take(redis, account, { accountId: account, userId: 'user-1' })).ok).toBe(true);
    }
    expect((await take(redis, 'x', { accountId: 'acc-4', userId: 'user-1' })).ok).toBe(false);
    // Le refus ne consomme rien : un collègue du quatrième compte garde ses trois essais.
    expect(await take(redis, 'x', { accountId: 'acc-4', userId: 'user-2' })).toMatchObject({
      ok: true,
      remaining: 2,
    });
  });

  it('rend l’essai d’un appel qui n’a pas démarré, une seule fois', async () => {
    const redis = fakeRedis();
    const owner = { accountId: 'acc-1', userId: 'user-1' };
    const issued = await take(redis, 'rest-1', owner);
    if (!issued.ok) throw new Error('ticket attendu');

    await refundLiveDemoTry(redis as never, issued.ticket);
    await refundLiveDemoTry(redis as never, issued.ticket);

    expect(await take(redis, 'rest-1', owner)).toMatchObject({ ok: true, remaining: 2 });
  });
});

describe('créneau unique par restaurant', () => {
  it('refuse un second appel simultané et ne se libère que par son propriétaire', async () => {
    const redis = fakeRedis();
    expect(await acquireLiveDemoSlot(redis as never, 'rest-1', 'a')).toBe(true);
    expect(await acquireLiveDemoSlot(redis as never, 'rest-1', 'b')).toBe(false);

    await releaseLiveDemoSlot(redis as never, 'rest-1', 'b'); // pas le propriétaire
    expect(await acquireLiveDemoSlot(redis as never, 'rest-1', 'c')).toBe(false);

    await releaseLiveDemoSlot(redis as never, 'rest-1', 'a');
    expect(await acquireLiveDemoSlot(redis as never, 'rest-1', 'c')).toBe(true);
  });
});

describe('buildLiveDemoWsUrl', () => {
  it('convertit http en ws et https en wss', () => {
    expect(buildLiveDemoWsUrl('http://localhost:4000', 't')).toBe(
      'ws://localhost:4000/voice/demo-stream/t',
    );
    expect(buildLiveDemoWsUrl('https://api.suppernote.com/', 't')).toBe(
      'wss://api.suppernote.com/voice/demo-stream/t',
    );
  });
});
