import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';

const guarantee = vi.hoisted(() => ({ terms: vi.fn() }));
vi.mock('../../../../reservation-payments/reservation-guarantee.public', () => ({
  findCardGuaranteeTerms: guarantee.terms,
}));

import { McpToolRegistry } from '../registry';
import type { McpRateLimiter } from '../../rate-limit';

const RESTAURANT_ID = '550e8400-e29b-41d4-a716-446655440000';

const makePrisma = () =>
  ({
    restaurant: {
      findFirst: vi.fn().mockResolvedValue({
        timezone: 'Europe/Paris',
        exposureSettings: { maxPartySize: 12, minLeadTimeMinutes: 0, exposedCreneaux: [] },
        floorPlans: [{ tables: [{ capacity: 8 }] }],
      }),
      findUnique: vi.fn().mockResolvedValue({ slug: 'chez-test' }),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  }) as unknown as PrismaClient;

const ctx = {
  clientId: 'c1',
  clientName: 'test',
  restaurantId: null,
  scopes: ['mcp:read', 'mcp:reserve', 'mcp:cancel'],
  actor: 'agent:test',
};

const input = {
  restaurantId: RESTAURANT_ID,
  partySize: 6,
  startsAt: '2026-12-31T19:00:00Z',
  endsAt: '2026-12-31T21:00:00Z',
  customerName: 'Alice',
  customerPhone: '+33612345678',
  idempotencyKey: 'mcp-key-1',
  consents: { reservationProcessing: true },
};

// Les dates demandées sont fixes : l'horloge l'est aussi, pour tous les tests du fichier.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-13T10:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('McpToolRegistry.createReservation et empreinte bancaire', () => {
  it('renvoie vers la page du restaurant sans rien créer', async () => {
    guarantee.terms.mockResolvedValue({ policyId: 'policy-1', totalAmount: '120.00' });
    const registry = new McpToolRegistry(makePrisma(), {
      check: vi.fn().mockResolvedValue({ allowed: true }),
    } as unknown as McpRateLimiter);
    const create = vi.fn();
    (registry as unknown as Record<string, unknown>).reservationService = {
      createReservation: create,
    };

    const result = await registry.createReservation(input, ctx);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('CARD_GUARANTEE_REQUIRED');
    expect(result.error).toContain('/book/chez-test');
    expect(guarantee.terms).toHaveBeenCalledWith({
      restaurantId: RESTAURANT_ID,
      partySize: 6,
      localDate: '2026-12-31',
    });
    expect(create).not.toHaveBeenCalled();
  });
});

it('renvoie le refus no-show sans données personnelles dans la réponse ou les journaux', async () => {
  const { NoShowBookingBlockedError } = await import('../../../core/no-show-policy');
  const { logger } = await import('../../../../../shared/logger/pino');
  const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  guarantee.terms.mockResolvedValue(null);
  const registry = new McpToolRegistry(makePrisma(), {
    check: vi.fn().mockResolvedValue({ allowed: true }),
  } as unknown as McpRateLimiter);
  const internals = registry as unknown as Record<string, unknown>;
  internals.availabilityService = { getPolicyFor: vi.fn().mockResolvedValue({ policy: {} }) };
  internals.reservationService = {
    createReservation: vi.fn().mockRejectedValue(new NoShowBookingBlockedError()),
  };
  try {
    const result = await registry.createReservation(input, ctx);
    expect(result).toMatchObject({
      ok: false,
      code: 'CALL_RESTAURANT_REQUIRED',
      error: 'Veuillez appeler le restaurant pour effectuer votre réservation.',
    });
    expect(log).not.toHaveBeenCalled();
    const output = JSON.stringify({ result, logs: log.mock.calls }, (_key, value) =>
      value instanceof Error ? value.stack : value,
    );
    expect(output).not.toContain(input.customerName);
    expect(output).not.toContain(input.customerPhone);
  } finally {
    log.mockRestore();
  }
});
