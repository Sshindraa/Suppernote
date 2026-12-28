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

    await floorPlans.cancelWalkIn(room.restaurantId, placed.id);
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
    expect(refused[0].reason).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    const other = randomUUID();
    room = await createRoom();
    await seat(other, { customerName: 'Nora' });
    for (const change of [
      { tableId: room.t2, customerName: 'Nora' },
      { partySize: 3, customerName: 'Nora' },
      { customerName: 'Paul' },
    ]) {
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

  it('installation annulée : une ancienne demande ne la recrée pas, même après la purge', async () => {
    const key = randomUUID();
    const placed = await seat(key);
    await floorPlans.cancelWalkIn(room.restaurantId, placed.id);

    const replays = await Promise.allSettled([seat(key), seat(key, {}, otherInstance), seat(key)]);
    for (const replay of replays) {
      expect(replay).toMatchObject({ reason: { code: 'WALK_IN_NOT_ACTIVE' } });
    }
    expect(await totals()).toMatchObject({ rows: 1, counted: 0, mutations: 1 });
    // La table est libre tout de suite, et la trace de l'annulation existe.
    await expect(seat(randomUUID())).resolves.toEqual({ id: expect.any(String) });
    expect(
      await raw.reservationAuditLog.count({
        where: { event: 'walk_in_undone', actor: room.restaurantId },
      }),
    ).toBe(1);

    await raw.reservation.update({
      where: { id: placed.id },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await purgeTestReservations(prisma);
    expect(await raw.reservation.findUnique({ where: { id: placed.id } })).toBeNull();
    await expect(seat(key)).rejects.toMatchObject({ code: 'WALK_IN_NOT_ACTIVE' });
  });

  it('annulation et nouvel envoi simultanés : rien ne reste installé', async () => {
    const key = randomUUID();
    const placed = await seat(key);
    const [cancelled] = await Promise.allSettled([
      floorPlans.cancelWalkIn(room.restaurantId, placed.id),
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
    await expect(floorPlans.cancelWalkIn(room.restaurantId, away.id)).rejects.toMatchObject({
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
});
