import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
vi.unmock('@prisma/client');
import { db } from '../../../shared/db/client';
import { customerRoutes } from '../customer.routes';
import { customerCrmRoutes } from '../customer-crm.routes';
import { ExportService } from '../../rgpd/export.service';
import { ErasureService } from '../../rgpd/erasure.service';

// Preuve P2_CRM sur une vraie base : deux restaurants Pro, chacun connecté avec sa propre identité
// (le restaurant vient de l'organisation Clerk, simulée ici par en-tête), export, refus croisés,
// effacement. Seule la résolution du jeton Clerk réel reste hors de ce test.
const url = vi.hoisted(() => {
  const url = process.env.CRM_ISOLATION_TEST_DATABASE_URL;
  if (!url) return;
  const target = new URL(url);
  if (
    !['localhost', '127.0.0.1'].includes(target.hostname) ||
    !/^\/sokar_crm_isolation_[a-z0-9_]+$/.test(target.pathname)
  ) {
    throw new Error('CRM isolation tests require a dedicated local database');
  }
  return url;
});

vi.mock('../../../shared/db/client', async () => {
  const { PrismaClient } = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
  return {
    db: new PrismaClient({
      datasources: { db: { url: url ?? 'postgresql://localhost/sokar_crm_isolation_unused' } },
    }),
  };
});

vi.mock('../../../plugins/clerk', () => ({
  isClerkConfigured: vi.fn(() => true),
  registerClerk: vi.fn(),
  requireOrg: () => async (req: FastifyRequest, reply: FastifyReply) => {
    const restaurantId = req.headers['x-test-restaurant-id'];
    if (typeof restaurantId !== 'string')
      return reply.status(401).send({ error: 'unauthenticated' });
    req.restaurantId = restaurantId;
    req.siteId = restaurantId;
    req.clerkOrganizationId = `org-${restaurantId}`;
    req.siteRole = req.headers['x-test-site-role'] === 'STAFF' ? 'STAFF' : 'OWNER';
    req.userId = `user-${restaurantId}`;
  },
  requireAuth: () => async () => undefined,
  requirePlatformOperator: () => async (_req: FastifyRequest, reply: FastifyReply) =>
    reply.status(403).send({ error: 'operator only' }),
}));

describe.skipIf(!url)('P2 CRM : isolation entre deux restaurants sur PostgreSQL', () => {
  const app = Fastify();
  const alicePhone = '+33611111111';
  const bobPhone = '+33622222222';
  let restA = '';
  let restB = '';
  let alice = '';
  let bob = '';

  const as = (restaurantId: string, role: 'OWNER' | 'STAFF' = 'OWNER') => ({
    'x-test-restaurant-id': restaurantId,
    'x-test-site-role': role,
  });

  beforeAll(async () => {
    await app.register(customerRoutes);
    await app.register(customerCrmRoutes);
    await app.ready();
    const restaurant = (name: string) =>
      db.restaurant.create({
        data: {
          name,
          plan: 'PRO',
          managerPhone: '',
          managerEmail: '',
          phoneNumber: randomUUID(),
          openingHours: {},
        },
      });
    restA = (await restaurant('Restaurant A')).id;
    restB = (await restaurant('Restaurant B')).id;
    alice = (
      await db.customer.create({
        data: {
          restaurantId: restA,
          phone: alicePhone,
          name: 'Alice Martin',
          emailNormalized: 'alice@example.test',
        },
      })
    ).id;
    bob = (
      await db.customer.create({
        data: {
          restaurantId: restB,
          phone: bobPhone,
          name: 'Bob Durand',
          notes: 'Note du restaurant B',
          emailNormalized: 'bob@example.test',
        },
      })
    ).id;
    await db.customerPreference.create({
      data: {
        customerId: bob,
        restaurantId: restB,
        key: 'dietary_restrictions',
        value: ['vegetarian'],
        source: 'MANUAL',
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await db.$disconnect();
  });

  it("l'export du fichier clients ne contient que les clients du restaurant connecté", async () => {
    const res = await app.inject({ method: 'GET', url: '/customers/export', headers: as(restA) });
    expect(res.statusCode).toBe(200);
    const { csv, count } = res.json().data as { csv: string; count: number };
    expect(count).toBe(1);
    expect(csv).toContain('Alice Martin');
    expect(csv).not.toContain('Bob');
    expect(csv).not.toContain('22 22 22');
    expect(csv).not.toContain('622222222');
  });

  it("refuse l'export du fichier à un membre d'équipe qui n'est pas propriétaire", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/customers/export',
      headers: as(restA, 'STAFF'),
    });
    expect(res.statusCode).toBe(403);
  });

  it("A ne voit, ne modifie ni ne supprime rien d'un client de B", async () => {
    const read = await app.inject({
      method: 'GET',
      url: `/crm/customers/${bob}`,
      headers: as(restA),
    });
    expect(read.statusCode).toBe(404);

    const search = await app.inject({
      method: 'GET',
      url: `/customers?search=${encodeURIComponent(bobPhone)}`,
      headers: as(restA),
    });
    expect(search.statusCode).toBe(200);
    expect(JSON.stringify(search.json())).not.toContain(bob);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/customers/${bob}`,
      headers: as(restA),
      payload: { notes: 'écrasé par A' },
    });
    expect(patch.statusCode).toBe(404);

    const vip = await app.inject({
      method: 'POST',
      url: `/customers/${bob}/vip`,
      headers: as(restA),
      payload: { isVip: true },
    });
    expect(vip.statusCode).toBe(404);

    const removePreference = await app.inject({
      method: 'DELETE',
      url: `/crm/customers/${bob}/preferences/dietary_restrictions`,
      headers: as(restA),
    });
    expect(removePreference.statusCode).toBe(404);

    const stored = await db.customer.findUniqueOrThrow({ where: { id: bob } });
    expect(stored.notes).toBe('Note du restaurant B');
    expect(stored.isVip).toBe(false);
    expect(await db.customerPreference.count({ where: { customerId: bob } })).toBe(1);

    const own = await app.inject({
      method: 'GET',
      url: `/crm/customers/${bob}`,
      headers: as(restB),
    });
    expect(own.statusCode).toBe(200);
  });

  it("l'export RGPD d'un client ne livre que ses propres données", async () => {
    const payload = await new ExportService(db).exportSubject({ subject: alicePhone });
    expect(payload.crmProfiles.map((profile) => profile.id)).toEqual([alice]);
    expect(JSON.stringify(payload)).not.toContain(bob);
    expect(JSON.stringify(payload)).not.toContain('bob@example.test');
  });

  it("l'effacement RGPD d'un client ne touche pas les clients d'un autre restaurant", async () => {
    await new ErasureService(db).eraseSubject({
      subject: alicePhone,
      reason: 'Preuve P2',
      actor: 'test:p2',
    });

    const erased = await db.customer.findUniqueOrThrow({ where: { id: alice } });
    expect(erased.phone).not.toBe(alicePhone);
    expect(erased.name).toBe('ANON');
    expect(erased.emailNormalized).toBeNull();
    expect(await db.customer.count({ where: { phone: alicePhone } })).toBe(0);

    const untouched = await db.customer.findUniqueOrThrow({ where: { id: bob } });
    expect(untouched.phone).toBe(bobPhone);
    expect(untouched.name).toBe('Bob Durand');
    expect(await db.customerPreference.count({ where: { customerId: bob } })).toBe(1);
  });
});
