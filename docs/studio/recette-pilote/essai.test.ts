/** Essai isolé : un seul établissement, des adresses choisies, les heures permises, sinon zéro appel. */
import { afterAll, beforeEach, expect, it } from 'vitest';
import * as m from './monde';
import { constat, issue } from './monde';

const MARDI = '2030-03-12';
const MARDI_10H = m.paris(MARDI, '10:00');
const MERCREDI_10H = m.paris('2030-03-13', '10:00');
const LUNDI_15H = m.paris('2030-03-11', '15:00');
const LUNDI_16H = m.paris('2030-03-11', '16:00');
const TESTEUR = 'testeur@recette.localhost';
const GERANT = 'gerant@recette.localhost';
const REGLAGES = [
  'MARKETING_PILOT_RESTAURANT_ID',
  'MARKETING_RECIPIENT_ALLOWLIST',
  'MARKETING_SENDS_ENABLED',
  'MARKETING_SENDS_ALL_RESTAURANTS',
] as const;

/** Réglages comme les lirait le programme après un rechargement ; `undefined` = ligne absente. */
function reglages(
  pilote?: string,
  liste?: string,
  envois: string | undefined = 'true',
  // Hors essai, les scénarios généraux demandent l'ouverture à tous.
  tous: string | undefined = pilote === undefined ? 'true' : undefined,
) {
  [pilote, liste, envois, tous].forEach((valeur, i) => {
    if (valeur === undefined) delete process.env[REGLAGES[i]];
    else process.env[REGLAGES[i]] = valeur;
  });
}

beforeEach(async () => {
  await m.viderFile();
  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre();
  reglages();
});
afterAll(async () => {
  reglages();
  m.ecrireComptes('essai', 'Essai isolé');
  await m.fermer();
});

const testVersGerant = async (restaurant: m.Restaurant, id: string) =>
  (await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/test-send`)).statut;

it('réglages de l’essai : tout ce qui n’est pas complet et cohérent n’envoie rien', async () => {
  const cas: Array<[string, (id: string) => [string?, string?, string?], number]> = [
    ['complets', (id) => [id, `${TESTEUR}, ${GERANT}`], 1],
    ['établissement vide', () => ['', TESTEUR], 0],
    ['établissement en espaces', () => ['  ', TESTEUR], 0],
    ['deux établissements', (id) => [`${id},${id}`, TESTEUR], 0],
    ['autre établissement', () => ['inconnu', TESTEUR], 0],
    ['liste absente', (id) => [id], 0],
    ['liste vide', (id) => [id, ''], 0],
    ['liste en espaces', (id) => [id, '   '], 0],
    ['liste réduite à une virgule', (id) => [id, ','], 0],
    ['une adresse valide et une entrée invalide', (id) => [id, `${TESTEUR},pas-une-adresse`], 0],
    ['une adresse valide et une virgule en trop', (id) => [id, `${TESTEUR},`], 0],
    ['une adresse et un numéro', (id) => [id, `${TESTEUR},+33639980000`], 0],
    ['interrupteur général coupé', (id) => [id, TESTEUR, 'false'], 0],
    ['interrupteur général mal écrit', (id) => [id, TESTEUR, 'TRUE'], 0],
  ];
  for (const [nom, valeurs, appels] of cas) {
    m.horloge(m.LUNDI_10H);
    m.fauxResend.remettre();
    reglages();
    const restaurant = await m.creerRestaurant();
    await m.invites(restaurant, 2, { adresses: [TESTEUR] });
    const { id } = await m.brouillon(restaurant);
    // Programmée avant l'essai : la tâche attend déjà dans la file.
    expect((await m.programmer(restaurant, id, MARDI_10H)).statut).toBe(200);
    reglages(...valeurs(restaurant.id));
    await m.laisserPartir(id, MARDI_10H, ['completed', 'delayed', 'failed']);
    const depart = m.fauxResend.appels.length;
    const autre = await m.brouillon(restaurant);
    const test = await testVersGerant(restaurant, autre.id);
    constat(
      `Réglages : ${nom}`,
      {
        departs: depart,
        programmer: (await m.programmer(restaurant, autre.id, MERCREDI_10H)).statut,
        test,
        appelsEnTout: m.fauxResend.appels.length,
      },
      appels
        ? { departs: 1, programmer: 200, test: 200, appelsEnTout: 2 }
        : { departs: 0, programmer: 503, test: 503, appelsEnTout: 0 },
    );
  }
});

it('hors essai, rien ne change : liste absente, aucun filtre', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 2);
  const { id } = await m.brouillon(restaurant);
  await m.programmer(restaurant, id, MARDI_10H);
  await m.laisserPartir(id, MARDI_10H);
  constat('Sans mode essai, liste absente', (await issue(id)).messages, { ACCEPTED: 2 });
});

it('la ligne d’essai disparaît alors que les envois sont autorisés', async () => {
  const essai = await m.creerRestaurant({ nom: 'Maison de l’essai' });
  const voisin = await m.creerRestaurant({ nom: 'Maison voisine' });
  await m.invites(essai, 2, { adresses: [TESTEUR] });
  await m.invites(voisin, 2, { adresses: [TESTEUR] });
  reglages(essai.id, TESTEUR);
  const annonce = await m.brouillon(essai);
  expect((await m.programmer(essai, annonce.id, MARDI_10H)).statut).toBe(200);
  reglages();
  const voisine = await m.brouillon(voisin);
  expect((await m.programmer(voisin, voisine.id, MARDI_10H)).statut).toBe(200);

  // Il ne reste que l'interrupteur général et la liste : ni essai ni ouverture à tous.
  reglages(undefined, TESTEUR, 'true', 'false');
  delete process.env.MARKETING_SENDS_ALL_RESTAURANTS;
  for (const [restaurant, { id }] of [
    [essai, annonce],
    [voisin, voisine],
  ] as const) {
    await m.laisserPartir(id, MARDI_10H, ['completed', 'delayed', 'failed']);
    constat(
      `Ligne effacée, ${restaurant === essai ? 'maison de l’essai' : 'voisin'}`,
      {
        ...(await issue(id)),
        test: await testVersGerant(restaurant, id),
      },
      {
        appels: 0,
        messages: { PENDING: 2 },
        campagne: 'PAUSED',
        motif: 'TARGET_SERVICE_SEND_INTERRUPTED',
        test: 503,
      },
    );
  }
});

it('deux restaurants, la même adresse autorisée', async () => {
  const essai = await m.creerRestaurant({ nom: 'Maison de l’essai' });
  const voisin = await m.creerRestaurant({ nom: 'Maison voisine' });
  await m.invites(essai, 3, { adresses: [TESTEUR] });
  // 38 destinataires sur les 40 e-mails du jour : compté, le voisin bloquerait l'essai.
  const clientsVoisins = await m.invites(voisin, 38, { adresses: [TESTEUR] });
  const attente = await m.brouillon(voisin);
  expect((await m.programmer(voisin, attente.id, LUNDI_15H)).statut).toBe(200);

  reglages(essai.id, `${TESTEUR},${GERANT}`);
  const annonce = await m.brouillon(essai);
  constat(
    'Budget du jour : les 38 invités du voisin ne comptent pas contre l’essai',
    (await m.programmer(essai, annonce.id, LUNDI_16H)).statut,
    200,
  );
  await m.laisserPartir(attente.id, LUNDI_15H, ['completed', 'delayed', 'failed']);
  constat('Voisin, tâche déjà en file', await issue(attente.id), {
    appels: 0,
    messages: { PENDING: 38 },
    campagne: 'PAUSED',
    motif: 'TARGET_SERVICE_SEND_INTERRUPTED',
  });
  const autre = await m.brouillon(voisin);
  constat(
    'Voisin : programmer, envoyer, recevoir un test',
    [
      (await m.programmer(voisin, autre.id, MERCREDI_10H)).statut,
      (await m.gerant(voisin, 'POST', `/marketing/campaigns/${autre.id}/send`)).statut,
      await testVersGerant(voisin, autre.id),
      m.fauxResend.appels.length,
    ],
    [503, 503, 503, 0],
  );
  const etat = async (restaurant: m.Restaurant) => {
    const { corps } = await m.gerant(restaurant, 'GET', '/marketing/providers/readiness');
    return { envois: corps.data.sendsEnabled, essai: corps.data.pilot };
  };
  constat('État annoncé au restaurant de l’essai', await etat(essai), {
    envois: true,
    essai: 'THIS_RESTAURANT',
  });
  constat('État annoncé au voisin', await etat(voisin), {
    envois: false,
    essai: 'OTHER_RESTAURANT',
  });

  await m.laisserPartir(annonce.id, LUNDI_16H);
  constat(
    'Restaurant de l’essai : seule l’adresse autorisée est appelée',
    { ...(await issue(annonce.id)), adresses: m.fauxResend.appels.map((appel) => appel.to) },
    {
      appels: 1,
      messages: { ACCEPTED: 1, 'CANCELLED:NOT_IN_TEST_ALLOWLIST': 2 },
      campagne: 'SENT',
      motif: null,
      adresses: [TESTEUR],
    },
  );
  constat(
    'Voisin : pression commerciale consommée',
    await m.db.marketingFrequencyWindow.count({ where: { restaurantId: voisin.id } }),
    0,
  );

  // Essai refermé, envois généraux rouverts un autre jour : le voisin retrouve tout son monde.
  reglages();
  m.fauxResend.remettre();
  const reprise = await m.gerant(voisin, 'POST', `/marketing/campaigns/${attente.id}/resume`, {});
  constat('Voisin, après l’essai : destinataires repris', reprise.corps.data.audienceCount, 38);
  const jeudi10h = m.paris(m.JEUDI, '10:00');
  await m.programmer(voisin, reprise.corps.data.id, jeudi10h);
  await m.laisserPartir(reprise.corps.data.id, jeudi10h);
  constat('Voisin, après l’essai', (await issue(reprise.corps.data.id)).messages, {
    ACCEPTED: clientsVoisins.length,
  });
});

it('voisin interrompu en plein envoi, relancé par la file pendant l’essai', async () => {
  const essai = await m.creerRestaurant();
  const voisin = await m.creerRestaurant();
  await m.invites(voisin, 3, { adresses: [TESTEUR] });
  const { id } = await m.brouillon(voisin);
  await m.programmer(voisin, id, MARDI_10H);
  const [enVol] = await m.db.campaignMessage.findMany({ where: { campaignId: id }, take: 1 });
  await m.db.campaignMessage.update({ where: { id: enVol.id }, data: { status: 'SENDING' } });
  await m.db.marketingCampaign.update({ where: { id }, data: { status: 'SENDING' } });
  reglages(essai.id, TESTEUR);
  await m.laisserPartir(id, m.paris(MARDI, '10:30'), ['completed', 'delayed', 'failed']);
  constat('Envoi du voisin repris pendant l’essai : aucun message touché', await issue(id), {
    appels: 0,
    messages: { PENDING: 2, SENDING: 1 },
    campagne: 'PAUSED',
    motif: 'TARGET_SERVICE_SEND_INTERRUPTED',
  });
});

it('l’heure est relue au départ et avant chaque destinataire', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 4);
  const tard = await m.brouillon(restaurant);
  await m.programmer(restaurant, tard.id, m.paris(MARDI, '19:50'));
  await m.laisserPartir(tard.id, m.paris(MARDI, '23:10'));
  constat('Prévu à 19 h 50, programme relancé à 23 h 10', await issue(tard.id), {
    appels: 0,
    messages: { PENDING: 4 },
    campagne: 'PAUSED',
    motif: 'CAMPAIGN_OUTSIDE_HOURS',
  });

  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre(() => {
    // Le deuxième appel aboutit alors que 20 h vient de sonner.
    if (m.fauxResend.appels.length === 1) m.horloge(m.paris(MARDI, '20:00'));
    return 'accepte';
  });
  const lot = await m.brouillon(restaurant);
  await m.programmer(restaurant, lot.id, m.paris(MARDI, '19:59'));
  await m.laisserPartir(lot.id, m.paris(MARDI, '19:59'));
  const attendu = {
    appels: 2,
    messages: { ACCEPTED: 2, PENDING: 2 },
    campagne: 'PAUSED',
    motif: 'CAMPAIGN_OUTSIDE_HOURS',
  };
  constat('Lot de 4 qui passe 20 h après le 2e', await issue(lot.id), attendu);
  const vus = new Set(m.fauxResend.appels.map((appel) => appel.to));

  m.horloge(MERCREDI_10H);
  await m.queues.marketingCampaign.remove(`marketing-campaign-${lot.id}`);
  await m.queues.marketingCampaign.add(
    'send-campaign',
    { campaignId: lot.id, restaurantId: restaurant.id },
    { jobId: `marketing-campaign-${lot.id}` },
  );
  await m.finDeTache(lot.id);
  constat(
    'Le lendemain, même tâche rejouée : aucun report silencieux',
    await issue(lot.id),
    attendu,
  );

  m.fauxResend.remettre();
  const reprise = (await m.gerant(restaurant, 'POST', `/marketing/campaigns/${lot.id}/resume`, {}))
    .corps.data;
  const envoi = await m.gerant(restaurant, 'POST', `/marketing/campaigns/${reprise.id}/send`);
  await m.finDeTache(reprise.id);
  constat(
    'Repris et relancé par le gérant : seulement les 2 restants',
    {
      statut: envoi.statut,
      appels: m.fauxResend.appels.length,
      dejaVus: m.fauxResend.appels.filter((appel) => vus.has(appel.to)).length,
    },
    { statut: 200, appels: 2, dejaVus: 0 },
  );
});

it('fuseau : il faut être entre 8 h et 20 h à Paris et chez le restaurant', async () => {
  for (const [timezone, heure, permis] of [
    ['America/Guadeloupe', '08:30', false],
    ['America/Guadeloupe', '15:00', true],
    ['Indian/Reunion', '19:30', false],
    ['Indian/Reunion', '10:00', true],
  ] as const) {
    m.horloge(m.LUNDI_10H);
    const restaurant = await m.creerRestaurant({ timezone });
    await m.invites(restaurant, 1);
    const { id } = await m.brouillon(restaurant);
    const quand = m.paris(MARDI, heure);
    const locale = quand.toLocaleTimeString('fr-FR', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    });
    const { statut, corps } = await m.programmer(restaurant, id, quand);
    constat(
      `${timezone}, ${heure} à Paris, ${locale} sur place`,
      statut === 200 ? 'acceptée' : corps.error,
      permis ? 'acceptée' : 'CAMPAIGN_OUTSIDE_HOURS',
    );
  }

  await m.viderFile();
  for (const [nom, timezone] of [
    ['Fuseau du restaurant corrigé après la programmation, nuit sur place', 'Pacific/Noumea'],
    ['Fuseau illisible', 'Pas/Un-Fuseau'],
  ]) {
    m.horloge(m.LUNDI_10H);
    m.fauxResend.remettre();
    const restaurant = await m.creerRestaurant();
    await m.invites(restaurant, 1);
    // Sans service visé : seul le contrôle de l'heure peut retenir l'annonce.
    const { id } = await m.brouillon(restaurant, { service: null });
    await m.programmer(restaurant, id, m.paris(MARDI, '15:00'));
    await m.db.restaurant.update({ where: { id: restaurant.id }, data: { timezone } });
    await m.laisserPartir(id, m.paris(MARDI, '15:00'), ['completed', 'delayed', 'failed']);
    constat(nom, await issue(id), {
      appels: 0,
      messages: { PENDING: 1 },
      campagne: 'PAUSED',
      motif: 'CAMPAIGN_OUTSIDE_HOURS',
    });
  }
});
