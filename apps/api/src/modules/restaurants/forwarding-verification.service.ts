import { createHash, randomUUID } from 'node:crypto';
import { computeForwardingStatus, type ForwardingStatus } from '@suppernote/shared';
import { db } from '../../shared/db/client';
import { logger } from '../../shared/logger/pino';
import { telnyxFetch } from '../../shared/telnyx/http-agent';
import { placeOutboundCall } from '../../shared/telnyx/client';
import { hasUsablePhone } from './onboarding.service';
import { recordUsageEvent, UsageEventConflictError } from '../usage/usage.service';
import { resolveUsageTariff } from '../usage/usage-tariff.service';
import { redactPii } from '../voice/stream/pii-redact';
import {
  diagnoseForwardingAttempt,
  isCarrierRejection,
  isInvalidNumberCause,
  managerCallInstructions,
  MANAGER_CALL_MIN_LINE_FAILURES,
  type ForwardingVerificationDiagnostic,
} from './forwarding-verification.diagnostics';

/**
 * Vérification du renvoi d'appel.
 *
 * Chemin nominal (carte 2/3a) :
 * 1. On appelle le numéro public du restaurant (`Restaurant.phoneE164`) depuis la ligne de
 *    vérification Suppernote (`TELNYX_VERIFICATION_FROM_NUMBER`).
 * 2. Le renvoi du restaurant doit ramener l'appel sur son numéro Suppernote, donc dans notre
 *    pipeline (`call.initiated`).
 * 3. Le retour est reconnu par la fenêtre de 120 s et par l'empreinte de l'appelant attendu
 *    (notre ligne de vérification), puis on raccroche : aucune réponse, aucune synthèse vocale,
 *    aucune session vocale, aucune donnée client. Seul `forwardingVerifiedAt` est écrit.
 *
 * Cette carte ajoute les secours et la lecture :
 * - secours « le gérant appelle » : après deux échecs de ligne, le restaurateur compose lui-même
 *   son numéro public depuis son mobile ; un appel entrant dont l'appelant est le mobile du gérant
 *   dans les 5 minutes vaut vérification (gratuit, et ça traverse les serveurs vocaux) ;
 * - diagnostics à quatre causes, calculés à partir de faits observables (voir
 *   `forwarding-verification.diagnostics.ts`) ;
 * - audit de coût : chaque tentative laisse une ligne dans le journal d'usage, tarifée par le
 *   ledger (`usage_tariffs`, jamais un tarif codé en dur), sans numéro en clair.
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

/** Secours gérant : fenêtre de 5 minutes pour composer le numéro public depuis son mobile. */
export const MANAGER_CALL_WINDOW_MS = 5 * 60 * 1000;

/** Secours gérant : trois demandes par restaurant et par fenêtre de 24 h. */
export const MANAGER_CALL_MAX_ATTEMPTS = 3;

const ATTEMPT_WINDOW_MS = 24 * 60 * 60 * 1000;
const E164 = /^\+[1-9]\d{9,14}$/;

export type ForwardingAttemptOrigin = 'suppernote' | 'manager';

export type ForwardingVerificationStatus =
  | 'call_placed'
  | 'already_pending'
  | 'already_verified'
  | 'public_phone_is_suppernote_line'
  | 'public_phone_belongs_to_another_site'
  | 'no_assigned_line'
  | 'rate_limited'
  | 'missing_public_number'
  | 'not_configured'
  | 'provider_error';

export type ManagerCallRequestStatus =
  | 'manager_call_requested'
  | 'already_verified'
  | 'missing_manager_phone'
  | 'not_available'
  | 'rate_limited'
  | 'persistence_error';

export interface ManagerCallView {
  status: ManagerCallRequestStatus;
  attemptId: string | null;
  expiresAt: string | null;
  attemptsUsed24h: number;
  retryAt: string | null;
  suppernotePhone: string;
  publicPhone: string | null;
  /** Consigne affichable telle quelle : quel numéro composer, depuis où, pendant combien de temps. */
  instructions: string;
}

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
  /** Cause + action de la dernière tentative conclue, `null` quand il n'y a rien à dire. */
  diagnostic: ForwardingVerificationDiagnostic | null;
}

export interface ForwardingVerificationCounters {
  /** Statut de la dernière tentative d'origine `suppernote`, `null` quand il n'y en a aucune. */
  status: ForwardingAttemptStatus | null;
  attemptsUsed24h: number;
  maxAttemptsPerDay: number;
  inProgress: boolean;
  lastAttemptAt: string | null;
  /** Cause + action de la dernière tentative conclue (quatre causes possibles, jamais un code). */
  diagnostic: ForwardingVerificationDiagnostic | null;
  /** Secours « le gérant appelle » : proposé après deux échecs de ligne consécutifs. */
  managerCall: {
    suggested: boolean;
    inProgress: boolean;
    expiresAt: string | null;
    lastRequestedAt: string | null;
  };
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

/** Message d'erreur fournisseur expurgé avant journalisation : jamais de numéro en clair. */
function redactedErrorMessage(error: unknown): string {
  return redactPii(error instanceof Error ? error.message : String(error));
}

/**
 * Empreinte stable d'un numéro, utilisée à la place de tout numéro en clair (ligne de vérification
 * Suppernote ou mobile du gérant) : la tentative ne doit jamais contenir de numéro complet.
 * `null` quand il n'y a aucun chiffre exploitable.
 */
export function hashPhoneNumber(value: string | null | undefined): string | null {
  const digits = comparableDigits(value);
  if (!digits) return null;
  return createHash('sha256').update(digits).digest('hex');
}

/**
 * Source de la durée facturée d'une tentative : bornes du webhook Telnyx, ou temps écoulé observé
 * quand le webhook n'apporte aucune durée (jamais un tarif ni un minimum inventé).
 */
export type ForwardingDurationSource = 'telnyx_webhook' | 'observed';

export interface ForwardingLegDuration {
  /** Durée facturée en secondes entières ; `null` quand Telnyx n'en fournit aucune. */
  readonly billedDurationSec: number | null;
  readonly durationSource: ForwardingDurationSource;
}

/**
 * Durée facturée d'une jambe sortante : `end_time - start_time` du webhook `call.hangup` quand
 * les deux bornes sont fournies, sinon `duration_sec`. Arrondi au supérieur, sans minimum
 * inventé : la facture de l'opérateur reste la source de vérité.
 */
export function resolveForwardingLegDuration(payload: {
  start_time?: string | null;
  end_time?: string | null;
  duration_sec?: number | null;
}): ForwardingLegDuration {
  const start = payload.start_time ? Date.parse(payload.start_time) : Number.NaN;
  const end = payload.end_time ? Date.parse(payload.end_time) : Number.NaN;
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
    return {
      billedDurationSec: Math.ceil((end - start) / 1000),
      durationSource: 'telnyx_webhook',
    };
  }
  if (typeof payload.duration_sec === 'number' && Number.isFinite(payload.duration_sec)) {
    return {
      billedDurationSec: Math.max(0, Math.ceil(payload.duration_sec)),
      durationSource: 'telnyx_webhook',
    };
  }
  return { billedDurationSec: null, durationSource: 'observed' };
}

interface AttemptRowForReading {
  id: string;
  origin: string | null;
  status: string;
  createdAt: Date;
  expiresAt: Date;
  outboundAnsweredAt?: Date | null;
  carrierRejected?: boolean | null;
  outboundHangupCause?: string | null;
}

function attemptOrigin(row: { origin?: string | null }): ForwardingAttemptOrigin {
  return row.origin === 'manager' ? 'manager' : 'suppernote';
}

export type ForwardingAttemptStatus =
  | 'pending'
  | 'verified'
  | 'no_return'
  | 'failed'
  | 'wrong_destination';

function attemptStatus(row: AttemptRowForReading, now: Date): ForwardingAttemptStatus {
  if (row.status === 'verified') return 'verified';
  if (row.status === 'failed') return 'failed';
  if (row.status === 'no_return') return 'no_return';
  if (row.status === 'wrong_destination') return 'wrong_destination';
  return row.expiresAt.getTime() <= now.getTime() ? 'no_return' : 'pending';
}

/**
 * Échecs de ligne consécutifs, du plus récent au plus ancien : une vérification réussie ou une
 * tentative qui a sonné sans être rejetée remet le compteur à zéro. Un numéro non attribué n'est
 * pas un échec de ligne (c'est une erreur de saisie) : il interrompt aussi la série.
 */
function countConsecutiveLineFailures(rows: AttemptRowForReading[]): number {
  let failures = 0;
  for (const row of rows) {
    if (row.status === 'verified') break;
    if (!row.carrierRejected) break;
    if (isInvalidNumberCause(row.outboundHangupCause)) break;
    failures += 1;
  }
  return failures;
}

function latestConcluded(rows: AttemptRowForReading[], now: Date): AttemptRowForReading | null {
  return (
    rows.find((row) => {
      if (row.status === 'pending') return row.expiresAt.getTime() <= now.getTime();
      return (
        row.status === 'verified' ||
        row.status === 'no_return' ||
        row.status === 'failed' ||
        row.status === 'wrong_destination'
      );
    }) ?? null
  );
}

function diagnosticFor(
  suppernoteAttempts: AttemptRowForReading[],
  now: Date,
): ForwardingVerificationDiagnostic | null {
  const attempt = latestConcluded(suppernoteAttempts, now);
  if (!attempt) return null;
  return diagnoseForwardingAttempt(
    {
      origin: 'suppernote',
      status: attemptStatus(attempt, now),
      // `outboundAnsweredAt` reste en base pour l'audit mais ne choisit plus la cause.
      rejectedByCarrier: Boolean(attempt.carrierRejected),
      outboundHangupCause: attempt.outboundHangupCause ?? null,
      concluded: true,
    },
    { consecutiveLineFailures: countConsecutiveLineFailures(suppernoteAttempts) },
  );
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
    diagnostic: null,
  };
}

/**
 * Compteurs affichables pour la ligne : tentatives sur 24 h, tentative en cours, diagnostic de la
 * dernière tentative conclue et état du secours gérant. Lecture seule, aucun appel.
 */
export async function readForwardingVerificationCounters(
  restaurantId: string,
  now: Date = new Date(),
): Promise<ForwardingVerificationCounters> {
  const recent = await db.forwardingVerificationAttempt.findMany({
    where: { restaurantId, createdAt: { gte: new Date(now.getTime() - ATTEMPT_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      origin: true,
      status: true,
      createdAt: true,
      expiresAt: true,
      outboundAnsweredAt: true,
      carrierRejected: true,
      outboundHangupCause: true,
    },
  });
  const rows = recent as unknown as AttemptRowForReading[];
  const suppernoteAttempts = rows.filter((row) => attemptOrigin(row) === 'suppernote');
  const managerAttempts = rows.filter((row) => attemptOrigin(row) === 'manager');
  const last = rows[0];
  // Dernière tentative d'origine `suppernote` : c'est elle que l'UI affiche comme état du renvoi.
  const latestSuppernote = suppernoteAttempts[0];
  const activeManager = managerAttempts.find(
    (row) => row.status === 'pending' && row.expiresAt.getTime() > now.getTime(),
  );
  const diagnostic = diagnosticFor(suppernoteAttempts, now);
  return {
    status: latestSuppernote ? attemptStatus(latestSuppernote, now) : null,
    attemptsUsed24h: recent.length,
    maxAttemptsPerDay: FORWARDING_VERIFICATION_MAX_ATTEMPTS,
    inProgress: rows.some(
      (row) => row.status === 'pending' && row.expiresAt.getTime() > now.getTime(),
    ),
    lastAttemptAt: last ? last.createdAt.toISOString() : null,
    diagnostic,
    managerCall: {
      suggested: diagnostic?.managerCallSuggested ?? false,
      inProgress: Boolean(activeManager),
      expiresAt: activeManager?.expiresAt.toISOString() ?? null,
      lastRequestedAt: managerAttempts[0]?.createdAt.toISOString() ?? null,
    },
  };
}

/**
 * Écrit la ligne d'usage de la tentative : durée facturée, tarif lu dans le ledger, aucune donnée
 * personnelle. Le tarif n'est jamais codé en dur : `resolveUsageTariff` rend `UNPRICED` / 0 quand
 * aucun tarif fournisseur ne couvre l'événement (`usage_tariffs` est alimentée depuis les factures).
 *
 * Idempotent par construction (`sourceEventKey` = identifiant de tentative) : un rejeu Telnyx
 * retrouve la même ligne au lieu d'en ajouter une seconde. Un rejeu avec une durée différente lève
 * `UsageEventConflictError` : on ne réécrit pas le ledger, on loggue une ligne et on rend `null`
 * pour laisser la première écriture en place. Aucun échec ne doit casser la vérification.
 *
 * Rend le montant à copier sur la tentative : `null` quand la ligne n'est pas tarifée (jamais un 0
 * inventé) ou quand le rejeu a été ignoré.
 */
export async function recordForwardingAttemptUsage(input: {
  attemptId: string;
  restaurantId: string;
  origin: ForwardingAttemptOrigin;
  durationSeconds: number;
  durationSource: ForwardingDurationSource;
  occurredAt: Date;
}): Promise<{ estimatedCostEur: number | null } | null> {
  const quantity = Math.max(0, Math.ceil(input.durationSeconds));
  try {
    const resolution = await resolveUsageTariff({
      category: 'TELEPHONY_SECONDS',
      provider: 'telnyx',
      unit: 'seconds',
      occurredAt: input.occurredAt,
      quantity,
    });
    await recordUsageEvent({
      restaurantId: input.restaurantId,
      category: 'TELEPHONY_SECONDS',
      provider: 'telnyx',
      quantity,
      // L'unité du pipeline voix : une autre unité ne matcherait aucune ligne de tarif.
      unit: 'seconds',
      estimatedCostEur: resolution.estimatedCostEur,
      sourceType: 'forwarding_verification',
      sourceId: input.attemptId,
      sourceEventKey: `forwarding-verification:${input.attemptId}`,
      occurredAt: input.occurredAt,
      // Aucun numéro : uniquement l'origine, le statut de tarification et la source de la durée.
      metadata: {
        origin: input.origin,
        verification: true,
        costStatus: resolution.costStatus,
        quantitySource: input.durationSource,
        ...(resolution.tariffId ? { tariffId: resolution.tariffId } : {}),
      },
    });
    return {
      estimatedCostEur:
        resolution.costStatus === 'PRICED' ? Number(resolution.estimatedCostEur) : null,
    };
  } catch (error) {
    if (error instanceof UsageEventConflictError) {
      logger.warn(
        { attemptId: input.attemptId, restaurantId: input.restaurantId },
        'Forwarding verification usage replay ignored: same event key with different duration',
      );
      return null;
    }
    logger.error(
      {
        attemptId: input.attemptId,
        restaurantId: input.restaurantId,
        err: redactedErrorMessage(error),
      },
      'Forwarding verification usage could not be recorded',
    );
    return { estimatedCostEur: null };
  }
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
      phoneNumber: true,
      phoneE164: true,
      forwardingConfiguredAt: true,
      forwardingVerifiedAt: true,
    },
  });
  const view = baseView(restaurant);

  // Sans numéro Suppernote attribué, le renvoi n'a nulle part où revenir : aucun appel réel.
  if (!hasUsablePhone(restaurant.phoneNumber)) {
    return { ...view, status: 'no_assigned_line' };
  }

  const target = restaurant.phoneE164?.trim() ?? '';
  if (!E164.test(target)) {
    logger.warn(
      { restaurantId },
      'Forwarding verification skipped: no usable public phone number on the restaurant',
    );
    return { ...view, status: 'missing_public_number' };
  }

  // Numéro public identique à notre propre ligne : l'appel entrerait dans le pipeline Suppernote
  // au lieu de traverser le renvoi. Refus explicite, aucun appel sortant.
  if (samePhoneNumber(target, restaurant.phoneNumber)) {
    logger.warn(
      { restaurantId },
      'Forwarding verification skipped: public phone is the Suppernote line of the restaurant',
    );
    return { ...view, status: 'public_phone_is_suppernote_line' };
  }

  // tenant-scoping: global — un autre établissement peut détenir ce numéro comme ligne Suppernote ;
  // il faut le vérifier avant de composer, au-delà du restaurant courant (aucune donnée lue en
  // dehors de l'existence du numéro).
  const otherSiteWithLine = await db.restaurant.findFirst({
    where: { id: { not: restaurantId }, phoneNumber: target },
    select: { id: true },
  });
  if (otherSiteWithLine) {
    logger.warn(
      { restaurantId, otherRestaurantId: otherSiteWithLine.id },
      'Forwarding verification skipped: public phone belongs to the Suppernote line of another site',
    );
    return { ...view, status: 'public_phone_belongs_to_another_site' };
  }

  // Le renvoi est déjà prouvé : recomposer ne prouverait rien et créerait une tentative inutile.
  if (restaurant.forwardingVerifiedAt) {
    logger.info(
      { restaurantId },
      'Forwarding verification skipped: forwarding is already verified',
    );
    return { ...view, status: 'already_verified' };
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
    select: {
      id: true,
      status: true,
      createdAt: true,
      expiresAt: true,
      carrierRejected: true,
      outboundHangupCause: true,
    },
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
        origin: 'suppernote',
        // L'appelant attendu est notre propre ligne de vérification, conservée sous forme
        // d'empreinte : la reconnaissance du retour ne dépend d'aucun numéro en clair.
        expectedCallerHash: hashPhoneNumber(fromNumber),
        expiresAt,
      },
    });
  } catch (error) {
    logger.error(
      {
        restaurantId,
        attemptId,
        err: redactedErrorMessage(error),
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
    // comme un retour attendu. `carrierRejected` porte la cause « aucun appel possible ».
    const usage = await recordForwardingAttemptUsage({
      attemptId,
      restaurantId,
      origin: 'suppernote',
      durationSeconds: 0,
      durationSource: 'observed',
      occurredAt: now,
    });
    await db.forwardingVerificationAttempt
      .updateMany({
        where: { id: attemptId, status: 'pending' },
        data: {
          status: 'failed',
          carrierRejected: true,
          outboundHangupCause: 'provider_error',
          durationSeconds: 0,
          estimatedCostEur: usage?.estimatedCostEur ?? null,
        },
      })
      .catch(() => undefined);
    logger.error(
      {
        restaurantId,
        attemptId,
        err: redactedErrorMessage(error),
      },
      'Forwarding verification outbound call failed',
    );
    return {
      ...view,
      status: 'provider_error',
      attemptsUsed24h: used + 1,
      attemptsRemaining: Math.max(0, FORWARDING_VERIFICATION_MAX_ATTEMPTS - used - 1),
      diagnostic: diagnoseForwardingAttempt(
        {
          origin: 'suppernote',
          status: 'failed',
          rejectedByCarrier: true,
          outboundHangupCause: 'provider_error',
          concluded: true,
        },
        {
          // `recent` est trié du plus ancien au plus récent : on le relit à l'envers.
          consecutiveLineFailures:
            countConsecutiveLineFailures([...(recent as AttemptRowForReading[])].reverse()) + 1,
        },
      ),
    };
  }

  try {
    // tenant-scoping: global — `attemptId` vient d'une lecture filtrée par restaurantId.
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
        err: redactedErrorMessage(error),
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

/**
 * Secours « le gérant appelle » : le restaurateur compose lui-même son numéro public depuis son
 * mobile. Proposé seulement après deux échecs de ligne consécutifs ; le mobile attendu n'est
 * conservé que sous forme d'empreinte.
 */
export async function requestManagerForwardingCall(
  restaurantId: string,
  options: { now?: Date } = {},
): Promise<ManagerCallView> {
  const now = options.now ?? new Date();
  const restaurant = await db.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: {
      phoneNumber: true,
      phoneE164: true,
      managerPhone: true,
      forwardingVerifiedAt: true,
    },
  });
  const view = {
    attemptId: null,
    expiresAt: null,
    attemptsUsed24h: 0,
    retryAt: null,
    suppernotePhone: restaurant.phoneNumber,
    publicPhone: restaurant.phoneE164,
    instructions: managerCallInstructions({
      publicPhone: restaurant.phoneE164,
      suppernotePhone: restaurant.phoneNumber,
    }),
  };

  if (restaurant.forwardingVerifiedAt) {
    return { ...view, status: 'already_verified' };
  }

  const expectedCallerHash = hashPhoneNumber(restaurant.managerPhone);
  if (!expectedCallerHash) {
    logger.warn(
      { restaurantId },
      'Forwarding manager call skipped: no usable manager phone number on the restaurant',
    );
    return { ...view, status: 'missing_manager_phone' };
  }

  const recent = await db.forwardingVerificationAttempt.findMany({
    where: { restaurantId, createdAt: { gte: new Date(now.getTime() - ATTEMPT_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      origin: true,
      status: true,
      createdAt: true,
      expiresAt: true,
      carrierRejected: true,
      outboundHangupCause: true,
    },
  });
  const rows = recent as unknown as AttemptRowForReading[];
  const managerAttempts = rows.filter((row) => attemptOrigin(row) === 'manager');

  // Une fenêtre encore ouverte suffit : un second clic ne crée pas une seconde demande.
  const activeManager = managerAttempts.find(
    (row) => row.status === 'pending' && row.expiresAt.getTime() > now.getTime(),
  );
  if (activeManager) {
    return {
      ...view,
      status: 'manager_call_requested',
      attemptId: activeManager.id,
      expiresAt: activeManager.expiresAt.toISOString(),
      attemptsUsed24h: managerAttempts.length,
    };
  }

  const lineFailures = countConsecutiveLineFailures(
    rows.filter((row) => attemptOrigin(row) === 'suppernote'),
  );
  if (lineFailures < MANAGER_CALL_MIN_LINE_FAILURES) {
    logger.info(
      { restaurantId, lineFailures },
      'Forwarding manager call refused: not enough line failures yet',
    );
    return { ...view, status: 'not_available', attemptsUsed24h: managerAttempts.length };
  }

  if (managerAttempts.length >= MANAGER_CALL_MAX_ATTEMPTS) {
    const oldest = managerAttempts[managerAttempts.length - 1];
    logger.warn(
      { restaurantId, managerAttempts: managerAttempts.length },
      'Forwarding manager call rate limited',
    );
    return {
      ...view,
      status: 'rate_limited',
      attemptsUsed24h: managerAttempts.length,
      retryAt: new Date(oldest.createdAt.getTime() + ATTEMPT_WINDOW_MS).toISOString(),
    };
  }

  const attemptId = randomUUID();
  const expiresAt = new Date(now.getTime() + MANAGER_CALL_WINDOW_MS);
  try {
    await db.forwardingVerificationAttempt.create({
      data: {
        id: attemptId,
        restaurantId,
        origin: 'manager',
        // Aucun numéro en clair : le mobile du gérant n'est conservé que sous forme d'empreinte.
        expectedCallerHash,
        expiresAt,
      },
    });
  } catch (error) {
    logger.error(
      {
        restaurantId,
        attemptId,
        err: redactedErrorMessage(error),
      },
      'Forwarding manager call attempt could not be persisted',
    );
    return { ...view, status: 'persistence_error', attemptsUsed24h: managerAttempts.length };
  }

  // Le secours est gratuit : la ligne d'usage existe quand même, à zéro, pour que chaque tentative
  // soit traçable.
  await recordForwardingAttemptUsage({
    attemptId,
    restaurantId,
    origin: 'manager',
    durationSeconds: 0,
    durationSource: 'observed',
    occurredAt: now,
  });

  logger.info(
    { restaurantId, attemptId, expiresAt: expiresAt.toISOString() },
    'Forwarding manager call requested',
  );
  return {
    ...view,
    status: 'manager_call_requested',
    attemptId,
    expiresAt: expiresAt.toISOString(),
    attemptsUsed24h: managerAttempts.length + 1,
  };
}

export interface ForwardingReturnMatch {
  attemptId: string;
  outboundCallControlId: string | null;
  origin: ForwardingAttemptOrigin;
}

/**
 * Reconnaît le retour d'une tentative dans le pipeline : même restaurant, tentative encore
 * ouverte, appelant identique à celui qu'on attend. L'appelant est reconnu par l'empreinte
 * (`expectedCallerHash`) pour les deux origines : aucun numéro en clair n'entre dans la décision.
 * Écrit la preuve une seule fois, puis rend la tentative à raccrocher.
 * `null` : ce n'est pas un retour de vérification.
 */
export async function detectForwardingVerificationReturn(input: {
  restaurantId: string;
  callerPhone: string | null | undefined;
  inboundCallLegId: string;
  now?: Date;
}): Promise<ForwardingReturnMatch | null> {
  const now = input.now ?? new Date();
  const callerDigits = comparableDigits(input.callerPhone);
  if (!callerDigits) return null;

  const candidates = await db.forwardingVerificationAttempt.findMany({
    where: {
      restaurantId: input.restaurantId,
      status: 'pending',
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      origin: true,
      expectedCallerHash: true,
      outboundCallControlId: true,
      expiresAt: true,
    },
  });
  // Ceinture et bretelles : Prisma rend toujours une liste, mais un client incomplet (ou un
  // double de test) peut rendre `undefined`. On distingue « pas de tentative » (liste vide,
  // silence) de « données malformées » (loggué, ignoré) — dans les deux cas on rend `null` :
  // le handler webhook `/voice/telnyx` ne doit jamais jeter ici.
  if (!Array.isArray(candidates)) {
    logger.error(
      { restaurantId: input.restaurantId, candidatesType: typeof candidates },
      'Forwarding verification lookup returned no list — ignoring verification return',
    );
    return null;
  }
  const callerHash = hashPhoneNumber(input.callerPhone);
  const match = candidates
    .filter((attempt) => {
      // La fenêtre est aussi filtrée en base ; ce garde la rend explicite et testable sans base.
      const expiresAt = (attempt as { expiresAt?: Date }).expiresAt;
      return !expiresAt || expiresAt.getTime() > now.getTime();
    })
    .find(
      (attempt) => Boolean(attempt.expectedCallerHash) && attempt.expectedCallerHash === callerHash,
    );
  if (!match) return null;

  // Le premier webhook gagne : un rejeu Telnyx ne réécrit rien.
  // tenant-scoping: global — écriture sur l'id de la tentative retenue (lue par restaurantId).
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
    { restaurantId: input.restaurantId, attemptId: match.id, origin: attemptOrigin(match) },
    'Forwarding verified: verification call came back through the voice pipeline',
  );
  return {
    attemptId: match.id,
    outboundCallControlId: match.outboundCallControlId,
    origin: attemptOrigin(match),
  };
}

export interface ForwardingMisroutedReturn {
  attemptId: string;
  /** Restaurant qui a lancé la tentative : c'est lui qui doit voir le diagnostic. */
  restaurantId: string;
  outboundCallControlId: string | null;
}

/**
 * Retour de vérification égaré : l'appel de vérification d'un restaurant est revenu sur la ligne
 * Suppernote d'un **autre** restaurant. Le match par restaurant a déjà échoué ; on cherche donc
 * globalement la tentative ouverte dont l'empreinte d'appelant correspond à la ligne de
 * vérification. La tentative identifiée est marquée `wrong_destination` (premier webhook gagne) ;
 * celle du restaurant receveur n'est jamais touchée.
 */
export async function detectMisroutedForwardingVerificationReturn(input: {
  receivingRestaurantId: string;
  callerPhone: string | null | undefined;
  inboundCallLegId: string;
  now?: Date;
}): Promise<ForwardingMisroutedReturn | null> {
  const now = input.now ?? new Date();
  const callerHash = hashPhoneNumber(input.callerPhone);
  if (!callerHash) return null;

  // tenant-scoping: global — un retour égaré se reconnaît uniquement par l'empreinte de la ligne
  // de vérification, partagée par tous les restaurants ; il faut donc chercher au-delà du
  // restaurant receveur. Aucun numéro n'est lu ni journalisé, et seule la tentative identifiée
  // par son empreinte est écrite.
  const candidates = await db.forwardingVerificationAttempt.findMany({
    where: {
      status: 'pending',
      expiresAt: { gt: now },
      expectedCallerHash: callerHash,
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      restaurantId: true,
      expectedCallerHash: true,
      outboundCallControlId: true,
      expiresAt: true,
    },
  });
  if (!Array.isArray(candidates)) {
    logger.error(
      { receivingRestaurantId: input.receivingRestaurantId, candidatesType: typeof candidates },
      'Forwarding verification global lookup returned no list — ignoring misrouted return',
    );
    return null;
  }

  const match = candidates.find((attempt) => {
    // La fenêtre est aussi filtrée en base ; ce garde la rend explicite et testable sans base.
    const expiresAt = (attempt as { expiresAt?: Date }).expiresAt;
    return (
      attempt.expectedCallerHash === callerHash &&
      (!expiresAt || expiresAt.getTime() > now.getTime())
    );
  });
  // Même restaurant : le chemin normal a déjà répondu, on ne conclut rien ici.
  if (!match || match.restaurantId === input.receivingRestaurantId) return null;

  // tenant-scoping: global — la tentative est désignée par son id, lui-même issu de la recherche
  // globale ci-dessus ; la condition `status: 'pending'` fait du premier webhook le seul gagnant.
  const claimed = await db.forwardingVerificationAttempt.updateMany({
    where: { id: match.id, status: 'pending' },
    data: {
      status: 'wrong_destination',
      inboundCallLegId: input.inboundCallLegId,
    },
  });
  if (claimed.count === 0) return null;

  logger.info(
    {
      attemptId: match.id,
      restaurantId: match.restaurantId,
      receivingRestaurantId: input.receivingRestaurantId,
    },
    'Forwarding verification return misrouted: verification line belongs to another restaurant',
  );
  return {
    attemptId: match.id,
    restaurantId: match.restaurantId,
    outboundCallControlId: match.outboundCallControlId,
  };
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

/** Cause acceptée par l'endpoint « Reject an incoming call » de Telnyx. */
export type TelnyxRejectCause = 'CALL_REJECTED' | 'USER_BUSY';

/**
 * Rejette un appel entrant avant toute réponse : Telnyx émet un `call.hangup`, l'appelant n'entend
 * ni tonalité de notre pipeline ni synthèse vocale. Même transport que `hangUpTelnyxCall`.
 */
export async function rejectTelnyxCall(
  callControlId: string,
  cause: TelnyxRejectCause = 'CALL_REJECTED',
): Promise<void> {
  const res = await telnyxFetch(`/v2/calls/${encodeURIComponent(callControlId)}/actions/reject`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.TELNYX_API_KEY}`,
    },
    body: JSON.stringify({ cause }),
  });
  if (!res.ok) {
    throw new Error(`Telnyx reject failed with HTTP ${res.status}`);
  }
}

/**
 * Coupe les deux jambes après détection : l'entrante est **rejetée** (`reject`, valide uniquement
 * sur un appel entrant), puis la sortante est raccrochée. Best-effort : la preuve est déjà écrite.
 */
export async function hangUpAfterForwardingVerification(input: {
  inboundCallControlId: string;
  match: ForwardingReturnMatch;
}): Promise<void> {
  try {
    await rejectTelnyxCall(input.inboundCallControlId, 'CALL_REJECTED');
  } catch (error) {
    logger.error(
      {
        attemptId: input.match.attemptId,
        err: redactedErrorMessage(error),
      },
      'Forwarding verification: inbound leg reject failed',
    );
  }
  if (!input.match.outboundCallControlId) return;
  try {
    await hangUpTelnyxCall(input.match.outboundCallControlId);
  } catch (error) {
    logger.error(
      {
        attemptId: input.match.attemptId,
        err: redactedErrorMessage(error),
      },
      'Forwarding verification: outbound leg hangup failed',
    );
  }
}

/**
 * Rejette une jambe entrante reconnue comme retour égaré. Best-effort : la tentative de l'autre
 * restaurant est déjà conclue et le webhook doit répondre 2xx même si Telnyx refuse la commande.
 */
export async function rejectMisroutedForwardingVerificationReturn(input: {
  inboundCallControlId: string;
  attemptId: string;
}): Promise<void> {
  try {
    await rejectTelnyxCall(input.inboundCallControlId, 'CALL_REJECTED');
  } catch (error) {
    logger.error(
      {
        attemptId: input.attemptId,
        err: redactedErrorMessage(error),
      },
      'Forwarding verification: misrouted inbound leg reject failed',
    );
  }
}

/** Vrai si le webhook appartient à la jambe sortante d'une vérification (marqueur `client_state`). */
export function isForwardingVerificationCall(state: Record<string, unknown> | null): boolean {
  return state?.kind === FORWARDING_VERIFICATION_KIND;
}

/**
 * Webhooks de la jambe sortante. Elle ne doit jamais parler ni s'attacher à une session vocale :
 * - décrochée (`call.answered`) : `outboundAnsweredAt` est conservé pour l'audit et on raccroche
 *   immédiatement ; ce fait ne choisit plus le diagnostic (un décroché puis expiré = renvoi absent) ;
 * - raccrochée (`call.hangup`) : on enregistre la cause et la durée, on écrit la ligne d'usage, et
 *   on ne conclut `no_return` qu'une fois la fenêtre de retour écoulée (un retour tardif reste
 *   possible tant que la fenêtre est ouverte).
 */
export async function handleForwardingVerificationLegEvent(
  eventType: string,
  callControlId: string,
  options: {
    hangupCause?: string | null;
    /** Durée facturée fournie par le webhook `call.hangup` ; `null` si Telnyx n'en donne pas. */
    billedDurationSec?: number | null;
    durationSource?: ForwardingDurationSource;
    now?: Date;
  } = {},
): Promise<'ignored' | 'hung_up' | 'no_return'> {
  const now = options.now ?? new Date();
  if (eventType === 'call.answered') {
    // tenant-scoping: global — `callControlId` est l'id Telnyx de notre propre jambe sortante.
    await db.forwardingVerificationAttempt.updateMany({
      where: { outboundCallControlId: callControlId, status: 'pending' },
      data: { outboundAnsweredAt: now },
    });
    await hangUpTelnyxCall(callControlId);
    return 'hung_up';
  }
  if (eventType === 'call.hangup') {
    return recordOutboundHangup(callControlId, {
      hangupCause: options.hangupCause ?? null,
      billedDurationSec: options.billedDurationSec ?? null,
      durationSource: options.durationSource ?? 'observed',
      now,
    });
  }
  return 'ignored';
}

async function recordOutboundHangup(
  callControlId: string,
  input: {
    hangupCause: string | null;
    billedDurationSec: number | null;
    durationSource: ForwardingDurationSource;
    now: Date;
  },
): Promise<'ignored' | 'no_return'> {
  // `findFirst` n'est pas exposé par le double de test : `findMany` + premier élément suffit.
  const found = await db.forwardingVerificationAttempt.findMany({
    where: { outboundCallControlId: callControlId },
    select: {
      id: true,
      restaurantId: true,
      origin: true,
      status: true,
      createdAt: true,
      expiresAt: true,
    },
  });
  const attempt = (found as unknown as Array<AttemptRowForReading & { restaurantId: string }>)[0];
  if (!attempt) return 'ignored';

  // Durée réellement facturée : les bornes Telnyx priment, le temps écoulé n'est qu'un repli
  // observable — jamais un minimum ni un tarif inventé.
  const elapsedSeconds = Math.max(
    0,
    Math.ceil((input.now.getTime() - attempt.createdAt.getTime()) / 1000),
  );
  const billedDurationSec =
    typeof input.billedDurationSec === 'number'
      ? Math.max(0, Math.ceil(input.billedDurationSec))
      : elapsedSeconds;
  const carrierRejected = isCarrierRejection(input.hangupCause);
  const windowClosed = attempt.expiresAt.getTime() <= input.now.getTime();

  const usage = await recordForwardingAttemptUsage({
    attemptId: attempt.id,
    restaurantId: attempt.restaurantId,
    origin: attemptOrigin(attempt),
    durationSeconds: billedDurationSec,
    durationSource: input.durationSource,
    occurredAt: input.now,
  });

  if (attempt.status === 'pending') {
    // tenant-scoping: global — `attempt.id` vient de la jambe sortante retrouvée par son id Telnyx.
    await db.forwardingVerificationAttempt.updateMany({
      where: { id: attempt.id, status: 'pending' },
      data: {
        outboundHangupCause: input.hangupCause,
        carrierRejected,
        // Un rejeu conflictuel ne réécrit ni la durée ni le montant de la première écriture.
        ...(usage
          ? { durationSeconds: billedDurationSec, estimatedCostEur: usage.estimatedCostEur }
          : {}),
        ...(windowClosed ? { status: 'no_return' } : {}),
      },
    });
  }

  return windowClosed ? 'no_return' : 'ignored';
}
