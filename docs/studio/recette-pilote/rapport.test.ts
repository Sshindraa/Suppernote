/** Ce que le rapport sait vraiment du revenu, et un e-mail de test identique à l'envoi. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import * as m from './monde';
import { constat } from './monde';

const MARDI_10H = m.paris('2030-03-12', '10:00');
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const MAISON = {
  shape: 'feuille',
  accent: '#7a1f1f',
  paper: '#fdf8f0',
  name: 'La Maison d’essai',
  signature: 'À jeudi',
  headline: 'Jeudi midi, la blanquette',
  day: 'jeudi',
  logo: LOGO,
};

beforeEach(async () => {
  await m.viderFile();
  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre();
});
afterAll(async () => {
  m.ecrireComptes('rapport', 'Revenu et e-mail de test');
  await m.fermer();
});

it('revenu : non renseigné, zéro réel, partiel, complet, sans jamais le déduire', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 3);
  const { id } = await m.brouillon(restaurant);
  await m.programmer(restaurant, id, MARDI_10H);
  await m.laisserPartir(id, MARDI_10H);
  const revenu = async () => {
    const { attribution } = await m.rapport(restaurant, id);
    return { ...attribution.revenueCoverage, champExistant: attribution.confirmedRevenue };
  };
  const attendu = (
    visits: number,
    pricedVisits: number,
    amount: number | null,
    status: string,
  ) => ({
    visits,
    pricedVisits,
    amount,
    collectedAmount: amount,
    status,
    champExistant: 0,
  });
  constat('Aucune visite', await revenu(), attendu(0, 0, null, 'NO_VISIT'));

  const visites: string[] = [];
  for (const { html } of [...m.fauxResend.appels]) {
    const jeton = m.liens(html).reserver!.searchParams.get('marketingAttributionToken');
    const { statut, corps } = await m.reserver(restaurant, jeton);
    expect(statut).toBe(200);
    visites.push(corps.reservationId);
  }
  m.horloge(m.paris(m.JEUDI, '14:10'));
  for (const visite of visites) {
    for (const state of ['SEATED', 'HONORED']) {
      const url = `/restaurants/${restaurant.id}/floor-plan/reservations/${visite}/state`;
      expect((await m.gerant(restaurant, 'PATCH', url, { state })).statut).toBe(204);
    }
  }
  const lues = await m.db.reservation.findMany({ where: { id: { in: visites } } });
  constat(
    'Origine : une réservation web n’a ni estimation ni montant confirmé en base',
    lues.map((r) => [r.estimatedRevenue, r.confirmedRevenue]),
    [
      [null, null],
      [null, null],
      [null, null],
    ],
  );
  constat('3 visites, aucun ticket', await revenu(), attendu(3, 0, null, 'NOT_REPORTED'));

  // Tickets écrits en base : la caisse et son rapprochement ont leurs propres tests.
  const { id: connectionId } = await m.db.posConnection.create({
    data: {
      restaurantId: restaurant.id,
      provider: 'recette',
      externalLocationId: 'fictif',
      credentialReference: 'fictif',
    },
  });
  const ticket = async (
    reservations: string[],
    total: number,
    extra: { rembourse?: number; status?: string; currency?: string; ouvert?: boolean } = {},
  ) => {
    await m.db.posCheck.create({
      data: {
        restaurantId: restaurant.id,
        connectionId,
        externalId: randomUUID(),
        openedAt: m.paris(m.JEUDI, '12:30'),
        closedAt: extra.ouvert ? null : m.paris(m.JEUDI, '14:00'),
        subtotal: total,
        tax: 0,
        total,
        refundedAmount: extra.rembourse ?? 0,
        currency: extra.currency ?? 'EUR',
        rawPayloadHash: 'fictif',
        matches: {
          create: reservations.map((reservationId) => ({
            restaurantId: restaurant.id,
            reservationId,
            method: 'TABLE',
            confidence: 1,
            status: extra.status ?? 'MATCHED',
          })),
        },
      },
    });
  };
  await ticket([visites[0]], 90, { status: 'REVIEW' });
  await ticket([visites[0]], 91, { currency: 'USD' });
  await ticket([visites[0]], 92, { ouvert: true });
  constat(
    'Tickets à vérifier, en devise étrangère ou encore ouverts : ignorés',
    await revenu(),
    attendu(3, 0, null, 'NOT_REPORTED'),
  );
  await ticket([visites[0]], 40, { rembourse: 40 });
  constat('Ticket entièrement remboursé : zéro réel', await revenu(), attendu(3, 1, 0, 'PARTIAL'));
  await ticket([visites[1], visites[2]], 60.5, { rembourse: 10 });
  constat(
    'Un ticket pour deux visites, en partie remboursé : compté une fois',
    await revenu(),
    attendu(3, 3, 50.5, 'COMPLETE'),
  );
  await m.db.reservation.updateMany({
    where: { id: { in: visites } },
    data: { confirmedRevenue: 999, estimatedRevenue: 70 },
  });
  const { attribution } = await m.rapport(restaurant, id);
  constat(
    'Le ticket prime sur le montant saisi ; les champs existants gardent leur sens',
    [
      attribution.revenueCoverage?.amount,
      attribution.confirmedRevenue,
      attribution.estimatedRevenue,
    ],
    [50.5, 2997, 210],
  );
});

it('le test du gérant est l’e-mail du client, avec et sans prénom', async () => {
  for (const [nom, prenom, salut] of [
    ['Camille Fictif', 'avec prénom', 'Bonjour Camille,'],
    ['', 'sans prénom', 'Bonjour,'],
    ['Client', 'nom inconnu enregistré « Client »', 'Bonjour,'],
  ]) {
    m.horloge(m.LUNDI_10H);
    m.fauxResend.remettre();
    const restaurant = await m.creerRestaurant();
    const [client] = await m.invites(restaurant, 1);
    await m.db.customer.update({ where: { id: client.id }, data: { name: nom || null } });
    const { id } = await m.brouillon(restaurant, { photo: PHOTO, house: MAISON });
    expect(
      (await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/test-send`)).statut,
    ).toBe(200);
    await m.programmer(restaurant, id, MARDI_10H);
    await m.laisserPartir(id, MARDI_10H);
    const [essai, envoi] = m.fauxResend.appels;
    // L'essai au gérant porte le prénom d'exemple, le client le sien : le reste est identique.
    const sansLiens = (html: string) =>
      html.replaceAll(/https?:\/\/[^\s"<]+/g, 'LIEN').replaceAll(/Bonjour[^,<]*,/g, 'Bonjour,');
    const images = ({ attachments = [] }: typeof essai) =>
      attachments.map((image) => image.content_id ?? image.contentId);
    constat(
      `E-mail de test et envoi réel, ${prenom}`,
      {
        memeComposition: sansLiens(essai.html) === sansLiens(envoi.html),
        images: images(essai),
        memesImages: JSON.stringify(essai.attachments) === JSON.stringify(envoi.attachments),
        salut: [essai.html.includes('Bonjour Camille,'), envoi.html.includes(salut)],
        bonjourClient: [essai, envoi].some(({ html }) => /bonjour client/i.test(html)),
        expediteur: essai.from === envoi.from,
        objet: essai.subject === `[Test] ${envoi.subject}`,
        jetonDansLeTest: /marketingAttributionToken|token=(?!preview)/.test(essai.html),
      },
      {
        memeComposition: true,
        images: ['photo', 'logo'],
        memesImages: true,
        salut: [true, true],
        bonjourClient: false,
        expediteur: true,
        objet: true,
        jetonDansLeTest: false,
      },
    );
    constat(
      `Effet du test sur les clients, ${prenom}`,
      {
        messages: await m.db.campaignMessage.count({ where: { campaignId: id } }),
        clics: await m.db.marketingAttributionLink.count({ where: { campaignId: id } }),
      },
      // Un seul de chaque : ceux de l'envoi réel.
      { messages: 1, clics: 1 },
    );
  }
});
