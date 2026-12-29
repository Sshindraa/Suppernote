import Fastify from 'fastify';
import { ZodError } from 'zod';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.unmock('@prisma/client');
vi.mock('../../../plugins/clerk', () => ({
  requireOrg:
    () =>
    async (
      req: { headers: Record<string, unknown>; restaurantId?: string; siteRole?: string },
      reply: { status: (code: number) => { send: (body: unknown) => unknown } },
    ) => {
      const restaurantId = req.headers['x-test-restaurant'];
      if (typeof restaurantId !== 'string') return reply.status(403).send({ error: 'Forbidden' });
      req.restaurantId = restaurantId;
      req.siteRole = String(req.headers['x-test-role'] ?? 'OWNER');
    },
}));
import { db } from '../../../shared/db/client';
import { reservationRoutes } from '../reservation.routes';

const enabled =
  process.env.RESERVATION_CONFIRMATION_INT_TESTS === '1' || process.env.AGENTIC_INT_TESTS === '1';

/** « Marquer absent » depuis une vue périmée : un autre appareil a agi entre-temps. */
describe.skipIf(!enabled)('absence avec précondition sur PostgreSQL', () => {
  const app = Fastify();
  let restaurantId: string;
  let otherRestaurantId: string;
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const at = hoursAgo(2);

  async function restaurant(label: string) {
    const row = await db.restaurant.create({
      data: {
        name: `Local ${label}`,
        slug: `local-no-show-${crypto.randomUUID()}`,
        phoneNumber: `+331${Math.floor(Math.random() * 1e8)}`,
        managerPhone: '+33600000000',
        managerEmail: 'test@example.invalid',
        timezone: 'Europe/Paris',
        openingHours: {},
      },
    });
    return row.id;
  }

  async function booking(data: Record<string, unknown> = {}) {
    const row = await db.reservation.create({
      data: {
        restaurantId,
        customerName: 'Client Test',
        partySize: 2,
        channel: 'ADMIN',
        state: 'CONFIRMED',
        status: 'CONFIRMED',
        reservedAt: at,
        startsAt: at,
        ...data,
      },
    });
    return row.id;
  }

  const send = (
    method: 'PATCH' | 'POST',
    url: string,
    body: unknown,
    tenant = restaurantId,
    role = 'OWNER',
  ) =>
    app.inject({
      method,
      url,
      headers: { 'x-test-restaurant': tenant, 'x-test-role': role },
      payload: body as Record<string, unknown>,
    });
  const noShow = (id: string, expected: unknown, tenant?: string) =>
    send('POST', `/reservations/${id}/no-show`, { expected }, tenant);
  const read = { state: 'CONFIRMED', startsAt: at.toISOString() };
  const stateOf = async (id: string) =>
    (await db.reservation.findUniqueOrThrow({ where: { id } })).state;
  const audits = (id: string) =>
    db.reservationAuditLog.count({ where: { reservationId: id, event: 'reservation_no_show' } });
  // « B installe les clients » : écrit directement, comme un autre appareil l'aurait fait.
  const seatElsewhere = (id: string) =>
    db.reservation.update({ where: { id }, data: { state: 'SEATED', status: 'SEATED' } });

  beforeAll(async () => {
    app.setErrorHandler((error, _req, reply) =>
      reply.status(error instanceof ZodError ? 400 : 500).send({ error: String(error) }),
    );
    await app.register(reservationRoutes);
    restaurantId = await restaurant('A');
    otherRestaurantId = await restaurant('B');
  });

  afterAll(async () => {
    const restaurantIds = { in: [restaurantId, otherRestaurantId] };
    const where = { restaurantId: restaurantIds };
    const reservations = await db.reservation.findMany({ where, select: { id: true } });
    const ids = reservations.map(({ id }) => id);
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: ids } } });
    await db.reservationPayment.deleteMany({ where });
    await db.reservationPaymentPolicy.deleteMany({ where });
    // Le journal est append-only : seule la purge des réservations test anciennes peut l'effacer.
    await db.reservation.updateMany({ where, data: { isTest: true, createdAt: new Date(0) } });
    await db.reservationAuditLog.deleteMany({ where: { reservationId: { in: ids } } });
    await db.reservation.deleteMany({ where: { ...where, isTest: true } });
    await db.restaurant.deleteMany({ where: { id: restaurantIds } });
    await app.close();
  });

  it('le PATCH d’une vue périmée ne marque plus absente une table installée', async () => {
    const id = await booking();
    await seatElsewhere(id);
    const res = await send('PATCH', `/reservations/${id}`, { status: 'NO_SHOW' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'PRESENCE_ATTESTED' });
    expect(await stateOf(id)).toBe('SEATED');
  });

  it('« Venu » au journal : refus explicite, puis correction demandée', async () => {
    const id = await booking();
    await db.reservationAuditLog.create({
      data: {
        event: 'attendance_attested',
        reservationId: id,
        actor: 'test',
        metadata: { answer: 'came', startsAt: read.startsAt },
      },
    });
    const refused = await noShow(id, read);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'PRESENCE_ATTESTED' });
    const forced = await send('POST', `/reservations/${id}/no-show`, {
      expected: read,
      contradictsPresence: true,
    });
    expect(forced.statusCode).toBe(200);
    expect(await stateOf(id)).toBe('NO_SHOW');
  });

  it('STAFF et lecture seule ne forcent jamais une absence', async () => {
    const id = await booking();
    for (const role of ['STAFF', 'READ_ONLY']) {
      const res = await send(
        'POST',
        `/reservations/${id}/no-show`,
        {
          expected: read,
          contradictsPresence: true,
        },
        restaurantId,
        role,
      );
      expect(res.statusCode).toBe(403);
    }
    expect(await stateOf(id)).toBe('CONFIRMED');
  });

  it('installée entre-temps : la route dédiée refuse sans rien écrire', async () => {
    const id = await booking();
    await seatElsewhere(id);
    const res = await noShow(id, read);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'RESERVATION_CHANGED' });
    expect(await stateOf(id)).toBe('SEATED');
    expect(await audits(id)).toBe(0);
  });

  it('déplacée entre deux horaires passés : refusé sans rien écrire', async () => {
    const id = await booking();
    await db.reservation.update({ where: { id }, data: { startsAt: hoursAgo(1) } });
    const res = await noShow(id, read);
    expect(res.statusCode).toBe(409);
    expect(await stateOf(id)).toBe('CONFIRMED');
    expect(await audits(id)).toBe(0);
  });

  it('vue à jour : une seule absence, même avec deux envois simultanés', async () => {
    const id = await booking();
    const replies = await Promise.all([noShow(id, read), noShow(id, read)]);
    expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 409]);
    expect(await stateOf(id)).toBe('NO_SHOW');
    expect(await audits(id)).toBe(1);
  });

  it('table installée relue telle quelle : l’absence exceptionnelle reste permise', async () => {
    const id = await booking({ state: 'SEATED', status: 'SEATED' });
    const res = await noShow(id, { ...read, state: 'SEATED' });
    expect(res.statusCode).toBe(200);
    expect(await stateOf(id)).toBe('NO_SHOW');
  });

  it('avant l’heure : la règle métier refuse toujours', async () => {
    const later = new Date(Date.now() + 3_600_000);
    const id = await booking({ reservedAt: later, startsAt: later });
    const res = await noShow(id, { state: 'CONFIRMED', startsAt: later.toISOString() });
    expect(res.statusCode).toBe(409);
    expect(await stateOf(id)).toBe('CONFIRMED');
  });

  it('isolation, corps incomplet ou élargi : rien n’est écrit', async () => {
    const id = await booking();
    expect((await noShow(id, read, otherRestaurantId)).statusCode).toBe(404);
    expect((await send('POST', `/reservations/${id}/no-show`, {})).statusCode).toBe(400);
    expect(
      (await send('POST', `/reservations/${id}/no-show`, { expected: read, status: 'CANCELLED' }))
        .statusCode,
    ).toBe(400);
    expect(await stateOf(id)).toBe('CONFIRMED');
  });
});
