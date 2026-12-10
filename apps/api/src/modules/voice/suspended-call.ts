import { createHash } from 'node:crypto';
import { telnyxFetch } from '../../shared/telnyx/http-agent';

/**
 * Appels entrants traités par le webhook Telnyx sans session vocale ni écriture métier : `answer`,
 * `speak`, `hangup` et `transfer`, l'état voyageant dans `client_state` — même mécanique que
 * l'appel de test de l'onboarding.
 * - Abonnement terminé (`billingSuspended`) : Suppernote décroche, annonce puis transfère vers la
 *   ligne du restaurant pendant les sept jours de grâce. Si le transfert est refusé, impossible ou
 *   la grâce dépassée, il lit le message de repli puis raccroche (décision dans
 *   `expired-call.service.ts`, orchestration dans `telnyx.pipeline.ts`).
 * - Plafond d'appels simultanés : message d'occupation puis raccrochement (`{ busy: true }`).
 * Un site `SUSPENDED`/`ARCHIVED` n'est pas décroché par Suppernote.
 */
export const SUSPENDED_CALL_KIND = 'billing_suspended_call';
export const SUSPENDED_TRANSFER_TARGET_KIND = 'billing_suspended_transfer_target';
export const SUSPENDED_TRANSFER_ANNOUNCEMENT =
  'Un instant, je vous mets en relation avec le restaurant.';

type SuspendedCallPhase = 'transfer_announcement' | 'transfer_pending' | 'fallback';

type SuspendedCallState = Record<string, unknown> & {
  kind: string;
  name: string | null;
  phase?: SuspendedCallPhase;
  busy?: boolean;
};

export function suspendedCallMessage(restaurantName: string | null | undefined): string {
  const name = restaurantName?.trim();
  return [
    name ? `Bonjour, vous êtes bien chez ${name}.` : 'Bonjour.',
    'La prise de réservation par téléphone est momentanément indisponible.',
    'Merci de rappeler un peu plus tard. Au revoir.',
  ].join(' ');
}

/** Appel refusé parce que le serveur est au plafond d'appels simultanés (voir call-capacity.ts). */
export function busyCallMessage(restaurantName: string | null | undefined): string {
  const name = restaurantName?.trim();
  return [
    name ? `Bonjour, vous êtes bien chez ${name}.` : 'Bonjour.',
    'Toutes nos lignes sont occupées pour le moment.',
    'Merci de rappeler dans quelques minutes. Au revoir.',
  ].join(' ');
}

export interface SuspendedCallActions {
  answer(callControlId: string, clientState: string): Promise<void>;
  speak(callControlId: string, text: string, clientState: string): Promise<void>;
  hangup(callControlId: string): Promise<void>;
  transfer(callControlId: string, state: SuspendedCallState): Promise<void>;
}

export type SuspendedCallOutcome = 'spoken' | 'hung_up' | 'transfer_requested' | 'ignored';

export function isSuspendedCall(state: Record<string, unknown> | null): boolean {
  return state?.kind === SUSPENDED_CALL_KIND;
}

function encodeState(restaurantName: string | null | undefined, busy = false): string {
  return encodeCallState({
    kind: SUSPENDED_CALL_KIND,
    name: restaurantName?.slice(0, 80) ?? null,
    ...(busy ? { busy: true } : {}),
  });
}

export function encodeCallState(state: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(state)).toString('base64');
}

/** Décroche l'appel ; la suite arrive par les webhooks `call.answered` puis `call.speak.ended`. */
export async function answerSuspendedCall(
  callControlId: string,
  restaurantName: string | null | undefined,
  actions: SuspendedCallActions = telnyxSuspendedCallActions,
  options: { busy?: boolean } = {},
): Promise<void> {
  await actions.answer(callControlId, encodeState(restaurantName, options.busy));
}

export async function handleSuspendedCallEvent(
  eventType: string,
  callControlId: string,
  state: Record<string, unknown>,
  actions: SuspendedCallActions = telnyxSuspendedCallActions,
): Promise<SuspendedCallOutcome> {
  const name = typeof state.name === 'string' ? state.name : null;
  const busy = state.busy === true;
  const phase = state.phase;

  switch (eventType) {
    case 'call.answered': {
      const transferAnnouncement = !busy && phase === 'transfer_announcement';
      await actions.speak(
        callControlId,
        busy
          ? busyCallMessage(name)
          : transferAnnouncement
            ? SUSPENDED_TRANSFER_ANNOUNCEMENT
            : suspendedCallMessage(name),
        encodeCallState(state),
      );
      return 'spoken';
    }
    case 'call.speak.ended':
      if (!busy && phase === 'transfer_announcement') {
        const pendingState: SuspendedCallState = {
          ...state,
          kind: SUSPENDED_CALL_KIND,
          name,
          phase: 'transfer_pending',
          transferredAt: Date.now(),
        };
        try {
          await actions.transfer(callControlId, pendingState);
          return 'transfer_requested';
        } catch {
          const fallbackState = { ...state, phase: 'fallback' };
          try {
            await actions.speak(
              callControlId,
              suspendedCallMessage(name),
              encodeCallState(fallbackState),
            );
            return 'spoken';
          } catch {
            await actions.hangup(callControlId);
            return 'hung_up';
          }
        }
      }
      await actions.hangup(callControlId);
      return 'hung_up';
    default:
      return 'ignored';
  }
}

function telnyxCommandId(key: string): string {
  const hex = createHash('sha256').update(key).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value = hex.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

async function postCallAction(
  callControlId: string,
  action: string,
  body: unknown,
  idempotencyKey: string,
): Promise<void> {
  const actionBody =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? { ...(body as Record<string, unknown>), command_id: telnyxCommandId(idempotencyKey) }
      : body;
  const res = await telnyxFetch(
    `/v2/calls/${encodeURIComponent(callControlId)}/actions/${action}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.TELNYX_API_KEY}`,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(actionBody),
    },
  );
  if (!res.ok) {
    throw new Error(`Telnyx ${action} failed with HTTP ${res.status}`);
  }
}

function speakIdempotencyKey(callControlId: string, clientState: string): string {
  const stateHash = createHash('sha256').update(clientState).digest('hex').slice(0, 20);
  return `billing-suspended:speak:${callControlId}:${stateHash}`;
}

export const telnyxSuspendedCallActions: SuspendedCallActions = {
  answer: (callControlId, clientState) =>
    postCallAction(
      callControlId,
      'answer',
      { client_state: clientState },
      `billing-suspended:answer:${callControlId}`,
    ),
  speak: (callControlId, text, clientState) =>
    postCallAction(
      callControlId,
      'speak',
      {
        payload: text,
        voice: 'female',
        language: 'fr-FR',
        client_state: clientState,
      },
      speakIdempotencyKey(callControlId, clientState),
    ),
  hangup: (callControlId) =>
    postCallAction(callControlId, 'hangup', {}, `billing-suspended:hangup:${callControlId}`),
  transfer: (callControlId, state) => {
    const destination = typeof state.destination === 'string' ? state.destination : null;
    if (!destination) throw new Error('Missing expired-call transfer destination');

    return postCallAction(
      callControlId,
      'transfer',
      {
        to: destination,
        client_state: encodeCallState(state),
        target_leg_client_state: encodeCallState({
          ...state,
          kind: SUSPENDED_TRANSFER_TARGET_KIND,
          originCallControlId: callControlId,
          phase: 'transfer_target',
        }),
      },
      `billing-suspended:transfer:${callControlId}`,
    );
  },
};
