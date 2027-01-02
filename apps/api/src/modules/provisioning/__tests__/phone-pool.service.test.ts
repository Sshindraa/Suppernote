import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  activateReservedLine,
  alertPoolLevel,
  assignLinesAfterPayment,
  reserveLine,
  runLineReconcilerOnce,
} from '../phone-pool.service';
import { db } from '../../../shared/db/client';
import { checkPhoneLine } from '../../../shared/health/watchtower';
import { redisCache } from '../../../shared/redis/client';
import { dispatchAlert } from '../../../shared/observability/alert-dispatcher';
import { invalidateRestaurantContextCache } from '../../restaurants/restaurant.service';
import { requestGreetingWarm } from '../../../shared/queue/greeting-warm';

vi.mock('../../../shared/health/watchtower', () => ({ checkPhoneLine: vi.fn() }));
vi.mock('../../../shared/observability/alert-dispatcher', () => ({ dispatchAlert: vi.fn() }));
vi.mock('../../restaurants/restaurant.service', () => ({
  invalidateRestaurantContextCache: vi.fn(),
}));
vi.mock('../../../shared/queue/greeting-warm', () => ({ requestGreetingWarm: vi.fn() }));
vi.mock('../../../shared/redis/client', () => ({ redisCache: { set: vi.fn() } }));

describe('phone pool service', () => {
  const transaction = {
    restaurant: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    telnyxNumber: {
      findUnique: vi.fn(),
    },
    $queryRaw: vi.fn(),
  } as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reserves one free number atomically and returns its provider id', async () => {
    vi.mocked(transaction.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: '+000rest-1',
      onboardingTasks: {},
    } as never);
    vi.mocked(transaction.telnyxNumber.findUnique).mockResolvedValue(null);
    vi.mocked(transaction.$queryRaw)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        { phoneNumber: '+33123456789', telnyxPhoneNumberId: 'telnyx-1' },
      ] as never);

    const result = await reserveLine(transaction, 'rest-1');

    expect(result).toEqual({
      line: { phoneNumber: '+33123456789', telnyxPhoneNumberId: 'telnyx-1' },
      reason: null,
      skipped: false,
    });
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(2);
    expect(transaction.restaurant.update).not.toHaveBeenCalled();
  });

  it('marks a restaurant pending when the pool has no free number', async () => {
    vi.mocked(transaction.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: '+000rest-2',
      onboardingTasks: { phone: { metadata: { kept: true } } },
    } as never);
    vi.mocked(transaction.telnyxNumber.findUnique).mockResolvedValue(null);
    vi.mocked(transaction.$queryRaw).mockResolvedValue([] as never);
    vi.mocked(transaction.restaurant.update).mockResolvedValue({} as never);

    const result = await reserveLine(transaction, 'rest-2');

    expect(result).toMatchObject({ line: null, reason: 'POOL_EMPTY', skipped: false });
    expect(transaction.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'rest-2' },
        data: expect.objectContaining({
          provisioningStatus: 'LINE_PENDING',
          onboardingTasks: expect.objectContaining({
            phone: expect.objectContaining({
              metadata: expect.objectContaining({
                kept: true,
                lineStatus: expect.objectContaining({ state: 'pending', reason: 'POOL_EMPTY' }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('does not consume another pool number when the restaurant already has a usable phone', async () => {
    vi.mocked(transaction.restaurant.findUniqueOrThrow).mockResolvedValue({
      phoneNumber: '+33123456789',
      onboardingTasks: {},
    } as never);

    const result = await reserveLine(transaction, 'rest-3');

    expect(result).toEqual({ line: null, reason: null, skipped: true });
    expect(transaction.telnyxNumber.findUnique).not.toHaveBeenCalled();
    expect(transaction.$queryRaw).not.toHaveBeenCalled();
  });

  it('activates a verified line and refreshes the restaurant phone context', async () => {
    vi.mocked(db.telnyxNumber.findUnique).mockResolvedValue({
      id: 'pool-1',
      phoneNumber: '+33999000001',
      telnyxPhoneNumberId: 'telnyx-1',
      status: 'ASSIGNED',
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      id: 'rest-1',
      phoneNumber: '+000rest-1',
      telnyxPhoneNumberId: null,
      onboardingTasks: {},
      provisioningStatus: 'LINE_PENDING',
    } as never);
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(10);
    vi.mocked(redisCache.set).mockResolvedValue('OK' as never);
    vi.mocked(checkPhoneLine).mockResolvedValue({ ok: true });
    vi.mocked(db.restaurant.update).mockResolvedValue({} as never);

    await activateReservedLine('rest-1');

    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'rest-1' },
        data: expect.objectContaining({
          phoneNumber: '+33999000001',
          telnyxPhoneNumberId: 'telnyx-1',
          carrier: 'telnyx',
          provisioningStatus: 'PHONE_ASSIGNED',
          onboardingTasks: expect.objectContaining({
            phone: expect.objectContaining({
              metadata: expect.objectContaining({
                lineStatus: expect.objectContaining({ state: 'assigned', reason: null }),
              }),
            }),
          }),
        }),
      }),
    );
    expect(checkPhoneLine).toHaveBeenCalledWith('telnyx-1', expect.any(String));
    expect(invalidateRestaurantContextCache).toHaveBeenNthCalledWith(1, '+000rest-1');
    expect(invalidateRestaurantContextCache).toHaveBeenNthCalledWith(2, '+33999000001');
    expect(requestGreetingWarm).toHaveBeenCalledOnce();
    expect(dispatchAlert).not.toHaveBeenCalled();
  });

  it('quarantines a definitively invalid line without failing activation', async () => {
    vi.mocked(db.telnyxNumber.findUnique).mockResolvedValue({
      id: 'pool-2',
      phoneNumber: '+33999000002',
      telnyxPhoneNumberId: 'telnyx-2',
      status: 'ASSIGNED',
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      phoneNumber: '+000rest-2',
      onboardingTasks: {},
    } as never);
    vi.mocked(checkPhoneLine).mockResolvedValue({ ok: false, reason: 'application inactive' });
    vi.mocked(db.telnyxNumber.update).mockResolvedValue({} as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({} as never);

    await expect(activateReservedLine('rest-2')).resolves.toBeUndefined();

    expect(db.telnyxNumber.update).toHaveBeenCalledWith({
      where: { id: 'pool-2' },
      data: { status: 'QUARANTINE', quarantineReason: 'application inactive' },
    });
    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'rest-2' },
        data: expect.objectContaining({
          provisioningStatus: 'LINE_PENDING',
          onboardingTasks: expect.objectContaining({
            phone: expect.objectContaining({
              metadata: expect.objectContaining({
                lineStatus: expect.objectContaining({
                  state: 'pending',
                  reason: 'LINE_NOT_READY',
                }),
              }),
            }),
          }),
        }),
      }),
    );
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_line_activation_failed', severity: 'critical' }),
    );
  });

  it('keeps an indeterminately checked line assigned for retry', async () => {
    vi.mocked(db.telnyxNumber.findUnique).mockResolvedValue({
      id: 'pool-3',
      phoneNumber: '+33999000003',
      telnyxPhoneNumberId: 'telnyx-3',
      status: 'ASSIGNED',
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      phoneNumber: '+000rest-3',
      onboardingTasks: {},
    } as never);
    vi.mocked(checkPhoneLine).mockResolvedValue({
      ok: false,
      indeterminate: true,
      reason: 'Telnyx timeout',
    });
    vi.mocked(db.restaurant.update).mockResolvedValue({} as never);

    await expect(activateReservedLine('rest-3')).resolves.toBeUndefined();

    expect(db.telnyxNumber.update).not.toHaveBeenCalled();
    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provisioningStatus: 'LINE_PENDING',
          onboardingTasks: expect.objectContaining({
            phone: expect.objectContaining({
              metadata: expect.objectContaining({
                lineStatus: expect.objectContaining({
                  state: 'pending',
                  reason: 'LINE_CHECK_UNAVAILABLE',
                }),
              }),
            }),
          }),
        }),
      }),
    );
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_line_activation_failed', severity: 'warning' }),
    );
  });

  it('alerts once through the daily Redis lock when at most two numbers remain free', async () => {
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(2);
    vi.mocked(redisCache.set).mockResolvedValue('OK' as never);

    await alertPoolLevel();

    expect(redisCache.set).toHaveBeenCalledWith(
      expect.stringMatching(/^sokar:phone-pool:low:\d{4}-\d{2}-\d{2}$/),
      '1',
      'EX',
      86_400,
      'NX',
    );
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_pool_low', severity: 'warning' }),
    );
  });

  it('alerts the pool as empty as soon as no number remains free', async () => {
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(0);
    vi.mocked(redisCache.set).mockResolvedValue('OK' as never);

    await alertPoolLevel();

    expect(redisCache.set).toHaveBeenCalledWith(
      expect.stringMatching(/^sokar:phone-pool:empty:\d{4}-\d{2}-\d{2}$/),
      '1',
      'EX',
      86_400,
      'NX',
    );
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_pool_empty', severity: 'warning' }),
    );
  });

  it('keeps at most one pool alert per level and per day', async () => {
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(1);
    vi.mocked(redisCache.set)
      .mockResolvedValueOnce('OK' as never)
      .mockResolvedValueOnce(null);

    await alertPoolLevel();
    await alertPoolLevel();

    expect(dispatchAlert).toHaveBeenCalledTimes(1);
  });

  it('stays silent while more than two numbers remain free', async () => {
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(3);

    await alertPoolLevel();

    expect(dispatchAlert).not.toHaveBeenCalled();
  });

  it('converts an exception from Telnyx into pending state and a warning', async () => {
    vi.mocked(db.telnyxNumber.findUnique).mockResolvedValue({
      id: 'pool-5',
      phoneNumber: '+33999000005',
      telnyxPhoneNumberId: 'telnyx-5',
      status: 'ASSIGNED',
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      phoneNumber: '+000rest-5',
      onboardingTasks: {},
    } as never);
    vi.mocked(checkPhoneLine).mockRejectedValue(new Error('network failure'));
    vi.mocked(db.restaurant.update).mockResolvedValue({} as never);

    await expect(activateReservedLine('rest-5')).resolves.toBeUndefined();

    expect(db.telnyxNumber.update).not.toHaveBeenCalled();
    expect(db.restaurant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provisioningStatus: 'LINE_PENDING',
          onboardingTasks: expect.objectContaining({
            phone: expect.objectContaining({
              metadata: expect.objectContaining({
                lineStatus: expect.objectContaining({
                  state: 'pending',
                  reason: 'LINE_CHECK_UNAVAILABLE',
                }),
              }),
            }),
          }),
        }),
      }),
    );
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_line_activation_failed', severity: 'warning' }),
    );
  });

  it('reconciles an old assigned line and increments its activation attempt', async () => {
    vi.mocked(db.telnyxNumber.findMany).mockResolvedValue([
      {
        id: 'pool-6',
        restaurantId: 'rest-6',
        activationAttempts: 1,
        assignedAt: new Date('2026-01-01T00:01:00Z'),
      },
    ] as never);
    vi.mocked(db.telnyxNumber.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.telnyxNumber.findUnique).mockResolvedValue({
      id: 'pool-6',
      phoneNumber: '+33999000006',
      telnyxPhoneNumberId: 'telnyx-6',
      status: 'ASSIGNED',
    } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      phoneNumber: '+000rest-6',
      onboardingTasks: {},
    } as never);
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(10);
    vi.mocked(checkPhoneLine).mockResolvedValue({ ok: true });
    vi.mocked(db.restaurant.update).mockResolvedValue({} as never);

    await runLineReconcilerOnce(new Date('2026-01-01T00:05:00Z'));

    expect(db.telnyxNumber.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'ASSIGNED',
          assignedAt: { lt: new Date('2026-01-01T00:03:00.000Z') },
        }),
      }),
    );
    expect(db.telnyxNumber.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'pool-6', activationAttempts: 1 }),
        data: { activationAttempts: { increment: 1 } },
      }),
    );
    expect(checkPhoneLine).toHaveBeenCalledWith('telnyx-6', expect.any(String));
  });

  it('quarantines a line after the fifth reconciler attempt', async () => {
    vi.mocked(db.telnyxNumber.findMany).mockResolvedValue([
      {
        id: 'pool-7',
        restaurantId: 'rest-7',
        activationAttempts: 4,
        assignedAt: new Date('2026-01-01T00:01:00Z'),
      },
    ] as never);
    vi.mocked(db.telnyxNumber.updateMany)
      .mockResolvedValueOnce({ count: 1 } as never)
      .mockResolvedValueOnce({ count: 1 } as never);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({ onboardingTasks: {} } as never);
    vi.mocked(db.restaurant.update).mockResolvedValue({} as never);
    // Dernière ligne du pool : sa mise en quarantaine laisse zéro numéro libre.
    vi.mocked(db.telnyxNumber.count).mockResolvedValue(0);
    vi.mocked(redisCache.set).mockResolvedValue('OK' as never);

    await runLineReconcilerOnce(new Date('2026-01-01T00:05:00Z'));

    expect(db.telnyxNumber.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ id: 'pool-7', activationAttempts: 5 }),
        data: expect.objectContaining({ status: 'QUARANTINE' }),
      }),
    );
    expect(checkPhoneLine).not.toHaveBeenCalled();
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_line_activation_failed', severity: 'critical' }),
    );
    // La quarantaine épuise le pool : l'alerte de niveau doit partir même sans passer par
    // la branche d'inscription.
    expect(dispatchAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'phone_pool_empty', severity: 'warning' }),
    );
  });

  describe('un numéro seulement après le premier paiement', () => {
    const account = (subscriptionStatus: string | null, subscriptionRequired = true) => ({
      subscriptionRequired,
      billing: subscriptionStatus ? { subscriptionStatus } : null,
    });
    const restaurantWith = (value: unknown) =>
      vi.mocked(transaction.restaurant.findUniqueOrThrow).mockResolvedValue({
        phoneNumber: '+000rest-1',
        onboardingTasks: {},
        account: value,
      } as never);
    const freeLine = () => {
      vi.mocked(transaction.telnyxNumber.findUnique).mockResolvedValue(null);
      vi.mocked(transaction.$queryRaw)
        .mockResolvedValueOnce([] as never)
        .mockResolvedValueOnce([
          { phoneNumber: '+33123456789', telnyxPhoneNumberId: 'telnyx-1' },
        ] as never);
    };

    it.each([null, 'trialing', 'past_due', 'incomplete', 'canceled'])(
      'ne réserve rien pour un compte inscrit seul en état %s',
      async (status) => {
        restaurantWith(account(status));

        const result = await reserveLine(transaction, 'rest-1');

        expect(result).toEqual({ line: null, reason: null, skipped: true });
        expect(transaction.$queryRaw).not.toHaveBeenCalled();
        expect(transaction.restaurant.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['payé', account('active')],
      ['ouvert à la main, avant l’inscription autonome', account(null, false)],
    ])('réserve pour un compte %s', async (_label, value) => {
      restaurantWith(value);
      freeLine();

      const result = await reserveLine(transaction, 'rest-1');

      expect(result.line?.phoneNumber).toBe('+33123456789');
    });

    it('après un paiement, sert les établissements actifs sans numéro du compte', async () => {
      vi.mocked(db.restaurant.findUnique).mockResolvedValue({
        accountId: 'acc-1',
        account: account('active'),
      } as never);
      vi.mocked(db.restaurant.findMany).mockResolvedValue([
        { id: 'rest-1', phoneNumber: '+33999000001' },
      ] as never);
      vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
        phoneNumber: '+33999000001',
        onboardingTasks: {},
        account: account('active'),
      } as never);

      await assignLinesAfterPayment('rest-1');

      expect(db.restaurant.findMany).toHaveBeenCalledWith({
        where: { accountId: 'acc-1', siteStatus: 'ACTIVE' },
        select: { id: true, phoneNumber: true },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      });
      // Numéro déjà présent : conservé tel quel.
      expect(db.$queryRaw).not.toHaveBeenCalled();
    });

    it.each([
      ['une formule à un établissement', null, ['+000a', '+000b'], 1],
      ['Multi-restaurant à trois, dont un déjà servi', 3, ['+33999000001', '+000b', '+000c'], 2],
      ['un établissement déjà servi couvre la formule', 1, ['+000a', '+33999000001'], 0],
    ])(
      'n’attribue que ce que la formule couvre : %s',
      async (_cas, entitled, numbers, assigned) => {
        vi.mocked(db.restaurant.findUnique).mockResolvedValue({
          accountId: 'acc-1',
          account: account('active'),
        } as never);
        vi.mocked(db.restaurantAccountBilling.findUnique).mockResolvedValue(
          (entitled ? { entitledSiteCount: entitled } : null) as never,
        );
        vi.mocked(db.restaurant.findMany).mockResolvedValue(
          numbers.map((phoneNumber, index) => ({ id: `rest-${index}`, phoneNumber })) as never,
        );
        // La réservation elle-même est testée plus haut : ici seul compte le nombre de sites servis.
        vi.mocked(db.$transaction).mockResolvedValue({ line: null, reason: null } as never);

        await assignLinesAfterPayment('rest-0');

        expect(db.$transaction).toHaveBeenCalledTimes(assigned);
      },
    );

    it('ne distribue rien à un compte existant au moment d’un paiement', async () => {
      vi.mocked(db.restaurant.findUnique).mockResolvedValue({
        accountId: 'acc-1',
        account: account('active', false),
      } as never);

      await assignLinesAfterPayment('rest-1');

      expect(db.restaurant.findMany).not.toHaveBeenCalled();
    });
  });
});
