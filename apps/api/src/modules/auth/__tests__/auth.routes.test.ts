import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { queues } from '../../../shared/queue/queues';
import { clerkClient } from '@clerk/fastify';
import {
  reserveLine,
  activateReservedLine,
  alertPhonePoolEmpty,
  alertPoolLevel,
} from '../../provisioning/phone-pool.service';

vi.mock('../../provisioning/phone-pool.service', () => ({
  reserveLine: vi.fn(),
  activateReservedLine: vi.fn(),
  alertPhonePoolEmpty: vi.fn(),
  alertPoolLevel: vi.fn(),
}));

vi.mock('@clerk/fastify', () => ({
  clerkClient: {
    organizations: {
      getOrganization: vi.fn(),
    },
  },
}));

describe('auth.routes - POST /api/auth/sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(reserveLine).mockResolvedValue({ line: null, reason: null, skipped: true });
    vi.mocked(activateReservedLine).mockResolvedValue(undefined);
    vi.mocked(alertPhonePoolEmpty).mockResolvedValue(undefined);
    vi.mocked(alertPoolLevel).mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await closeApp();
  });

  it('retourne le restaurant existant sans rien créer', async () => {
    const app = await getApp();
    const existing = {
      id: 'test-rest-1',
      name: 'Bistrot du Coin',
      phoneNumber: '+336****0000',
    };
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      existing as unknown as Awaited<ReturnType<typeof db.restaurant.findUnique>>,
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      synced: true,
      restaurant: existing,
    });
    expect(db.restaurant.create).not.toHaveBeenCalled();
    expect(clerkClient.organizations.getOrganization).not.toHaveBeenCalled();
  });

  it('crée un restaurant depuis Clerk (nom + slug) et schedule le rapport du soir', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'Le Bistrot',
      slug: 'le-bistrot',
    } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
    const created = {
      id: 'test-rest-1',
      name: 'Le Bistrot',
      phoneNumber: '+000le-bistro',
      managerPhone: '',
      managerEmail: '',
      openingHours: {},
      plan: 'STARTER',
    };
    vi.mocked(db.restaurant.create).mockResolvedValue(
      created as unknown as Awaited<ReturnType<typeof db.restaurant.create>>,
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.synced).toBe(true);
    expect(body.restaurant).toEqual(created);

    expect(db.restaurant.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: 'test-rest-1',
        accountId: 'test-account-1',
        isPrimary: true,
        siteStatus: 'ACTIVE',
        name: 'Le Bistrot',
        plan: 'STARTER',
      }),
    });
    expect(db.restaurantAccount.upsert).toHaveBeenCalledWith({
      where: { clerkOrganizationId: 'test-rest-1' },
      // Inscription autonome : le produit attend l'essai.
      create: {
        clerkOrganizationId: 'test-rest-1',
        name: 'Le Bistrot',
        subscriptionRequired: true,
      },
      update: { name: 'Le Bistrot' },
    });
    expect(db.restaurantAccountMembership.findFirst).toHaveBeenCalledWith({
      where: { accountId: 'test-account-1' },
    });
    expect(db.restaurantAccountMembership.create).toHaveBeenCalledWith({
      data: {
        accountId: 'test-account-1',
        restaurantId: null,
        clerkUserId: 'test-user-1',
        role: 'OWNER',
      },
    });
    expect(queues.eveningReport.upsertJobScheduler).toHaveBeenCalledWith(
      'nightly-test-rest-1',
      { pattern: '0 23 * * *', tz: 'Europe/Paris' },
      { name: 'nightly', data: { restaurantId: 'test-rest-1' } },
    );
    expect(queues.onboarding.add).toHaveBeenCalledWith(
      'welcome-test-rest-1',
      { restaurantId: 'test-rest-1', type: 'welcome' },
      { delay: 0, jobId: 'welcome-test-rest-1' },
    );
    expect(queues.onboarding.add).toHaveBeenCalledWith(
      'reengagement-stalled-test-rest-1',
      { restaurantId: 'test-rest-1', type: 'stalled' },
      { delay: 3 * 24 * 60 * 60 * 1000, jobId: 'reengagement-stalled-test-rest-1' },
    );
  });

  it('ne réserve ni n’active aucun numéro à l’inscription', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'Le Bistrot',
      slug: 'le-bistrot',
    } as never);
    const created = {
      id: 'test-rest-1',
      phoneNumber: '+000le-bistrot',
      provisioningStatus: 'PENDING',
    };
    vi.mocked(db.restaurant.create).mockResolvedValue(created as never);

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().restaurant).toEqual(created);
    expect(reserveLine).not.toHaveBeenCalled();
    expect(activateReservedLine).not.toHaveBeenCalled();
    expect(alertPhonePoolEmpty).not.toHaveBeenCalled();
    expect(alertPoolLevel).not.toHaveBeenCalled();
  });

  it('n’enfile le cycle de vie qu’à la création : un second sync ne renvoie rien', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'Le Bistrot',
      slug: 'le-bistrot',
    } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
    vi.mocked(db.restaurant.create).mockResolvedValue({
      id: 'test-rest-1',
      name: 'Le Bistrot',
    } as unknown as Awaited<ReturnType<typeof db.restaurant.create>>);

    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      id: 'test-rest-1',
      name: 'Le Bistrot',
      provisioningStatus: 'LINE_PENDING',
    } as never);

    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });
    expect(first.statusCode).toBe(201);
    expect(queues.onboarding.add).toHaveBeenCalledTimes(2);
    const getJobCalls = vi.mocked(queues.onboarding.getJob).mock.calls.length;

    // Le restaurant existe désormais : la garde `existing` répond sans replanifier.
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      id: 'test-rest-1',
      name: 'Le Bistrot',
    } as unknown as Awaited<ReturnType<typeof db.restaurant.findUnique>>);
    const second = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(second.statusCode).toBe(200);
    expect(queues.onboarding.add).toHaveBeenCalledTimes(2);
    expect(queues.onboarding.getJob).toHaveBeenCalledTimes(getJobCalls);
  });

  it('absorbe un second sync concurrent sur la même organisation : 200, sans rien recréer ni réserver', async () => {
    const app = await getApp();
    const raced = {
      id: 'test-rest-1',
      accountId: 'test-account-1',
      name: 'Le Bistrot',
      provisioningStatus: 'PENDING',
    };
    // Garde d'entrée : l'établissement n'existe pas encore. Puis, sous le verrou de compte, la
    // relecture voit celui que l'autre requête concurrente vient de créer et de committer.
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'Le Bistrot',
      slug: 'le-bistrot',
    } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
    const tx = {
      $executeRaw: vi.fn(),
      restaurantAccount: { upsert: vi.fn().mockResolvedValue({ id: 'transaction-account' }) },
      restaurantAccountMembership: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'transaction-owner' }),
      },
      restaurant: {
        findUnique: vi.fn().mockResolvedValue(raced),
        create: vi.fn().mockResolvedValue(raced),
      },
    };
    vi.mocked(db.$transaction).mockImplementationOnce(async (callback: unknown) =>
      (callback as (client: typeof tx) => Promise<unknown>)(tx),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ synced: true, restaurant: raced });
    // La relecture a lieu dans la transaction, donc sous le verrou de compte.
    expect(tx.restaurant.findUnique).toHaveBeenCalledWith({ where: { id: 'test-rest-1' } });
    // Elle passe avant la garde « Account already has memberships » : le second appel ne casse plus
    // en 500, ne recrée ni propriétaire ni établissement et ne consomme aucun numéro.
    expect(tx.restaurantAccountMembership.findFirst).not.toHaveBeenCalled();
    expect(tx.restaurantAccountMembership.create).not.toHaveBeenCalled();
    expect(tx.restaurant.create).not.toHaveBeenCalled();
    expect(reserveLine).not.toHaveBeenCalled();
    expect(activateReservedLine).not.toHaveBeenCalled();
    expect(alertPhonePoolEmpty).not.toHaveBeenCalled();
    expect(alertPoolLevel).not.toHaveBeenCalled();
    expect(queues.onboarding.add).not.toHaveBeenCalled();
    expect(queues.eveningReport.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it('crée le restaurant même si l’enfilage des e-mails d’inscription échoue', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'X',
      slug: 'x',
    } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
    vi.mocked(db.restaurant.create).mockResolvedValue({
      id: 'test-rest-1',
      name: 'X',
    } as unknown as Awaited<ReturnType<typeof db.restaurant.create>>);
    vi.mocked(queues.onboarding.add).mockRejectedValueOnce(new Error('Redis down'));
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      id: 'test-rest-1',
      name: 'X',
    } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(res.statusCode).toBe(201);
    expect(db.restaurant.create).toHaveBeenCalled();
    expect(queues.onboarding.add).toHaveBeenCalled();
  });

  it('refuse de créer un propriétaire si Clerk est indisponible', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockRejectedValue(new Error('Clerk down'));
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });
    expect(res.statusCode).toBe(503);
    expect(db.restaurant.create).not.toHaveBeenCalled();
  });

  it('refuse de promouvoir une personne qui n’a pas créé l’organisation', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'another-user',
    } as never);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });
    expect(res.statusCode).toBe(403);
    expect(db.restaurantAccountMembership.create).not.toHaveBeenCalled();
  });

  it('crée le restaurant même si la planification du rapport échoue (best-effort)', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'X',
      slug: 'x',
    } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
    vi.mocked(db.restaurant.create).mockResolvedValue({
      id: 'test-rest-1',
      name: 'X',
    } as unknown as Awaited<ReturnType<typeof db.restaurant.create>>);
    vi.mocked(queues.eveningReport.upsertJobScheduler).mockRejectedValue(new Error('Redis down'));
    vi.mocked(db.restaurant.findUniqueOrThrow).mockResolvedValue({
      id: 'test-rest-1',
      name: 'X',
    } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    // Le restaurant est créé et la réponse 201 part — l'erreur de scheduling
    // est juste loggée, elle ne remonte pas.
    expect(res.statusCode).toBe(201);
    expect(db.restaurant.create).toHaveBeenCalled();
    expect(queues.eveningReport.upsertJobScheduler).toHaveBeenCalled();
  });

  it('retourne 401 sans en-tête Authorization (auth guard)', async () => {
    const app = await getApp();

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
    });

    expect(res.statusCode).toBe(401);
  });

  it('crée le compte, le propriétaire et le restaurant avec le même client transactionnel', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
      name: 'Restaurant transactionnel',
      slug: 'restaurant-transactionnel',
    } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
    const created = { id: 'test-rest-1', accountId: 'account-created-in-transaction' };
    // Un client distinct détecte une écriture faite par erreur hors de la transaction.
    const tx = {
      $executeRaw: vi.fn(),
      restaurantAccount: {
        upsert: vi.fn().mockResolvedValue({ id: created.accountId }),
      },
      restaurantAccountMembership: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'owner-in-transaction' }),
      },
      restaurant: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(created),
      },
    };
    vi.mocked(db.$transaction).mockImplementationOnce(async (callback: unknown) =>
      (callback as (client: typeof tx) => Promise<unknown>)(tx),
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });

    expect(res.statusCode).toBe(201);
    expect(tx.restaurantAccount.upsert).toHaveBeenCalledOnce();
    expect(tx.restaurantAccountMembership.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ accountId: created.accountId, role: 'OWNER' }),
    });
    expect(tx.restaurant.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ accountId: created.accountId, isPrimary: true }),
    });
    expect(reserveLine).not.toHaveBeenCalled();
    expect(db.restaurantAccount.upsert).not.toHaveBeenCalled();
    expect(db.restaurantAccountMembership.create).not.toHaveBeenCalled();
    expect(db.restaurant.create).not.toHaveBeenCalled();
  });

  it.each(['compte', 'propriétaire', 'restaurant'])(
    'ne confirme pas une inscription lorsque la création du %s échoue',
    async (failure) => {
      const app = await getApp();
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);
      vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
        createdBy: 'test-user-1',
        name: 'Restaurant incomplet',
        slug: 'restaurant-incomplet',
      } as unknown as Awaited<ReturnType<typeof clerkClient.organizations.getOrganization>>);
      const tx = {
        $executeRaw: vi.fn(),
        restaurantAccount: { upsert: vi.fn().mockResolvedValue({ id: 'transaction-account' }) },
        restaurantAccountMembership: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 'transaction-owner' }),
        },
        restaurant: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({ id: 'test-rest-1' }),
        },
      };
      const failingWrite =
        failure === 'compte'
          ? tx.restaurantAccount.upsert
          : failure === 'propriétaire'
            ? tx.restaurantAccountMembership.create
            : tx.restaurant.create;
      failingWrite.mockRejectedValueOnce(new Error('Provisioning failed'));
      vi.mocked(db.$transaction).mockImplementationOnce(async (callback: unknown) =>
        (callback as (client: typeof tx) => Promise<unknown>)(tx),
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/sync',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(500);
      expect(res.json().synced).not.toBe(true);
      expect(queues.eveningReport.upsertJobScheduler).not.toHaveBeenCalled();
      expect(db.restaurantAccount.upsert).not.toHaveBeenCalled();
      expect(db.restaurantAccountMembership.create).not.toHaveBeenCalled();
      expect(db.restaurant.create).not.toHaveBeenCalled();
    },
  );

  it('ne promeut pas un membre existant lors de la reconnexion', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      id: 'test-rest-1',
      accountId: 'test-account-1',
    } as unknown as Awaited<ReturnType<typeof db.restaurant.findUnique>>);
    vi.mocked(db.restaurantAccountMembership.findFirst).mockResolvedValueOnce({
      id: 'existing-owner',
      clerkUserId: 'another-user',
      role: 'OWNER',
    } as unknown as Awaited<ReturnType<typeof db.restaurantAccountMembership.findFirst>>);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test', 'x-test-site-role': 'STAFF' },
    });

    expect(res.statusCode).toBe(200);
    expect(db.restaurantAccountMembership.create).not.toHaveBeenCalled();
    expect(db.restaurantAccountMembership.update).not.toHaveBeenCalled();
    expect(db.restaurantAccount.upsert).not.toHaveBeenCalled();
  });

  it('ne confie un compte sans attribution qu’au créateur vérifié', async () => {
    const app = await getApp();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({
      id: 'test-rest-1',
      accountId: 'test-account-1',
    } as never);
    vi.mocked(db.restaurantAccountMembership.findFirst).mockResolvedValue(null);
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'other-user',
    } as never);
    const denied = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });
    expect(denied.statusCode).toBe(403);
    expect(db.restaurantAccountMembership.create).not.toHaveBeenCalled();
    vi.mocked(clerkClient.organizations.getOrganization).mockResolvedValue({
      createdBy: 'test-user-1',
    } as never);
    const allowed = await app.inject({
      method: 'POST',
      url: '/api/auth/sync',
      headers: { authorization: 'Bearer test' },
    });
    expect(allowed.statusCode).toBe(200);
    expect(db.restaurantAccountMembership.create).toHaveBeenCalledWith({
      data: {
        accountId: 'test-account-1',
        restaurantId: null,
        clerkUserId: 'test-user-1',
        role: 'OWNER',
      },
    });
  });
});
