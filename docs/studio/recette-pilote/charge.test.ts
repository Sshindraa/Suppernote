/**
 * Mesures, hors du passage ordinaire : `CHARGE=1 bash docs/studio/recette-pilote/rejouer.sh charge`.
 * Vraie base, vraie file, worker dans un processus à part, fournisseur simulé sur cette machine.
 */
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as m from './monde';

const CHARGE = Boolean(process.env.CHARGE);
const TAILLES = [100, 1_000, 10_000];
const JOUR = 86_400_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Un fuseau où il est 10 h maintenant : les envois sont permis sans simuler l'horloge.
const decalage = 10 - new Date().getUTCHours();
const FUSEAU = `Etc/GMT${decalage >= 0 ? '-' : '+'}${Math.abs(decalage)}`;

const lignes: string[] = [];
const note = (mesure: string, valeur: string) => {
  lignes.push(`| ${mesure} | ${valeur} |`);
  process.stdout.write(`[charge] ${mesure} : ${valeur}\n`);
};

let serie = 0;
/** Restaurant avec un an d'activité et 3 000 réservations à venir sans rapport avec l'envoi. */
async function restaurantCharge() {
  const restaurant = await m.creerRestaurant({ timezone: FUSEAU });
  const reservations = Array.from({ length: 5_000 }, (_, i) => {
    const quand = new Date(Date.now() + ((i < 3_000 ? i % 60 : -(i % 300)) + 1) * JOUR);
    return {
      restaurantId: restaurant.id,
      customerName: 'Fictif',
      customerPhone: `+3376${String(serie++).padStart(7, '0')}`,
      partySize: 2,
      reservedAt: quand,
      startsAt: quand,
      endsAt: new Date(quand.getTime() + 2 * 3_600_000),
      state: 'HONORED' as const,
    };
  });
  await m.db.reservation.createMany({ data: reservations });
  return restaurant;
}

async function clients(restaurantId: string, n: number) {
  const ids = Array.from({ length: n }, () => randomUUID());
  await m.db.customer.createMany({
    data: ids.map((id) => ({
      id,
      restaurantId,
      name: 'Invité',
      phone: `+3363${String(serie++).padStart(7, '0')}`,
      emailNormalized: `c${serie}@recette.localhost`,
    })),
  });
  await m.db.marketingPermission.createMany({
    data: ids.map((customerId) => ({
      restaurantId,
      customerId,
      channel: 'EMAIL' as const,
      status: 'OPTED_IN' as const,
      source: 'CHARGE',
      consentedAt: new Date('2025-01-01'),
    })),
  });
  return ids;
}

async function lancer(restaurantId: string, ids: string[]) {
  const { id } = await m.db.marketingCampaign.create({
    data: {
      restaurantId,
      name: 'Charge',
      objective: 'Mesure',
      channel: 'EMAIL',
      status: 'READY',
      subject: 'Invitation',
      bodyTemplate: 'Bonjour {{unsubscribeUrl}}',
      createdByHash: 'x',
      timezone: FUSEAU,
      audienceCount: ids.length,
    },
  });
  await m.db.campaignAudienceMember.createMany({
    data: ids.map((customerId) => ({
      campaignId: id,
      customerId,
      audienceVersion: 1,
      inclusionReason: 'CHANNEL_OPT_IN',
      capturedAt: new Date(),
      snapshot: {},
    })),
  });
  await m.queues.marketingCampaign.add(
    'send-campaign',
    { campaignId: id, restaurantId },
    { jobId: `marketing-campaign-${id}` },
  );
  return id;
}

const ouvriers: ChildProcess[] = [];
async function ouvrier(sansDebit: boolean) {
  const enfant = fork(fileURLToPath(new URL('./charge-worker.ts', import.meta.url)), [], {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, CHARGE_SANS_DEBIT: sansDebit ? '1' : '' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  ouvriers.push(enfant);
  await new Promise((resolve, reject) => {
    enfant.once('message', resolve);
    enfant.once('exit', (code) => reject(new Error(`worker arrêté (${code})`)));
  });
  return enfant;
}
const arreter = async (enfant: ChildProcess) => {
  const fini = new Promise((resolve) => enfant.once('exit', resolve));
  enfant.kill('SIGKILL');
  await fini;
};
const memoireMo = (enfant: ChildProcess) =>
  Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(enfant.pid)])) / 1024);

/** Attend la fin des campagnes ; rend la mémoire maximale du worker. */
async function attendre(ids: string[], enfant: ChildProcess, pendant?: () => Promise<void>) {
  let memoire = 0;
  for (;;) {
    memoire = Math.max(memoire, memoireMo(enfant));
    const ouvertes = await m.db.marketingCampaign.count({
      where: { id: { in: ids }, status: { in: ['READY', 'SENDING'] } },
    });
    if (ouvertes === 0) return memoire;
    if (pendant) await pendant();
    await pause(pendant ? 50 : 500);
  }
}

const requetes = async () => {
  const [{ total }] = await m.db.$queryRaw<Array<{ total: bigint }>>`
    SELECT coalesce(sum(calls), 0)::bigint AS total FROM pg_stat_statements
    WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())`;
  return Number(total);
};
const remettreCompteur = () => m.db.$executeRaw`SELECT pg_stat_statements_reset()`;

/** Réservation en ligne du même restaurant : blocage puis confirmation. */
let creneau = 0;
async function reserverUneFois(restaurant: m.Restaurant, durees: number[]) {
  // Créneaux à venir, du mardi au samedi, cinq tables par service.
  const jours: string[] = [];
  for (let d = 2; jours.length < 40; d++) {
    const date = new Date(Date.now() + d * JOUR);
    if (date.getUTCDay() >= 2) jours.push(date.toISOString().slice(0, 10));
  }
  const n = creneau++;
  const depart = performance.now();
  const { statut, corps } = await m.reserver(restaurant, null, {
    date: jours[Math.floor(n / 10) % 40],
    heure: n % 10 < 5 ? '12:30' : '19:30',
  });
  expect(statut, JSON.stringify(corps)).toBeLessThan(300);
  durees.push(performance.now() - depart);
}
const centile = (durees: number[], p: number) =>
  Math.round([...durees].sort((a, b) => a - b)[Math.floor((durees.length - 1) * p)]!);

describe.skipIf(!CHARGE)('Charge de l’envoi', () => {
  beforeAll(async () => {
    await m.marketingCampaignWorker.close(); // seul le worker à part traite la file
    await m.db.$executeRaw`CREATE EXTENSION IF NOT EXISTS pg_stat_statements`;
  });

  afterAll(async () => {
    for (const enfant of ouvriers) enfant.kill('SIGKILL');
    writeFileSync(
      fileURLToPath(new URL('./comptes/charge.md', import.meta.url)),
      [
        '# Mesures de charge',
        '',
        'Écrit par `charge.test.ts` : une machine de développement, base et file locales,',
        'fournisseur simulé. Restaurant avec 5 000 réservations, dont 3 000 à venir.',
        '',
        '| Mesure | Valeur |',
        '| --- | --- |',
        ...lignes,
        '',
      ].join('\n'),
    );
    await m.fermer();
  });

  it.each(TAILLES)(
    '%i destinataires, sans l’espacement du fournisseur',
    async (n) => {
      m.fauxResend.remettre();
      const restaurant = await restaurantCharge();
      const ids = await clients(restaurant.id, n);
      const enfant = await ouvrier(true);
      const avant = memoireMo(enfant);
      await remettreCompteur();
      const id = await lancer(restaurant.id, ids);
      const memoire = await attendre([id], enfant);
      const total = await requetes();
      const campagne = await m.campagne(id);
      expect(campagne.status).toBe('SENT');
      expect(new Set(m.fauxResend.appels.map((appel) => appel.to)).size).toBe(n);
      expect(m.fauxResend.appels).toHaveLength(n);
      const secondes = (campagne.completedAt!.getTime() - campagne.startedAt!.getTime()) / 1000;
      const fin = performance.now();
      await m.rapport(restaurant, id);
      note(`${n} destinataires : durée`, `${secondes.toFixed(1)} s`);
      note(
        `${n} destinataires : requêtes`,
        `${total} (${(total / n).toFixed(1)} par destinataire)`,
      );
      note(`${n} destinataires : mémoire du worker`, `${avant} Mo au repos, ${memoire} Mo au plus`);
      note(`${n} destinataires : rapport`, `${Math.round(performance.now() - fin)} ms`);
      await arreter(enfant);
    },
    3_600_000,
  );

  it('100 destinataires avec l’espacement réel entre deux e-mails', async () => {
    m.fauxResend.remettre();
    const restaurant = await restaurantCharge();
    const ids = await clients(restaurant.id, 100);
    const enfant = await ouvrier(false);
    const depart = Date.now();
    const id = await lancer(restaurant.id, ids);
    await attendre([id], enfant);
    expect((await m.campagne(id)).status).toBe('SENT');
    const secondes = (Date.now() - depart) / 1000;
    note(
      '100 destinataires, espacement de 150 ms',
      `${secondes.toFixed(1)} s, soit ${Math.round(secondes * 10)} ms par e-mail`,
    );
    await arreter(enfant);
  }, 600_000);

  it('deux campagnes de 1 000 aux mêmes personnes, en même temps', async () => {
    m.fauxResend.remettre();
    const restaurant = await restaurantCharge();
    const ids = await clients(restaurant.id, 1_000);
    const enfant = await ouvrier(true);
    const depart = Date.now();
    const campagnes = [await lancer(restaurant.id, ids), await lancer(restaurant.id, ids)];
    const memoire = await attendre(campagnes, enfant);
    expect(m.fauxResend.appels).toHaveLength(1_000);
    expect(new Set(m.fauxResend.appels.map((appel) => appel.to)).size).toBe(1_000);
    note(
      'Deux campagnes concurrentes (1 000 + 1 000 mêmes personnes)',
      `1 000 e-mails, aucun doublon, ${((Date.now() - depart) / 1000).toFixed(1)} s, ${memoire} Mo`,
    );
    await arreter(enfant);
  }, 900_000);

  it('réservations en ligne du restaurant pendant un envoi', async () => {
    m.fauxResend.remettre();
    const restaurant = await restaurantCharge();
    const ids = await clients(restaurant.id, 3_000);
    const enfant = await ouvrier(true);
    const repos: number[] = [];
    for (let i = 0; i < 60; i++) await reserverUneFois(restaurant, repos);
    const enCharge: number[] = [];
    const id = await lancer(restaurant.id, ids);
    await attendre([id], enfant, async () => {
      if (enCharge.length < 300) await reserverUneFois(restaurant, enCharge);
    });
    note(
      'Réservation en ligne au repos',
      `médiane ${centile(repos, 0.5)} ms, 95e centile ${centile(repos, 0.95)} ms (${repos.length})`,
    );
    note(
      'Réservation en ligne pendant un envoi de 3 000',
      `médiane ${centile(enCharge, 0.5)} ms, 95e centile ${centile(enCharge, 0.95)} ms (${enCharge.length})`,
    );
    await arreter(enfant);
  }, 900_000);

  it('worker tué en plein envoi, puis relancé', async () => {
    let retenu = false;
    m.fauxResend.remettre(() => {
      if (retenu || m.fauxResend.appels.length < 299) return 'accepte';
      retenu = true;
      return 'retenu';
    });
    const restaurant = await restaurantCharge();
    const ids = await clients(restaurant.id, 600);
    const premier = await ouvrier(true);
    const id = await lancer(restaurant.id, ids);
    await m.jusqua(async () => retenu, 'trois centième appel', 120_000);
    await arreter(premier);
    const tue = Date.now();

    await ouvrier(true);
    const tache = () => m.queues.marketingCampaign.getJob(`marketing-campaign-${id}`);
    // La file reprend seule le travail abandonné, puis le reporte à cause du message en suspens.
    await m.jusqua(async () => Boolean(await (await tache())?.isDelayed()), 'report', 240_000);
    note('Interruption : reprise par la file', `${Math.round((Date.now() - tue) / 1000)} s`);
    expect(m.fauxResend.appels).toHaveLength(600);
    expect((await m.campagne(id)).status).toBe('SENDING');
    // Un quart d'heure plus tard.
    await m.db
      .$executeRaw`UPDATE campaign_messages SET updated_at = updated_at - interval '20 minutes'
      WHERE campaign_id = ${id} AND status = 'SENDING'`;
    await (await tache())!.promote();
    await m.jusqua(async () => (await m.campagne(id)).status !== 'SENDING', 'clôture', 60_000);
    expect(m.fauxResend.appels).toHaveLength(600);
    expect(new Set(m.fauxResend.appels.map((appel) => appel.to)).size).toBe(600);
    const messages = await m.messages(id);
    expect(messages).toEqual({ ACCEPTED: 599, 'FAILED:STALE_CLAIM_MANUAL_REVIEW': 1 });
    note('Interruption : issue', '599 acceptés, 1 « à vérifier », aucun doublon');
  }, 600_000);
});
