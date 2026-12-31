/**
 * Une maison qui a retenu son identité écrit une fermeture : la retrouve-t-on dans le vrai e-mail ?
 * Application réelle, routes, file et worker ; fournisseur d'e-mails factice sur cette machine.
 * La composition n'est jamais imposée : elle vient du profil. Les `.eml` sont réécrits.
 * Le logo est un dessin fictif ; il est transmis comme le fait l'écran, en PNG.
 *
 *   bash docs/studio/recette-pilote/rejouer.sh fermeture
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as m from '../recette-pilote/monde';

const DOSSIER = new URL('./fermeture/', import.meta.url);
const OCTETS = readFileSync(new URL('./logo-fictif.png', import.meta.url)).toString('base64');
const LOGO = `data:image/png;base64,${OCTETS}`;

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
  const m_ = { ...restaurant, clients, segmentId: segment.corps.data.id as string, approuve };
  if (approuve) {
    const vue = await m.gerant(restaurant, 'GET', '/marketing/house');
    const oui = await m.gerant(restaurant, 'POST', '/marketing/house/approval', {
      fingerprint: vue.corps.data.fingerprint,
    });
    expect(oui.statut).toBe(200);
  }
  return m_;
}

/**
 * La requête de l'écran « message libre » : le choix est dit par `kind`, et l'écran joint ce
 * qu'il a montré (l'empreinte de la proposition et son logo) quand la maison est approuvée.
 */
async function demander(
  chez: Maison,
  { objet = OBJET, message = MESSAGE, logo = undefined as string | undefined, ...autre } = {},
) {
  const vue = chez.approuve
    ? (await m.gerant(chez, 'GET', '/marketing/house')).corps.data
    : undefined;
  return m.gerant(chez, 'POST', '/marketing/recipients/draft', {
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
    kind: 'libre',
    ...(vue && { houseSeen: { fingerprint: vue.fingerprint, ...(logo && { logo }) } }),
    ...autre,
  });
}

async function libre(chez: Maison, options?: Parameters<typeof demander>[1]) {
  const reponse = await demander(chez, options);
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

/**
 * Les seules différences permises entre l'aperçu et le message d'un client : les liens, le prénom,
 * et le logo intégré à l'aperçu qui part en pièce jointe. Aucune autre image n'est confondue.
 */
const impersonnel = (html: string) =>
  html
    .replace(/href="http[^"]*"/g, 'href="LIEN"')
    .replace(/Bonjour [^,<]*,/g, 'Bonjour PRÉNOM,')
    .replaceAll(`src="${LOGO}"`, 'src="cid:logo"');

/** Le logo arrive entier, en pièce jointe désignée par le HTML ; rien d'autre n'est référencé. */
function porteLeLogo(appel: (typeof m.fauxResend.appels)[number]) {
  const references = [...appel.html.matchAll(/src="([^"]*)"/g)].map((trouve) => trouve[1]);
  const jointes = appel.attachments ?? [];
  expect(references).toEqual(['cid:logo']);
  expect(jointes.map((a) => a.content_id ?? a.contentId)).toEqual(['logo']);
  expect(jointes[0]!.content).toBe(OCTETS);
}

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

it('le plat puis la fermeture portent la même maison, avec le même logo ou sans', async () => {
  const annoncer = async (chez: Maison, logo?: string) => {
    // Relue à chaque fois : un envoi enrichit la voix de la maison.
    const vue = (await m.gerant(chez, 'GET', '/marketing/house')).corps.data;
    const reponse = await m.gerant(chez, 'POST', '/marketing/recipients/draft', {
      goal: 'group',
      channel: 'EMAIL',
      segmentId: chez.segmentId,
      recipients: chez.clients.map((client) => client.id),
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
    expect(reponse.statut, JSON.stringify(reponse.corps)).toBe(201);
    return reponse.corps.data.id as string;
  };

  for (const logo of [LOGO, undefined]) {
    const suffixe = logo ? '' : '-sans-logo';
    // Une maison neuve par cas, la même semaine : mêmes faits, seul le logo change.
    vi.setSystemTime(m.LUNDI_10H);
    const chez = await maison('La Cantine du Coin', '#7a1f2b');
    const plat = await annoncer(chez, logo);
    const departPlat = await partir(chez, plat);
    huitJoursPlusTard();
    const fermeture = await libre(chez, { logo });

    const habillagePlat = (await enregistre(chez, plat)).house;
    const brouillon = await enregistre(chez, fermeture);
    const habillage = brouillon.house;
    expect(habillage, 'la fermeture porte un habillage').toBeTruthy();
    expect(habillage.identity).toEqual(habillagePlat.identity);
    expect(habillage.source.direction).toBe(habillagePlat.source.direction);
    expect(habillage.logo).toBe(logo);
    expect(habillagePlat.logo).toBe(logo);
    expect(habillage).toMatchObject({
      occasion: 'annonce',
      headline: OBJET,
      facts: { subject: OBJET },
      booking: false,
    });
    expect(brouillon.subject).toBe(OBJET);
    expect(brouillon.bodyTemplate).toBe(MESSAGE);

    // Aperçu, brouillon rouvert, essai au gérant, message remis au fournisseur : le même.
    const vu = await apercu(chez, fermeture);
    expect(await apercu(chez, fermeture)).toBe(vu);
    const depart = await partir(chez, fermeture);
    eml(`plat${suffixe}.eml`, departPlat.client);
    eml(`fermeture${suffixe}.eml`, depart.client);

    expect(depart.test.html).toBe(logo ? vu.replaceAll(`src="${LOGO}"`, 'src="cid:logo"') : vu);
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
    // Le libellé du gérant n'est pas répété : un seul, sur le lien.
    expect(html).not.toMatch(/Se désinscrire\s*:\s*<a/);
    expect(html.match(/>Se désinscrire<\/a>/g)).toHaveLength(1);
    // Rien d'ajouté : ni bouton, ni date ou prix tirés du texte.
    expect(html).not.toContain('Réserver une table');
    expect(habillage.facts).toEqual({ subject: OBJET });
    if (logo) {
      porteLeLogo(depart.client);
      porteLeLogo(departPlat.client);
      porteLeLogo(depart.test);
    } else {
      for (const appel of [depart.client, departPlat.client]) {
        expect(appel.html).not.toContain('<img');
        expect(appel.attachments ?? []).toEqual([]);
        expect(appel.html).toContain('La Cantine du Coin');
      }
    }
  }
});

it('n’habille que ce que le gérant a dit et vu', async () => {
  const compte = () => m.db.marketingCampaign.count({ where: { restaurantId: cantine.id } });
  huitJoursPlusTard();
  // Un écran qui n'envoie pas l'intention, ou une relance au même groupe : l'e-mail d'avant.
  const ancien = await libre(cantine, { kind: undefined, houseSeen: undefined });
  expect((await enregistre(cantine, ancien)).house).toBeNull();

  // La proposition a changé entre l'aperçu et l'enregistrement : rien n'est créé.
  const avant = await compte();
  for (const houseSeen of [{ fingerprint: 'perimee' }, undefined]) {
    const refus = await demander(cantine, { houseSeen } as object);
    expect(refus.statut).toBe(409);
    expect(refus.corps.error).toBe('HOUSE_CHANGED');
  }
  expect(await compte()).toBe(avant);
});

it('le rendu relu survit à un changement d’identité, la réécriture suit', async () => {
  huitJoursPlusTard();
  const id = await libre(cantine, { logo: LOGO });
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
  // Un objet long ou à personnaliser garde la présentation, sans grand titre ; puis il revient.
  for (const subject of ['Fermeture chez {{restaurant.name}}', 'F'.repeat(121)]) {
    expect((await patch({ subject })).statut).toBe(200);
    expect((await enregistre(cantine, id)).house).toMatchObject({ headline: '', logo: LOGO });
  }
  await patch({ subject: 'Fermeture reportée' });
  expect((await enregistre(cantine, id)).house.headline).toBe('Fermeture reportée');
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
  autre.approuve = true;
  await m.gerant(autre, 'PATCH', `/marketing/campaigns/${avant}`, { name: 'Renommé' });
  expect(await apercu(autre, avant)).toBe(rendu);

  const sienne = (await apercu(autre, await libre(autre))).toLowerCase();
  expect(sienne).toContain('#1d3b8b');
  expect(sienne).not.toContain('#7a1f2b');
  expect(sienne).not.toContain('cantine');
});

const publier = (chez: Maison, connectPublished: boolean) =>
  m.db.restaurantExposureSettings.update({
    where: { restaurantId: chez.id },
    data: { connectPublished },
  });
const AVEC_LIEN = `${MESSAGE}\n\n{{reservationLink}}`;
const appeler = (chez: Maison, id: string, geste: 'send' | 'resume') =>
  m.gerant(chez, 'POST', `/marketing/campaigns/${id}/${geste}`);
/** Envoi immédiat, sans essai : tous les invités sont remis au fournisseur factice. */
async function envoyer(chez: Maison, id: string) {
  m.fauxResend.remettre();
  const envoi = await appeler(chez, id, 'send');
  expect(envoi.statut, JSON.stringify(envoi.corps)).toBe(200);
  await m.jusqua(async () => m.fauxResend.appels.length === chez.clients.length, 'les envois');
  return m.fauxResend.appels[0]!;
}

it('une page coupée après programmation suspend l’envoi et garde la création', async () => {
  vi.setSystemTime(m.LUNDI_10H);
  const chez = await maison('La Cantine du Coin', '#7a1f2b');
  const id = await libre(chez, { message: AVEC_LIEN, logo: LOGO });
  const quand = new Date(m.LUNDI_10H.getTime() + 2 * 3_600_000);
  expect((await m.programmer(chez, id, quand)).statut).toBe(200);
  const programme = await enregistre(chez, id);
  expect(programme.house.booking).toBe(true);

  await publier(chez, false);
  m.fauxResend.remettre();
  await m.laisserPartir(id, quand);
  expect(m.fauxResend.appels).toHaveLength(0);
  expect(await m.campagne(id)).toMatchObject({
    status: 'PAUSED',
    lastErrorCode: 'LIEN_HORS_LIGNE',
  });
  const garde = await enregistre(chez, id);
  expect(garde.house).toEqual(programme.house);
  expect(garde.bodyTemplate).toBe(programme.bodyTemplate);

  // La reprise garde le bouton ; l'envoi et la programmation restent refusés tant que c'est coupé.
  const reprise = await appeler(chez, id, 'resume');
  expect(reprise.statut, JSON.stringify(reprise.corps)).toBe(201);
  const suite = reprise.corps.data.id as string;
  for (const refus of [
    await appeler(chez, suite, 'send'),
    await m.programmer(chez, suite, new Date(quand.getTime() + 3_600_000)),
  ]) {
    expect(refus.statut, JSON.stringify(refus.corps)).toBe(409);
    expect(refus.corps.error).toBe('LIEN_HORS_LIGNE');
  }
  expect((await enregistre(chez, suite)).house.booking).toBe(true);

  await publier(chez, true);
  const recu = await envoyer(chez, suite);
  expect(recu.html).toContain('Réserver une table');
  eml('fermeture-avec-lien.eml', recu);
});

it('page coupée : le bouton reste à l’écran, une fermeture sans lien part', async () => {
  vi.setSystemTime(m.LUNDI_10H);
  const chez = await maison('La Cantine du Coin', '#7a1f2b');
  await publier(chez, false);

  const avecLien = await libre(chez, { message: AVEC_LIEN, logo: LOGO });
  expect(await apercu(chez, avecLien)).toContain('Réserver une table');
  expect((await appeler(chez, avecLien, 'send')).corps.error).toBe('LIEN_HORS_LIGNE');
  // Une adresse de réservation recopiée à la main compte comme le bouton.
  const recopie = await libre(chez, {
    message: `${MESSAGE}\n\nhttps://suppernote.com/book/chez-nous`,
  });
  expect((await appeler(chez, recopie, 'send')).corps.error).toBe('LIEN_HORS_LIGNE');

  const sansLien = await libre(chez, { logo: LOGO });
  expect((await m.programmer(chez, sansLien, new Date(Date.now() + 3_600_000))).statut).toBe(200);
  m.fauxResend.remettre();
  await m.laisserPartir(sansLien, new Date(m.LUNDI_10H.getTime() + 3_600_000));
  expect(m.fauxResend.appels).toHaveLength(chez.clients.length);
});

it('l’aperçu et l’essai montrent un prénom d’exemple, jamais celui d’un client', async () => {
  vi.setSystemTime(m.LUNDI_10H);
  const chez = await maison('La Cantine du Coin', '#7a1f2b');
  await m.db.customer.updateMany({
    where: { restaurantId: chez.id },
    data: { name: 'Zébulon Réel' },
  });
  const id = await libre(chez, { logo: LOGO });
  const vu = (await m.gerant(chez, 'POST', `/marketing/campaigns/${id}/preview`)).corps.data;
  expect(vu.audience.sampleCustomer).toBe('Camille Martin');
  expect(vu.render.html).toContain('Bonjour Camille,');
  expect(JSON.stringify(vu)).not.toContain('Zébulon');
  const { test, client } = await partir(chez, id);
  expect(test.html).toContain('Bonjour Camille,');
  expect(client.html).toContain('Bonjour Zébulon,');
});
