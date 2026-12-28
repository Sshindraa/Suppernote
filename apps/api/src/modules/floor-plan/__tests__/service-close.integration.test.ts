/**
 * PostgreSQL : service qui finit après minuit, deux appareils, rien d'écrit sur une fiche périmée.
 * Base jetable, profil `AGENTIC_INT_TESTS=1` ; le journal d'audit est en ajout seul, pas de ménage.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@prisma/client');

import { randomUUID } from 'node:crypto';
import { db } from '../../../shared/db/client';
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
});
