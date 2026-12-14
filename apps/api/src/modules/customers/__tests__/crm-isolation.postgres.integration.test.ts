import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
vi.unmock('@prisma/client');
import { attachBookingEmail } from '../booking-email';
import { CustomerService } from '../customer.service';
import { rebuildCustomerMetricSnapshot } from '../customer-crm.service';
import { refreshDueMetrics } from '../refresh-due-metrics';
import { db } from '../../../shared/db/client';
import { customerRoutes } from '../customer.routes';
import { customerCrmRoutes } from '../customer-crm.routes';
import { ExportService, ExportSubjectNotFoundError } from '../../rgpd/export.service';
import { ErasureService, ErasureSubjectNotFoundError } from '../../rgpd/erasure.service';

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

  it('isole le repas historique après une correction de numéro et une réattribution', async () => {
    const suffix = String(randomInt(10_000_000)).padStart(7, '0');
    const historicalPhone = '+3360' + suffix;
    const correctedPhone = '+3361' + suffix;
    const createProfile = async (value: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/crm/customers',
        headers: as(restA),
        payload: { phone: value, name: 'Fiche fictive' },
      });
      expect(response.statusCode).toBe(201);
      return response.json().data.id as string;
    };
    const id = await createProfile(historicalPhone);
    const reserve = (customerPhone: string, customerId: string | null, restaurantId = restA) =>
      db.reservation.create({
        data: {
          customerId,
          restaurantId,
          customerPhone,
          reservedAt: new Date(),
          partySize: 2,
          customerName: 'Fiche fictive',
          specialRequests: 'Demande à préserver',
        },
      });
    const historical = await reserve(historicalPhone, id);
    const exporter = new ExportService(db);
    const erasure = new ErasureService(db);
    const readIds = async (subject: string) =>
      (await exporter.exportSubject({ subject })).reservations.map(({ id }) => id);
    const erase = (subject: string) =>
      erasure.eraseSubject({ subject, reason: 'fictif', actor: 'test:p2' });
    expect(await readIds(historicalPhone)).toEqual([historical.id]);

    const { updatedAt } = await db.customer.findUniqueOrThrow({ where: { id } });
    const edited = await app.inject({
      method: 'PATCH',
      url: '/crm/customers/' + id,
      headers: as(restA),
      payload: { phone: correctedPhone, updatedAt: updatedAt.toISOString() },
    });
    expect(edited.statusCode).toBe(200);
    expect(await exporter.exportRestaurantCustomer(restA, id, correctedPhone)).toMatchObject({
      reservations: [{ specialRequests: 'Demande à préserver' }],
    });
    const staleAlias = await db.customerIdentity.create({
      data: {
        restaurantId: restA,
        customerId: id,
        type: 'PHONE',
        value: historicalPhone,
        normalizedValue: historicalPhone,
        verifiedAt: new Date(),
        source: 'TEST_LEGACY',
      },
    });
    await expect(readIds(historicalPhone)).rejects.toBeInstanceOf(ExportSubjectNotFoundError);
    await expect(erase(historicalPhone)).rejects.toBeInstanceOf(ErasureSubjectNotFoundError);
    expect(await readIds(correctedPhone)).toEqual([]);

    await db.customerIdentity.delete({ where: { id: staleAlias.id } });
    const reassigned = await createProfile(historicalPhone);
    const theirBooking = await reserve('0' + historicalPhone.slice(3), reassigned);
    const unlinked = await reserve(historicalPhone, null);
    const current = await reserve(correctedPhone, id);
    const crossSite = await reserve(correctedPhone, id, restB);
    expect((await readIds(historicalPhone)).sort()).toEqual([theirBooking.id, unlinked.id].sort());
    expect(await readIds(correctedPhone)).toEqual([current.id]);

    expect((await erase(historicalPhone)).reservationsAnonymized).toBe(2);
    expect(await db.customer.findUniqueOrThrow({ where: { id } })).toMatchObject({
      phone: correctedPhone,
      archivedAt: null,
    });
    expect((await erase(correctedPhone)).reservationsAnonymized).toBe(1);
    expect(await db.reservation.findUniqueOrThrow({ where: { id: historical.id } })).toMatchObject({
      customerId: id,
      customerPhone: historicalPhone,
      specialRequests: 'Demande à préserver',
    });
    expect(await db.reservation.findUniqueOrThrow({ where: { id: crossSite.id } })).toMatchObject({
      customerId: id,
      specialRequests: 'Demande à préserver',
    });
    for (const booking of [theirBooking, unlinked, current]) {
      expect(await db.reservation.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
        customerId: null,
        customerPhone: null,
        specialRequests: null,
      });
    }
  }, 45_000);

  it('ne transmet pas la fiche si son téléphone change pendant l’export', async () => {
    const suffix = String(randomInt(10_000_000)).padStart(7, '0');
    const before = '+3362' + suffix;
    const after = '+3363' + suffix;
    const { id } = await db.customer.create({
      data: { restaurantId: restA, phone: before, emailNormalized: 'fictif@example.test' },
    });
    let updated = false;
    const racingClient = db.$extends({
      query: {
        customer: {
          async findMany({ args, query }) {
            if (!updated && args.select?.emailNormalized) {
              await db.customer.update({
                where: { id, restaurantId: restA },
                data: { phone: after },
              });
              updated = true;
            }
            return query(args);
          },
        },
      },
    });
    await expect(
      new ExportService(racingClient as unknown as PrismaClient).exportSubject({ subject: before }),
    ).rejects.toBeInstanceOf(ExportSubjectNotFoundError);
    expect(updated).toBe(true);
  });

  it('crée sans fusion, protège les modifications concurrentes et ne transfère aucun accord', async () => {
    const headers = as(restA);
    const payload = {
      name: 'Luc Exemple',
      phone: '06 39 98 00 01',
      email: 'Luc@example.test',
      birthDay: 29,
      birthMonth: 2,
      notes: 'Salle',
    };
    const create = await app.inject({ method: 'POST', url: '/crm/customers', headers, payload });
    expect(create.statusCode, create.body).toBe(201);
    const { id } = create.json().data;
    const url = '/crm/customers/' + id;
    const read = async () => (await app.inject({ method: 'GET', url, headers })).json().data;
    const first = await read();
    expect(first).toMatchObject({
      name: 'Luc Exemple',
      phone: '+33639980001',
      emailNormalized: 'luc@example.test',
      birthMonth: 2,
      birthDay: 29,
      notes: 'Salle',
    });
    expect(await db.marketingPermission.count({ where: { customerId: id } })).toBe(0);
    const duplicate = await app.inject({
      method: 'POST',
      url: '/crm/customers',
      headers,
      payload: { name: 'Intrus', phone: first.phone },
    });
    expect(duplicate.statusCode).toBe(409);
    expect((await read()).name).toBe(first.name);
    const samePhoneAsB = await app.inject({
      method: 'PATCH',
      url,
      headers,
      payload: { phone: bobPhone, updatedAt: first.updatedAt },
    });
    expect(samePhoneAsB.statusCode).toBe(200); // Le même numéro est libre sur A.
    const current = await read();
    expect(current.phone).toBe(bobPhone);
    const other = await app.inject({
      method: 'PATCH',
      url,
      headers: as(restB),
      payload: { name: 'Intrus', updatedAt: current.updatedAt },
    });
    expect(other.statusCode).toBe(404);
    await db.customer.create({
      data: { restaurantId: restA, phone: '0639980003', emailNormalized: 'reserve@example.test' },
    });
    for (const coord of [{ phone: '+33639980003' }, { email: 'Reserve@example.test' }]) {
      const collision = await app.inject({
        method: 'PATCH',
        url,
        headers,
        payload: { ...coord, name: 'Intrus', updatedAt: current.updatedAt },
      });
      expect(collision.statusCode).toBe(409);
      expect((await read()).name).toBe(first.name);
    }
    const restored = await app.inject({
      method: 'PATCH',
      url,
      headers,
      payload: { phone: payload.phone, updatedAt: current.updatedAt },
    });
    expect(restored.statusCode).toBe(200);
    const before = await read();
    const parallel = await Promise.all(
      ['Luc Martin', 'Luc Lambert'].map((name) =>
        app.inject({
          method: 'PATCH',
          url,
          headers,
          payload: { name, updatedAt: before.updatedAt },
        }),
      ),
    );
    expect(parallel.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    await db.marketingPermission.createMany({
      data: [
        { restaurantId: restA, customerId: id, channel: 'SMS', status: 'OPTED_IN', source: 'TEST' },
        {
          restaurantId: restA,
          customerId: id,
          channel: 'EMAIL',
          status: 'OPTED_OUT',
          source: 'TEST',
        },
      ],
    });
    const edit = await app.inject({
      method: 'PATCH',
      url,
      headers,
      payload: {
        name: 'Luc Martin',
        email: 'martin@example.test',
        phone: '+33639980002',
        updatedAt: (await read()).updatedAt,
      },
    });
    expect(edit.statusCode, edit.body).toBe(200);
    expect(
      await db.marketingPermission.findMany({
        where: { customerId: id },
        select: { status: true },
        orderBy: { channel: 'asc' },
      }),
    ).toEqual([{ status: 'UNKNOWN' }, { status: 'OPTED_OUT' }]);
    const pref = await app.inject({
      method: 'PUT',
      url: url + '/preferences/dietary_restrictions',
      headers,
      payload: { value: ['Végétarien', 'Allergie au sésame'] },
    });
    expect(pref.statusCode, pref.body).toBe(200);
    const meal = {
      customerId: id,
      restaurantId: restA,
      partySize: 2,
      reservedAt: new Date('2026-02-01T20:00:00Z'),
      customerName: 'Luc Martin',
      specialRequests: 'Terrasse',
    };
    await db.reservation.createMany({
      data: [
        meal,
        { ...meal, isTest: true },
        { ...meal, restaurantId: restB, specialRequests: 'Privé' },
      ],
    });
    const final = await read();
    expect(final).toMatchObject({
      name: 'Luc Martin',
      phone: '+33639980002',
      emailNormalized: 'martin@example.test',
      notes: 'Salle',
      preferences: [{ value: ['Végétarien', 'Allergie au sésame'] }],
    });
    expect(
      final.identities.map((i: { normalizedValue: string }) => i.normalizedValue).sort(),
    ).toEqual(['+33639980002', 'martin@example.test']);
    expect(final.visitSummary).toMatchObject({ visits: 1, covers365d: expect.any(Number) });
    expect(final.reservations).toEqual([
      expect.objectContaining({ specialRequests: 'Terrasse', partySize: 2 }),
    ]);
  });
  it('protège les coordonnées entre trois canaux et recalcule quand le repas devient passé', async () => {
    const phone = '+33639980004';
    const customer = await db.customer.create({
      data: { restaurantId: restA, phone, name: 'Nom corrigé' },
    });
    const date = new Date('2032-03-28T18:30:00Z');
    for (const [channel, email, days] of [
      ['PHONE', null, -2],
      ['WEB', 'contact@example.test', -1],
      ['ADMIN', 'autre@example.test', 0],
    ] as const) {
      const match = await CustomerService.lookupOrCreate(restA, phone, 'Nom saisi par le canal');
      expect(match.id).toBe(customer.id);
      const meal = await db.reservation.create({
        data: {
          restaurantId: restA,
          customerId: match.id,
          customerPhone: phone,
          customerName: 'Nom saisi',
          customerEmail: email,
          channel,
          partySize: 2,
          reservedAt: new Date(date.getTime() + days * 86400000),
        },
      });
      await CustomerService.recordReservationEvent({
        restaurantId: restA,
        customerId: match.id,
        reservationId: meal.id,
        email,
        eventType: 'RESERVATION_CREATED',
      });
    }
    expect(await db.customer.findUnique({ where: { id: customer.id } })).toMatchObject({
      name: 'Nom corrigé',
      emailNormalized: 'contact@example.test',
    });
    expect(await db.customer.count({ where: { restaurantId: restA, phone } })).toBe(1);
    expect(
      await db.marketingPermission.count({
        where: { restaurantId: restA, customerId: customer.id },
      }),
    ).toBe(0);
    const before = new Date(date.getTime() - 1);
    let metrics = await rebuildCustomerMetricSnapshot({
      restaurantId: restA,
      customerId: customer.id,
      now: before,
    });
    expect(metrics).toMatchObject({ honored365d: 2, covers365d: 4, nextReservationAt: date });
    await refreshDueMetrics(db, new Date(date.getTime() + 1));
    metrics = await db.customerMetricSnapshot.findUniqueOrThrow({
      where: { customerId: customer.id },
    });
    expect(metrics).toMatchObject({ honored365d: 3, covers365d: 6, nextReservationAt: null });
  });
  it('ne stocke que l’adresse gagnante lorsque deux réservations complètent la fiche', async () => {
    const restaurantId = restA;
    const { id: customerId } = await db.customer.create({
      data: { restaurantId, phone: '+33639980005' },
    });
    const results = await Promise.all(
      ['premiere@example.test', 'seconde@example.test'].map((email) =>
        attachBookingEmail({ restaurantId, customerId, email, source: 'RESERVATION' }),
      ),
    );
    expect(results.sort()).toEqual(['EMAIL_MISMATCH', 'OK']);
    const profile = await db.customer.findUniqueOrThrow({
      where: { id: customerId },
      include: { identities: true },
    });
    expect(profile.identities.map((identity) => identity.normalizedValue)).toEqual([
      profile.emailNormalized,
    ]);
  });
});
