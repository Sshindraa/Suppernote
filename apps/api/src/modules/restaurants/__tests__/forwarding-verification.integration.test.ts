import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

/**
 * Vérification du renvoi, chemin nominal :
 *   POST /restaurant/line/verify  → appel sortant vers le numéro public du restaurant
 *   webhook call.initiated        → le renvoi ramène l'appel dans notre pipeline
 *   détection                     → forwardingVerifiedAt écrit (statut `verifie`) + raccrochage
 *                                   immédiat, sans réponse, sans TTS et sans donnée client.
 *
 * Le garde de signature Telnyx est couvert ailleurs : on l'ignore ici pour envoyer les webhooks.
 */

vi.mock('../../voice/telnyx.guard', () => ({
  telnyxWebhookGuard: vi.fn(async (_req: FastifyRequest, _reply: FastifyReply) => undefined),
}));

vi.mock('../restaurant.service', () => ({
  RestaurantService: {
    loadContext: vi.fn(),
    recordMonthlyCall: vi.fn(),
  },
}));

vi.mock('../../customers/customer.service', () => ({
  CustomerService: {
    lookupOrCreate: vi.fn(),
    withVoiceProfile: vi.fn((_restaurantId: string, customer: unknown) =>
      Promise.resolve(customer),
    ),
    buildVipPromptExtra: vi.fn(() => ''),
    returningCustomerFirstName: vi.fn(() => ''),
    recordCallActivity: vi.fn(() => Promise.resolve()),
    incrementVisit: vi.fn(),
  },
}));

vi.mock('../../../shared/configcat', () => ({
  isVoicePipelineEnabled: vi.fn(),
  FLAGS: {
    VOICE_PIPELINE_ENABLED: 'voice_pipeline_enabled',
    SPECULATIVE_LLM: 'speculative_llm',
    RESTAURANT_PLAN: 'restaurant_plan',
  },
}));

vi.mock('../../billing/billing.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../billing/billing.service')>();
  return { ...actual, isBillingSuspended: vi.fn(async () => false) };
});

vi.mock('../../voice/call-capacity', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../voice/call-capacity')>();
  return { ...actual, isAtCallCapacity: vi.fn(async () => false), recordVoicePeak: vi.fn() };
});

vi.mock('../../../shared/telnyx/http-agent', () => ({
  telnyxFetch: vi.fn(
    async () =>
      new Response('{"data":{}}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  ),
  warmupTelnyxConnection: vi.fn(async () => undefined),
}));

vi.mock('../../../shared/telnyx/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/telnyx/client')>();
  return { ...actual, placeOutboundCall: vi.fn() };
});

vi.mock('../../../shared/logger/pino', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/logger/pino')>();
  const mockLogger = {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    silent: vi.fn(),
    child: vi.fn((): unknown => mockLogger),
  };
  return { ...actual, logger: mockLogger };
});

// ── Imports under test (après les vi.mock) ─────────────────────────────────

import { closeApp, getApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { RestaurantService } from '../restaurant.service';
import { CustomerService } from '../../customers/customer.service';
import { isVoicePipelineEnabled } from '../../../shared/configcat';
import { placeOutboundCall } from '../../../shared/telnyx/client';
import { telnyxFetch } from '../../../shared/telnyx/http-agent';
import { logger as testLogger } from '../../../shared/logger/pino';
import { hashPhoneNumber } from '../forwarding-verification.service';

const AUTH = { authorization: 'Bearer test' };
const RESTAURANT_ID = 'test-rest-1';
const SUPPERNOTE_PHONE = '+33939000001';
const PUBLIC_PHONE = '+33199000002';
const VERIFICATION_LINE = '+33939000099';

const mockLoadContext = vi.mocked(RestaurantService.loadContext);
const mockRecordMonthlyCall = vi.mocked(RestaurantService.recordMonthlyCall);
const mockLookupOrCreate = vi.mocked(CustomerService.lookupOrCreate);
const mockVoiceEnabled = vi.mocked(isVoicePipelineEnabled);
const mockPlaceOutboundCall = vi.mocked(placeOutboundCall);
const mockTelnyxFetch = vi.mocked(telnyxFetch);

/**
 * Journal des commandes Telnyx émises par le webhook. C'est le « compteur » observable des tests :
 * `reject` sur la jambe entrante, `hangup` sur la jambe sortante, jamais `answer` ni `speak`.
 */
function telnyxCommands(): Array<{ path: string; body: unknown }> {
  return mockTelnyxFetch.mock.calls.map(([path, init]) => ({
    path: String(path),
    body: (init as { body?: unknown } | undefined)?.body,
  }));
}

function countTelnyxAction(action: string): number {
  return telnyxCommands().filter((command) => command.path.endsWith(`/actions/${action}`)).length;
}

function restaurantCtx() {
  return {
    id: RESTAURANT_ID,
    name: 'Le Bistrot',
    timezone: 'Europe/Paris',
    openingHours: {},
    personality: null,
    onlineReservationsActive: false,
  } as never;
}

function mockRestaurant(overrides: Record<string, unknown> = {}) {
  vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
    id: RESTAURANT_ID,
    phoneNumber: SUPPERNOTE_PHONE,
    phoneE164: PUBLIC_PHONE,
    lineType: null,
    forwardingConfiguredAt: null,
    forwardingVerifiedAt: null,
    ...overrides,
  } as never);
}

function initiatedPayload(from: string, to = SUPPERNOTE_PHONE, callControlId = 'in-cc-1') {
  return {
    data: {
      event_type: 'call.initiated',
      payload: {
        call_control_id: callControlId,
        call_leg_id: 'in-leg-1',
        from,
        to,
        direction: 'incoming',
      },
    },
  };
}

function outboundAnsweredPayload() {
  const clientState = Buffer.from(
    JSON.stringify({
      kind: 'forwarding_verification',
      restaurantId: RESTAURANT_ID,
      attemptId: 'att-1',
    }),
  ).toString('base64');
  return {
    data: {
      event_type: 'call.answered',
      payload: {
        call_control_id: 'out-cc-1',
        call_leg_id: 'out-leg-1',
        from: VERIFICATION_LINE,
        to: PUBLIC_PHONE,
        direction: 'outgoing',
        client_state: clientState,
      },
    },
  };
}

/** Webhook `call.hangup` de la jambe sortante, avec la durée brute fournie par Telnyx. */
function outboundHangupPayload(attemptId: string, payload: Record<string, unknown> = {}) {
  const clientState = Buffer.from(
    JSON.stringify({
      kind: 'forwarding_verification',
      restaurantId: RESTAURANT_ID,
      attemptId,
    }),
  ).toString('base64');
  return {
    data: {
      event_type: 'call.hangup',
      payload: {
        call_control_id: 'out-cc-1',
        call_leg_id: 'out-leg-1',
        from: VERIFICATION_LINE,
        to: PUBLIC_PHONE,
        direction: 'outgoing',
        hangup_cause: 'normal_clearing',
        client_state: clientState,
        ...payload,
      },
    },
  };
}

type UsageLedgerRow = Record<string, unknown> & { id: string; sourceEventKey: string };

/**
 * Journal d'usage en mémoire : `findUnique` puis `create` reproduisent la clé unique réelle, ce
 * qui rend l'idempotence observable sans Postgres.
 */
function mockUsageLedger(): UsageLedgerRow[] {
  const rows: UsageLedgerRow[] = [];
  vi.mocked(db.usageEvent.findUnique).mockImplementation(
    (async (args: { where: { sourceEventKey: string } }) =>
      rows.find((row) => row.sourceEventKey === args.where.sourceEventKey) ?? null) as never,
  );
  vi.mocked(db.usageEvent.create).mockImplementation((async (args: {
    data: Record<string, unknown>;
  }) => {
    const row = {
      ...args.data,
      id: `usage-${rows.length + 1}`,
    } as unknown as UsageLedgerRow;
    rows.push(row);
    return row;
  }) as never);
  return rows;
}

function loggedText(): string {
  const sink = testLogger as unknown as Record<
    'info' | 'warn' | 'error',
    { mock: { calls: unknown[][] } }
  >;
  return JSON.stringify([
    ...sink.info.mock.calls,
    ...sink.warn.mock.calls,
    ...sink.error.mock.calls,
  ]);
}

describe('vérification du renvoi — appel sortant, retour et raccrochage', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.PUBLIC_API_URL = 'https://api.test';
    process.env.TELNYX_VERIFICATION_FROM_NUMBER = VERIFICATION_LINE;
    mockLoadContext.mockResolvedValue(restaurantCtx());
    mockRecordMonthlyCall.mockResolvedValue(undefined as never);
    mockLookupOrCreate.mockResolvedValue(null as never);
    mockVoiceEnabled.mockResolvedValue(false);
    mockPlaceOutboundCall.mockResolvedValue({ callControlId: 'out-cc-1' });
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([] as never);
    vi.mocked(db.restaurant.findFirst).mockResolvedValue(null as never);
    vi.mocked(db.forwardingVerificationAttempt.create).mockResolvedValue({} as never);
    vi.mocked(db.forwardingVerificationAttempt.update).mockResolvedValue({} as never);
    vi.mocked(db.forwardingVerificationAttempt.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.restaurant.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.usageEvent.findUnique).mockReset();
    vi.mocked(db.usageEvent.create).mockReset();
    vi.mocked(db.usageTariff.findFirst).mockResolvedValue(null as never);
    app = await getApp();
  });

  afterAll(async () => {
    await closeApp();
  });

  it('compose vers le numéro public depuis la ligne de vérification, tentative persistée d’abord', async () => {
    mockRestaurant();

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      status: 'call_placed',
      attemptsUsed24h: 1,
      attemptsRemaining: 2,
    });
    expect(typeof body.attemptId).toBe('string');
    expect(body.expiresAt).toEqual(expect.any(String));

    expect(mockPlaceOutboundCall).toHaveBeenCalledWith(
      PUBLIC_PHONE,
      expect.objectContaining({
        from: VERIFICATION_LINE,
        webhookUrl: 'https://api.test/voice/telnyx',
        clientState: expect.objectContaining({
          kind: 'forwarding_verification',
          restaurantId: RESTAURANT_ID,
          attemptId: body.attemptId,
        }),
      }),
    );

    // La tentative existe avant l'appel : le retour ne peut pas arriver « dans le vide ».
    expect(
      vi.mocked(db.forwardingVerificationAttempt.create).mock.invocationCallOrder[0],
    ).toBeLessThan(mockPlaceOutboundCall.mock.invocationCallOrder[0]);
    expect(db.forwardingVerificationAttempt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: body.attemptId,
        restaurantId: RESTAURANT_ID,
        // L'appelant attendu est notre propre ligne, conservée sous forme d'empreinte seulement.
        expectedCallerHash: hashPhoneNumber(VERIFICATION_LINE),
        expiresAt: expect.any(Date),
      }),
    });
    // La tentative persistée ne contient plus aucun numéro en clair.
    const persisted = JSON.stringify(
      vi.mocked(db.forwardingVerificationAttempt.create).mock.calls[0][0],
    );
    expect(persisted).not.toContain(PUBLIC_PHONE);
    expect(persisted).not.toContain(VERIFICATION_LINE);
    expect(db.forwardingVerificationAttempt.update).toHaveBeenCalledWith({
      where: { id: body.attemptId },
      data: { outboundCallControlId: 'out-cc-1' },
    });
  });

  it('détecte le retour, écrit la preuve, passe en verifie et raccroche sans répondre', async () => {
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'att-1',
        expectedCallerHash: hashPhoneNumber(VERIFICATION_LINE),
        outboundCallControlId: 'out-cc-1',
      },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: initiatedPayload(VERIFICATION_LINE),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: 'forwarding_verified' });

    // Preuve écrite une seule fois, rattachée à la jambe entrante.
    expect(db.forwardingVerificationAttempt.updateMany).toHaveBeenCalledWith({
      where: { id: 'att-1', status: 'pending' },
      data: {
        status: 'verified',
        verifiedAt: expect.any(Date),
        inboundCallLegId: 'in-leg-1',
      },
    });
    expect(db.restaurant.updateMany).toHaveBeenCalledWith({
      where: { id: RESTAURANT_ID, forwardingVerifiedAt: null },
      data: { forwardingVerifiedAt: expect.any(Date) },
    });

    // La jambe entrante est REJETÉE (pas raccrochée) : l'appelant n'entre jamais dans le pipeline.
    expect(countTelnyxAction('reject')).toBe(1);
    expect(telnyxCommands().find((command) => command.path.includes('/actions/reject'))).toEqual({
      path: '/v2/calls/in-cc-1/actions/reject',
      body: JSON.stringify({ cause: 'CALL_REJECTED' }),
    });
    // La jambe sortante est raccrochée : `reject` n'est valide que sur un appel entrant.
    expect(countTelnyxAction('hangup')).toBe(1);
    expect(telnyxCommands().find((command) => command.path.includes('/actions/hangup'))?.path).toBe(
      '/v2/calls/out-cc-1/actions/hangup',
    );
    expect(countTelnyxAction('answer')).toBe(0);
    expect(countTelnyxAction('speak')).toBe(0);

    // Aucune session vocale, aucune donnée client, aucun appel enregistré.
    expect(db.call.create).not.toHaveBeenCalled();
    expect(mockLookupOrCreate).not.toHaveBeenCalled();
    expect(mockRecordMonthlyCall).not.toHaveBeenCalled();

    // Le statut exposé au dashboard dérive de la date écrite : `verifie`.
    const verifiedAt = new Date('2026-12-07T15:00:00.000Z');
    mockRestaurant({ forwardingVerifiedAt: verifiedAt });
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([] as never);
    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });
    expect(line.statusCode).toBe(200);
    expect(line.json()).toMatchObject({
      forwardingStatus: 'verifie',
      forwardingVerifiedAt: verifiedAt.toISOString(),
    });
  });

  it('sans retour, n’écrit aucune preuve et laisse le statut inchangé', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: initiatedPayload('+33612000042'),
    });

    expect(res.statusCode).toBe(200);
    expect(db.forwardingVerificationAttempt.updateMany).not.toHaveBeenCalled();
    expect(db.restaurant.updateMany).not.toHaveBeenCalled();
    expect(mockTelnyxFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/actions/hangup'),
      expect.anything(),
    );
  });

  it('n’appelle jamais quand le numéro public est vide', async () => {
    mockRestaurant({ phoneE164: null });

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'PUBLIC_PHONE_REQUIRED' });
    expect(mockPlaceOutboundCall).not.toHaveBeenCalled();
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
  });

  it('refuse un numéro public égal à la ligne Suppernote du restaurant, sans composer', async () => {
    mockRestaurant({ phoneE164: SUPPERNOTE_PHONE });
    vi.mocked(db.restaurant.findFirst).mockResolvedValue({ id: 'test-rest-2' } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'PUBLIC_PHONE_IS_SUPPERNOTE_LINE',
      status: 'public_phone_is_suppernote_line',
    });
    expect(mockPlaceOutboundCall).not.toHaveBeenCalled();
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
    // Le premier garde-fou gagne : la recherche « autre site » n'est même pas tentée.
    expect(db.restaurant.findFirst).not.toHaveBeenCalled();
  });

  it('refuse un numéro public qui est la ligne Suppernote d’un autre site, sans composer', async () => {
    mockRestaurant();
    vi.mocked(db.restaurant.findFirst).mockResolvedValue({ id: 'test-rest-2' } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'PUBLIC_PHONE_BELONGS_TO_ANOTHER_SITE',
      status: 'public_phone_belongs_to_another_site',
    });
    expect(db.restaurant.findFirst).toHaveBeenCalledWith({
      where: { id: { not: RESTAURANT_ID }, phoneNumber: PUBLIC_PHONE },
      select: { id: true },
    });
    expect(mockPlaceOutboundCall).not.toHaveBeenCalled();
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
  });

  it('refuse de recomposer quand le renvoi est déjà vérifié, sans composer', async () => {
    mockRestaurant({ forwardingVerifiedAt: new Date('2026-12-07T11:00:00.000Z') });
    // Même avec trois tentatives sur 24 h, `already_verified` est évalué avant le plafond.
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      { id: 'att-1', status: 'no_return', createdAt: new Date(), expiresAt: new Date() },
      { id: 'att-2', status: 'no_return', createdAt: new Date(), expiresAt: new Date() },
      { id: 'att-3', status: 'no_return', createdAt: new Date(), expiresAt: new Date() },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'ALREADY_VERIFIED', status: 'already_verified' });
    expect(mockPlaceOutboundCall).not.toHaveBeenCalled();
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
    expect(db.forwardingVerificationAttempt.findMany).not.toHaveBeenCalled();
  });

  it('n’appelle jamais au-delà de trois tentatives sur 24 h', async () => {
    mockRestaurant();
    const oldest = new Date(Date.now() - 60 * 60 * 1000);
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      { id: 'att-1', status: 'no_return', createdAt: oldest, expiresAt: oldest },
      { id: 'att-2', status: 'no_return', createdAt: oldest, expiresAt: oldest },
      { id: 'att-3', status: 'no_return', createdAt: oldest, expiresAt: oldest },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({
      code: 'FORWARDING_VERIFICATION_LIMIT_REACHED',
      attemptsUsed24h: 3,
      attemptsRemaining: 0,
      retryAt: new Date(oldest.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(mockPlaceOutboundCall).not.toHaveBeenCalled();
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
  });

  it('ne recompose pas quand une tentative est encore en cours', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'att-1',
        status: 'pending',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'already_pending', attemptId: 'att-1' });
    expect(mockPlaceOutboundCall).not.toHaveBeenCalled();
  });

  it('raccroche la jambe sortante dès qu’elle est décrochée, sans entrer dans le pipeline', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundAnsweredPayload(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: 'hung_up' });
    expect(mockTelnyxFetch).toHaveBeenCalledWith(
      '/v2/calls/out-cc-1/actions/hangup',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mockTelnyxFetch).not.toHaveBeenCalledWith(
      '/v2/calls/out-cc-1/actions/answer',
      expect.anything(),
    );
    expect(mockLoadContext).not.toHaveBeenCalled();
  });

  it('ne journalise aucun numéro en clair', async () => {
    mockRestaurant();
    mockPlaceOutboundCall.mockRejectedValueOnce(new Error('provider down'));

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(502);
    const logs = loggedText();
    expect(logs).not.toContain(PUBLIC_PHONE);
    expect(logs).not.toContain(VERIFICATION_LINE);
    expect(logs).not.toContain(PUBLIC_PHONE.replace(/\D/g, ''));
    expect(logs).not.toContain(VERIFICATION_LINE.replace(/\D/g, ''));
  });

  it('trace la durée facturée du webhook, tarife par le ledger et reste idempotent au rejeu', async () => {
    mockRestaurant();
    const usageRows = mockUsageLedger();

    const placed = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });
    expect(placed.statusCode).toBe(200);
    const attemptId = placed.json().attemptId as string;

    // La jambe sortante est retrouvée par son `call_control_id` ; la fenêtre de retour est ouverte.
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: attemptId,
        restaurantId: RESTAURANT_ID,
        origin: 'suppernote',
        status: 'pending',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ] as never);

    const start = new Date('2026-12-07T15:00:00.000Z');
    const end = new Date(start.getTime() + 90_000);
    const hangup = outboundHangupPayload(attemptId, {
      start_time: start.toISOString(),
      end_time: end.toISOString(),
    });

    const res = await app.inject({ method: 'POST', url: '/voice/telnyx', payload: hangup });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: 'ignored' });

    // Une seule ligne d'usage, aux dimensions exactes du pipeline voix et sans tarif en dur.
    expect(usageRows).toHaveLength(1);
    const [usage] = usageRows;
    expect(usage).toMatchObject({
      restaurantId: RESTAURANT_ID,
      category: 'TELEPHONY_SECONDS',
      provider: 'telnyx',
      unit: 'seconds',
      sourceType: 'forwarding_verification',
      sourceId: attemptId,
      sourceEventKey: `forwarding-verification:${attemptId}`,
      metadata: {
        origin: 'suppernote',
        verification: true,
        // Aucune ligne `usage_tariffs` en base : l'état honnête est UNPRICED, montant 0.
        costStatus: 'UNPRICED',
        quantitySource: 'telnyx_webhook',
      },
    });
    expect(String(usage.quantity)).toBe('90');
    expect(String(usage.estimatedCost)).toBe('0');

    // La tentative porte la durée facturée, jamais un coût inventé.
    const attemptUpdate = vi
      .mocked(db.forwardingVerificationAttempt.updateMany)
      .mock.calls.at(-1)?.[0] as {
      where: { id: string; status: string };
      data: { durationSeconds?: number; estimatedCostEur?: number | null };
    };
    expect(attemptUpdate.where).toEqual({ id: attemptId, status: 'pending' });
    expect(attemptUpdate.data).toMatchObject({ durationSeconds: 90, estimatedCostEur: null });

    // Rejeu à l'identique : la même ligne, aucune exception, aucune seconde écriture.
    const replay = await app.inject({ method: 'POST', url: '/voice/telnyx', payload: hangup });
    expect(replay.statusCode).toBe(200);
    expect(usageRows).toHaveLength(1);
    expect(db.usageEvent.create).toHaveBeenCalledTimes(1);

    // Rejeu avec une durée différente : conflit absorbé, le ledger garde la première écriture.
    const conflict = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundHangupPayload(attemptId, {
        start_time: start.toISOString(),
        end_time: new Date(end.getTime() + 5_000).toISOString(),
      }),
    });
    expect(conflict.statusCode).toBe(200);
    expect(usageRows).toHaveLength(1);
  });

  it('copie le montant du ledger sur la tentative quand un tarif fournisseur la couvre', async () => {
    mockRestaurant();
    const usageRows = mockUsageLedger();
    vi.mocked(db.usageTariff.findFirst).mockResolvedValue({
      id: 'tariff-telnyx-fr',
      category: 'TELEPHONY_SECONDS',
      provider: 'telnyx',
      unit: 'seconds',
      currency: 'EUR',
      pricePerUnit: '0.0002',
      version: 1,
      source: 'telnyx-invoice',
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      effectiveTo: null,
    } as never);

    const placed = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });
    const attemptId = placed.json().attemptId as string;
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: attemptId,
        restaurantId: RESTAURANT_ID,
        origin: 'suppernote',
        status: 'pending',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ] as never);

    const start = new Date('2026-12-07T15:00:00.000Z');
    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundHangupPayload(attemptId, {
        start_time: start.toISOString(),
        end_time: new Date(start.getTime() + 90_000).toISOString(),
      }),
    });
    expect(res.statusCode).toBe(200);

    expect(usageRows).toHaveLength(1);
    const [usage] = usageRows;
    expect(String(usage.quantity)).toBe('90');
    expect(String(usage.estimatedCost)).toBe('0.018');
    expect(usage.metadata).toMatchObject({
      costStatus: 'PRICED',
      quantitySource: 'telnyx_webhook',
      tariffId: 'tariff-telnyx-fr',
    });

    const attemptUpdate = vi
      .mocked(db.forwardingVerificationAttempt.updateMany)
      .mock.calls.at(-1)?.[0] as {
      data: { durationSeconds?: number; estimatedCostEur?: number | null };
    };
    expect(attemptUpdate.data.durationSeconds).toBe(90);
    expect(attemptUpdate.data.estimatedCostEur).toBe(0.018);
  });

  it('sans durée dans le webhook, retombe sur le temps écoulé observé', async () => {
    mockRestaurant();
    const usageRows = mockUsageLedger();

    const placed = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });
    const attemptId = placed.json().attemptId as string;
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: attemptId,
        restaurantId: RESTAURANT_ID,
        origin: 'suppernote',
        status: 'pending',
        createdAt: new Date(Date.now() - 12_000),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundHangupPayload(attemptId),
    });
    expect(res.statusCode).toBe(200);

    expect(usageRows).toHaveLength(1);
    const [usage] = usageRows;
    expect(usage.metadata).toMatchObject({
      costStatus: 'UNPRICED',
      // Aucune constante de repli : la seule durée disponible est le temps écoulé observé.
      quantitySource: 'observed',
    });
    const quantity = Number(String(usage.quantity));
    expect(quantity).toBeGreaterThanOrEqual(12);
    expect(quantity).toBeLessThanOrEqual(13);
  });

  it('décroché puis expiré : renvoi absent/conditionnel, jamais « appelé ailleurs »', async () => {
    mockRestaurant();

    // `call.answered` sur la jambe sortante reste écrit pour l'audit…
    const answered = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundAnsweredPayload(),
    });
    expect(answered.json()).toEqual({ result: 'hung_up' });
    expect(db.forwardingVerificationAttempt.updateMany).toHaveBeenCalledWith({
      where: { outboundCallControlId: 'out-cc-1', status: 'pending' },
      data: { outboundAnsweredAt: expect.any(Date) },
    });

    // … mais une fois la fenêtre écoulée, le diagnostic est un renvoi absent, pas un autre numéro.
    const expiredAt = new Date(Date.now() - 60_000);
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'att-1',
        origin: 'suppernote',
        status: 'no_return',
        createdAt: new Date(expiredAt.getTime() - 120_000),
        expiresAt: expiredAt,
        outboundAnsweredAt: new Date(expiredAt.getTime() - 30_000),
        carrierRejected: false,
        outboundHangupCause: 'normal_clearing',
      },
    ] as never);

    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });
    expect(line.statusCode).toBe(200);
    const diagnostic = line.json().verification.diagnostic;
    expect(diagnostic).toMatchObject({ cause: 'call_not_forwarded', managerCallSuggested: false });
    expect(diagnostic.message).toContain('jamais revenu');
    expect(diagnostic.message).not.toContain('autre numéro');
  });

  it('USER_BUSY → line_unreachable, UNALLOCATED_NUMBER → invalid_number (messages distincts)', async () => {
    mockRestaurant();
    const windowClosed = new Date(Date.now() - 1_000);

    async function hangUp(cause: string) {
      vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
        {
          id: `att-${cause}`,
          restaurantId: RESTAURANT_ID,
          origin: 'suppernote',
          status: 'pending',
          createdAt: new Date(Date.now() - 12_000),
          expiresAt: windowClosed,
        },
      ] as never);
      const res = await app.inject({
        method: 'POST',
        url: '/voice/telnyx',
        payload: outboundHangupPayload(`att-${cause}`, { hangup_cause: cause }),
      });
      expect(res.json()).toEqual({ result: 'no_return' });
      const update = vi
        .mocked(db.forwardingVerificationAttempt.updateMany)
        .mock.calls.at(-1)?.[0] as {
        data: { carrierRejected: boolean };
      };
      return update.data.carrierRejected;
    }

    async function diagnosticForRow(row: Record<string, unknown>) {
      vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([row] as never);
      const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });
      return line.json().verification.diagnostic as {
        cause: string;
        message: string;
        action: string;
      };
    }

    // Une ligne occupée reste un échec de ligne.
    expect(await hangUp('user_busy')).toBe(true);
    const busy = await diagnosticForRow({
      id: 'att-user_busy',
      origin: 'suppernote',
      status: 'no_return',
      createdAt: new Date(Date.now() - 120_000),
      expiresAt: windowClosed,
      outboundAnsweredAt: null,
      carrierRejected: true,
      outboundHangupCause: 'user_busy',
    });
    expect(busy.cause).toBe('line_unreachable');

    // Un numéro non attribué n'est pas un échec de ligne : c'est une erreur de numéro.
    expect(await hangUp('unallocated_number')).toBe(false);
    const invalid = await diagnosticForRow({
      id: 'att-unallocated_number',
      origin: 'suppernote',
      status: 'no_return',
      createdAt: new Date(Date.now() - 120_000),
      expiresAt: windowClosed,
      outboundAnsweredAt: null,
      carrierRejected: false,
      outboundHangupCause: 'unallocated_number',
    });
    expect(invalid.cause).toBe('invalid_number');
    expect(invalid.message).not.toBe(busy.message);
    expect(invalid.action).not.toBe(busy.action);
    expect(invalid.message).toContain('pas attribué');
  });

  it('retour égaré conclu : diagnostic wrong_destination pour le restaurant qui a tenté', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'att-misrouted',
        origin: 'suppernote',
        status: 'wrong_destination',
        createdAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 60_000),
        outboundAnsweredAt: null,
        carrierRejected: false,
        outboundHangupCause: 'normal_clearing',
      },
    ] as never);

    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });
    expect(line.statusCode).toBe(200);
    expect(line.json().verification.diagnostic).toMatchObject({
      cause: 'wrong_destination',
      managerCallSuggested: false,
    });
    expect(line.json().verification.diagnostic.message).toContain('autre établissement');
  });

  it('redacte le numéro présent dans le message d’erreur fournisseur avant journalisation', async () => {
    mockRestaurant();
    mockPlaceOutboundCall.mockRejectedValueOnce(
      new Error(`Telnyx refused the call to ${PUBLIC_PHONE}: invalid destination`),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(502);
    const logs = loggedText();
    expect(logs).toContain('[PHONE]');
    expect(logs).not.toContain(PUBLIC_PHONE);
    expect(logs).not.toContain(PUBLIC_PHONE.replace(/\D/g, ''));
  });

  it('expose verification.status de la dernière tentative suppernote, pas du secours gérant', async () => {
    // Scénario nominal terminé : le renvoi est prouvé, une demande de secours gérant plus récente
    // ne doit pas masquer le statut de la tentative Suppernote.
    const verifiedAt = new Date('2026-12-07T11:00:00.000Z');
    mockRestaurant({
      forwardingConfiguredAt: new Date('2026-12-07T10:00:00.000Z'),
      forwardingVerifiedAt: verifiedAt,
    });
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'mgr-1',
        origin: 'manager',
        status: 'pending',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 4 * 60 * 1000),
      },
      {
        id: 'att-1',
        origin: 'suppernote',
        status: 'verified',
        createdAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ] as never);

    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });

    expect(line.statusCode).toBe(200);
    expect(line.json()).toMatchObject({
      forwardingStatus: 'verifie',
      forwardingVerifiedAt: verifiedAt.toISOString(),
      verification: { status: 'verified' },
    });
  });

  it.each([
    ['failed', { status: 'failed', expiresAt: new Date(Date.now() + 60_000) }],
    [
      'wrong_destination',
      { status: 'wrong_destination', expiresAt: new Date(Date.now() + 60_000) },
    ],
    ['pending', { status: 'pending', expiresAt: new Date(Date.now() + 60_000) }],
    ['no_return', { status: 'pending', expiresAt: new Date(Date.now() - 1_000) }],
  ])('expose verification.status = %s', async (expected, row) => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'att-1',
        origin: 'suppernote',
        createdAt: new Date(Date.now() - 5_000),
        ...row,
      },
    ] as never);

    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });

    expect(line.statusCode).toBe(200);
    expect(line.json().verification.status).toBe(expected);
  });

  it('expose verification.status = null quand aucune tentative suppernote n’existe', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'mgr-1',
        origin: 'manager',
        status: 'pending',
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 4 * 60 * 1000),
      },
    ] as never);

    const line = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });

    expect(line.statusCode).toBe(200);
    expect(line.json().verification.status).toBeNull();
  });
});
