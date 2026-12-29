/**
 * Une maison qui a retenu son identité écrit une fermeture : la retrouve-t-on dans le vrai e-mail ?
 * Application réelle, routes, file et worker ; fournisseur d'e-mails factice sur cette machine.
 * La composition n'est jamais imposée : elle vient du profil. Les deux `.eml` sont réécrits.
 *
 *   bash docs/studio/recette-pilote/rejouer.sh fermeture
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as m from '../recette-pilote/monde';

const DOSSIER = new URL('./fermeture/', import.meta.url);
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const OBJET = 'Fermeture du 15 au 21 février';
/** Ce que le composeur libre enregistre : le texte du gérant, puis la désinscription. */
const MESSAGE = `Bonjour {{customer.firstName}},

Nous fermons du 15 au 21 février, le temps de souffler un peu.
On se retrouve dès le 22 autour de la table.

À très vite,
Camille et toute la salle

Se désinscrire : {{unsubscribeUrl}}`;

const page = (nom: string, accent: string, paper: string) => ({
  title: nom,
  signature: `${nom}, cuisine de marché depuis 2011`,
  story: 'Une petite maison de quartier où l’on partage le plat du jour en famille.',
  font: 'Classique',
  theme: 'Maison',
  accent,
  paper,
  hidden: [],
  menu: [],
});

type Maison = Awaited<ReturnType<typeof maison>>;
async function maison(nom: string, accent?: string, approuve = true) {
  const restaurant = await m.creerRestaurant({ nom });
  const clients = await m.invites(restaurant, 3);
  if (accent) {
    await m.db.connectSite.create({
      data: { restaurantId: restaurant.id, published: page(nom, accent, '#f8f1e4') },
    });
  }
  const segment = await m.gerant(restaurant, 'POST', '/marketing/segments', {
    name: `Habitués ${randomUUID().slice(0, 8)}`,
    definition: {
      version: 1,
      operator: 'AND',
      conditions: [{ field: 'isVip', op: 'EQ', value: true }],
    },
  });
  const m_ = { ...restaurant, clients, segmentId: segment.corps.data.id as string };
  if (approuve) {
    const vue = await m.gerant(restaurant, 'GET', '/marketing/house');
    const oui = await m.gerant(restaurant, 'POST', '/marketing/house/approval', {
      fingerprint: vue.corps.data.fingerprint,
    });
    expect(oui.statut).toBe(200);
  }
  return m_;
}

/** La requête de l'écran « message libre » : un groupe choisi, ni service, ni plat, ni photo. */
async function libre(chez: Maison, objet = OBJET, message = MESSAGE) {
  const reponse = await m.gerant(chez, 'POST', '/marketing/recipients/draft', {
    goal: 'group',
    channel: 'EMAIL',
    segmentId: chez.segmentId,
    recipients: chez.clients.map((client) => client.id),
    name: 'Écrire un message libre',
    objective: 'Écrire un message libre',
    subject: objet,
    bodyTemplate: message,
    timezone: 'Europe/Paris',
    scheduledAt: null,
  });
  expect(reponse.statut, JSON.stringify(reponse.corps)).toBe(201);
  return reponse.corps.data.id as string;
}

const apercu = async (chez: Maison, id: string) =>
  (await m.gerant(chez, 'POST', `/marketing/campaigns/${id}/preview`)).corps.data.render
    .html as string;
const enregistre = async (chez: Maison, id: string) =>
  (await m.gerant(chez, 'GET', `/marketing/recipients/draft/${id}`)).corps.data;

/** Essai au gérant puis départ réel : ce que le fournisseur factice a reçu. */
async function partir(chez: Maison, id: string) {
  m.fauxResend.remettre();
  const essai = await m.gerant(chez, 'POST', `/marketing/campaigns/${id}/test-send`);
  expect(essai.statut, JSON.stringify(essai.corps)).toBe(200);
  const [test] = m.fauxResend.appels.splice(0);
  const envoi = await m.gerant(chez, 'POST', `/marketing/campaigns/${id}/send`);
  expect(envoi.statut, JSON.stringify(envoi.corps)).toBe(200);
  await m.jusqua(async () => m.fauxResend.appels.length === chez.clients.length, 'les envois');
  const client = m.fauxResend.appels.find((a) => a.to === chez.clients[0]!.email)!;
  return { test: test!, client };
}

/** Les seules différences permises entre l'aperçu et le message d'un client. */
const impersonnel = (html: string) =>
  html
    .replace(/href="http[^"]*"/g, 'href="LIEN"')
    .replace(/Bonjour [^,<]*,/g, 'Bonjour PRÉNOM,')
    .replace(/(src=")(?:cid:|data:)[^"]*/g, '$1IMAGE');

function eml(fichier: string, appel: (typeof m.fauxResend.appels)[number] & { text?: string }) {
  const b64 = (texte: string) => Buffer.from(texte).toString('base64').replace(/.{76}/g, '$&\r\n');
  const partie = (type: string, texte: string) =>
    `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(texte)}\r\n`;
  const corps =
    'Content-Type: multipart/alternative; boundary="alt"\r\n\r\n' +
    `--alt\r\n${partie('text/plain', appel.text ?? '')}` +
    `--alt\r\n${partie('text/html', appel.html)}` +
    '--alt--\r\n';
  const images = (appel.attachments ?? []).map((a) => {
    const id = a.content_id ?? a.contentId!;
    const type = id === 'photo' ? 'image/jpeg' : 'image/png';
    return `--rel\r\nContent-Type: ${type}\r\nContent-ID: <${id}>\r\nContent-Disposition: inline\r\nContent-Transfer-Encoding: base64\r\n\r\n${a.content}\r\n`;
  });
  const sujet = `=?utf-8?B?${Buffer.from(appel.subject).toString('base64')}?=`;
  writeFileSync(
    new URL(fichier, DOSSIER),
    `From: ${appel.from.replace(/[^\x20-\x7e]/g, '')}\r\nTo: ${appel.to}\r\nSubject: ${sujet}\r\nMIME-Version: 1.0\r\n` +
      (images.length
        ? `Content-Type: multipart/related; boundary="rel"\r\n\r\n--rel\r\n${corps}${images.join('')}--rel--\r\n`
        : corps),
  );
}

/** Les mêmes invités ne sont pas sollicités deux fois en quelques jours : on avance de huit. */
const huitJoursPlusTard = () => vi.setSystemTime(Date.now() + 8 * 86_400_000);

let cantine: Maison;
beforeAll(async () => {
  m.horloge(m.LUNDI_10H);
  mkdirSync(DOSSIER, { recursive: true });
  cantine = await maison('La Cantine du Coin', '#7a1f2b');
});
afterAll(m.fermer);

it('le plat puis la fermeture portent la même maison', async () => {
  const vue = (await m.gerant(cantine, 'GET', '/marketing/house')).corps.data;
  const annoncer = (logo?: string) =>
    m.gerant(cantine, 'POST', '/marketing/recipients/draft', {
      goal: 'group',
      channel: 'EMAIL',
      segmentId: cantine.segmentId,
      recipients: cantine.clients.map((client) => client.id),
      target: { date: m.JEUDI, service: 'midi' },
      name: 'Annonce · Joue de porc au cidre',
      objective: 'Annoncer un plat',
      subject: 'Jeudi midi, la joue de porc au cidre',
      bodyTemplate:
        'Bonjour {{customer.firstName}},\n\nCuite longuement, purée de céleri.\n\n{{reservationLink}}\n\nÀ bientôt,\n{{restaurant.name}}\n\nSe désinscrire : {{unsubscribeUrl}}',
      houseDraft: {
        fingerprint: vue.fingerprint,
        dish: 'Joue de porc au cidre',
        description: 'Cuite longuement, purée de céleri.',
        date: m.JEUDI,
        meal: 'midi',
        price: 19,
        ...(logo && { logo }),
      },
    });
  const plat = (await annoncer()).corps.data.id as string;
  // Le logo vient de l'écran « Annoncer un plat » : le serveur n'en a pas pour le message libre.
  const avecLogo = (await annoncer(PNG)).corps.data.id as string;
  expect((await enregistre(cantine, avecLogo)).house.logo).toBe(PNG);
  const departPlat = await partir(cantine, plat);
  huitJoursPlusTard();
  const fermeture = await libre(cantine);

  const habillagePlat = (await enregistre(cantine, plat)).house;
  const brouillon = await enregistre(cantine, fermeture);
  const habillage = brouillon.house;
  expect(habillage, 'la fermeture porte un habillage').toBeTruthy();
  expect(habillage.identity).toEqual(habillagePlat.identity);
  expect(habillage.source.direction).toBe(habillagePlat.source.direction);
  expect(habillage).toMatchObject({
    occasion: 'annonce',
    headline: OBJET,
    facts: { subject: OBJET },
    booking: false,
  });
  expect(brouillon.subject).toBe(OBJET);
  expect(brouillon.bodyTemplate).toBe(MESSAGE);

  // Aperçu, brouillon rouvert, essai au gérant, message remis au fournisseur : le même.
  const vu = await apercu(cantine, fermeture);
  expect(await apercu(cantine, fermeture)).toBe(vu);
  const depart = await partir(cantine, fermeture);
  eml('plat.eml', departPlat.client);
  eml('fermeture.eml', depart.client);

  expect(depart.test.html).toBe(vu);
  expect(impersonnel(depart.client.html)).toBe(impersonnel(vu));
  expect(depart.client.subject).toBe(OBJET);
  const { html } = depart.client;
  for (const ligne of [
    'Nous fermons du 15 au 21 février, le temps de souffler un peu.',
    'On se retrouve dès le 22 autour de la table.',
    'Camille et toute la salle',
    'Se désinscrire',
    '1 rue Fictive, 75000 Paris',
    habillage.accent,
    habillage.paper,
  ]) {
    expect(html).toContain(ligne);
  }
  // Rien d'ajouté : ni bouton, ni image, ni date ou prix tirés du texte.
  expect(html).not.toContain('Réserver une table');
  expect(html).not.toContain('<img');
  expect(habillage.facts).toEqual({ subject: OBJET });
  expect(habillage.logo).toBeUndefined();
});

it('le rendu relu survit à un changement d’identité, la réécriture suit', async () => {
  huitJoursPlusTard();
  const id = await libre(cantine);
  const vu = await apercu(cantine, id);
  await m.db.connectSite.update({
    where: { restaurantId: cantine.id },
    data: { published: page('La Cantine du Coin', '#0b5d3b', '#ffffff') },
  });
  await m.gerant(cantine, 'DELETE', '/marketing/house/approval');
  expect(await apercu(cantine, id)).toBe(vu);

  const patch = (changes: object) =>
    m.gerant(cantine, 'PATCH', `/marketing/campaigns/${id}`, changes);
  expect((await patch({ subject: 'Fermeture reportée' })).statut).toBe(200);
  const reecrit = (await enregistre(cantine, id)).house;
  expect(reecrit.headline).toBe('Fermeture reportée');
  expect(reecrit.accent).toBe('#7a1f2b');
  await patch({ bodyTemplate: `{{reservationLink}}\n\n${MESSAGE}` });
  expect(await apercu(cantine, id)).toContain('Réserver une table');
  // Un titre à personnaliser ne peut pas être figé : retour à l'e-mail simple, mots intacts.
  await patch({ subject: 'Fermeture chez {{restaurant.name}}' });
  expect((await enregistre(cantine, id)).house).toBeNull();
});

it('sans approbation rien ne change, et une autre maison ne reçoit rien', async () => {
  // Sans profil : l'e-mail simple d'aujourd'hui, et rien n'est relevé ni créé.
  const nue = await maison('Le Comptoir', undefined, false);
  const sansProfil = await libre(nue);
  expect((await enregistre(nue, sansProfil)).house).toBeNull();
  expect(await m.db.houseProfile.count({ where: { restaurantId: nue.id } })).toBe(0);

  // Une page, mais rien d'approuvé ; un brouillon d'avant l'approbation n'est pas rhabillé après.
  const autre = await maison('Chez Lune', '#1d3b8b', false);
  const avant = await libre(autre);
  const rendu = await apercu(autre, avant);
  expect((await enregistre(autre, avant)).house).toBeNull();
  const vue = (await m.gerant(autre, 'GET', '/marketing/house')).corps.data;
  await m.gerant(autre, 'POST', '/marketing/house/approval', { fingerprint: vue.fingerprint });
  await m.gerant(autre, 'PATCH', `/marketing/campaigns/${avant}`, { name: 'Renommé' });
  expect(await apercu(autre, avant)).toBe(rendu);

  const sienne = (await apercu(autre, await libre(autre))).toLowerCase();
  expect(sienne).toContain('#1d3b8b');
  expect(sienne).not.toContain('#7a1f2b');
  expect(sienne).not.toContain('cantine');
});
