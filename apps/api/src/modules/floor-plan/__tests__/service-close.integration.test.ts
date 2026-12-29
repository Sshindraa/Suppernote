/**
 * PostgreSQL : service qui finit après minuit, deux appareils, rien d'écrit sur une fiche périmée.
 * Base jetable, profil `AGENTIC_INT_TESTS=1` ; le journal d'audit est en ajout seul, pas de ménage.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@prisma/client');

import { randomUUID } from 'node:crypto';
import { db } from '../../../shared/db/client';
import { loadCustomerVisitStats } from '../../customers/customer-lifecycle';
import { loadCustomerPresence } from '../../customers/presence';
import { PresenceAttestedError } from '../../../shared/reservations/attendance';
import { ReservationService } from '../../reservations/reservation.service';
import { ServiceCloseConflictError, ServiceCloseService } from '../service-close.service';

const describeIntegration = process.env.AGENTIC_INT_TESTS === '1' ? describe : describe.skip;

describeIntegration('clôture du service — PostgreSQL', () => {
  const close = new ServiceCloseService(db);
  afterAll(async () => {
    await db.$disconnect();
  });

  it('après minuit : la soirée de la veille, deux appareils, une absence définitive', async () => {
    const id = `close-${randomUUID()}`;
    const everyDay = { open: '19:00', close: '01:00' };
    await db.restaurant.create({
      data: {
        id,
        name: 'Chez Minuit',
        slug: id,
        managerPhone: '+33600000000',
        managerEmail: 'close@example.com',
        phoneNumber: `+332${Math.floor(Math.random() * 1e8)
          .toString()
          .padStart(8, '0')}`,
        timezone: 'Europe/Paris',
        openingHours: Object.fromEntries(
          ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
            (day) => [day, everyDay],
          ),
        ),
      },
    });
    // Vendredi 18 décembre 2026 ; « maintenant » : samedi 01 h 30 à Paris.
    const now = new Date('2026-12-19T00:30:00.000Z');
    const book = (time: string, partySize: number, state = 'CONFIRMED' as const) => {
      const startsAt = new Date(time);
      return db.reservation.create({
        data: {
          restaurantId: id,
          customerName: 'Client',
          partySize,
          state,
          status: 'CONFIRMED',
          channel: 'ADMIN',
          startsAt,
          reservedAt: startsAt,
          endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
        },
      });
    };
    const early = await book('2026-12-18T18:30:00.000Z', 4);
    const late = await book('2026-12-18T22:00:00.000Z', 2); // 23 h à Paris
    // Sans résa annulé : ni compté, ni demandé.
    const undone = await book('2026-12-18T19:00:00.000Z', 6);
    await db.reservation.update({
      where: { id: undone.id },
      data: { state: 'CANCELLED', status: 'CANCELLED', source: 'WALK_IN_UNDONE' },
    });

    const before = await close.get(id, now);
    expect(before.operatingDate).toBe('2026-12-18');
    expect(before.toVerify.map((item) => item.id)).toEqual([early.id, late.id]);
    // Au matin, avant l'ouverture, la soirée reste à clôturer.
    expect((await close.get(id, new Date('2026-12-19T09:00:00.000Z'))).operatingDate).toBe(
      '2026-12-18',
    );

    const say = (
      reservation: typeof early,
      answer: 'came' | 'no_show' | 'clear',
      previous: 'came' | null = null,
    ) =>
      close.answer({
        restaurantId: id,
        reservationId: reservation.id,
        answer,
        startsAt: reservation.startsAt!,
        partySize: reservation.partySize,
        previous,
        actor: 'staff:test',
        now,
      });

    await say(early, 'came');
    await say(early, 'came'); // connexion instable : second envoi sans effet
    // Le second appareil affiche encore « sans réponse » : son absence est refusée.
    await expect(say(early, 'no_show')).rejects.toBeInstanceOf(ServiceCloseConflictError);
    await say(late, 'no_show');

    const after = await close.get(id, now);
    expect(after).toMatchObject({ welcomedCovers: 4, noShows: 1, toVerify: [] });
    expect(
      await db.reservationAuditLog.count({
        where: { reservationId: early.id, event: 'attendance_attested' },
      }),
    ).toBe(1);
    expect((await db.reservation.findUnique({ where: { id: early.id } }))?.state).toBe('CONFIRMED');

    // Réversible tant que ce n'est pas une absence.
    await say(early, 'clear', 'came');
    expect((await close.get(id, now)).toVerify.map((item) => item.id)).toEqual([early.id]);
  });

  const now = new Date('2026-12-19T00:30:00.000Z');
  async function house() {
    const id = `close-${randomUUID()}`;
    await db.restaurant.create({
      data: {
        id,
        name: 'Chez Deux Appareils',
        slug: id,
        openingHours: {},
        managerPhone: '+33600000000',
        managerEmail: 'close@example.com',
        phoneNumber: `+332${Math.floor(Math.random() * 1e8)
          .toString()
          .padStart(8, '0')}`,
        timezone: 'Europe/Paris',
      },
    });
    const customer = await db.customer.create({
      data: { restaurantId: id, phone: '+33611111111', emailNormalized: 'fictif@example.com' },
    });
    const startsAt = new Date('2026-12-18T18:30:00.000Z');
    const book = (state: 'CONFIRMED' | 'SEATED' = 'CONFIRMED') =>
      db.reservation.create({
        data: {
          restaurantId: id,
          customerId: customer.id,
          customerName: 'Fictif',
          customerEmail: 'fictif@example.com',
          partySize: 2,
          state,
          status: 'CONFIRMED',
          channel: 'ADMIN',
          startsAt,
          reservedAt: startsAt,
          endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
        },
      });
    const say = (
      reservationId: string,
      answer: 'came' | 'no_show' | 'left' | 'ongoing' | 'clear' | 'unknown',
      previous: 'came' | 'ongoing' | null = null,
      partySize = 2,
    ) =>
      close.answer({
        restaurantId: id,
        reservationId,
        answer,
        startsAt,
        partySize,
        previous,
        actor: 'staff:test',
        now,
      });
    const state = async (reservationId: string) =>
      (await db.reservation.findUniqueOrThrow({ where: { id: reservationId } })).state;
    const thanks = (reservationId: string) =>
      db.outboxEvent.count({
        where: { aggregateId: reservationId, topic: 'reputation-feedback-email' },
      });
    return { id, book, say, state, thanks };
  }

  it('« Venu » glissé entre la vérification et l’écriture d’une absence : rien n’est écrasé', async () => {
    const { book, say, state } = await house();
    const { id } = await book();
    const original = ReservationService.update.bind(ReservationService);
    const spy = vi.spyOn(ReservationService, 'update').mockImplementationOnce(async (...args) => {
      await say(id, 'came'); // appareil B, dans sa propre transaction
      return original(...args);
    });
    await expect(say(id, 'no_show')).rejects.toBeInstanceOf(ServiceCloseConflictError);
    spy.mockRestore();
    expect(await state(id)).toBe('CONFIRMED');
  });

  it('deux appareils vraiment simultanés : une seule réponse l’emporte', async () => {
    const { book, say, state } = await house();
    for (let i = 0; i < 10; i += 1) {
      const { id } = await book();
      const [absent, came] = await Promise.allSettled([say(id, 'no_show'), say(id, 'came')]);
      expect([absent.status, came.status].filter((s) => s === 'fulfilled')).toHaveLength(1);
      expect(await state(id)).toBe(absent.status === 'fulfilled' ? 'NO_SHOW' : 'CONFIRMED');
    }
  });

  it('réponse perdue après écriture : le renvoi réussit sans rien doubler', async () => {
    const { book, say } = await house();
    const [a, b, c] = [await book(), await book(), await book('SEATED')];
    await say(a.id, 'no_show');
    await say(a.id, 'no_show');
    await say(b.id, 'came');
    await say(b.id, 'clear', 'came');
    await say(b.id, 'clear', 'came');
    await say(c.id, 'left');
    await say(c.id, 'left');
    expect(
      await db.reservationAuditLog.count({
        where: { reservationId: b.id, event: 'attendance_attested' },
      }),
    ).toBe(2);
  });

  it('couverts modifiés ou « Toujours à table » d’un collègue : le choix périmé est refusé', async () => {
    const { book, say, state } = await house();
    const booked = await book();
    await expect(say(booked.id, 'came', null, 4)).rejects.toBeInstanceOf(ServiceCloseConflictError);
    const seated = await book('SEATED');
    await say(seated.id, 'ongoing');
    await expect(say(seated.id, 'left')).rejects.toBeInstanceOf(ServiceCloseConflictError);
    expect(await state(seated.id)).toBe('SEATED');
  });

  it('départ par la clôture sans e-mail ; « Libérer la table » garde le sien', async () => {
    const { id, book, say, thanks, state } = await house();
    const closed = await book('SEATED');
    await say(closed.id, 'left');
    expect(await state(closed.id)).toBe('HONORED');
    expect(await thanks(closed.id)).toBe(0);
    const freed = await book('SEATED');
    await ReservationService.update(freed.id, id, { state: 'HONORED' }, 'staff:test');
    expect(await thanks(freed.id)).toBe(1);
  });

  it('« Je ne sais pas » retire la visite du compte et périme le cache ; « Venu » la prouve', async () => {
    const { id, book, say } = await house();
    const [a, b] = [await book(), await book()];
    const customerId = a.customerId!;
    const version = async () =>
      (await db.customerVisitCacheRevision.findUnique({ where: { customerId } }))!.version;
    const visits = async () =>
      (await loadCustomerVisitStats(id, [customerId], now)).get(customerId)!.countedDates.length;
    expect(await visits()).toBe(2); // estimation historique, inchangée
    const before = await version();
    await say(a.id, 'unknown');
    await say(b.id, 'came');
    expect(await visits()).toBe(1);
    expect(await version()).toBeGreaterThan(before);
    const presence = (await loadCustomerPresence(id, [customerId], now)).get(customerId)!;
    expect(presence.certainVisits).toHaveLength(1);
    expect(presence.estimatedVisits).toHaveLength(0);
    const snapshot = await db.customerMetricSnapshot.findUnique({ where: { customerId } });
    expect(snapshot?.honored365d).toBe(1);
  });

  it('un « Venu » d’un collègue : aucune absence depuis un autre écran sans correction voulue', async () => {
    const { id, book, say, state } = await house();
    const noShow = (rowId: string, expected?: 'CONFIRMED' | 'SEATED') =>
      ReservationService.update(
        rowId,
        id,
        { status: 'NO_SHOW' },
        'staff:other',
        expected && { state: expected, startsAt: rows.get(rowId)! },
      );
    const rows = new Map<string, Date>();
    const make = async (state?: 'CONFIRMED' | 'SEATED') => {
      const row = await book(state);
      rows.set(row.id, row.startsAt!);
      return row;
    };

    const came = await make();
    await say(came.id, 'came');
    await expect(noShow(came.id, 'CONFIRMED')).rejects.toBeInstanceOf(PresenceAttestedError); // POST
    await expect(noShow(came.id)).rejects.toBeInstanceOf(PresenceAttestedError); // ancien PATCH
    await expect(
      ReservationService.update(came.id, id, { status: 'NO_SHOW', partySize: 3 }, 'staff:other'),
    ).rejects.toBeInstanceOf(PresenceAttestedError); // PATCH avec couverts
    expect(await state(came.id)).toBe('CONFIRMED');

    // Installée entre-temps : un écran resté sur « confirmée » ne la marque pas absente.
    const seated = await make('SEATED');
    await expect(noShow(seated.id)).rejects.toBeInstanceOf(PresenceAttestedError);

    // Correction voulue, tracée.
    await ReservationService.update(
      came.id,
      id,
      { status: 'NO_SHOW' },
      'staff:other',
      { state: 'CONFIRMED', startsAt: came.startsAt! },
      { contradictsPresence: true },
    );
    expect(await state(came.id)).toBe('NO_SHOW');
    const trace = await db.reservationAuditLog.findFirstOrThrow({
      where: { reservationId: came.id, event: 'reservation_no_show' },
    });
    expect(trace.metadata).toMatchObject({ contradictedPresence: 'came' });
  });

  it('deux transactions : l’absence attend le « Venu » en cours d’écriture, puis refuse', async () => {
    const { id, book, state } = await house();
    const row = await book();
    let noShow!: Promise<unknown>;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "reservations" WHERE id = ${row.id} FOR UPDATE`;
      await tx.reservationAuditLog.create({
        data: {
          event: 'attendance_attested',
          reservationId: row.id,
          actor: 'staff:b',
          metadata: { answer: 'came', startsAt: row.startsAt!.toISOString() },
        },
      });
      noShow = ReservationService.update(row.id, id, { status: 'NO_SHOW' }, 'staff:a', {
        state: 'CONFIRMED',
        startsAt: row.startsAt!,
      }).catch((error) => error);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await noShow).toBeInstanceOf(PresenceAttestedError);
    expect(await state(row.id)).toBe('CONFIRMED');
  });

  it('équipe : effacer « Venu » puis « Pas venu » ne contourne pas la correction du responsable', async () => {
    const { id, book, say, state } = await house();
    const row = await book();
    await say(row.id, 'came');
    await say(row.id, 'clear', 'came');
    await expect(say(row.id, 'no_show')).rejects.toBeInstanceOf(PresenceAttestedError);
    await expect(
      ReservationService.update(row.id, id, { status: 'NO_SHOW' }, 'staff:team'),
    ).rejects.toBeInstanceOf(PresenceAttestedError);
    expect(await state(row.id)).toBe('CONFIRMED');
    await close.answer({
      restaurantId: id,
      reservationId: row.id,
      answer: 'no_show',
      startsAt: row.startsAt!,
      partySize: row.partySize,
      previous: null,
      actor: 'staff:manager',
      contradictsPresence: true,
      now,
    });
    expect(await state(row.id)).toBe('NO_SHOW');
  });
});
