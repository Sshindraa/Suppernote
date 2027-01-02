import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';

/**
 * Démonstration en direct pendant l'onboarding : le futur client du produit parle à son propre
 * assistant depuis le navigateur, avec le même pipeline que pour un vrai appel (STT → LLM → TTS).
 *
 * Ce module porte les garde-fous qui n'ont pas lieu d'être sur un appel Telnyx :
 *  - un ticket à usage unique (le WebSocket est public, l'authentification Clerk se fait à
 *    l'émission du ticket, pas sur la socket) ;
 *  - une seule démonstration à la fois par restaurant ;
 *  - un plafond quotidien et une durée maximale, car chaque minute consomme STT + LLM + TTS.
 *    Le plafond suit le compte (tous ses établissements) et la personne (tous ses comptes).
 */

export const LIVE_DEMO_MAX_DURATION_SEC = 180;
export const LIVE_DEMO_TICKET_TTL_SEC = 60;
export const LIVE_DEMO_DAILY_LIMIT = 3;

const DAY_SECONDS = 24 * 60 * 60;

type RedisLike = Pick<Redis, 'set' | 'getdel' | 'incr' | 'expire' | 'decr' | 'eval'>;

export type LiveDemoUnavailableReason = 'voice_disabled' | 'stt_unconfigured' | 'tts_unconfigured';

/**
 * Vrai si les fournisseurs du pipeline vocal sont configurés dans cet environnement. Sans eux, la
 * démonstration en direct est indisponible et l'interface retombe sur l'aperçu pré-enregistré.
 */
export function liveDemoUnavailableReason(
  env: NodeJS.ProcessEnv = process.env,
): LiveDemoUnavailableReason | null {
  if (env.VOICE_DISABLED === 'true') return 'voice_disabled';
  if (!env.DEEPGRAM_API_KEY?.trim()) return 'stt_unconfigured';
  if (!env.CARTESIA_API_KEY?.trim()) return 'tts_unconfigured';
  return null;
}

const ticketKey = (ticket: string) => `live-demo:ticket:${ticket}`;
const slotKey = (restaurantId: string) => `live-demo:slot:${restaurantId}`;
const quotaKey = (ticket: string) => `live-demo:quota:${ticket}`;
const dailyKey = (scope: string, id: string, now: Date) =>
  `live-demo:daily:${scope}:${id}:${now.toISOString().slice(0, 10)}`;

export type LiveDemoCaller = { accountId?: string; userId?: string };

export type IssueTicketResult =
  | { ok: true; ticket: string; remaining: number }
  | { ok: false; reason: 'daily_limit' };

/** Émet un ticket à usage unique lié à un restaurant. Compte l'essai dans le plafond quotidien. */
export async function issueLiveDemoTicket(
  redis: RedisLike,
  restaurantId: string,
  { accountId, userId }: LiveDemoCaller,
  now: Date = new Date(),
): Promise<IssueTicketResult> {
  const keys = [dailyKey('account', accountId ?? restaurantId, now)];
  if (userId) keys.push(dailyKey('user', userId, now));

  const counts = await Promise.all(
    keys.map(async (key) => {
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, DAY_SECONDS);
      return count;
    }),
  );
  const used = Math.max(...counts);
  if (used > LIVE_DEMO_DAILY_LIMIT) {
    await Promise.all(keys.map((key) => redis.decr(key)));
    return { ok: false, reason: 'daily_limit' };
  }

  const ticket = randomBytes(24).toString('base64url');
  await redis.set(ticketKey(ticket), restaurantId, 'EX', LIVE_DEMO_TICKET_TTL_SEC);
  // Gardé un peu plus que le ticket : l'essai est rendu si l'appel ne démarre pas.
  await redis.set(quotaKey(ticket), JSON.stringify(keys), 'EX', LIVE_DEMO_TICKET_TTL_SEC * 2);
  return { ok: true, ticket, remaining: LIVE_DEMO_DAILY_LIMIT - used };
}

/** Rend l'essai d'un appel qui n'a rien consommé (jamais démarré). Sans effet la seconde fois. */
export async function refundLiveDemoTry(redis: RedisLike, ticket: string): Promise<void> {
  const keys = await redis.getdel(quotaKey(ticket));
  if (!keys) return;
  await Promise.all((JSON.parse(keys) as string[]).map((key) => redis.decr(key)));
}

/** Consomme un ticket : il ne sert qu'une fois. Retourne l'id du restaurant, ou null. */
export async function consumeLiveDemoTicket(
  redis: RedisLike,
  ticket: string,
): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(ticket)) return null;
  return redis.getdel(ticketKey(ticket));
}

/** Réserve l'unique créneau de démonstration du restaurant. `owner` identifie la session. */
export async function acquireLiveDemoSlot(
  redis: RedisLike,
  restaurantId: string,
  owner: string,
): Promise<boolean> {
  // Marge au-delà de la durée maximale : le créneau expire seul si le process meurt en vol.
  const result = await redis.set(
    slotKey(restaurantId),
    owner,
    'EX',
    LIVE_DEMO_MAX_DURATION_SEC + 30,
    'NX',
  );
  return result === 'OK';
}

const RELEASE_IF_OWNER = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

/** Libère le créneau seulement s'il appartient encore à cette session. */
export async function releaseLiveDemoSlot(
  redis: RedisLike,
  restaurantId: string,
  owner: string,
): Promise<void> {
  await redis.eval(RELEASE_IF_OWNER, 1, slotKey(restaurantId), owner);
}

/** URL WebSocket publique de la démonstration, déduite de l'URL publique de l'API. */
export function buildLiveDemoWsUrl(publicUrl: string, ticket: string): string {
  const base = publicUrl.replace(/\/+$/, '').replace(/^http/, 'ws');
  return `${base}/voice/demo-stream/${ticket}`;
}
