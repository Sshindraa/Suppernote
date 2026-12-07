import { randomUUID } from 'node:crypto';
import { computeForwardingStatus, type ForwardingStatus } from '@suppernote/shared';
import { db } from '../../shared/db/client';
import { logger } from '../../shared/logger/pino';
import { telnyxFetch } from '../../shared/telnyx/http-agent';
import { placeOutboundCall } from '../../shared/telnyx/client';

/**
 * Vérification du renvoi d'appel, chemin nominal.
 *
 * 1. On appelle le numéro public du restaurant (`Restaurant.phoneE164`) depuis la ligne de
 *    vérification Suppernote (`TELNYX_VERIFICATION_FROM_NUMBER`).
 * 2. Le renvoi du restaurant doit ramener l'appel sur son numéro Suppernote, donc dans notre
 *    pipeline (`call.initiated`).
 * 3. Le retour est reconnu par la fenêtre de 120 s et par le numéro appelant (la jambe sortante),
 *    puis on raccroche : aucune réponse, aucune synthèse vocale, aucune session vocale, aucune
 *    donnée client. Seul `forwardingVerifiedAt` est écrit.
 *
 * La jambe sortante porte en `client_state` le marqueur `FORWARDING_VERIFICATION_KIND` et
 * l'identifiant de la tentative : ses propres webhooks ne passent jamais par le pipeline vocal.
 */
export const FORWARDING_VERIFICATION_KIND = 'forwarding_verification';

/** Fenêtre pendant laquelle le retour de l'appel est accepté après la tentative. */
export const FORWARDING_VERIFICATION_WINDOW_MS = 120_000;

/** Plafond : trois tentatives par restaurant et par fenêtre de 24 h. */
export const FORWARDING_VERIFICATION_MAX_ATTEMPTS = 3;

export const FORWARDING_VERIFICATION_WINDOW_SECONDS = FORWARDING_VERIFICATION_WINDOW_MS / 1000;

const ATTEMPT_WINDOW_MS = 24 * 60 * 60 * 1000;
const E164 = /^\+[1-9]\d{9,14}$/;

export type ForwardingVerificationStatus =
  | 'call_placed'
  | 'already_pending'
  | 'rate_limited'
  | 'missing_public_number'
  | 'not_configured'
  | 'provider_error';

export interface ForwardingVerificationView {
  status: ForwardingVerificationStatus;
  attemptId: string | null;
  attemptsUsed24h: number;
  attemptsRemaining: number;
  expiresAt: string | null;
  /** Début de la prochaine tentative possible quand le plafond est atteint. */
  retryAt: string | null;
  forwardingStatus: ForwardingStatus;
  forwardingVerifiedAt: string | null;
}

export interface ForwardingVerificationCounters {
  attemptsUsed24h: number;
  maxAttemptsPerDay: number;
  inProgress: boolean;
  lastAttemptAt: string | null;
}

/**
 * Compare deux numéros sur leurs chiffres significatifs (`+33…`, `0033…`, espaces et
 * séparateurs ignorés). Volontairement limité à l'international : les webhooks Telnyx
 * arrivent en E.164.
 */
export function samePhoneNumber(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = comparableDigits(a);
  const right = comparableDigits(b);
  return left.length > 0 && left === right;
}

function comparableDigits(value: string | null | undefined): string {
  if (!value) return '';
  const compact = value.trim().replace(/[\s().-]/g, '');
  const international = compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
  return international.replace(/\D/g, '');
}

function baseView(restaurant: {
  forwardingConfiguredAt: Date | null;
  forwardingVerifiedAt: Date | null;
}): Omit<ForwardingVerificationView, 'status'> {
  return {
    attemptId: null,
    attemptsUsed24h: 0,
    attemptsRemaining: FORWARDING_VERIFICATION_MAX_ATTEMPTS,
    expiresAt: null,
    retryAt: null,
    forwardingStatus: computeForwardingStatus({
      configuredAt: restaurant.forwardingConfiguredAt,
      verifiedAt: restaurant.forwardingVerifiedAt,
    }),
    forwardingVerifiedAt: restaurant.forwardingVerifiedAt?.toISOString() ?? null,
  };
}

/**
 * Compteurs affichables pour la ligne : tentatives sur 24 h, tentative en cours.
 * Lecture seule, aucun appel.
 */
export async function readForwardingVerificationCounters(
  restaurantId: string,
  now: Date = new Date(),
): Promise<ForwardingVerificationCounters> {
  const recent = await db.forwardingVerificationAttempt.findMany({
    where: { restaurantId, createdAt: { gte: new Date(now.getTime() - ATTEMPT_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
    select: { status: true, createdAt: true, expiresAt: true },
  });
  const last = recent[0];
  return {
    attemptsUsed24h: recent.length,
    maxAttemptsPerDay: FORWARDING_VERIFICATION_MAX_ATTEMPTS,
    inProgress: recent.some(
      (attempt) => attempt.status === 'pending' && attempt.expiresAt.getTime() > now.getTime(),
    ),
    lastAttemptAt: last ? last.createdAt.toISOString() : null,
  };
}

/**
 * Demande une vérification : place l'appel sortant, ou refuse explicitement.
 * Aucun appel n'est jamais émis si le numéro public est vide/invalide ou si le plafond est atteint.
 */
export async function requestForwardingVerification(
  restaurantId: string,
  options: { now?: Date; publicApiUrl?: string } = {},
): Promise<ForwardingVerificationView> {
  const now = options.now ?? new Date();
  const restaurant = await db.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: {
      phoneE164: true,
      forwardingConfiguredAt: true,
      forwardingVerifiedAt: true,
    },
  });
  const view = baseView(restaurant);

  const target = restaurant.phoneE164?.trim() ?? '';
  if (!E164.test(target)) {
    logger.warn(
      { restaurantId },
      'Forwarding verification skipped: no usable public phone number on the restaurant',
    );
    return { ...view, status: 'missing_public_number' };
  }

  const fromNumber = process.env.TELNYX_VERIFICATION_FROM_NUMBER?.trim() ?? '';
  if (!E164.test(fromNumber)) {
    logger.error(
      { restaurantId },
      'Forwarding verification unavailable: TELNYX_VERIFICATION_FROM_NUMBER is missing or invalid',
    );
    return { ...view, status: 'not_configured' };
  }

  const recent = await db.forwardingVerificationAttempt.findMany({
    where: { restaurantId, createdAt: { gte: new Date(now.getTime() - ATTEMPT_WINDOW_MS) } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, status: true, createdAt: true, expiresAt: true },
  });
  const used = recent.length;

  if (used >= FORWARDING_VERIFICATION_MAX_ATTEMPTS) {
    const oldest = recent[0];
    logger.warn({ restaurantId, attemptsUsed24h: used }, 'Forwarding verification rate limited');
    return {
      ...view,
      status: 'rate_limited',
      attemptsUsed24h: used,
      attemptsRemaining: 0,
      retryAt: new Date(oldest.createdAt.getTime() + ATTEMPT_WINDOW_MS).toISOString(),
    };
  }

  const pending = recent.find(
    (attempt) => attempt.status === 'pending' && attempt.expiresAt.getTime() > now.getTime(),
  );
  if (pending) {
    // Un clic double ne doit pas composer deux fois : la tentative en cours suffit.
    return {
      ...view,
      status: 'already_pending',
      attemptId: pending.id,
      attemptsUsed24h: used,
      attemptsRemaining: FORWARDING_VERIFICATION_MAX_ATTEMPTS - used,
      expiresAt: pending.expiresAt.toISOString(),
    };
  }

  const attemptId = randomUUID();
  const expiresAt = new Date(now.getTime() + FORWARDING_VERIFICATION_WINDOW_MS);
  const baseUrl = (
    options.publicApiUrl ??
    process.env.PUBLIC_API_URL ??
    'https://api.suppernote.com'
  ).replace(/\/+$/, '');

  // Persistée avant de composer : un double clic voit `pending` et ne lance pas un second appel,
  // et le retour ne peut pas arriver avant que la tentative à reconnaître existe.
  try {
    await db.forwardingVerificationAttempt.create({
      data: {
        id: attemptId,
        restaurantId,
        fromNumber,
        dialedNumber: target,
        expiresAt,
      },
    });
  } catch (error) {
    logger.error(
      {
        restaurantId,
        attemptId,
        err: error instanceof Error ? error.message : String(error),
      },
      'Forwarding verification attempt could not be persisted',
    );
    return { ...view, status: 'provider_error', attemptsUsed24h: used };
  }

  let callControlId: string;
  try {
    ({ callControlId } = await placeOutboundCall(target, {
      webhookUrl: `${baseUrl}/voice/telnyx`,
      from: fromNumber,
      clientState: {
        kind: FORWARDING_VERIFICATION_KIND,
        restaurantId,
        attemptId,
      },
      timeoutSecs: 25,
    }));
  } catch (error) {
    // L'appel n'est pas parti : la tentative ne doit ni bloquer un nouvel essai ni être comptée
    // comme un retour attendu.
    await db.forwardingVerificationAttempt
      .updateMany({ where: { id: attemptId, status: 'pending' }, data: { status: 'failed' } })
      .catch(() => undefined);
    logger.error(
      {
        restaurantId,
        attemptId,
        err: error instanceof Error ? error.message : String(error),
      },
      'Forwarding verification outbound call failed',
    );
    return {
      ...view,
      status: 'provider_error',
      attemptsUsed24h: used + 1,
      attemptsRemaining: Math.max(0, FORWARDING_VERIFICATION_MAX_ATTEMPTS - used - 1),
    };
  }

  try {
    await db.forwardingVerificationAttempt.update({
      where: { id: attemptId },
      data: { outboundCallControlId: callControlId },
    });
  } catch (error) {
    // L'appel est parti : un échec d'écriture ne doit pas le transformer en erreur visible. Le
    // retour reste détectable par la fenêtre et le numéro appelant.
    logger.error(
      {
        restaurantId,
        attemptId,
        err: error instanceof Error ? error.message : String(error),
      },
      'Forwarding verification call control id could not be persisted',
    );
  }

  logger.info({ restaurantId, attemptId }, 'Forwarding verification call placed');
  return {
    ...view,
    status: 'call_placed',
    attemptId,
    attemptsUsed24h: used + 1,
    attemptsRemaining: Math.max(0, FORWARDING_VERIFICATION_MAX_ATTEMPTS - used - 1),
    expiresAt: expiresAt.toISOString(),
  };
}

export interface ForwardingReturnMatch {
  attemptId: string;
  outboundCallControlId: string | null;
}

/**
 * Reconnaît le retour d'une tentative dans le pipeline : même restaurant, tentative encore
 * ouverte, appelant identique au numéro de la jambe sortante. Écrit la preuve une seule fois,
 * puis rend la tentative à raccrocher. `null` : ce n'est pas un retour de vérification.
 */
export async function detectForwardingVerificationReturn(input: {
  restaurantId: string;
  callerPhone: string | null | undefined;
  inboundCallLegId: string;
  now?: Date;
}): Promise<ForwardingReturnMatch | null> {
  const now = input.now ?? new Date();
  if (!comparableDigits(input.callerPhone)) return null;

  const candidates = await db.forwardingVerificationAttempt.findMany({
    where: {
      restaurantId: input.restaurantId,
      status: 'pending',
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, fromNumber: true, outboundCallControlId: true },
  });
  const match = candidates.find((attempt) =>
    samePhoneNumber(attempt.fromNumber, input.callerPhone),
  );
  if (!match) return null;

  // Le premier webhook gagne : un rejeu Telnyx ne réécrit rien.
  const claimed = await db.forwardingVerificationAttempt.updateMany({
    where: { id: match.id, status: 'pending' },
    data: {
      status: 'verified',
      verifiedAt: now,
      inboundCallLegId: input.inboundCallLegId,
    },
  });
  if (claimed.count === 0) return null;

  await db.restaurant.updateMany({
    where: { id: input.restaurantId, forwardingVerifiedAt: null },
    data: { forwardingVerifiedAt: now },
  });

  logger.info(
    { restaurantId: input.restaurantId, attemptId: match.id },
    'Forwarding verified: verification call came back through the voice pipeline',
  );
  return { attemptId: match.id, outboundCallControlId: match.outboundCallControlId };
}

/** Raccroche un appel Telnyx sans réponse ni audio. */
export async function hangUpTelnyxCall(callControlId: string): Promise<void> {
  const res = await telnyxFetch(`/v2/calls/${encodeURIComponent(callControlId)}/actions/hangup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.TELNYX_API_KEY}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Telnyx hangup failed with HTTP ${res.status}`);
  }
}

/**
 * Coupe les deux jambes après détection : l'entrante d'abord (elle sonne chez nous), puis la
 * sortante (elle continue de sonner chez le restaurant). Best-effort : la preuve est déjà écrite.
 */
export async function hangUpAfterForwardingVerification(input: {
  inboundCallControlId: string;
  match: ForwardingReturnMatch;
}): Promise<void> {
  try {
    await hangUpTelnyxCall(input.inboundCallControlId);
  } catch (error) {
    logger.error(
      {
        attemptId: input.match.attemptId,
        err: error instanceof Error ? error.message : String(error),
      },
      'Forwarding verification: inbound leg hangup failed',
    );
  }
  if (!input.match.outboundCallControlId) return;
  try {
    await hangUpTelnyxCall(input.match.outboundCallControlId);
  } catch (error) {
    logger.error(
      {
        attemptId: input.match.attemptId,
        err: error instanceof Error ? error.message : String(error),
      },
      'Forwarding verification: outbound leg hangup failed',
    );
  }
}

/** Vrai si le webhook appartient à la jambe sortante d'une vérification (marqueur `client_state`). */
export function isForwardingVerificationCall(state: Record<string, unknown> | null): boolean {
  return state?.kind === FORWARDING_VERIFICATION_KIND;
}

/**
 * Webhooks de la jambe sortante. Elle ne doit jamais parler ni s'attacher à une session vocale :
 * si elle est décrochée (renvoi absent), on raccroche immédiatement.
 */
export async function handleForwardingVerificationLegEvent(
  eventType: string,
  callControlId: string,
): Promise<'ignored' | 'hung_up' | 'no_return'> {
  if (eventType === 'call.answered') {
    await hangUpTelnyxCall(callControlId);
    return 'hung_up';
  }
  if (eventType === 'call.hangup') {
    const closed = await db.forwardingVerificationAttempt.updateMany({
      where: {
        outboundCallControlId: callControlId,
        status: 'pending',
        expiresAt: { lte: new Date() },
      },
      data: { status: 'no_return' },
    });
    return closed.count > 0 ? 'no_return' : 'ignored';
  }
  return 'ignored';
}
