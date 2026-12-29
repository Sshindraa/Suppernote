/** Le parcours de l'écran, par ses vraies routes : sélection, aperçu, arrêt, reprise, résultats. */
import { afterAll, beforeEach, expect, it } from 'vitest';
import { rebuildCustomerMetricSnapshot } from '../../../apps/api/src/modules/customers/customer-crm.service';
import * as m from './monde';
import { constat, issue } from './monde';

const MARDI_10H = m.paris('2030-03-12', '10:00');
const JEUDI_10H = m.paris(m.JEUDI, '10:00');
const VENDREDI = '2030-03-15';
const CIBLE = { date: m.JEUDI, service: 'midi' as const };
const MAISON = {
  shape: 'enseigne',
  accent: '#7a1f1f',
  paper: '#ffffff',
  name: 'La Maison d’essai',
  signature: 'Cuisine de marché',
  headline: 'Blanquette de veau',
  day: 'jeudi',
};
const PHOTO = `data:image/jpeg;base64,${Buffer.from('photo fictive').toString('base64')}`;

beforeEach(async () => {
  await m.viderFile();
  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre();
});
afterAll(async () => {
  m.ecrireComptes('parcours', 'Parcours de l’écran, de la sélection aux résultats');
  await m.fermer();
});

type Groupe = { ids: string[] };
type Ecarte = { key: string; count: number };

/** Groupe choisi à la main, comme dans « Annoncer un plat » et « Nouvelle campagne ». */
async function groupe(restaurant: m.Restaurant) {
  const { corps } = await m.gerant(restaurant, 'POST', '/marketing/segments', {
    name: 'Invités',
    definition: {
      version: 1,
      operator: 'AND',
      conditions: [{ field: 'isVip', op: 'EQ', value: true }],
    },
  });
  return corps.data.id as string;
}

async function apercu(restaurant: m.Restaurant, demande: object) {
  const { statut, corps } = await m.gerant(
    restaurant,
    'POST',
    '/marketing/recipients/preview',
    demande,
  );
  expect(statut).toBe(200);
  const { groups, excluded } = corps.data as { groups: Groupe[]; excluded: Ecarte[] };
  return {
    ids: groups.flatMap(({ ids }) => ids),
    ecartes: Object.fromEntries(excluded.map(({ key, count }) => [key, count])),
  };
}

async function garder(restaurant: m.Restaurant, demande: object, recipients: string[]) {
  const { statut, corps } = await m.gerant(restaurant, 'POST', '/marketing/recipients/draft', {
    ...demande,
    recipients,
    name: 'Annonce · Blanquette',
    objective: 'Annoncer un plat',
    subject: 'Jeudi midi, la blanquette à 17 €',
    bodyTemplate: m.TEXTE,
    photo: PHOTO,
    house: MAISON,
  });
  expect(statut, JSON.stringify(corps)).toBe(201);
  return corps.data as { id: string; audienceCount: number; dropped: number };
}

it('annoncer un plat : la sélection vue est celle qui part, ou moins, jamais plus', async () => {
  const restaurant = await m.creerRestaurant();
  const voisin = await m.creerRestaurant({ nom: 'La Maison voisine' });
  const clients = await m.invites(restaurant, 6);
  await m.invites(restaurant, 1, { accord: false });
  await m.invites(voisin, 2);
  const [reserve, retire, reserveApres, desinscrit] = clients;
  expect((await m.reserver(restaurant, null, { telephone: reserve.telephone })).statut).toBe(200);

  const demande = {
    goal: 'group',
    channel: 'EMAIL',
    segmentId: await groupe(restaurant),
    target: CIBLE,
    sendAt: MARDI_10H.toISOString(),
  };
  const vu = await apercu(restaurant, demande);
  constat(
    'Aperçu : déjà attendu et sans accord écartés, avec leur motif',
    { retenus: vu.ids.length, ecartes: vu.ecartes },
    { retenus: 5, ecartes: { ALREADY_BOOKED: 1, NO_CONSENT: 1 } },
  );
  const garde = await garder(
    restaurant,
    demande,
    vu.ids.filter((id) => id !== retire.id),
  );
  constat('Brouillon : une personne retirée par le gérant', garde.audienceCount, 4);

  const { corps } = await m.gerant(restaurant, 'POST', `/marketing/campaigns/${garde.id}/preview`);
  const html = corps.data.render.html as string;

  await m.programmer(restaurant, garde.id, MARDI_10H);
  // Après la programmation : une réservation et une désinscription.
  await m.reserver(restaurant, null, { telephone: reserveApres.telephone, heure: '13:00' });
  const retrait = await m.gerant(
    restaurant,
    'DELETE',
    `/crm/customers/${desinscrit.id}/marketing-permissions/EMAIL`,
  );
  expect(retrait.statut).toBe(200);
  // Une nouvelle personne du groupe n'entre pas dans la campagne.
  await m.invites(restaurant, 1);
  await m.laisserPartir(garde.id, MARDI_10H);
  const partis = m.fauxResend.appels.map(({ to }) => to).sort();
  constat(
    'Départ : seulement les deux personnes encore concernées',
    { partis, etat: (await issue(garde.id)).campagne },
    { partis: [clients[4].email, clients[5].email].sort(), etat: 'SENT' },
  );

  const sansPersonne = (texte: string) =>
    texte
      .replaceAll(/https?:\/\/[^\s"<]+/g, 'LIEN')
      .replaceAll(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, 'cid:photo')
      .replaceAll(/Bonjour [^,<]+,/g, 'Bonjour,');
  constat(
    'L’aperçu de l’écran est l’e-mail parti, photo comprise',
    {
      identique: sansPersonne(html) === sansPersonne(m.fauxResend.appels[0].html),
      photoDansLaPage: html.includes(PHOTO),
      jeton: /marketingAttributionToken|token=(?!preview)/.test(html),
    },
    { identique: true, photoDansLaPage: true, jeton: false },
  );

  const lien = m.liens(m.fauxResend.appels[0].html).reserver!;
  const jeton = new URLSearchParams(lien.search).get('marketingAttributionToken');
  expect((await m.reserver(restaurant, jeton, { couverts: 4, heure: '12:00' })).statut).toBe(200);
  const { delivery, attribution } = await m.rapport(restaurant, garde.id);
  constat(
    'Résultats : chaque message une fois, réservation et couverts associés, revenu inconnu',
    {
      outcomes: delivery.outcomes,
      reservations: attribution.reservationsCreated,
      couverts: attribution.covers,
      revenu: attribution.revenueCoverage,
    },
    {
      outcomes: {
        delivered: 0,
        awaiting: 2,
        untracked: 0,
        rejected: 0,
        complained: 0,
        uncertain: 0,
        refused: 0,
        excluded: 2,
        waiting: 0,
      },
      reservations: 1,
      couverts: 4,
      revenu: {
        visits: 0,
        pricedVisits: 0,
        amount: null,
        collectedAmount: null,
        status: 'NO_VISIT',
      },
    },
  );
});

it('groupe « pas revenus » choisi à la main : la même règle à l’aperçu et au départ', async () => {
  const restaurant = await m.creerRestaurant();
  const clients = await m.invites(restaurant, 3);
  for (const { id, telephone } of clients) {
    await m.db.reservation.create({
      data: {
        restaurantId: restaurant.id,
        customerId: id,
        customerName: 'Fictif',
        customerPhone: telephone,
        partySize: 2,
        reservedAt: m.paris('2029-10-04', '12:30'),
        status: 'CONFIRMED',
        state: 'HONORED',
      },
    });
    // Le segment lit la fiche de visites, que les écrans de réservation recalculent.
    await rebuildCustomerMetricSnapshot({
      restaurantId: restaurant.id,
      customerId: id,
      now: m.LUNDI_10H,
    });
  }
  const { corps } = await m.gerant(restaurant, 'GET', '/marketing/segments');
  const dormants = corps.data.find(
    ({ systemKey }: { systemKey?: string }) => systemKey === 'dormant_90d',
  );
  const demande = { goal: 'group', channel: 'EMAIL', segmentId: dormants.id };
  const vu = await apercu(restaurant, demande);
  const { id } = await garder(restaurant, demande, vu.ids);
  await m.programmer(restaurant, id, MARDI_10H);
  // Réservation pour un autre jour, après la préparation : la personne n'est plus « pas revenue ».
  await m.reserver(restaurant, null, { telephone: clients[0].telephone, date: VENDREDI });
  await m.laisserPartir(id, MARDI_10H);
  constat(
    'Pas revenus : retenus à l’aperçu, puis partis',
    { apercu: vu.ids.length, ...(await issue(id)) },
    {
      apercu: 3,
      appels: 2,
      messages: { ACCEPTED: 2, 'CANCELLED:ALREADY_BOOKED': 1 },
      campagne: 'SENT',
      motif: null,
    },
  );
});

it('28 destinataires, arrêt à 20 h : 11 acceptés, 1 incertain, 16 repris pour un autre service', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 28);
  const demande = {
    goal: 'group',
    channel: 'EMAIL',
    segmentId: await groupe(restaurant),
    target: CIBLE,
  };
  const MERCREDI_19H50 = m.paris('2030-03-13', '19:50');
  const { id } = await garder(restaurant, demande, (await apercu(restaurant, demande)).ids);
  await m.programmer(restaurant, id, MERCREDI_19H50);
  m.fauxResend.remettre(() => {
    if (m.fauxResend.appels.length < 11) return 'accepte';
    m.horloge(m.paris('2030-03-13', '20:01'));
    return 'coupe';
  });
  await m.laisserPartir(id, MERCREDI_19H50);
  const vus = new Set(m.fauxResend.appels.map(({ to }) => to));
  const { delivery } = await m.rapport(restaurant, id);
  const { accepted, toVerify, notSent } = (
    await m.gerant(restaurant, 'GET', '/marketing/campaigns')
  ).corps.data[0].sendOutcome;
  constat(
    'Arrêt à 20 h : liste et rapport disent la même chose',
    {
      ...(await issue(id)),
      liste: [accepted, toVerify, notSent],
      rapport: [delivery.outcomes.awaiting, delivery.outcomes.uncertain, delivery.outcomes.waiting],
    },
    {
      appels: 12,
      messages: { ACCEPTED: 11, 'FAILED:PROVIDER_RESULT_UNKNOWN': 1, PENDING: 16 },
      campagne: 'PAUSED',
      motif: 'CAMPAIGN_OUTSIDE_HOURS',
      liste: [11, 1, 16],
      rapport: [11, 1, 16],
    },
  );

  // Reprise après le service annoncé : un autre service, le message relu.
  m.horloge(m.paris(m.JEUDI, '17:00'));
  const reprise = await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/resume`, {});
  const copie = reprise.corps.data as { id: string; audienceCount: number };
  const relu = await m.gerant(restaurant, 'PATCH', `/marketing/campaigns/${copie.id}`, {
    subject: 'Vendredi midi, la blanquette à 17 €',
    bodyTemplate: m.TEXTE.replace('Jeudi midi', 'Vendredi midi'),
    targetService: { date: VENDREDI, service: 'midi' },
    contentReviewed: true,
  });
  expect(relu.statut).toBe(200);
  const { html } = (await m.gerant(restaurant, 'POST', `/marketing/campaigns/${copie.id}/preview`))
    .corps.data.render;
  m.fauxResend.remettre();
  const VENDREDI_9H = m.paris(VENDREDI, '09:00');
  await m.programmer(restaurant, copie.id, VENDREDI_9H);
  // Une des 16 réserve entre-temps pour le nouveau service.
  const membres = await m.db.campaignAudienceMember.findMany({
    where: { campaignId: copie.id },
    include: { customer: { select: { phone: true } } },
  });
  await m.reserver(restaurant, null, { telephone: membres[0].customer.phone!, date: VENDREDI });
  await m.laisserPartir(copie.id, VENDREDI_9H);
  constat(
    'Reprise : 15 des 16, aucune personne déjà ou peut-être jointe',
    {
      repris: copie.audienceCount,
      ...(await issue(copie.id)),
      dejaVus: m.fauxResend.appels.filter(({ to }) => vus.has(to)).length,
      jour: [html, m.fauxResend.appels[0].html].every(
        (texte) => /vendredi/i.test(texte) && !/jeudi/i.test(texte),
      ),
    },
    {
      repris: 16,
      appels: 15,
      messages: { ACCEPTED: 15, 'CANCELLED:ALREADY_BOOKED': 1 },
      campagne: 'SENT',
      motif: null,
      dejaVus: 0,
      jour: true,
    },
  );
  const origine = await m.rapport(restaurant, id);
  constat(
    'L’historique de la première campagne ne change pas',
    [
      origine.audience.captured,
      origine.delivery.outcomes.awaiting,
      origine.delivery.outcomes.uncertain,
    ],
    [28, 11, 1],
  );
});

it('service rempli après la programmation : rien ne part, motif lisible', async () => {
  const restaurant = await m.creerRestaurant({ tables: [2] });
  await m.invites(restaurant, 2);
  const { id } = await m.brouillon(restaurant);
  await m.programmer(restaurant, id, JEUDI_10H);
  for (const heure of ['12:00', '13:00', '14:00']) {
    await m.reserver(restaurant, null, { heure });
  }
  await m.laisserPartir(id, JEUDI_10H);
  constat('Service complet au départ', await issue(id), {
    appels: 0,
    messages: { PENDING: 2 },
    campagne: 'PAUSED',
    motif: 'TARGET_SERVICE_FULL',
  });
});

it('liste : réservations associées comptées comme dans le rapport', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 2);
  const { id } = await m.brouillon(restaurant);
  const clients = await m.db.customer.findMany({ where: { restaurantId: restaurant.id } });
  // Une réservation venue puis honorée, et une autre annulée ensuite.
  for (const [reservation, type, active] of [
    [0, 'RESERVATION_CREATED', true],
    [0, 'RESERVATION_HONORED', true],
    [1, 'RESERVATION_CREATED', false],
  ] as const) {
    await m.db.marketingConversion.create({
      data: {
        campaignId: id,
        customerId: clients[reservation].id,
        conversionType: type,
        conversionKey: `${id}:${reservation}:${type}`,
        attributedAt: m.LUNDI_10H,
        active,
      },
    });
    await m.db.marketingCampaign.update({
      where: { id },
      data: { conversionCount: { increment: 1 } },
    });
  }
  const liste = await m.gerant(restaurant, 'GET', '/marketing/campaigns');
  const ligne = (liste.corps.data as { id: string; conversionCount: number }[]).find(
    (campaign) => campaign.id === id,
  );
  constat('Compteur de la ligne : une réservation encore active', ligne!.conversionCount, 1);
});
