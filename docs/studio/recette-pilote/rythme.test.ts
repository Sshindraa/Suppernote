/** Observation du rythme : douze semaines d'un même service, sur le vrai collecteur et sa vraie base. */
import { afterAll, expect, it } from 'vitest';
import { env } from '../../../apps/api/src/env';
import { readSnapshots } from '../../../apps/api/src/modules/marketing-arbiter/readers';
import { getServiceBookComparison } from '../../../apps/api/src/modules/service-book-memory/service-book-memory.read';
import { runServiceBookMemoryJob } from '../../../apps/api/src/modules/service-book-memory/service-book-memory.runner';
import { serviceBookMemoryWorker } from '../../../apps/api/src/modules/service-book-memory/service-book-memory.worker';
import { addDaysToDateKey } from '../../../apps/api/src/shared/timezone/restaurant-day';
import { zonedTimeToUtc } from '../../../apps/api/src/shared/timezone/restaurant-time';
import * as m from './monde';
import { constat } from './monde';

const PARIS = 'Europe/Paris';
const MIDI = { thu: { open: '12:00', close: '14:30' } };
/** Jeudi de la semaine `n` : du 7 février (1) au 25 avril 2030 (12), changement d'heure compris. */
const jeudi = (n: number) => addDaysToDateKey('2030-02-07', 7 * (n - 1));
const a = (date: string, heure: string, minutes = 0) =>
  new Date(zonedTimeToUtc(date, heure, PARIS).getTime() + minutes * 60_000);

const passage = (instant: Date, liste: string[]) => {
  m.horloge(instant);
  return runServiceBookMemoryJob({
    prisma: m.db,
    enabled: true,
    restaurantIdsRaw: liste.join(','),
  });
};
const couverts = (restaurantId: string, date: string, partySize: number) =>
  m.db.reservation.create({
    data: {
      restaurantId,
      reservedAt: a(date, '12:30'),
      partySize,
      customerName: 'Fictif',
      state: 'CONFIRMED',
      channel: 'WEB',
    },
  });
const releves = (restaurantId: string) =>
  m.db.serviceBookSnapshot.count({ where: { restaurantId } });
const serviceId = (date: string) => `svc:${date}:0`;
const comparer = async (restaurantId: string, date: string, prisma = m.db) => {
  const lu = await getServiceBookComparison({
    prisma,
    restaurantId,
    operatingDate: date,
    serviceId: serviceId(date),
    deadline: 'J_MINUS_2',
  });
  return { references: lu.comparables.count, avis: lu.missingReason ?? lu.status };
};

afterAll(async () => {
  m.ecrireComptes('rythme', 'Observation du rythme');
  await serviceBookMemoryWorker.close();
  await m.fermer();
});

it('fermé par défaut : ni réglage coupé, ni liste inutilisable ne relèvent quoi que ce soit', async () => {
  const restaurant = await m.creerRestaurant({ horaires: MIDI });
  await couverts(restaurant.id, jeudi(1), 8);
  // Une échéance est due à cet instant : seul le réglage empêche le relevé.
  m.horloge(a(addDaysToDateKey(jeudi(1), -2), '16:00'));
  const cas: [string, 'true' | 'false', string | undefined, number][] = [
    ['réglage coupé, liste valide', 'false', restaurant.id, 0],
    ['réglage actif, liste absente', 'true', undefined, 0],
    ['réglage actif, liste vide', 'true', '', 0],
    ['réglage actif, virgules seules', 'true', ' , ', 0],
    ['réglage actif, valeur non reconnue', 'true', 'tous', 0],
    ['réglage actif, identifiant inconnu', 'true', '00000000-0000-4000-8000-000000000000', 0],
    ['réglage actif, liste valide (contrôle)', 'true', restaurant.id, 1],
  ];
  for (const [nom, actif, liste, attendu] of cas) {
    Object.assign(env, {
      SERVICE_BOOK_MEMORY_ENABLED: actif,
      SERVICE_BOOK_MEMORY_RESTAURANT_IDS: liste,
    });
    const tache = await m.queues.serviceBookMemory.add('capture', {});
    await m.jusqua(async () => ['completed', 'failed'].includes(await tache.getState()), nom);
    constat(`Vrai programme de relevé : ${nom}`, await releves(restaurant.id), attendu);
  }
  Object.assign(env, { SERVICE_BOOK_MEMORY_ENABLED: 'false' });
});

it('douze semaines : fermeture, semaine manquante, changement d’horaires, maison témoin', async () => {
  const maison = await m.creerRestaurant({ horaires: MIDI });
  const voisine = await m.creerRestaurant({ nom: 'Autre volontaire', horaires: MIDI });
  const temoin = await m.creerRestaurant({ nom: 'Maison témoin', horaires: MIDI });
  const liste = [maison.id, voisine.id];
  const attendus: [number, number, string][] = [
    [1, 0, 'HISTORIQUE_INSUFFISANT'],
    [2, 1, 'HISTORIQUE_INSUFFISANT'],
    [3, 0, 'SERVICE_FERME'],
    [4, 2, 'HISTORIQUE_INSUFFISANT'],
    [5, 0, 'COLLECTE_ABSENTE'],
    [6, 3, 'HISTORIQUE_INSUFFISANT'],
    [7, 4, 'CONSTAT_DESCRIPTIF'],
    [8, 5, 'CONSTAT_DESCRIPTIF'],
    [9, 6, 'CONSTAT_DESCRIPTIF'],
    [10, 7, 'CONSTAT_DESCRIPTIF'],
    [11, 8, 'COMPARAISON_COMPLETE'],
    [12, 0, 'HISTORIQUE_INSUFFISANT'],
  ];
  const notes: Record<number, string> = {
    3: 'fermeture',
    5: 'programme de relevé arrêté toute la semaine',
    8: 'relevé J−1 en retard de 6 minutes',
    9: 'après le changement d’heure',
    11: 'carnet creux',
    12: 'horaires changés',
  };

  for (const [n, references, avis] of attendus) {
    const date = jeudi(n);
    const mardi = addDaysToDateKey(date, -2);
    const mercredi = addDaysToDateKey(date, -1);
    m.horloge(a(mardi, '09:00'));
    if (n === 3) {
      const fermeture = await m.gerant(maison, 'PATCH', `/restaurants/${maison.id}`, {
        closures: [{ startDate: date, endDate: date }],
      });
      expect(fermeture.statut).toBe(200);
    }
    if (n === 12) {
      await m.db.restaurant.update({
        where: { id: maison.id },
        data: { openingHours: { thu: { open: '11:30', close: '14:00' } } },
      });
    }
    if (n !== 3) await couverts(maison.id, date, n === 11 ? 4 : 10 + (n % 3));
    await couverts(voisine.id, date, 40);
    await couverts(temoin.id, date, 20);
    if (n !== 5) {
      await passage(a(mardi, '16:00'), liste);
      if (n === 1) await passage(a(mardi, '16:00', 4), liste);
      if (n !== 3) await couverts(maison.id, date, 2);
      await passage(a(mercredi, '16:00', n === 8 ? 6 : 0), liste);
      if (n !== 3) await couverts(maison.id, date, 4);
      await passage(a(date, n === 12 ? '09:30' : '10:00'), [maison.id]);
      await passage(a(date, '10:00'), [voisine.id]);
    }
    m.horloge(a(date, '10:00'));
    constat(
      `Semaine ${n}, jeudi ${date}${notes[n] ? ` (${notes[n]})` : ''}`,
      await comparer(maison.id, date),
      { references, avis },
    );
  }

  const parEcheance = await m.db.serviceBookSnapshot.groupBy({
    by: ['deadline'],
    where: { restaurantId: maison.id },
    _count: true,
    orderBy: { deadline: 'asc' },
  });
  constat(
    'Le collecteur garde trois échéances ; 10 semaines relevées, 1 retard trop long',
    Object.fromEntries(parEcheance.map((ligne) => [ligne.deadline, ligne._count])),
    { J_MINUS_2: 10, J_MINUS_1: 9, H_MINUS_2: 10 },
  );

  const complet = await getServiceBookComparison({
    prisma: m.db,
    restaurantId: maison.id,
    operatingDate: jeudi(11),
    serviceId: serviceId(jeudi(11)),
    deadline: 'J_MINUS_2',
  });
  constat(
    'Première comparaison complète : instant du relevé et écart, sans la voisine à 40 couverts',
    {
      releveLe: complet.reference.plannedAt,
      couverts: complet.target?.confirmedCovers,
      habituel: complet.comparables.medianConfirmedCovers,
      plusHaut: complet.comparables.maxConfirmedCovers,
    },
    { releveLe: a('2030-04-16', '16:00').toISOString(), couverts: 4, habituel: 11, plusHaut: 12 },
  );

  const arbitre = await readSnapshots({
    restaurantId: maison.id,
    serviceId: serviceId(jeudi(11)),
  });
  const lus = arbitre.comparables.ok ? arbitre.comparables.value : [];
  constat(
    'Lecteur de l’arbitre : J−2 et H−2 seulement, 8 références, aucun J−1',
    {
      cible: arbitre.target.ok && arbitre.target.value?.confirmed,
      references: lus.length,
      avecH2: lus.filter((ligne) => ligne.h2 !== null).length,
      progression: [...new Set(lus.map((ligne) => ligne.h2! - ligne.confirmed))],
    },
    { cible: 4, references: 8, avecH2: 8, progression: [6] },
  );
  constat(
    'Maison témoin, hors liste, même service et mêmes horaires',
    { releves: await releves(temoin.id), ...(await comparer(temoin.id, jeudi(11))) },
    { releves: 0, references: 0, avis: 'COLLECTE_ABSENTE' },
  );
  await expect(
    m.db.serviceBookSnapshot.updateMany({
      where: { restaurantId: maison.id },
      data: { confirmedCovers: 0 },
    }),
  ).rejects.toThrow(/immutable/);

  // Conservation : essais sur ces données fictives, chacun annulé avant le suivant.
  const relireApresPurge = async (aujourdhui: string, jours: number) => {
    const annule = new Error('annulé');
    let resultat = {};
    await m.db
      .$transaction(async (tx) => {
        const { count } = await tx.serviceBookSnapshot.deleteMany({
          where: {
            restaurantId: maison.id,
            operatingDate: { lt: addDaysToDateKey(aujourdhui, -jours) },
          },
        });
        resultat = { effaces: count, ...(await comparer(maison.id, jeudi(11), tx as typeof m.db)) };
        throw annule;
      })
      .catch((erreur) => {
        if (erreur !== annule) throw erreur;
      });
    return resultat;
  };
  constat('Le jour de la comparaison, purge à 56 jours', await relireApresPurge('2030-04-16', 56), {
    effaces: 6,
    references: 6,
    avis: 'CONSTAT_DESCRIPTIF',
  });
  constat('Le jour de la comparaison, purge à 84 jours', await relireApresPurge('2030-04-16', 84), {
    effaces: 0,
    references: 8,
    avis: 'COMPARAISON_COMPLETE',
  });
  const finEvaluation = addDaysToDateKey(jeudi(11), 42);
  constat(
    'Six semaines d’évaluation plus tard, purge à 84 jours : l’avis ne peut plus être relu',
    await relireApresPurge(finEvaluation, 84),
    { effaces: 9, references: 5, avis: 'CONSTAT_DESCRIPTIF' },
  );
  constat(
    'Six semaines d’évaluation plus tard, purge à 126 jours : l’avis reste vérifiable',
    await relireApresPurge(finEvaluation, 126),
    { effaces: 0, references: 8, avis: 'COMPARAISON_COMPLETE' },
  );

  // Retrait de la maison.
  const avant = { maison: await releves(maison.id), voisine: await releves(voisine.id) };
  await couverts(maison.id, jeudi(13), 10);
  await passage(a(addDaysToDateKey(jeudi(13), -2), '16:00'), [voisine.id]);
  constat(
    'Retirée de la liste : plus aucun nouveau relevé, les anciens restent',
    {
      maison: (await releves(maison.id)) - avant.maison,
      voisine: (await releves(voisine.id)) - avant.voisine,
      ancienneteGardee: avant.maison,
    },
    { maison: 0, voisine: 1, ancienneteGardee: 29 },
  );
  const reservations = () => m.db.reservation.count({ where: { restaurantId: maison.id } });
  const carnet = await reservations();
  const { count } = await m.db.serviceBookSnapshot.deleteMany({
    where: { restaurantId: maison.id },
  });
  constat(
    'Effacement de ses seuls relevés : la voisine et les réservations ne bougent pas',
    {
      effaces: count,
      restants: await releves(maison.id),
      voisine: await releves(voisine.id),
      carnetIntact: (await reservations()) === carnet,
    },
    { effaces: 29, restants: 0, voisine: avant.voisine + 1, carnetIntact: true },
  );
  constat(
    'Dernière maison retirée : liste vide',
    await passage(a(addDaysToDateKey(jeudi(13), -1), '16:00'), []),
    { skipped: true, reason: 'UNUSABLE_ALLOWLIST' },
  );
});

it('sans aucun incident, neuvième semaine', async () => {
  const maison = await m.creerRestaurant({ horaires: MIDI });
  for (let n = 1; n <= 9; n++) {
    await couverts(maison.id, jeudi(n), 10);
    await passage(a(addDaysToDateKey(jeudi(n), -2), '16:00'), [maison.id]);
  }
  constat(
    'Sans incident : semaine 8 puis semaine 9 (mardi 2 avril, 16 h)',
    [await comparer(maison.id, jeudi(8)), await comparer(maison.id, jeudi(9))],
    [
      { references: 7, avis: 'CONSTAT_DESCRIPTIF' },
      { references: 8, avis: 'COMPARAISON_COMPLETE' },
    ],
  );
});
