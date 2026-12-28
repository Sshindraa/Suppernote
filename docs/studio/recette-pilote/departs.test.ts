/** Contrôles au départ : motif exact, aucun doublon, et ce que le code ne garantit pas encore. */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeEach, expect, it } from 'vitest';
import * as m from './monde';
import { constat, issue } from './monde';

const MARDI_10H = m.paris('2030-03-12', '10:00');
const JEUDI_10H = m.paris(m.JEUDI, '10:00');
const VENDREDI_10H = m.paris('2030-03-15', '10:00');

beforeEach(() => {
  m.horloge(m.LUNDI_10H);
  m.fauxResend.remettre();
  delete process.env.MARKETING_RECIPIENT_ALLOWLIST;
});
afterAll(async () => {
  m.ecrireComptes('departs', 'Contrôles au départ');
  await m.fermer();
});

async function programmee(
  options: Parameters<typeof m.creerRestaurant>[0] & { nombre?: number; texte?: string } = {},
  quand = MARDI_10H,
) {
  const restaurant = await m.creerRestaurant(options);
  await m.invites(restaurant, options.nombre ?? 3);
  const { id } = await m.brouillon(restaurant, { texte: options.texte });
  expect((await m.programmer(restaurant, id, quand)).statut).toBe(200);
  return { restaurant, id };
}
const SANS_LIEN = m.TEXTE.replace('Réserver : {{reservationLink}}\n\n', '');
const arret = (motif: string) => ({
  appels: 0,
  messages: { PENDING: 3 },
  campagne: 'PAUSED',
  motif,
});

it('fermeture ajoutée après la programmation', async () => {
  const { restaurant, id } = await programmee();
  const fermeture = await m.gerant(restaurant, 'PATCH', `/restaurants/${restaurant.id}`, {
    closures: [{ startDate: m.JEUDI, endDate: m.JEUDI, label: 'Travaux' }],
  });
  expect(fermeture.statut).toBe(200);
  await m.laisserPartir(id, MARDI_10H);
  constat('Fermeture ajoutée', await issue(id), arret('TARGET_SERVICE_CLOSED'));
  await m.queues.marketingCampaign.remove(`marketing-campaign-${id}`);
  await m.queues.marketingCampaign.add(
    'send-campaign',
    { campaignId: id, restaurantId: restaurant.id },
    { jobId: `marketing-campaign-${id}` },
  );
  await m.finDeTache(id);
  constat('Même tâche rejouée', { appels: m.fauxResend.appels.length }, { appels: 0 });
});

it('lien de réservation devenu inutilisable', async () => {
  const delai = await programmee({}, JEUDI_10H);
  await m.db.restaurantExposureSettings.update({
    where: { restaurantId: delai.restaurant.id },
    data: { minLeadTimeMinutes: 360 },
  });
  await m.laisserPartir(delai.id, JEUDI_10H);
  constat(
    'Délai en ligne porté à 6 h, envoi à 10 h le jour même',
    await issue(delai.id),
    arret('TARGET_SERVICE_BOOKING_CLOSED'),
  );

  for (const [texte, attendu] of [
    [m.TEXTE, arret('TARGET_SERVICE_BOOKING_CLOSED')],
    [SANS_LIEN, { appels: 3, messages: { ACCEPTED: 3 }, campagne: 'SENT', motif: null }],
  ] as const) {
    m.horloge(m.LUNDI_10H);
    m.fauxResend.remettre();
    const { restaurant, id } = await programmee({ texte });
    await m.db.restaurantExposureSettings.update({
      where: { restaurantId: restaurant.id },
      data: { connectPublished: false },
    });
    await m.laisserPartir(id, MARDI_10H);
    constat(
      `Page de réservation dépubliée, texte ${texte === SANS_LIEN ? 'sans' : 'avec'} lien`,
      await issue(id),
      attendu,
    );
  }
});

it('sans plan de salle', async () => {
  const avec = await programmee({ tables: [] });
  await m.laisserPartir(avec.id, MARDI_10H);
  constat('Sans plan, avec lien', await issue(avec.id), arret('TARGET_SERVICE_NO_FLOOR_PLAN'));
  m.horloge(m.LUNDI_10H);
  const sans = await programmee({ tables: [], texte: SANS_LIEN });
  await m.laisserPartir(sans.id, MARDI_10H);
  constat('Sans plan, sans lien', await issue(sans.id), {
    appels: 3,
    messages: { ACCEPTED: 3 },
    campagne: 'SENT',
    motif: null,
  });
});

it('11 acceptés, 1 incertain, 16 non envoyés, puis reprise en brouillon', async () => {
  const { restaurant, id } = await programmee({ nombre: 28 }, JEUDI_10H);
  m.fauxResend.remettre(() => {
    if (m.fauxResend.appels.length < 11) return 'accepte';
    // Au 12e appel la réponse se perd, et le service est déjà passé quand le worker reprend la main.
    m.horloge(m.paris(m.JEUDI, '16:05'));
    return 'coupe';
  });
  await m.laisserPartir(id, JEUDI_10H);
  const arretee = await issue(id);
  constat('Réponse perdue au 12e appel, service terminé', arretee, {
    appels: 12,
    messages: { ACCEPTED: 11, 'FAILED:PROVIDER_RESULT_UNKNOWN': 1, PENDING: 16 },
    campagne: 'PAUSED',
    motif: 'TARGET_SERVICE_ENDED',
  });
  const liste = await m.gerant(restaurant, 'GET', '/marketing/campaigns');
  constat(
    'Comptes rendus au gérant',
    liste.corps.data.find((ligne: { id: string }) => ligne.id === id).sendOutcome,
    { accepted: 11, toVerify: 1, notSent: 16 },
  );

  const dejaVus = new Set(m.fauxResend.appels.map((appel) => appel.to));
  const reprise = await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/resume`, {});
  const seconde = await m.gerant(restaurant, 'POST', `/marketing/campaigns/${id}/resume`, {});
  const copie = reprise.corps.data;
  constat(
    'Reprise après le service, texte inchangé : seules les 16 personnes jamais appelées',
    {
      reponses: [reprise.statut, seconde.statut],
      statut: copie.status,
      destinataires: copie.audienceCount,
      serviceVise: copie.targetServiceStart,
      texteEncoreDate: copie.bodyTemplate.includes('Jeudi midi'),
    },
    {
      reponses: [201, 409],
      statut: 'DRAFT',
      destinataires: 16,
      serviceVise: null,
      texteEncoreDate: true,
    },
  );

  m.fauxResend.remettre();
  await m.programmer(restaurant, copie.id, VENDREDI_10H);
  await m.laisserPartir(copie.id, VENDREDI_10H);
  constat(
    'LIMITE : programmé vendredi sans relire, l’e-mail annonce encore « Jeudi midi »',
    {
      ...(await issue(copie.id)),
      dejaAppeles: m.fauxResend.appels.filter((appel) => dejaVus.has(appel.to)).length,
      jeudiMidi: m.fauxResend.appels.every((appel) => appel.html.includes('Jeudi midi')),
    },
    {
      appels: 16,
      messages: { ACCEPTED: 16 },
      campagne: 'SENT',
      motif: null,
      dejaAppeles: 0,
      jeudiMidi: true,
    },
  );
});

it('reprise après une panne du programme d’envoi', async () => {
  const { id } = await programmee({ nombre: 6 });
  // État laissé par une coupure brutale : 2 acceptés, 1 appel sans réponse, 3 à faire.
  const envois = await m.db.campaignMessage.findMany({
    where: { campaignId: id },
    include: { customer: true },
    orderBy: { id: 'asc' },
  });
  await m.db.marketingCampaign.update({
    where: { id },
    data: { status: 'SENDING', startedAt: MARDI_10H, acceptedCount: 2 },
  });
  for (const { id: message } of envois.slice(0, 2)) {
    await m.db.campaignMessage.update({
      where: { id: message },
      data: { status: 'ACCEPTED', acceptedAt: MARDI_10H, sentAt: MARDI_10H },
    });
  }
  await m.db.campaignMessage.update({ where: { id: envois[2].id }, data: { status: 'SENDING' } });
  await m.laisserPartir(id, m.paris('2030-03-12', '10:30'));
  const dejaVus = new Set(envois.slice(0, 3).map(({ customer }) => customer.emailNormalized));
  constat(
    'Coupure simulée en base : seules les 3 personnes jamais appelées le sont, une fois',
    {
      ...(await issue(id)),
      dejaAppeles: m.fauxResend.appels.filter((appel) => dejaVus.has(appel.to)).length,
    },
    {
      appels: 3,
      messages: { ACCEPTED: 5, 'FAILED:STALE_CLAIM_MANUAL_REVIEW': 1 },
      campagne: 'FAILED',
      motif: 'STALE_CLAIM_MANUAL_REVIEW',
      dejaAppeles: 0,
    },
  );
});

it('liste d’adresses de test', async () => {
  const cas = [
    ['une adresse de la liste', (adresse: string) => adresse, 1],
    ['une autre adresse', () => 'autre@recette.localhost', 0],
    ['une virgule seule', () => ' , ', 0],
    ['Hors essai, liste absente : aucun filtre', () => undefined, 2],
  ] as const;
  for (const [nom, valeur, appels] of cas) {
    m.horloge(m.LUNDI_10H);
    m.fauxResend.remettre();
    const restaurant = await m.creerRestaurant();
    const [premier] = await m.invites(restaurant, 2);
    const { id } = await m.brouillon(restaurant);
    await m.programmer(restaurant, id, MARDI_10H);
    const liste = valeur(premier.email);
    if (liste === undefined) delete process.env.MARKETING_RECIPIENT_ALLOWLIST;
    else process.env.MARKETING_RECIPIENT_ALLOWLIST = liste;
    await m.laisserPartir(id, MARDI_10H);
    const etat = await m.gerant(restaurant, 'GET', '/marketing/providers/readiness');
    constat(
      `Liste blanche : ${nom} (2 destinataires)`,
      {
        appels: m.fauxResend.appels.length,
        annonceeActive: etat.corps.data.recipientAllowlistActive,
      },
      { appels, annonceeActive: liste !== undefined },
    );
  }
});

it('réglage d’envoi coupé, puis fenêtre rouverte', async () => {
  const { restaurant, id } = await programmee();
  try {
    process.env.MARKETING_SENDS_ENABLED = 'false';
    const autre = await m.brouillon(restaurant);
    const refus = await m.programmer(restaurant, autre.id, MARDI_10H);
    constat('Réglage coupé : programmer est refusé', refus.statut, 503);
    await m.laisserPartir(id, MARDI_10H, ['delayed', 'failed']);
    constat('Réglage coupé après la programmation : premier essai', await issue(id), {
      appels: 0,
      messages: { PENDING: 3 },
      campagne: 'SCHEDULED',
      motif: null,
    });
    // La file réessaie d'elle-même pendant 75 secondes ; on joue ses 5 essais.
    const tache = await m.queues.marketingCampaign.getJob(`marketing-campaign-${id}`);
    while (!(await tache!.isFailed())) {
      const { attemptsMade } = (await m.queues.marketingCampaign.getJob(tache!.id!))!;
      if (await tache!.isDelayed()) await tache!.promote();
      await m.jusqua(
        async () =>
          (await m.queues.marketingCampaign.getJob(tache!.id!))!.attemptsMade > attemptsMade,
        'essai suivant',
      );
    }
    await m.jusqua(async () => (await issue(id)).campagne === 'PAUSED', 'annonce suspendue');
  } finally {
    process.env.MARKETING_SENDS_ENABLED = 'true';
  }
  constat('Essais épuisés, puis fenêtre rouverte : rien ne repart seul', await issue(id), {
    appels: 0,
    messages: { PENDING: 3 },
    campagne: 'PAUSED',
    motif: 'TARGET_SERVICE_SEND_INTERRUPTED',
  });
});

it('verrou de livraison : bloque un déploiement, pas un envoi', () => {
  const depot = resolve(import.meta.dirname, '../../..');
  // Copie jetable : le script lit apps/api/.env à côté de lui, jamais le vrai fichier ici.
  const copie = mkdtempSync(join(tmpdir(), 'recette-verrou-'));
  try {
    mkdirSync(join(copie, 'scripts'));
    mkdirSync(join(copie, 'apps/api'), { recursive: true });
    // Le script vérifie que chaque preuve citée existe : on lie le reste du dépôt, sauf les .env.
    for (const dossier of ['apps', 'apps/api']) {
      for (const nom of readdirSync(join(depot, dossier))) {
        if (nom !== 'api' && !nom.startsWith('.env')) {
          symlinkSync(join(depot, dossier, nom), join(copie, dossier, nom));
        }
      }
    }
    copyFileSync(
      join(depot, 'scripts/verify-product-gates.mjs'),
      join(copie, 'scripts/verify-product-gates.mjs'),
    );
    symlinkSync(join(depot, 'docs'), join(copie, 'docs'));
    const deploiementPermis = (contenu: string) => {
      writeFileSync(join(copie, 'apps/api/.env'), contenu);
      const { status } = spawnSync('node', [join(copie, 'scripts/verify-product-gates.mjs')], {
        env: { PATH: process.env.PATH, DEPLOY_ENV: 'prod' },
      });
      return status === 0;
    };
    constat(
      'Verrou : déploiement en production permis selon le fichier de réglages (fictif)',
      {
        toutCoupe: deploiementPermis('MARKETING_SENDS_ENABLED=false\n'),
        envoisActifs: deploiementPermis('MARKETING_SENDS_ENABLED=true\n'),
        relevesActifs: deploiementPermis('SERVICE_BOOK_MEMORY_ENABLED=true\n'),
      },
      { toutCoupe: true, envoisActifs: false, relevesActifs: true },
    );
  } finally {
    rmSync(copie, { recursive: true, force: true });
  }
});

it('disponibilité vérifiée pour deux couverts', async () => {
  const { restaurant, id } = await programmee({ tables: [2, 2] });
  await m.laisserPartir(id, MARDI_10H);
  const reserver = async (couverts: number) =>
    (await m.reserver(restaurant, null, { couverts })).statut === 200;
  constat(
    'LIMITE : deux tables de deux, l’annonce part ; un groupe de 4 ne peut pas réserver',
    {
      appels: m.fauxResend.appels.length,
      pour2: await reserver(2),
      pour4: await reserver(4),
    },
    { appels: 3, pour2: true, pour4: false },
  );
});

it('heures d’envoi à la programmation', async () => {
  const restaurant = await m.creerRestaurant();
  await m.invites(restaurant, 1);
  const { id } = await m.brouillon(restaurant);
  constat(
    'Programmation à 21 h, heure de Paris',
    (await m.programmer(restaurant, id, m.paris('2030-03-12', '21:00'))).corps.error,
    'CAMPAIGN_OUTSIDE_HOURS',
  );
});
