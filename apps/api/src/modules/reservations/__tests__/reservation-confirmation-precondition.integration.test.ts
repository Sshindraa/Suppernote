import Fastify from 'fastify';
import { ZodError } from 'zod';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.unmock('@prisma/client');
// Accès : l'en-tête désigne l'établissement ; sans lui, le preHandler refuse (session perdue).
vi.mock('../../../plugins/clerk', () => ({
  requireOrg:
    () =>
    async (
      req: { headers: Record<string, unknown>; restaurantId?: string },
      reply: { status: (code: number) => { send: (body: unknown) => unknown } },
    ) => {
      const restaurantId = req.headers['x-test-restaurant'];
      if (typeof restaurantId !== 'string') return reply.status(403).send({ error: 'Forbidden' });
      req.restaurantId = restaurantId;
    },
}));
import { db } from '../../../shared/db/client';
import { reservationRoutes } from '../reservation.routes';

const enabled =
  process.env.RESERVATION_CONFIRMATION_INT_TESTS === '1' || process.env.AGENTIC_INT_TESTS === '1';

describe.skipIf(!enabled)('confirmation avec précondition sur PostgreSQL', () => {
  const app = Fastify();
  let restaurantId: string;
  let otherRestaurantId: string;
  const at20h = new Date('2099-06-05T18:00:00.000Z');
  const at2030 = new Date('2099-06-05T18:30:00.000Z');
  const read = { startsAt: at20h.toISOString(), partySize: 8 };

  async function restaurant(label: string) {
    const row = await db.restaurant.create({
      data: {
        name: `Local ${label}`,
        slug: `local-confirm-${crypto.randomUUID()}`,
        phoneNumber: `+331${Math.floor(Math.random() * 1e8)}`,
        managerPhone: '+33600000000',
        managerEmail: 'test@example.invalid',
        timezone: 'Europe/Paris',
        openingHours: {},
      },
    });
    return row.id;
  }

  /** Demande en attente de validation humaine, avec un e-mail pour rendre l'envoi observable. */
  async function pending(data: Record<string, unknown> = {}, audit: Record<string, boolean> = {}) {
    const row = await db.reservation.create({
      data: {
        restaurantId,
        customerName: 'Client Test',
        customerEmail: 'client@example.invalid',
        partySize: 8,
        channel: 'ADMIN',
        state: 'PENDING',
        reservedAt: at20h,
        startsAt: at20h,
        ...data,
      },
    });
    await db.reservationAuditLog.create({
      data: {
        event: 'reservation_created',
        reservationId: row.id,
        actor: 'test',
        metadata: { requiresManualValidation: true, ...audit },
      },
    });
    return row.id;
  }

  const patch = (id: string, body: unknown, tenant: string | null = restaurantId) =>
    app.inject({
      method: 'PATCH',
      url: `/reservations/${id}`,
      headers: tenant ? { 'x-test-restaurant': tenant } : {},
      payload: body as Record<string, unknown>,
    });
  const post = (id: string, body: unknown, tenant: string | null = restaurantId) =>
    app.inject({
      method: 'POST',
      url: `/reservations/${id}/confirm`,
      headers: tenant ? { 'x-test-restaurant': tenant } : {},
      payload: body as Record<string, unknown>,
    });
  type Send = (id: string, expected?: unknown) => ReturnType<typeof post>;
  const viaPatch: Send = (id, expected = read) => patch(id, { status: 'CONFIRMED', expected });
  const viaPost: Send = (id, expected = read) => post(id, { expected });

  const row = (id: string) => db.reservation.findUniqueOrThrow({ where: { id } });
  const sent = (id: string) => db.outboxEvent.count({ where: { aggregateId: id } });
  const confirmations = (id: string) =>
    db.reservationAuditLog.count({ where: { reservationId: id, toState: 'CONFIRMED' } });

  /**
   * A lit la demande, B écrit sans valider, A confirme et attend le verrou de ligne, puis B
   * valide. Aucune temporisation : on attend que PostgreSQL signale l'attente de A.
   */
  async function confirmWhileAnotherSessionWrites(
    confirm: Send,
    id: string,
    data: Record<string, unknown>,
  ) {
    let written!: () => void;
    let commit!: () => void;
    const hasWritten = new Promise<void>((resolve) => (written = resolve));
    const mayCommit = new Promise<void>((resolve) => (commit = resolve));
    const sessionB = db.$transaction(
      async (tx) => {
        await tx.reservation.update({ where: { id }, data });
        written();
        await mayCommit;
      },
      { timeout: 20_000 },
    );
    await hasWritten;
    const sessionA = confirm(id).then((response) => response);
    await vi.waitFor(async () => {
      const [{ waiting }] = await db.$queryRaw<[{ waiting: bigint }]>`
        SELECT count(*) AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      expect(Number(waiting)).toBeGreaterThan(0);
    });
    commit();
    await sessionB;
    return sessionA;
  }

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL!).hostname))
      throw new Error('Local PostgreSQL required');
    restaurantId = await restaurant('confirm');
    otherRestaurantId = await restaurant('other');
    app.setErrorHandler((error, _request, reply) =>
      reply.status(error instanceof ZodError ? 400 : 500).send({ error: 'ERROR' }),
    );
    await app.register(reservationRoutes);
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

  describe.each([
    ['PATCH avec précondition', viaPatch],
    ['POST /confirm', viaPost],
  ])('%s', (_, confirm) => {
    it.each([
      ['l’heure', { startsAt: at2030, reservedAt: at2030 }],
      ['la taille seule', { partySize: 6 }],
    ])('refuse quand une autre session change %s pendant la confirmation', async (_, change) => {
      const id = await pending();
      const response = await confirmWhileAnotherSessionWrites(confirm, id, change);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'RESERVATION_CHANGED' });
      expect(await row(id)).toMatchObject({ ...change, state: 'PENDING' });
      expect(await sent(id)).toBe(0);
      expect(await confirmations(id)).toBe(0);
    });

    it('distingue une demande annulée pendant la confirmation', async () => {
      const id = await pending();
      const response = await confirmWhileAnotherSessionWrites(confirm, id, {
        state: 'CANCELLED',
        status: 'CANCELLED',
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'RESERVATION_ALREADY_PROCESSED' });
      expect((await row(id)).state).toBe('CANCELLED');
      expect(await sent(id)).toBe(0);
    });

    it('confirmation faite ailleurs, mêmes faits : succès sans second effet', async () => {
      const id = await pending();
      const response = await confirmWhileAnotherSessionWrites(confirm, id, {
        state: 'CONFIRMED',
        status: 'CONFIRMED',
      });
      expect(response.statusCode).toBe(200);
      expect(await sent(id)).toBe(0);
      expect(await confirmations(id)).toBe(0);
    });

    it('confirmation faite ailleurs avec d’autres faits : modification signalée', async () => {
      const id = await pending();
      const response = await confirmWhileAnotherSessionWrites(confirm, id, {
        state: 'CONFIRMED',
        status: 'CONFIRMED',
        partySize: 6,
      });
      expect(response.json()).toMatchObject({ code: 'RESERVATION_CHANGED' });
      expect((await row(id)).partySize).toBe(6);
    });

    it('confirme une demande inchangée, une seule fois malgré un double envoi', async () => {
      const id = await pending();
      const [first, second] = await Promise.all([confirm(id), confirm(id)]);
      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      expect((await row(id)).state).toBe('CONFIRMED');
      expect(await confirmations(id)).toBe(1);
      const queued = await sent(id);
      expect(queued).toBeGreaterThan(0);
      expect((await confirm(id)).statusCode).toBe(200);
      expect(await sent(id)).toBe(queued);
    });

    it('compare des instants et l’heure effective, sans startsAt comme avec', async () => {
      const offset = await pending();
      expect(
        (await confirm(offset, { startsAt: '2099-06-05T20:00:00+02:00', partySize: 8 })).statusCode,
      ).toBe(200);
      const legacy = await pending({ startsAt: null });
      expect((await confirm(legacy)).statusCode).toBe(200);
      const moved = await pending({ startsAt: at2030 });
      expect((await confirm(moved)).json()).toMatchObject({ code: 'RESERVATION_CHANGED' });
      const oneSecond = await pending({ startsAt: new Date(at20h.getTime() + 1000) });
      expect((await confirm(oneSecond)).json()).toMatchObject({ code: 'RESERVATION_CHANGED' });
    });

    it('refuse une heure dépassée', async () => {
      const past = new Date('2020-06-05T18:00:00.000Z');
      const id = await pending({ startsAt: past, reservedAt: past });
      const response = await confirm(id, { startsAt: past.toISOString(), partySize: 8 });
      expect(response.json()).toMatchObject({ code: 'RESERVATION_TIME_PASSED' });
      expect((await row(id)).state).toBe('PENDING');
      expect(await sent(id)).toBe(0);
    });

    it('garde le refus d’une empreinte bancaire en attente', async () => {
      const id = await pending({}, { awaitingCardGuarantee: true });
      const response = await confirm(id);
      expect(response.json()).toMatchObject({ code: 'GUARANTEE_PENDING' });
      expect((await row(id)).state).toBe('PENDING');
      expect(await sent(id)).toBe(0);
    });
  });

  it('laisse le contrat des autres clients inchangé', async () => {
    const id = await pending({ partySize: 6 });
    expect((await patch(id, { status: 'CONFIRMED' })).statusCode).toBe(200);
    expect((await row(id)).state).toBe('CONFIRMED');
  });

  it('n’accepte la précondition que pour une confirmation seule', async () => {
    const id = await pending();
    for (const body of [
      { status: 'CANCELLED', expected: read },
      { status: 'CONFIRMED', partySize: 6, expected: read },
      { expected: read },
      { status: 'CONFIRMED', expected: { startsAt: read.startsAt } },
    ]) {
      expect((await patch(id, body)).statusCode).toBe(400);
    }
    expect((await row(id)).state).toBe('PENDING');
  });

  it('POST /confirm exige les faits, et rien d’autre', async () => {
    const id = await pending();
    for (const body of [
      undefined,
      {},
      { expected: {} },
      { expected: { startsAt: read.startsAt } },
      { expected: { partySize: 8 } },
      { expected: { startsAt: 'demain', partySize: 8 } },
      { expected: { startsAt: read.startsAt, partySize: '8' } },
      { expected: { startsAt: read.startsAt, partySize: 0 } },
      { expected: { ...read, extra: 1 } },
      { expected: read, status: 'CONFIRMED' },
      { expected: read, partySize: 6 },
      { status: 'CANCELLED', expected: read },
    ]) {
      expect((await post(id, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await row(id)).state).toBe('PENDING');
    expect(await sent(id)).toBe(0);
  });

  it('POST /confirm ne confirme ni ne révèle rien à un autre établissement', async () => {
    const id = await pending();
    for (const [tenant, status] of [
      [null, 403],
      [otherRestaurantId, 404],
    ] as const) {
      const response = await post(id, { expected: read }, tenant);
      expect(response.statusCode).toBe(status);
      expect(response.body).not.toMatch(/RESERVATION_|Client Test|partySize/);
    }
    expect((await row(id)).state).toBe('PENDING');
  });

  it('les deux routes appelées en même temps : une seule confirmation, aucun doublon', async () => {
    const id = await pending();
    const responses = await Promise.all([viaPost(id), viaPost(id), viaPatch(id), viaPost(id)]);
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200, 200, 200]);
    expect(await confirmations(id)).toBe(1);
    const events = await db.outboxEvent.findMany({ where: { aggregateId: id } });
    expect(new Set(events.map((event) => event.eventType)).size).toBe(events.length);
    expect(responses[0].json()).toMatchObject({ id, state: 'CONFIRMED', status: 'CONFIRMED' });
  });

  it('ne révèle rien sans accès ni à un autre établissement', async () => {
    const id = await pending({ partySize: 6 });
    for (const tenant of [null, otherRestaurantId]) {
      const response = await patch(id, { status: 'CONFIRMED', expected: read }, tenant);
      expect(response.statusCode).not.toBe(200);
      expect(response.body).not.toMatch(/RESERVATION_|Client Test|partySize/);
    }
    expect((await row(id)).state).toBe('PENDING');
  });
});
