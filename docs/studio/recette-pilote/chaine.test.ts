/** De l'annonce gardée en brouillon à la visite honorée, puis les trois écarts demandés à part. */
import { afterAll, beforeEach, expect, it } from 'vitest';
import { sortiesBloquees } from './isolement';
import * as m from './monde';
import { constat } from './monde';

const MARDI_10H = m.paris('2030-03-12', '10:00');
const MERCREDI_10H = m.paris('2030-03-13', '10:00');

beforeEach(() => {
  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre();
});
afterAll(async () => {
  m.ecrireComptes('chaine', 'Chaîne invitation, réservation, venue');
  await m.fermer();
});

/** Annonce programmée puis partie mardi à 10 h. */
async function annoncePartie(restaurant: m.Restaurant, quand = MARDI_10H) {
  const { id } = await m.brouillon(restaurant);
  expect((await m.programmer(restaurant, id, quand)).statut).toBe(200);
  await m.laisserPartir(id, quand);
  return id;
}
const jeton = (appel: { html: string }) =>
  m.liens(appel.html).reserver!.searchParams.get('marketingAttributionToken')!;
const attribution = async (restaurant: m.Restaurant, id: string) => {
  const { reservationsCreated, visitsHonored } = (await m.rapport(restaurant, id)).attribution;
  return { reservations: reservationsCreated, visites: visitsHonored };
};

it('annonce du jeudi midi à 17 €, du brouillon à la visite honorée', async () => {
  const restaurant = await m.creerRestaurant();
  const temoin = await m.creerRestaurant({ nom: 'Maison témoin' });
  await m.invites(temoin, 2);
  const clients = await m.invites(restaurant, 5);
  await m.invites(restaurant, 1, { accord: false });

  const { id, status, audienceCount } = await m.brouillon(restaurant);
  constat(
    'Brouillon gardé : 6 clients, dont 5 ont donné leur accord',
    { statut: status, destinataires: audienceCount, appels: m.fauxResend.appels.length },
    { statut: 'DRAFT', destinataires: 5, appels: 0 },
  );
  constat('Première semaine : aucun relevé du rythme', await m.db.serviceBookSnapshot.count(), 0);

  const accepte = await m.programmer(restaurant, id, MARDI_10H);
  constat(
    'Le gérant accepte et programme mardi 10 h',
    { reponse: accepte.statut, statut: (await m.campagne(id)).status },
    { reponse: 200, statut: 'SCHEDULED' },
  );

  m.horloge(m.paris('2030-03-12', '09:59'));
  await new Promise((resolve) => setTimeout(resolve, 500));
  constat('Une minute avant l’heure', { appels: m.fauxResend.appels.length }, { appels: 0 });

  // Ici rien ne pousse la tâche : la file se réveille seule.
  m.horloge(MARDI_10H);
  await m.finDeTache(id);
  const appels = [...m.fauxResend.appels];
  constat(
    'Départ : appels au fournisseur et acceptations',
    {
      appels: appels.length,
      adresses: new Set(appels.map((appel) => appel.to)).size,
      messages: await m.messages(id),
      campagne: (await m.campagne(id)).status,
    },
    { appels: 5, adresses: 5, messages: { ACCEPTED: 5 }, campagne: 'SENT' },
  );
  const { reserver, desinscrire } = m.liens(appels[0].html);
  constat(
    'E-mail reçu : prix, lien daté, désinscription en un clic',
    {
      // L'envoi rend le montant insécable.
      prix: appels[0].html.includes('17&nbsp;€'),
      lien: `${reserver?.searchParams.get('date')} ${reserver?.searchParams.get('service')}`,
      unClic:
        appels[0].headers['List-Unsubscribe'] === `<${desinscrire?.href}>` &&
        appels[0].headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click',
    },
    { prix: true, lien: '2030-03-14 midi', unClic: true },
  );

  for (const appel of appels) await m.retour('email.sent', appel.id);
  for (const appel of appels.slice(0, 4)) await m.retour('email.delivered', appel.id);
  await m.retour('email.bounced', appels[4].id, { bounce: { type: 'Permanent' } });
  const apresRetours = await m.campagne(id);
  constat(
    'Retours signés : 4 livraisons, 1 rejet',
    {
      messages: await m.messages(id),
      acceptes: apresRetours.acceptedCount,
      livres: apresRetours.deliveredCount,
    },
    { messages: { DELIVERED: 4, 'BOUNCED:PERMANENT': 1 }, acceptes: 5, livres: 4 },
  );

  for (const appel of [appels[0], appels[0], appels[1], appels[2]]) {
    const clic = await m.app.inject({
      method: 'POST',
      url: '/marketing/attribution/click',
      payload: { token: jeton(appel) },
    });
    expect(clic.json().data.clicked).toBe(true);
  }
  constat(
    '3 personnes ouvrent le lien, dont une deux fois',
    { clics: (await m.rapport(restaurant, id)).delivery.clicked },
    { clics: 3 },
  );

  const telephoneDe = (appel: { to: string }) =>
    clients.find((client) => client.email === appel.to)!.telephone;
  const parLien = [
    await m.reserver(restaurant, jeton(appels[0]), { telephone: telephoneDe(appels[0]) }),
    // Un autre numéro que celui de la fiche : le lien reste la preuve.
    await m.reserver(restaurant, jeton(appels[1])),
    await m.reserver(restaurant, jeton(appels[2]), { telephone: telephoneDe(appels[2]) }),
  ];
  const direct = await m.reserver(restaurant, null, { telephone: telephoneDe(appels[3]) });
  expect([...parLien, direct].map(({ statut }) => statut)).toEqual([200, 200, 200, 200]);
  constat(
    '3 réservations par le lien, 1 réservation directe d’une personne invitée',
    await attribution(restaurant, id),
    { reservations: 3, visites: 0 },
  );

  const [venue, annulee, absente] = parLien.map(({ corps }) => corps.reservationId as string);
  const annulation = await m.gerant(restaurant, 'PATCH', `/reservations/${annulee}`, {
    status: 'CANCELLED',
  });
  expect(annulation.statut).toBe(200);
  constat('1 des 3 est annulée', await attribution(restaurant, id), {
    reservations: 2,
    visites: 0,
  });

  m.horloge(m.paris(m.JEUDI, '12:35'));
  const etat = async (reservation: string, state: string) =>
    (
      await m.gerant(
        restaurant,
        'PATCH',
        `/restaurants/${restaurant.id}/floor-plan/reservations/${reservation}/state`,
        { state },
      )
    ).statut;
  expect(await etat(venue, 'SEATED')).toBe(204);
  constat('La table est installée', await attribution(restaurant, id), {
    reservations: 2,
    visites: 0,
  });
  m.horloge(m.paris(m.JEUDI, '14:10'));
  expect(await etat(venue, 'HONORED')).toBe(204);
  const absence = await m.gerant(restaurant, 'PATCH', `/reservations/${absente}`, {
    status: 'NO_SHOW',
  });
  expect(absence.statut).toBe(200);
  constat(
    'La table est terminée dans la Salle ; l’autre personne n’est pas venue',
    await attribution(restaurant, id),
    { reservations: 2, visites: 1 },
  );

  const final = await m.rapport(restaurant, id);
  constat(
    'Rapport final : acceptés encore sans retour, livrés, rejetés',
    {
      accepted: final.delivery.accepted,
      delivered: final.delivery.delivered,
      bounced: final.delivery.bounced,
    },
    { accepted: 0, delivered: 4, bounced: 1 },
  );
  constat(
    'Revenu d’une réservation web : non renseigné, et non zéro',
    final.attribution.revenueCoverage,
    { visits: 1, pricedVisits: 0, amount: null, collectedAmount: null, status: 'NOT_REPORTED' },
  );
  constat(
    'Maison témoin : ni message, ni lien, ni conversion',
    {
      messages: await m.db.campaignMessage.count({
        where: { campaign: { restaurantId: temoin.id } },
      }),
      liens: await m.db.marketingAttributionLink.count({ where: { restaurantId: temoin.id } }),
      conversions: await m.db.marketingConversion.count({
        where: { campaign: { restaurantId: temoin.id } },
      }),
      rapportLisible: (await m.gerant(temoin, 'GET', `/marketing/campaigns/${id}/report`)).statut,
    },
    { messages: 0, liens: 0, conversions: 0, rapportLisible: 404 },
  );
  constat('Connexions tentées hors de cette machine', sortiesBloquees.length, 0);
});

it('désabonnement entre la programmation et l’envoi', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 3);
  await annoncePartie(restaurant);
  const premier = m.fauxResend.appels[0];
  const lien = m.liens(premier.html).desinscrire!;
  // La première invitation date de plus de sept jours : sinon la seconde n'appellerait personne.
  await m.db.campaignMessage.updateMany({
    where: { campaign: { restaurantId: restaurant.id } },
    data: { sentAt: m.paris('2030-03-04', '10:00') },
  });

  const { id } = await m.brouillon(restaurant);
  await m.programmer(restaurant, id, MERCREDI_10H);
  const accords = () =>
    m.db.marketingPermission.count({ where: { restaurantId: restaurant.id, status: 'OPTED_IN' } });
  await m.app.inject(lien.pathname + lien.search);
  constat('Lien de désinscription seulement ouvert (anti-virus)', await accords(), 3);
  const clic = await m.app.inject({
    method: 'POST',
    url: lien.pathname + lien.search,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: 'List-Unsubscribe=One-Click',
  });
  expect(clic.statusCode).toBe(200);
  constat('Désinscription en un clic', await accords(), 2);

  m.fauxResend.remettre();
  await m.laisserPartir(id, MERCREDI_10H);
  constat(
    'Annonce déjà programmée : la personne désinscrite n’est pas appelée',
    {
      appels: m.fauxResend.appels.length,
      desinscriteAppelee: m.fauxResend.appels.some((appel) => appel.to === premier.to),
      messages: await m.messages(id),
    },
    {
      appels: 2,
      desinscriteAppelee: false,
      messages: { ACCEPTED: 2, 'CANCELLED:OPTED_OUT_REGISTER': 1 },
    },
  );
});

it('réservation annulée', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 1);
  const id = await annoncePartie(restaurant);
  const { corps } = await m.reserver(restaurant, jeton(m.fauxResend.appels[0]));
  constat('Réservée par le lien', await attribution(restaurant, id), {
    reservations: 1,
    visites: 0,
  });
  for (const passage of ['Annulée', 'Annulée une seconde fois']) {
    await m.gerant(restaurant, 'PATCH', `/reservations/${corps.reservationId}`, {
      status: 'CANCELLED',
    });
    constat(passage, await attribution(restaurant, id), { reservations: 0, visites: 0 });
  }
});

it('double retour du fournisseur', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 1);
  const id = await annoncePartie(restaurant);
  const [{ id: message }] = m.fauxResend.appels;
  const comptes = async () => {
    const { acceptedCount, deliveredCount, failedCount } = await m.campagne(id);
    return { acceptes: acceptedCount, livres: deliveredCount, echecs: failedCount };
  };
  const ensemble = await Promise.all([
    m.retour('email.delivered', message),
    m.retour('email.delivered', message),
  ]);
  constat(
    'Deux livraisons reçues en même temps',
    { appliquees: ensemble.filter(({ changed }) => changed).length, ...(await comptes()) },
    { appliquees: 1, acceptes: 1, livres: 1, echecs: 0 },
  );
  await m.retour('email.sent', message);
  await m.retour('email.bounced', message);
  constat(
    'Retours tardifs après la livraison (envoi, rejet)',
    { ...(await comptes()), messages: await m.messages(id) },
    { acceptes: 1, livres: 1, echecs: 0, messages: { DELIVERED: 1 } },
  );
  await m.retour('email.delivered', 'identifiant-inconnu');
  constat(
    'Retour pour un message inconnu : gardé à rapprocher, aucun compte changé',
    { ...(await comptes()), aRapprocher: await m.db.marketingProviderReconciliation.count() },
    { acceptes: 1, livres: 1, echecs: 0, aRapprocher: 1 },
  );
});

it('plainte reçue après la livraison', async () => {
  const restaurant = await m.creerRestaurant();
  const [client] = await m.invites(restaurant, 2);
  const id = await annoncePartie(restaurant);
  const { id: message } = m.fauxResend.appels.find((appel) => appel.to === client.email)!;
  await m.retour('email.delivered', message);
  for (const passage of ['Plainte', 'Même plainte reçue deux fois']) {
    await m.retour('email.complained', message);
    constat(
      `${passage} : la personne est écartée et inscrite au registre d’opposition`,
      {
        messages: await m.messages(id),
        ecartee: await m.db.marketingSuppression.count({ where: { customerId: client.id } }),
        registre: await m.db.marketingOptOut.count({ where: { restaurantId: restaurant.id } }),
        livres: (await m.campagne(id)).deliveredCount,
        echecs: (await m.campagne(id)).failedCount,
      },
      {
        messages: { ACCEPTED: 1, 'COMPLAINED:EMAIL_COMPLAINED': 1 },
        ecartee: 1,
        registre: 1,
        livres: 1,
        echecs: 1,
      },
    );
  }
  constat('Annonce suivante : destinataires', (await m.brouillon(restaurant)).audienceCount, 1);
});
