/** Deux annonces aux mêmes habitués, à la même minute, traitées ensemble par la vraie file. */
import { afterAll, expect, it, vi } from 'vitest';
import * as m from './monde';

// Deux fois trente e-mails le même jour : au-delà du plafond par défaut.
vi.hoisted(() => {
  process.env.MARKETING_EMAIL_DAILY_BUDGET = '100';
});

afterAll(async () => {
  await m.fermer();
});

it('une seule invitation par personne, les autres écartées avec leur motif', async () => {
  m.horloge(m.LUNDI_10H);
  const restaurant = await m.creerRestaurant();
  const habitues = await m.invites(restaurant, 30); // plus d'un lot
  const quand = m.paris('2030-03-12', '10:00');
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const { id } = await m.brouillon(restaurant);
    const r = await m.programmer(restaurant, id, quand);
    expect(r.statut, JSON.stringify(r.corps)).toBe(200);
    ids.push(id);
  }

  await Promise.all(ids.map((id) => m.laisserPartir(id, quand)));

  expect(m.fauxResend.appels.map((appel) => appel.to).sort()).toEqual(
    habitues.map((h) => h.email).sort(),
  );
  const [a, b] = await Promise.all(ids.map((id) => m.messages(id)));
  expect((a.ACCEPTED ?? 0) + (b.ACCEPTED ?? 0)).toBe(30);
  expect((a['CANCELLED:SOLICITED'] ?? 0) + (b['CANCELLED:SOLICITED'] ?? 0)).toBe(30);
});
