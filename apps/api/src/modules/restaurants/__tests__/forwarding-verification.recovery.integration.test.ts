import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

/**
 * Secours « le gérant appelle », diagnostics et audit de coût.
 *
 * Trois cas du secours : appel entrant qui correspond (vérifié), appel entrant d'un autre numéro
 * (non vérifié), appel entrant hors fenêtre de 5 minutes (non vérifié). Plus : la ligne d'usage
 * écrite pour chaque tentative, et l'absence de numéro en clair dans les logs et les métadonnées.
 *
 * Le chemin nominal (appel sortant, détection du retour, raccrochage) est couvert par
 * `forwarding-verification.integration.test.ts` ; ici on ne le réimplémente pas.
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
import { hashPhoneNumber, MANAGER_CALL_WINDOW_MS } from '../forwarding-verification.service';

const AUTH = { authorization: 'Bearer test' };
const RESTAURANT_ID = 'test-rest-1';
const SUPPERNOTE_PHONE = '+339****0001';
const PUBLIC_PHONE = '+331****0002';
const MANAGER_PHONE = '+336****0042';
const OTHER_PHONE = '+337****0077';
const VERIFICATION_LINE = '+339****0099';

const mockLoadContext = vi.mocked(RestaurantService.loadContext);
const mockRecordMonthlyCall = vi.mocked(RestaurantService.recordMonthlyCall);
const mockLookupOrCreate = vi.mocked(CustomerService.lookupOrCreate);
const mockVoiceEnabled = vi.mocked(isVoicePipelineEnabled);
const mockPlaceOutboundCall = vi.mocked(placeOutboundCall);
const mockTelnyxFetch = vi.mocked(telnyxFetch);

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
    managerPhone: MANAGER_PHONE,
    lineType: null,
    forwardingConfiguredAt: null,
    forwardingVerifiedAt: null,
    ...overrides,
  } as never);
}

/** Deux échecs de ligne consécutifs : la condition qui ouvre le secours gérant. */
function twoLineFailures(now = new Date()) {
  return [
    {
      id: 'fwd-failed-2',
      origin: 'suppernote',
      status: 'no_return',
      carrierRejected: true,
      outboundAnsweredAt: null,
      createdAt: new Date(now.getTime() - 10 * 60 * 1000),
      expiresAt: new Date(now.getTime() - 9 * 60 * 1000),
    },
    {
      id: 'fwd-failed-1',
      origin: 'suppernote',
      status: 'no_return',
      carrierRejected: true,
      outboundAnsweredAt: null,
      createdAt: new Date(now.getTime() - 5 * 60 * 1000),
      expiresAt: new Date(now.getTime() - 4 * 60 * 1000),
    },
  ];
}

function managerAttempt(overrides: Record<string, unknown> = {}) {
  return {
    id: 'mgr-1',
    origin: 'manager',
    fromNumber: SUPPERNOTE_PHONE,
    expectedCallerHash: hashPhoneNumber(MANAGER_PHONE),
    outboundCallControlId: null,
    expiresAt: new Date(Date.now() + 4 * 60 * 1000),
    ...overrides,
  };
}

function inboundInitiated(from: string, callControlId = 'in-cc-1') {
  return {
    data: {
      event_type: 'call.initiated',
      payload: {
        call_control_id: callControlId,
        call_leg_id: 'in-leg-1',
        from,
        to: SUPPERNOTE_PHONE,
        direction: 'incoming',
      },
    },
  };
}

function forwardingClientState(attemptId = 'fwd-1') {
  return Buffer.from(
    JSON.stringify({
      kind: 'forwarding_verification',
      restaurantId: RESTAURANT_ID,
      attemptId,
    }),
  ).toString('base64');
}

function outboundHangup(hangupCause: string) {
  return {
    data: {
      event_type: 'call.hangup',
      payload: {
        call_control_id: 'out-cc-1',
        call_leg_id: 'out-leg-1',
        from: VERIFICATION_LINE,
        to: PUBLIC_PHONE,
        direction: 'outgoing',
        hangup_cause: hangupCause,
        client_state: forwardingClientState(),
      },
    },
  };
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

describe('renvoi — secours gérant, diagnostics et coût', () => {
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
    vi.mocked(db.forwardingVerificationAttempt.create).mockResolvedValue({} as never);
    vi.mocked(db.forwardingVerificationAttempt.update).mockResolvedValue({} as never);
    vi.mocked(db.forwardingVerificationAttempt.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.restaurant.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.usageEvent.findUnique).mockResolvedValue(null as never);
    vi.mocked(db.usageEvent.create).mockResolvedValue({ id: 'usage-1' } as never);
    app = await getApp();
  });

  afterAll(async () => {
    await closeApp();
  });

  it('refuse le secours tant que la ligne n’a pas échoué deux fois', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        ...twoLineFailures()[0],
        id: 'fwd-1',
        createdAt: new Date(Date.now() - 60_000),
      },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify/manager-call',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'MANAGER_CALL_NOT_AVAILABLE' });
    expect(db.forwardingVerificationAttempt.create).not.toHaveBeenCalled();
  });

  it('ouvre le secours après deux échecs, garde le mobile en empreinte et trace un usage à zéro', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue(
      twoLineFailures() as never,
    );

    const before = Date.now();
    const res = await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify/manager-call',
      headers: AUTH,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      status: 'manager_call_requested',
      publicPhone: PUBLIC_PHONE,
      suppernotePhone: SUPPERNOTE_PHONE,
    });
    expect(body.instructions).toContain(PUBLIC_PHONE);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThanOrEqual(
      before + MANAGER_CALL_WINDOW_MS,
    );

    // Le mobile du gérant n'est conservé que sous forme d'empreinte.
    expect(db.forwardingVerificationAttempt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: body.attemptId,
        restaurantId: RESTAURANT_ID,
        origin: 'manager',
        fromNumber: SUPPERNOTE_PHONE,
        dialedNumber: PUBLIC_PHONE,
        expectedCallerHash: hashPhoneNumber(MANAGER_PHONE),
        expiresAt: expect.any(Date),
      }),
    });
    const persisted = JSON.stringify(
      vi.mocked(db.forwardingVerificationAttempt.create).mock.calls[0][0],
    );
    expect(persisted).not.toContain(MANAGER_PHONE);
    expect(persisted).not.toContain(MANAGER_PHONE.replace(/\D/g, ''));

    // Le secours est gratuit : la tentative existe quand même dans le journal d'usage, à zéro et
    // sans tarif inventé (aucun tarif fournisseur en base → UNPRICED).
    expect(db.usageEvent.create).toHaveBeenCalledTimes(1);
    const usage = vi.mocked(db.usageEvent.create).mock.calls[0][0] as unknown as {
      data: Record<string, { toString(): string } | string | number | unknown>;
    };
    expect(usage.data).toMatchObject({
      restaurantId: RESTAURANT_ID,
      category: 'TELEPHONY_SECONDS',
      provider: 'telnyx',
      unit: 'seconds',
      sourceType: 'forwarding_verification',
      sourceId: body.attemptId,
      sourceEventKey: `forwarding-verification:${body.attemptId}`,
      metadata: {
        origin: 'manager',
        verification: true,
        costStatus: 'UNPRICED',
        quantitySource: 'observed',
      },
    });
    expect(String(usage.data.quantity)).toBe('0');
    expect(String(usage.data.estimatedCost)).toBe('0');
  });

  it('secours gérant — l’appel entrant du mobile attendu vérifie le renvoi', async () => {
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      managerAttempt(),
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: inboundInitiated(MANAGER_PHONE),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: 'forwarding_verified' });
    expect(db.forwardingVerificationAttempt.updateMany).toHaveBeenCalledWith({
      where: { id: 'mgr-1', status: 'pending' },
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
    // L'appel entrant est rejeté sans réponse ni synthèse (reject, pas hangup).
    expect(mockTelnyxFetch).toHaveBeenCalledWith(
      '/v2/calls/in-cc-1/actions/reject',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ cause: 'CALL_REJECTED' }),
      }),
    );
  });

  it('secours gérant — un appel entrant d’un autre numéro ne vérifie rien', async () => {
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      managerAttempt(),
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: inboundInitiated(OTHER_PHONE),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).not.toEqual({ result: 'forwarding_verified' });
    expect(db.forwardingVerificationAttempt.updateMany).not.toHaveBeenCalled();
    expect(db.restaurant.updateMany).not.toHaveBeenCalled();
  });

  it('secours gérant — un appel entrant hors des 5 minutes ne vérifie rien', async () => {
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      managerAttempt({ expiresAt: new Date(Date.now() - 1_000) }),
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: inboundInitiated(MANAGER_PHONE),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).not.toEqual({ result: 'forwarding_verified' });
    expect(db.forwardingVerificationAttempt.updateMany).not.toHaveBeenCalled();
    expect(db.restaurant.updateMany).not.toHaveBeenCalled();
  });

  it('chaque tentative sortante laisse une ligne d’usage avec durée et coût estimé', async () => {
    const createdAt = new Date(Date.now() - 12_000);
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'fwd-1',
        restaurantId: RESTAURANT_ID,
        origin: 'suppernote',
        status: 'pending',
        createdAt,
        expiresAt: new Date(Date.now() - 1_000),
      },
    ] as never);

    const res = await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundHangup('timeout'),
    });

    expect(res.statusCode).toBe(200);
    // Fenêtre écoulée : la tentative est conclue « pas de retour ».
    expect(res.json()).toEqual({ result: 'no_return' });

    const update = vi.mocked(db.forwardingVerificationAttempt.updateMany).mock.calls[0][0] as {
      data: {
        durationSeconds: number;
        outboundHangupCause: string;
        estimatedCostEur: number | null;
        status?: string;
      };
    };
    expect(update.data).toMatchObject({
      outboundHangupCause: 'timeout',
      status: 'no_return',
      // Aucun tarif fournisseur en base : la tentative ne porte pas de montant (jamais un 0).
      estimatedCostEur: null,
    });
    expect(update.data.durationSeconds).toBeGreaterThanOrEqual(11);
    expect(update.data.durationSeconds).toBeLessThanOrEqual(13);

    expect(db.usageEvent.create).toHaveBeenCalledTimes(1);
    const usage = vi.mocked(db.usageEvent.create).mock.calls[0][0] as unknown as {
      data: Record<string, unknown> & { quantity: { toString(): string } };
    };
    expect(usage.data).toMatchObject({
      restaurantId: RESTAURANT_ID,
      category: 'TELEPHONY_SECONDS',
      provider: 'telnyx',
      unit: 'seconds',
      sourceType: 'forwarding_verification',
      sourceId: 'fwd-1',
      sourceEventKey: 'forwarding-verification:fwd-1',
      metadata: {
        origin: 'suppernote',
        verification: true,
        costStatus: 'UNPRICED',
        quantitySource: 'observed',
      },
    });
    expect(String(usage.data.quantity)).toBe(String(update.data.durationSeconds));
    // Le tarif vient du ledger, pas d'une constante : sans ligne `usage_tariffs`, le montant est 0.
    expect(String(usage.data.estimatedCost)).toBe('0');
  });

  it('expose le diagnostic « aucun appel possible » et propose le secours dans GET /restaurant/line', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue(
      twoLineFailures() as never,
    );

    const res = await app.inject({ method: 'GET', url: '/restaurant/line', headers: AUTH });

    expect(res.statusCode).toBe(200);
    const verification = res.json().verification;
    expect(verification.diagnostic).toMatchObject({
      cause: 'line_unreachable',
      managerCallSuggested: true,
    });
    expect(verification.diagnostic.message).not.toMatch(/[A-Z_]{4,}|user_busy/);
    expect(verification.managerCall).toMatchObject({ suggested: true, inProgress: false });
  });

  it('ne journalise aucun numéro en clair, y compris celui du gérant', async () => {
    mockRestaurant();
    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue(
      twoLineFailures() as never,
    );
    await app.inject({
      method: 'POST',
      url: '/restaurant/line/verify/manager-call',
      headers: AUTH,
    });

    vi.mocked(db.forwardingVerificationAttempt.findMany).mockResolvedValue([
      {
        id: 'fwd-1',
        restaurantId: RESTAURANT_ID,
        origin: 'suppernote',
        status: 'pending',
        createdAt: new Date(Date.now() - 12_000),
        expiresAt: new Date(Date.now() - 1_000),
      },
    ] as never);
    await app.inject({
      method: 'POST',
      url: '/voice/telnyx',
      payload: outboundHangup('user_busy'),
    });

    const logs = loggedText();
    for (const phone of [PUBLIC_PHONE, SUPPERNOTE_PHONE, MANAGER_PHONE, VERIFICATION_LINE]) {
      expect(logs).not.toContain(phone);
      expect(logs).not.toContain(phone.replace(/\D/g, ''));
    }
  });
});
