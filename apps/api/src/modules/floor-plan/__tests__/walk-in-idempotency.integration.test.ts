/**
 * PostgreSQL-only proof : plusieurs appareils et une connexion instable ne créent jamais deux
 * installations, n'en font pas réapparaître une annulée et ne rendent jamais celle d'un autre groupe.
 *
 * Vraies transactions, base jetable, profil `AGENTIC_INT_TESTS=1`. Pas de nettoyage : le journal
 * d'audit est en ajout seul, chaque test crée donc son propre restaurant.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@prisma/client');

import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testReservationScopeExtension } from '../../../shared/db/test-reservation-scope';
import * as observability from '../../../shared/observability/reservation-contract';
import { AuditLogService } from '../../agentic-reservations/core/audit-log.service';
import { HoldService } from '../../agentic-reservations/core/hold.service';
import { IdempotencyService } from '../../agentic-reservations/core/idempotency.service';
import { PrismaIdempotencyStore } from '../../agentic-reservations/core/prisma-store';
import { ReservationService } from '../../agentic-reservations/core/reservation.service';
import { purgeTestReservations } from '../../reservations/test-reservation-purge';
import { CapacityAwareAvailabilityService } from '../availability-capacity-aware.service';
import { FloorPlanService } from '../floor-plan.service';
import { TableAllocationService } from '../table-allocation.service';

const describeIntegration = process.env.AGENTIC_INT_TESTS === '1' ? describe : describe.skip;

describeIntegration('client sans réservation : envois répétés et simultanés — PostgreSQL', () => {
  // Deux clients : deux instances de l'API, chacune avec ses connexions.
  const raw = new PrismaClient();
  const prisma = raw.$extends(testReservationScopeExtension as never) as unknown as PrismaClient;
  const other = new PrismaClient();
  const floorPlans = new FloorPlanService(prisma);
  const otherInstance = new FloorPlanService(other);
  const tables = new TableAllocationService(prisma);
  const audit = new AuditLogService(prisma);
  const reservations = new ReservationService(
    prisma,
    audit,
    new HoldService(prisma, audit),
    new IdempotencyService(new PrismaIdempotencyStore(prisma)),
  );
  const invalidate = vi
    .spyOn(CapacityAwareAvailabilityService, 'invalidateAvailability')
    .mockResolvedValue(undefined);
  const observe = vi.spyOn(observability, 'observeReservationMutation');

  type Room = { restaurantId: string; t1: string; t2: string };
  let room: Room;

  async function createRoom(): Promise<Room> {
    const id = `walk-in-key-${randomUUID()}`;
    await prisma.restaurant.create({
      data: {
        id,
        name: 'Chez Deux Tables',
        slug: id,
        managerPhone: '+33600000000',
        managerEmail: 'walk-in@example.com',
        phoneNumber: `+331${Math.floor(Math.random() * 1e8)
          .toString()
          .padStart(8, '0')}`,
        timezone: 'Europe/Paris',
        openingHours: {},
        floorPlans: {
          create: {
            isDefault: true,
            isActive: true,
            tables: {
              create: ['T1', 'T2'].map((name) => ({ name, capacity: 4, minCapacity: 1 })),
            },
          },
        },
      },
    });
    const [t1, t2] = await prisma.table.findMany({
      where: { floorPlan: { restaurantId: id } },
      orderBy: { name: 'asc' },
    });
    return { restaurantId: id, t1: t1.id, t2: t2.id };
  }

  const seat = (
    idempotencyKey: string,
    over: Partial<{
      restaurantId: string;
      tableId: string;
      partySize: number;
      customerName: string;
      actorUserId: string;
    }> = {},
    service = floorPlans,
  ) =>
    service.createWalkIn({
      restaurantId: room.restaurantId,
      tableId: room.t1,
      partySize: 4,
      idempotencyKey,
      ...over,
    });

  const manager = { userId: 'manager', role: 'MANAGER' as const };
  const lea = { userId: 'lea', role: 'STAFF' as const };
  const sam = { userId: 'sam', role: 'STAFF' as const };

  const release = (reservationId: string) =>
    reservations.transitionState({
      reservationId,
      restaurantId: room.restaurantId,
      toState: 'HONORED',
      actor: room.restaurantId,
    });

  /** Ce que le restaurant voit et compte : lignes, journal, mutations et disponibilités. */
  const totals = async (restaurantId = room.restaurantId) => ({
    rows: await raw.reservation.count({ where: { restaurantId } }),
    counted: await prisma.reservation.count({ where: { restaurantId } }),
    seatedAudits: await raw.reservationAuditLog.count({
      where: { event: 'reservation_seated', actor: restaurantId },
    }),
    mutations: observe.mock.calls.filter(([o]) => o.source === 'walk_in' && o.mutated).length,
    invalidations: invalidate.mock.calls.filter(([id]) => id === restaurantId).length,
  });
  const ONE = { rows: 1, counted: 1, seatedAudits: 1, mutations: 1, invalidations: 1 };

  beforeEach(async () => {
    room = await createRoom();
    invalidate.mockClear();
    observe.mockClear();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await Promise.all([raw.$disconnect(), other.$disconnect()]);
  });

  it('réponse perdue : le second envoi rend la même installation, qui reste annulable', async () => {
    const key = randomUUID();
    const placed = await seat(key);
    // Même groupe : un nom absent et le nom par défaut, espaces compris, sont la même demande.
    expect(await seat(key, { customerName: ' Sans  réservation ' })).toEqual(placed);
    expect(await totals()).toEqual(ONE);

    await floorPlans.cancelWalkIn(room.restaurantId, placed.id, manager);
    expect((await totals()).counted).toBe(0);
  });

  it('dix envois simultanés sur deux instances : une seule installation', async () => {
    const key = randomUUID();
    const placed = await Promise.all(
      Array.from({ length: 10 }, (_, i) => seat(key, {}, i % 2 ? otherInstance : floorPlans)),
    );
    expect(new Set(placed.map((p) => p.id)).size).toBe(1);
    expect(await totals()).toEqual(ONE);
  });

  it('même clé, contenus différents : conflit explicite, en série comme en simultané', async () => {
    const key = randomUUID();
    const outcomes = await Promise.allSettled([
      seat(key),
      seat(key, { tableId: room.t2 }, otherInstance),
    ]);
    const refused = outcomes.filter((o) => o.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toMatchObject({ code: 'WALK_IN_MOVED' });

    const other = randomUUID();
    room = await createRoom();
    await seat(other, { customerName: 'Nora' });
    await expect(seat(other, { tableId: room.t2, customerName: 'Nora' })).rejects.toMatchObject({
      code: 'WALK_IN_MOVED',
    });
    for (const change of [{ partySize: 3, customerName: 'Nora' }, { customerName: 'Paul' }]) {
      await expect(seat(other, change)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    }
    expect(await totals()).toMatchObject({ rows: 1, seatedAudits: 1, invalidations: 1 });
  });

  it('deux appareils, deux clés : le perdant ne reçoit jamais le groupe du gagnant', async () => {
    const keys = [randomUUID(), randomUUID()];
    const send = () => Promise.allSettled([seat(keys[0]), seat(keys[1], {}, otherInstance)]);
    const first = await send();
    expect(first.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    // Chacun renvoie sa propre demande : même issue, sans rien créer de plus.
    const second = await send();
    expect(second.map((o) => o.status)).toEqual(first.map((o) => o.status));
    const refused = second.find((o) => o.status === 'rejected');
    expect(refused?.reason).toMatchObject({ code: 'TABLE_OCCUPIED' });
    expect(await totals()).toEqual(ONE);

    // Un refus n'a rien installé : la même demande passe une fois la table libérée.
    const winner = first.findIndex((o) => o.status === 'fulfilled');
    await release((first[winner] as PromiseFulfilledResult<{ id: string }>).value.id);
    await expect(seat(keys[1 - winner])).resolves.toEqual({ id: expect.any(String) });
  });

  it('table libérée puis réattribuée : ni l’ancienne installation, ni celle du nouveau groupe', async () => {
    const key = randomUUID();
    await release((await seat(key)).id);
    await expect(seat(key)).rejects.toMatchObject({ code: 'WALK_IN_NOT_ACTIVE' });

    const next = await seat(randomUUID());
    await expect(seat(key)).rejects.toMatchObject({ code: 'WALK_IN_NOT_ACTIVE' });
    const row = await prisma.reservation.findUniqueOrThrow({ where: { id: next.id } });
    expect(row.state).toBe('SEATED');
    expect((await totals()).rows).toBe(2);
  });

  it('groupe déplacé : le dit, sans réinstaller sur la table de départ', async () => {
    const key = randomUUID();
    const placed = await seat(key);
    await tables.reallocate(room.restaurantId, placed.id, room.t2);
    await expect(seat(key)).rejects.toMatchObject({
      code: 'WALK_IN_MOVED',
      message: expect.stringContaining('T2'),
    });
    expect((await totals()).rows).toBe(1);

    await tables.reallocate(room.restaurantId, placed.id, room.t1);
    expect(await seat(key)).toEqual(placed);
  });

  it('installation annulée : une ancienne demande ne la recrée pas', async () => {
    const key = randomUUID();
    const placed = await seat(key);
    await floorPlans.cancelWalkIn(room.restaurantId, placed.id, manager);

    const replays = await Promise.allSettled([seat(key), seat(key, {}, otherInstance), seat(key)]);
    for (const replay of replays) {
      expect(replay).toMatchObject({ reason: { code: 'WALK_IN_NOT_ACTIVE' } });
    }
    expect(await totals()).toMatchObject({ rows: 1, counted: 0, mutations: 1 });
    // La table est libre tout de suite.
    await expect(seat(randomUUID())).resolves.toEqual({ id: expect.any(String) });
  });

  it('annulation : une saisie annulée, ni un test ni une annulation client', async () => {
    const placed = await seat(randomUUID());
    await floorPlans.cancelWalkIn(room.restaurantId, placed.id, manager);

    const row = await raw.reservation.findUniqueOrThrow({ where: { id: placed.id } });
    expect(row).toMatchObject({ state: 'CANCELLED', source: 'WALK_IN_UNDONE', isTest: false });
    // Le journal reste complet : installation puis annulation.
    const events = await raw.reservationAuditLog.findMany({
      where: { reservationId: placed.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.event)).toEqual(['reservation_seated', 'walk_in_undone']);
    expect(await totals()).toMatchObject({ seatedAudits: 1, counted: 0 });

    // Aucune statistique ne la voit : annulations, absences, visites, total du carnet.
    const where = { restaurantId: room.restaurantId };
    for (const extra of [{}, { isTest: false }, { state: 'CANCELLED' as const }]) {
      expect(await prisma.reservation.count({ where: { ...where, ...extra } })).toBe(0);
    }
    expect(await prisma.reservation.groupBy({ by: ['state'], where, _count: true })).toEqual([]);
    // La purge des tests n'y touche pas, et la rétention RGPD la voit toujours.
    await raw.reservation.update({
      where: { id: placed.id },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await purgeTestReservations(prisma);
    expect(await prisma.reservation.count({ where: { ...where, source: undefined } })).toBe(1);
  });

  it('une réservation sans origine reste comptée', async () => {
    await raw.reservation.create({
      data: {
        restaurantId: room.restaurantId,
        partySize: 2,
        customerName: 'Sans origine',
        reservedAt: new Date(),
      },
    });
    expect((await totals()).counted).toBe(1);
  });

  it('« Vérifier » ne fait que lire, quelle que soit la réponse', async () => {
    const key = randomUUID();
    const snapshot = async () =>
      JSON.stringify([
        await raw.reservation.findMany({ where: { restaurantId: room.restaurantId } }),
        await raw.reservationAuditLog.count({ where: { actor: room.restaurantId } }),
        await raw.idempotencyRecord.count({ where: { key } }),
      ]);
    const verify = async () => {
      const before = await snapshot();
      const calls = [invalidate.mock.calls.length, observe.mock.calls.length];
      const found = await floorPlans.findWalkIn(room.restaurantId, key);
      expect(await snapshot()).toBe(before);
      expect([invalidate.mock.calls.length, observe.mock.calls.length]).toEqual(calls);
      return found;
    };

    // La première demande n'est jamais arrivée : la table est libre et le reste.
    expect(await verify()).toEqual({ status: 'not_found' });
    expect((await totals()).rows).toBe(0);

    const placed = await seat(key);
    expect(await verify()).toEqual({
      status: 'seated',
      id: placed.id,
      tableId: room.t1,
      tableName: 'T1',
    });
    // La clé d'un établissement ne répond pas dans un autre.
    const elsewhere = await createRoom();
    expect(await floorPlans.findWalkIn(elsewhere.restaurantId, key)).toEqual({
      status: 'not_found',
    });

    await tables.reallocate(room.restaurantId, placed.id, room.t2);
    expect(await verify()).toMatchObject({ status: 'seated', tableId: room.t2, tableName: 'T2' });
    await release(placed.id);
    expect(await verify()).toEqual({ status: 'ended' });

    const cancelled = randomUUID();
    const undone = await seat(cancelled);
    await floorPlans.cancelWalkIn(room.restaurantId, undone.id, manager);
    expect(await floorPlans.findWalkIn(room.restaurantId, cancelled)).toEqual({ status: 'ended' });
  });

  it('annulation et nouvel envoi simultanés : rien ne reste installé', async () => {
    const key = randomUUID();
    const placed = await seat(key);
    const [cancelled] = await Promise.allSettled([
      floorPlans.cancelWalkIn(room.restaurantId, placed.id, manager),
      seat(key, {}, otherInstance),
      seat(key),
    ]);
    expect(cancelled.status).toBe('fulfilled');
    expect(await totals()).toMatchObject({ rows: 1, counted: 0, seatedAudits: 1, mutations: 1 });
  });

  it('même clé dans deux établissements : deux installations indépendantes', async () => {
    const key = randomUUID();
    const elsewhere = await createRoom();
    const there = { restaurantId: elsewhere.restaurantId, tableId: elsewhere.t1 };
    const [here, away] = await Promise.all([seat(key), seat(key, there, otherInstance)]);
    expect(here.id).not.toBe(away.id);
    expect(await seat(key)).toEqual(here);
    expect(await seat(key, there)).toEqual(away);
    await expect(
      floorPlans.cancelWalkIn(room.restaurantId, away.id, manager),
    ).rejects.toMatchObject({
      code: 'TABLE_NOT_AVAILABLE',
    });
    expect((await totals()).rows).toBe(1);
    expect((await totals(elsewhere.restaurantId)).rows).toBe(1);
  });

  it('clé purgée, réservation encore là : conflit explicite, pas de second groupe', async () => {
    const key = randomUUID();
    await release((await seat(key)).id);
    await raw.idempotencyRecord.deleteMany({ where: { key } });
    await expect(seat(key)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect((await totals()).rows).toBe(1);
  });

  it('première demande reçue après le changement de table : un seul groupe installé', async () => {
    const group = randomUUID();
    const atT2 = await seat(group, { tableId: room.t2 });
    // La demande partie vers T1 arrive enfin : table libre, mais le groupe est déjà assis.
    await expect(seat(group)).rejects.toMatchObject({
      code: 'WALK_IN_MOVED',
      message: expect.stringContaining('T2'),
    });
    expect((await totals()).rows).toBe(1);
    expect(await prisma.reservation.findUniqueOrThrow({ where: { id: atT2.id } })).toMatchObject({
      tableId: room.t2,
    });
  });

  it('les deux demandes du même groupe en même temps, sur deux tables : une seule passe', async () => {
    for (let i = 0; i < 5; i += 1) {
      room = await createRoom();
      const group = randomUUID();
      const outcomes = await Promise.allSettled([
        seat(group),
        seat(group, { tableId: room.t2 }, otherInstance),
      ]);
      expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await totals()).rows).toBe(1);
    }
  });

  it('deux groupes distincts, même taille et même nom : deux installations', async () => {
    await seat(randomUUID(), { customerName: 'Martin' });
    await seat(randomUUID(), { customerName: 'Martin', tableId: room.t2 });
    expect((await totals()).counted).toBe(2);
  });

  it('équipe de service : sa propre installation seulement ; responsable : toutes', async () => {
    const mine = await seat(randomUUID(), { actorUserId: 'lea' });
    for (const actor of [sam, { userId: 'lea', role: 'READ_ONLY' as const }, { userId: 'lea' }]) {
      await expect(
        floorPlans.cancelWalkIn(room.restaurantId, mine.id, actor),
      ).rejects.toMatchObject({ code: 'WALK_IN_NOT_YOURS' });
    }
    await floorPlans.cancelWalkIn(room.restaurantId, mine.id, lea);

    const theirs = await seat(randomUUID(), { actorUserId: 'sam' });
    await floorPlans.cancelWalkIn(room.restaurantId, theirs.id, manager);

    const journal = await raw.reservationAuditLog.findMany({
      where: { reservationId: { in: [mine.id, theirs.id] } },
      orderBy: { createdAt: 'asc' },
      select: { event: true, actor: true },
    });
    expect(journal.map((e) => `${e.event} ${e.actor}`)).toEqual([
      'reservation_seated staff:lea',
      'walk_in_undone staff:lea',
      'reservation_seated staff:sam',
      'walk_in_undone staff:manager',
    ]);
  });

  it('un autre établissement ne peut ni voir ni annuler', async () => {
    const placed = await seat(randomUUID(), { actorUserId: 'lea' });
    const elsewhere = await createRoom();
    for (const actor of [lea, manager]) {
      await expect(
        floorPlans.cancelWalkIn(elsewhere.restaurantId, placed.id, actor),
      ).rejects.toThrow();
    }
    expect((await totals()).counted).toBe(1);
  });

  it('après deux minutes, plus personne n’annule', async () => {
    const placed = await seat(randomUUID(), { actorUserId: 'lea' });
    await raw.reservation.update({
      where: { id: placed.id },
      data: { startsAt: new Date(Date.now() - 121_000) },
    });
    for (const actor of [lea, manager]) {
      await expect(
        floorPlans.cancelWalkIn(room.restaurantId, placed.id, actor),
      ).rejects.toMatchObject({ code: 'TABLE_NOT_AVAILABLE' });
    }
    expect((await totals()).counted).toBe(1);
  });

  it('groupe déplacé, modifié ou parti : « Annuler » ne le touche pas', async () => {
    const moved = await seat(randomUUID(), { actorUserId: 'lea' });
    await tables.reallocate(room.restaurantId, moved.id, room.t2);
    for (const actor of [lea, manager]) {
      await expect(
        floorPlans.cancelWalkIn(room.restaurantId, moved.id, actor),
      ).rejects.toMatchObject({ code: 'WALK_IN_CHANGED' });
    }
    await release(moved.id);
    await expect(floorPlans.cancelWalkIn(room.restaurantId, moved.id, manager)).rejects.toThrow();

    const resized = await seat(randomUUID());
    await raw.reservation.update({ where: { id: resized.id }, data: { partySize: 2 } });
    await expect(
      floorPlans.cancelWalkIn(room.restaurantId, resized.id, manager),
    ).rejects.toMatchObject({ code: 'WALK_IN_CHANGED' });
  });

  it('déplacement et annulation au même instant : jamais les deux', async () => {
    for (let i = 0; i < 10; i += 1) {
      room = await createRoom();
      const placed = await seat(randomUUID(), { actorUserId: 'lea' });
      const [move, cancel] = await Promise.allSettled([
        tables.reallocate(room.restaurantId, placed.id, room.t2),
        otherInstance.cancelWalkIn(room.restaurantId, placed.id, lea),
      ]);
      const row = await raw.reservation.findUniqueOrThrow({ where: { id: placed.id } });
      if (cancel.status === 'fulfilled') {
        expect(row.state).toBe('CANCELLED');
        expect(row.tableId).toBe(room.t1);
        expect(move.status).toBe('rejected');
      } else {
        expect(row).toMatchObject({ state: 'SEATED', tableId: room.t2 });
      }
    }
  });
});
