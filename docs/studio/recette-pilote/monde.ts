/**
 * Monde fictif de la recette : l'application réelle, ses routes, sa file et son worker d'envoi. Les
 * dates sont celles de mars 2030 ; seule l'horloge (`Date`) est simulée, les minuteries sont réelles.
 * Adresses en `.localhost` : jamais délivrables, mais non filtrées par le produit, qui n'appelle pas
 * son fournisseur pour `.test`, `.invalid` ou `example.com`.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { expect, vi } from 'vitest';
import { buildApp } from '../../../apps/api/src/main';
import { db } from '../../../apps/api/src/shared/db/client';
import { queues } from '../../../apps/api/src/shared/queue/queues';
import { marketingCampaignWorker } from '../../../apps/api/src/modules/marketing/marketing-campaign.worker';
import { fauxResend } from './isolement';

export { db, queues, fauxResend, marketingCampaignWorker };

/** Jeudi 14 mars 2030. Le service annoncé est celui du midi, 12 h à 14 h 30. */
export const JEUDI = '2030-03-14';
export const paris = (date: string, heure: string) => new Date(`${date}T${heure}:00+01:00`);
export const LUNDI_10H = paris('2030-03-11', '10:00');

export const app = await buildApp();

export function horloge(instant: Date) {
  vi.useFakeTimers({ toFake: ['Date'], now: instant });
}

/** Oublie les départs encore programmés : ils se réveilleraient quand l'horloge avance. */
export const viderFile = () => queues.marketingCampaign.drain(true);

export async function fermer() {
  vi.useRealTimers();
  await marketingCampaignWorker.close();
  await app.close();
}

type Ligne = { etape: string; attendu: unknown; observe: unknown };
const lignes: Ligne[] = [];
/** Compare et garde la ligne pour le tableau des comptes, écrit même si la comparaison échoue. */
export function constat(etape: string, observe: unknown, attendu: unknown) {
  lignes.push({ etape, attendu, observe });
  // `soft` : le test échoue, mais la suite de la chaîne est jouée et notée.
  expect.soft(observe, etape).toEqual(attendu);
}

/** Tableau attendu / observé, réécrit à chaque passage : `git diff` montre tout écart. */
export function ecrireComptes(fichier: string, titre: string) {
  const cellule = (valeur: unknown) =>
    `\`${typeof valeur === 'string' ? valeur : JSON.stringify(valeur)}\``;
  const corps = lignes.map(
    ({ etape, attendu, observe }) =>
      `| ${etape} | ${cellule(attendu)} | ${cellule(observe)} | ${isDeepStrictEqual(attendu, observe) ? 'oui' : '**NON**'} |`,
  );
  writeFileSync(
    fileURLToPath(new URL(`./comptes/${fichier}.md`, import.meta.url)),
    [`# ${titre}`, '', 'Écrit par la recette. Données fictives, fournisseur simulé.', '']
      .concat('| Étape | Attendu | Observé | Conforme |', '| --- | --- | --- | --- |', corps, '')
      .join('\n'),
  );
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export async function jusqua(condition: () => Promise<boolean>, quoi: string, limiteMs = 15_000) {
  for (let attendu = 0; attendu < limiteMs; attendu += 50) {
    if (await condition()) return;
    await pause(50);
  }
  throw new Error(`Attente dépassée : ${quoi}`);
}

let telephone = 0;
/** Plage ARCEP réservée à la fiction. */
const numeroFictif = () => `+3363998${String(telephone++).padStart(4, '0')}`;

const HORAIRES = Object.fromEntries(
  ['tue', 'wed', 'thu', 'fri', 'sat'].map((jour) => [
    jour,
    {
      services: [
        { open: '12:00', close: '14:30' },
        { open: '19:00', close: '22:30' },
      ],
    },
  ]),
);

export async function creerRestaurant(
  options: { nom?: string; timezone?: string; tables?: number[]; horaires?: object } = {},
) {
  const slug = `recette-${randomUUID()}`;
  const { id } = await db.restaurant.create({
    data: {
      name: options.nom ?? 'La Maison d’essai',
      slug,
      plan: 'PRO',
      phoneNumber: `recette-${randomUUID()}`,
      managerPhone: numeroFictif(),
      managerEmail: 'gerant@recette.localhost',
      formattedAddress: '1 rue Fictive, 75000 Paris',
      timezone: options.timezone ?? 'Europe/Paris',
      openingHours: options.horaires ?? HORAIRES,
      agenticOptIn: true,
      publishedAt: LUNDI_10H,
      exposureSettings: { create: { connectPublished: true } },
      ...(options.tables?.length === 0
        ? {}
        : {
            floorPlans: {
              create: {
                isDefault: true,
                isActive: true,
                tables: {
                  create: (options.tables ?? [2, 2, 2, 4, 4]).map((capacity, i) => ({
                    name: `T${i + 1}`,
                    capacity,
                    minCapacity: 1,
                  })),
                },
              },
            },
          }),
    },
  });
  return { id, slug };
}
export type Restaurant = Awaited<ReturnType<typeof creerRestaurant>>;

let appelant = 0;
/** Une adresse par appel : les limites de fréquence du produit comptent par adresse. */
const adresseFictive = () =>
  `127.0.${1 + (Math.floor(appelant / 250) % 250)}.${(appelant++ % 250) + 1}`;

/** Appel du gérant : garde d'accès réelle, en mode démonstration du produit (aucune session Clerk). */
export async function gerant(
  restaurant: { id: string },
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  process.env.DEMO_RESTAURANT_ID = restaurant.id;
  const reponse = await app.inject({
    method,
    url,
    remoteAddress: adresseFictive(),
    ...(payload ? { payload } : {}),
  });
  return { statut: reponse.statusCode, corps: reponse.body ? reponse.json() : null };
}

export async function invites(
  restaurant: Restaurant,
  nombre: number,
  options: { accord?: boolean; adresses?: string[] } = {},
) {
  const clients = [];
  for (let i = 0; i < nombre; i++) {
    const telephoneClient = numeroFictif();
    const client = await db.customer.create({
      data: {
        restaurantId: restaurant.id,
        name: `Invité ${i + 1}`,
        phone: telephoneClient,
        emailNormalized:
          options.adresses?.[i] ?? `invite-${telephoneClient.slice(-4)}@recette.localhost`,
        isVip: true,
      },
    });
    if (options.accord !== false) {
      const accord = await gerant(
        restaurant,
        'POST',
        `/crm/customers/${client.id}/marketing-permissions/EMAIL/consent`,
        { method: 'IN_PERSON' },
      );
      expect(accord.statut).toBe(200);
    }
    clients.push({ id: client.id, email: client.emailNormalized!, telephone: telephoneClient });
  }
  return clients;
}

export const TEXTE = `Bonjour {{customer.firstName}},

Jeudi midi, {{restaurant.name}} sert la blanquette de la maison à 17 €.

Réserver : {{reservationLink}}

Se désinscrire : {{unsubscribeUrl}}`;

/** Annonce gardée en brouillon, par les routes de « Annoncer un plat ». */
export async function brouillon(
  restaurant: Restaurant,
  options: {
    texte?: string;
    service?: { date: string; service: 'midi' | 'soir' } | null;
    photo?: string;
    house?: object;
  } = {},
) {
  const segment = await gerant(restaurant, 'POST', '/marketing/segments', {
    name: `Habitués ${randomUUID().slice(0, 8)}`,
    definition: {
      version: 1,
      operator: 'AND',
      conditions: [{ field: 'isVip', op: 'EQ', value: true }],
    },
  });
  expect(segment.statut).toBe(201);
  const campagne = await gerant(restaurant, 'POST', '/marketing/campaigns', {
    name: 'Blanquette du jeudi midi',
    objective: 'Annoncer un plat',
    channel: 'EMAIL',
    segmentId: segment.corps.data.id,
    subject: 'Jeudi midi, la blanquette à 17 €',
    bodyTemplate: options.texte ?? TEXTE,
    photo: options.photo,
    house: options.house,
    ...(options.service === null
      ? {}
      : { targetService: options.service ?? { date: JEUDI, service: 'midi' } }),
  });
  expect(campagne.statut).toBe(201);
  return campagne.corps.data as { id: string; status: string; audienceCount: number };
}

export const programmer = (restaurant: Restaurant, id: string, quand: Date) =>
  gerant(restaurant, 'POST', `/marketing/campaigns/${id}/schedule`, {
    scheduledAt: quand.toISOString(),
  });

export const campagne = (id: string) => db.marketingCampaign.findUniqueOrThrow({ where: { id } });

/** Attend que la file ait rendu la tâche de cette campagne. */
export async function finDeTache(id: string, etats = ['completed', 'failed']) {
  await jusqua(async () => {
    const tache = await queues.marketingCampaign.getJob(`marketing-campaign-${id}`);
    return Boolean(tache && etats.includes(await tache.getState()));
  }, `tâche de la campagne ${id}`);
}

/**
 * Avance l'horloge à l'heure prévue et laisse le worker du produit traiter la tâche. `promote`
 * remplace l'attente de l'échéance par la file ; le parcours complet, lui, laisse la file se réveiller.
 */
export async function laisserPartir(id: string, quand: Date, etats?: string[]) {
  horloge(quand);
  const tache = await queues.marketingCampaign.getJob(`marketing-campaign-${id}`);
  if (tache && (await tache.isDelayed())) await tache.promote();
  await finDeTache(id, etats);
  // Un essai raté puis rattrapé par la file ne doit pas passer inaperçu.
  const { failedReason } = (await queues.marketingCampaign.getJob(`marketing-campaign-${id}`))!;
  if (!etats && failedReason) throw new Error(`Essai raté : ${failedReason}`);
}

export async function messages(campaignId: string) {
  const lignes = await db.campaignMessage.findMany({
    where: { campaignId },
    orderBy: [{ status: 'asc' }, { errorCode: 'asc' }],
  });
  const comptes: Record<string, number> = {};
  for (const { status, errorCode } of lignes) {
    const cle = errorCode && status !== 'ACCEPTED' ? `${status}:${errorCode}` : status;
    comptes[cle] = (comptes[cle] ?? 0) + 1;
  }
  return comptes;
}

/** Retour signé du fournisseur (Svix), reçu par la route publique du produit. */
export async function retour(type: string, emailId: string, donnees: object = {}) {
  const corps = JSON.stringify({
    type,
    created_at: new Date().toISOString(),
    data: { email_id: emailId, ...donnees },
  });
  const id = `msg_${randomUUID()}`;
  const horodatage = String(Math.floor(Date.now() / 1000));
  const cle = Buffer.from(process.env.RESEND_WEBHOOK_SECRET!.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', cle)
    .update(`${id}.${horodatage}.${corps}`)
    .digest('base64');
  const reponse = await app.inject({
    method: 'POST',
    url: '/marketing/webhooks/resend',
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': horodatage,
      'svix-signature': `v1,${signature}`,
    },
    payload: corps,
  });
  expect(reponse.statusCode).toBe(200);
  return reponse.json() as { result: string; changed: boolean };
}

/** État d'une campagne et nombre d'appels au fournisseur. */
export async function issue(id: string) {
  const { status, lastErrorCode } = await campagne(id);
  return {
    appels: fauxResend.appels.length,
    messages: await messages(id),
    campagne: status,
    motif: lastErrorCode,
  };
}

export const rapport = async (restaurant: Restaurant, id: string) => {
  const { statut, corps } = await gerant(restaurant, 'GET', `/marketing/campaigns/${id}/report`);
  expect(statut).toBe(200);
  return corps.data;
};

/** Liens tels que le destinataire les reçoit, lus dans l'e-mail capturé. */
export function liens(html: string) {
  const urls = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
  const reserver = urls.find((url) => url.includes('/book/'));
  const desinscrire = urls.find((url) => url.includes('unsubscribe'));
  return {
    reserver: reserver ? new URL(reserver) : undefined,
    desinscrire: desinscrire ? new URL(desinscrire) : undefined,
  };
}

/** Réservation publique depuis le lien reçu : disponibilité, blocage, confirmation. */
export async function reserver(
  restaurant: Restaurant,
  jeton: string | null,
  options: { heure?: string; couverts?: number; telephone?: string; date?: string } = {},
) {
  const date = options.date ?? JEUDI;
  const couverts = options.couverts ?? 2;
  const remoteAddress = adresseFictive();
  const hold = await app.inject({
    method: 'POST',
    url: `/public/r/${restaurant.slug}/hold`,
    remoteAddress,
    payload: { date, time: options.heure ?? '12:30', partySize: couverts },
  });
  if (hold.statusCode !== 200) return { statut: hold.statusCode, corps: hold.json() };
  const confirmation = await app.inject({
    method: 'POST',
    url: `/public/r/${restaurant.slug}/confirm`,
    remoteAddress,
    payload: {
      holdToken: hold.json().holdToken,
      customer: { firstName: 'Fictif', phone: options.telephone ?? numeroFictif() },
      ...(jeton ? { marketingAttributionToken: jeton } : {}),
    },
  });
  return { statut: confirmation.statusCode, corps: confirmation.json() };
}
