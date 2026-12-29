import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioReading } from '../types';
import { studioReadingRoutes } from '../studio.routes';

vi.unmock('@prisma/client');

// La politique de rôles est la vraie ; seule l'identité vient des en-têtes.
vi.mock('../../../plugins/clerk', async () => {
  const { evaluateRolePolicy } = await import('../../restaurants/role-policy');
  return {
    requireOrg: () => async (req: never, reply: never) => {
      const request = req as {
        headers: Record<string, string>;
        method: string;
        routeOptions: { url: string };
        restaurantId?: string;
        userId?: string;
        siteRole?: string;
      };
      request.restaurantId = request.headers['x-test-restaurant-id'];
      request.userId = request.headers['x-test-user'] ?? 'gerante';
      request.siteRole = request.headers['x-test-role'] ?? 'OWNER';
      const decision = evaluateRolePolicy({
        role: request.siteRole as never,
        method: request.method,
        route: request.routeOptions.url,
      });
      if (!decision.allowed) {
        const refused = reply as { status: (code: number) => { send: (body: unknown) => unknown } };
        return refused.status(403).send({ error: decision.code });
      }
    },
  };
});

// Base locale jetable uniquement. Aucune file, aucun envoi.
const run = process.env.AGENTIC_INT_TESTS === '1';
if (run && !['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('Marketing studio decision integration tests require a local database');
}

const DAY = 86_400_000;
const NOW = new Date('2030-03-11T09:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * DAY);

describe.skipIf(!run)('Choix « Garder », sur PostgreSQL', () => {
  const prisma = new PrismaClient();
  const created: string[] = [];
  let app: FastifyInstance;
  let restaurantId: string;
  let serial = 0;

  beforeAll(async () => {
    app = Fastify();
    await app.register(studioReadingRoutes);
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    restaurantId = await restaurant();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    const where = { restaurantId: { in: created } };
    await prisma.marketingCampaign.deleteMany({ where });
    await prisma.reservation.deleteMany({ where });
    await prisma.customer.deleteMany({ where });
    await prisma.restaurant.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
    await app.close();
  });

  const menu = (price: string) => ({
    menu: [{ name: 'Plats', image: '', dishes: [{ name: 'Parmentier', price }] }],
  });

  async function restaurant() {
    const id = 'choix-it-' + randomUUID();
    created.push(id);
    await prisma.restaurant.create({
      data: {
        id,
        slug: id,
        name: 'Maison fictive',
        plan: 'PREMIUM',
        openingHours: {},
        managerEmail: 'gerant@recette.localhost',
        managerPhone: '+33639980003',
        phoneNumber: id,
      },
    });
    await prisma.connectSite.create({ data: { restaurantId: id, published: menu('19') } });
    vi.stubEnv('MARKETING_STUDIO_RESTAURANT_IDS', created.join(','));
    return id;
  }

  async function clients(count: number) {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const n = serial++;
      const { id } = await prisma.customer.create({
        data: {
          restaurantId,
          phone: `+3363998${String(n).padStart(4, '0')}`,
          emailNormalized: `c${n}-${restaurantId}@recette.localhost`,
          name: 'Fictif',
        },
      });
      await prisma.marketingPermission.create({
        data: {
          restaurantId,
          customerId: id,
          channel: 'EMAIL',
          status: 'OPTED_IN',
          source: 'INTEGRATION_TEST',
          consentedAt: new Date('2028-01-01'),
        },
      });
      ids.push(id);
    }
    return ids;
  }

  const member = (customerId: string) => ({
    customerId,
    audienceVersion: 1,
    inclusionReason: 'CHANNEL_OPT_IN',
    capturedAt: NOW,
    snapshot: {},
  });

  async function campaign(name: string, members: string[], day: number, price?: string) {
    const { id } = await prisma.marketingCampaign.create({
      data: {
        restaurantId,
        name,
        objective: 'Test',
        channel: 'EMAIL',
        status: 'SCHEDULED',
        scheduledAt: at(day),
        subject: name,
        bodyTemplate: `Bonjour${price ? `, ${price} €` : ''} {{unsubscribeUrl}}`,
        createdByHash: 'x',
        audienceCount: members.length,
        audienceMembers: { create: members.map(member) },
        ...(price && { visual: { create: { house: { headline: 'Parmentier' } } } }),
      },
    });
    return id;
  }

  const call = (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    headers: Record<string, string> = {},
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: { 'x-test-restaurant-id': restaurantId, ...headers },
      ...(payload && { payload }),
    });

  const read = async (headers?: Record<string, string>) =>
    (await call('GET', '/marketing/studio', headers)).json().data as StudioReading;
  const proposals = (reading: StudioReading) =>
    [reading.main, ...reading.decisions].filter((p) => p !== null);
  const engagement = (reading: StudioReading, id: string) =>
    [...reading.upcoming, ...reading.drafts].find((e) => e.id === id)!;
  const priceFinding = (reading: StudioReading, id: string) =>
    engagement(reading, id).findings.find((f) => f.price);
  const conflictsOn = (reading: StudioReading, id: string) =>
    proposals(reading).flatMap((p) => (p.details.conflict?.b.id === id ? p.details.conflict : []));
  const keep = (campaignId: string, decision: object, headers?: Record<string, string>) =>
    call('POST', '/marketing/studio/decisions', headers, { campaignId, ...decision });
  const undo = (campaignId: string, ref: { kind: string; subject: string }, headers = {}) =>
    call(
      'DELETE',
      `/marketing/studio/decisions?campaignId=${campaignId}&kind=${ref.kind}&subject=${encodeURIComponent(ref.subject)}`,
      headers,
    );
  const rows = () =>
    prisma.marketingStudioDecision.findMany({ where: { campaign: { restaurantId } } });

  async function priced() {
    const id = await campaign('Parmentier du soir', await clients(2), 2, '18');
    return { id, ref: priceFinding(await read(), id)!.decision! };
  }

  /** Trois annonces à un jour d'écart, mêmes clients : A-B, A-C et B-C se disputent le public. */
  async function three() {
    const people = await clients(4);
    const a = await campaign('A', people, 1);
    const b = await campaign('B', people, 2);
    const c = await campaign('C', people, 3);
    return { a, b, c, people };
  }

  it('prix gardé : la question disparaît, reste consultable, sans toucher à l’annonce', async () => {
    const { id, ref } = await priced();
    const before = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id } });

    expect((await keep(id, ref)).statusCode).toBe(200);

    // La relecture d'un autre membre, sur un autre appareil, voit la même chose.
    const reading = await read({ 'x-test-user': 'second' });
    expect(priceFinding(reading, id)).toBeUndefined();
    expect(proposals(reading)).toEqual([]);
    expect(engagement(reading, id).state).toBe('PROGRAMMEE');
    expect(engagement(reading, id).kept).toEqual([
      expect.objectContaining({ kind: 'PRIX', label: '18 € gardé, la carte indique 19 €.' }),
    ]);
    const after = await prisma.marketingCampaign.findUniqueOrThrow({ where: { id } });
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(await rows()).toEqual([expect.objectContaining({ circumstances: ref.circumstances })]);
  });

  it('la carte change ensuite : la question revient, et l’ancien choix est refusé', async () => {
    const { id, ref } = await priced();
    await keep(id, ref);

    await prisma.connectSite.update({
      where: { restaurantId },
      data: { published: menu('22') },
    });

    const reading = await read();
    expect(priceFinding(reading, id)!.price!.current).toBe('22');
    expect(engagement(reading, id).kept).toEqual([]);
    const late = await keep(id, ref);
    expect(late.statusCode).toBe(409);
    expect(late.json()).toEqual({ error: 'CIRCONSTANCES_CHANGEES' });
  });

  it('trois annonces : garder les dates face à A ne dit rien du public partagé avec B', async () => {
    const { a, b, c } = await three();
    const before = await read();
    const [againstA, againstB] = conflictsOn(before, c);
    expect([againstA!.a.id, againstB!.a.id]).toEqual([a, b]);

    expect((await keep(c, againstA!.decision!)).statusCode).toBe(200);

    const reading = await read();
    expect(conflictsOn(reading, c).map((x) => x.a.id)).toEqual([b]);
    expect(conflictsOn(reading, b).map((x) => x.a.id)).toEqual([a]);
    expect(engagement(reading, c).kept).toEqual([
      expect.objectContaining({ subject: a, label: expect.stringContaining('« A »') }),
    ]);
  });

  it('même nombre de destinataires, personnes différentes : la question revient', async () => {
    const { b, c, people } = await three();
    const [, fromB] = conflictsOn(await read(), c);
    await keep(c, fromB!.decision!);
    const [newcomer] = await clients(1);
    const replace = (campaignId: string, from: string, to: string) =>
      prisma.campaignAudienceMember.updateMany({
        where: { campaignId, customerId: from },
        data: { customerId: to },
      });

    await replace(b, people[0]!, newcomer!);
    await replace(c, people[0]!, newcomer!);

    const reading = await read();
    expect(conflictsOn(reading, c).map((x) => x.a.id)).toContain(b);
  });

  it('l’ordre des destinataires et une nouvelle réservation ne reposent pas la question', async () => {
    const { c, people } = await three();
    const [fromA] = conflictsOn(await read(), c);
    await keep(c, fromA!.decision!);

    await prisma.campaignAudienceMember.deleteMany({ where: { campaignId: c } });
    await prisma.campaignAudienceMember.createMany({
      data: [...people].reverse().map((id) => ({ ...member(id), campaignId: c })),
    });
    await prisma.reservation.create({
      data: {
        restaurantId,
        customerId: people[0]!,
        customerName: 'Fictif',
        partySize: 2,
        reservedAt: at(2),
        startsAt: at(2),
        createdAt: NOW,
      },
    });

    expect(engagement(await read(), c).kept).toHaveLength(1);
  });

  it('une date déplacée redemande une vérification', async () => {
    const { a, c } = await three();
    const [fromA] = conflictsOn(await read(), c);
    await keep(c, fromA!.decision!);

    await prisma.marketingCampaign.update({
      where: { id: a },
      data: { scheduledAt: new Date(at(1).getTime() + 3_600_000) },
    });

    expect(conflictsOn(await read(), c).map((x) => x.a.id)).toContain(a);
  });

  it('double clic, réponse perdue et deux responsables : une seule ligne, aucune erreur', async () => {
    const { id, ref } = await priced();

    const answers = await Promise.all(
      ['gerante', 'gerante', 'second', 'second', 'gerante'].map((user) =>
        keep(id, ref, { 'x-test-user': user }),
      ),
    );

    expect(answers.map((a) => a.statusCode)).toEqual([200, 200, 200, 200, 200]);
    expect(await rows()).toHaveLength(1);
  });

  it('un choix se retire, deux fois sans effet, et la question revient', async () => {
    const { id, ref } = await priced();
    await keep(id, ref);

    expect((await undo(id, ref)).statusCode).toBe(200);
    expect((await undo(id, ref)).statusCode).toBe(200);

    expect(priceFinding(await read(), id)!.decision).toEqual(ref);
    expect(await rows()).toEqual([]);
  });

  it('la lecture seule voit le choix et ne change rien', async () => {
    const { id, ref } = await priced();
    const reader = { 'x-test-role': 'READ_ONLY' };
    expect((await keep(id, ref, reader)).statusCode).toBe(403);
    await keep(id, ref);

    expect((await undo(id, ref, reader)).statusCode).toBe(403);
    expect((await keep(id, ref, { 'x-test-role': 'STAFF' })).statusCode).toBe(403);

    expect(engagement(await read(reader), id).kept).toHaveLength(1);
  });

  it('un autre établissement ne peut ni enregistrer ni retirer ce choix', async () => {
    const { id, ref } = await priced();
    await keep(id, ref);
    const mine = restaurantId;
    const other = { 'x-test-restaurant-id': await restaurant() };

    expect((await keep(id, ref, other)).statusCode).toBe(409);
    expect((await undo(id, ref, other)).statusCode).toBe(200);
    expect((await read(other)).upcoming).toEqual([]);

    restaurantId = mine;
    expect(await rows()).toHaveLength(1);
  });

  it('Studio désactivé : les routes se ferment, les annonces restent telles quelles', async () => {
    const { id, ref } = await priced();
    await keep(id, ref);
    const before = await prisma.marketingCampaign.findMany({ where: { restaurantId } });

    vi.stubEnv('MARKETING_STUDIO_RESTAURANT_IDS', '');

    expect((await call('GET', '/marketing/studio')).statusCode).toBe(404);
    expect((await keep(id, ref)).statusCode).toBe(404);
    expect((await undo(id, ref)).statusCode).toBe(404);
    expect(await prisma.marketingCampaign.findMany({ where: { restaurantId } })).toEqual(before);
    expect(await rows()).toHaveLength(1);
  });

  it('dates gardées : plus de question, mais « aucun destinataire prévu » reste, avec sa cause', async () => {
    const { a, b, c } = await three();
    for (const conflict of conflictsOn(await read(), c)) await keep(c, conflict.decision!);

    const reading = await read();
    expect(conflictsOn(reading, c)).toEqual([]);
    const audience = engagement(reading, c).audience!;
    expect(audience).toMatchObject({ reachable: 4, expected: 0, takenBy: ['A'] });
    expect(engagement(reading, c).limit!.options.find((o) => o.code === 'REPORTER')!.at).toEqual(
      expect.any(String),
    );
    expect(engagement(reading, b).audience).toMatchObject({ expected: 0, takenBy: ['A'] });
    expect(engagement(reading, a).audience).toMatchObject({ expected: 4 });
    expect(engagement(reading, a).audience!.takenBy).toBeUndefined();
  });

  it.each([
    ['annulée', { status: 'CANCELLED' as const }],
    ['déplacée', { scheduledAt: at(20) }],
  ])('la première annonce %s : la prévision est recalculée', async (_, change) => {
    const people = await clients(3);
    const first = await campaign('Première', people, 1);
    const second = await campaign('Seconde', people, 2);
    expect(engagement(await read(), second).audience).toMatchObject({ expected: 0 });

    await prisma.marketingCampaign.update({ where: { id: first }, data: change });

    const audience = engagement(await read(), second).audience!;
    expect(audience).toMatchObject({ reachable: 3, expected: 3 });
    expect(audience.takenBy).toBeUndefined();
  });

  it('public écarté par les règles : chaque motif est compté, ce n’est pas un public vide', async () => {
    const [left, excluded] = await clients(2);
    const id = await campaign('Personne', [left!, excluded!], 2);
    await prisma.marketingPermission.updateMany({
      where: { customerId: left! },
      data: { status: 'OPTED_OUT' },
    });
    await prisma.marketingSuppression.create({
      data: { restaurantId, customerId: excluded!, reason: 'MANUAL', source: 'INTEGRATION_TEST' },
    });
    const empty = await campaign('Vide', [], 3);

    const reading = await read();
    expect(engagement(reading, id).audience).toMatchObject({
      captured: 2,
      reachable: 0,
      excluded: { désinscrit: 1, 'exclu des envois': 1 },
    });
    expect(engagement(reading, id).findings.map((f) => f.code)).toContain('PLUS_PERSONNE');
    expect(engagement(reading, empty).audience).toEqual({
      captured: 0,
      reachable: 0,
      excluded: {},
    });
  });
});
