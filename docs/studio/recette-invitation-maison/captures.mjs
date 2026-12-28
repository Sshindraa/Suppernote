/**
 * Captures du parcours réel, avec la fausse API : node captures.mjs avant|apres
 * Le dashboard doit tourner sur http://127.0.0.1:3197 (voir README.md).
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAISONS } from './maisons.mjs';

const { chromium } = createRequire(
  new URL('../../../apps/dashboard/package.json', import.meta.url),
)('@playwright/test');
const DASH = process.env.DASH ?? 'http://127.0.0.1:3197';
const API = process.env.API ?? 'http://127.0.0.1:4197';
const dossier = fileURLToPath(
  new URL(`./captures/${process.argv[2] ?? 'apres'}/`, import.meta.url),
);
mkdirSync(dossier, { recursive: true });
const PHOTO = fileURLToPath(new URL('../ressources-demo/01-studio.jpg', import.meta.url));

/** Le Chromium de Playwright, ou celui de CHROMIUM=/chemin/de/l’exécutable. */
export const lancer = () => chromium.launch({ executablePath: process.env.CHROMIUM });

/** Lundi 4 janvier 2027, midi à Paris : « jeudi midi » est le 7. */
const LUNDI = new Date('2027-01-04T11:00:00Z');

export async function ouvrir(navigateur, { largeur, hauteur, theme = 'dark', tactile }) {
  const contexte = await navigateur.newContext({
    viewport: { width: largeur, height: hauteur },
    hasTouch: tactile ?? largeur < 1000,
    isMobile: largeur < 500,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
  });
  await contexte.addInitScript(
    (valeur) => localStorage.setItem('sokar-dashboard-theme', valeur),
    theme,
  );
  const page = await contexte.newPage();
  await page.clock.setFixedTime(LUNDI);
  await page.goto(`${DASH}/dashboard/marketing/announce`);
  await page
    .getByRole('button', { name: /^Joue de porc/ })
    .first()
    .waitFor({ timeout: 60_000 });
  return page;
}

/** Le jeudi 7 janvier, à midi. */
export async function jeudiMidi(page) {
  await page.getByLabel('Date du service').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /jeudi 7 janvier/ })
    .click();
  await page.getByRole('button', { name: 'Midi', exact: true }).click();
}

export async function choisir(page, plat = /^Joue de porc/, rang = 0) {
  await page.getByRole('button', { name: plat }).nth(rang).click();
}

/** L'aperçu, une fois l'invitation et les destinataires chargés. */
export async function mail(page) {
  const cadre = page.locator('iframe[title="Aperçu de l’e-mail"]');
  await cadre.waitFor();
  await page.getByText(/clients recevront/).waitFor();
  await page.waitForTimeout(300);
  return cadre;
}

/** Le JPEG garde le dossier léger. */
export const JPEG = { type: 'jpeg', quality: 82 };

/** La création seule : le même HTML que l'aperçu, à la même largeur, sans l'écran autour. */
async function creation(page, chemin, retouche = (html) => html) {
  const cadre = await mail(page);
  const [html, width] = await cadre.evaluate((element) => [element.srcdoc, element.clientWidth]);
  // Hors du téléphone simulé : lui seul élargirait à 980 px une page sans balise viewport.
  const seule = await page
    .context()
    .browser()
    .newPage({ viewport: { width, height: 100 } });
  await seule.setContent(retouche(html));
  await seule.screenshot({ path: chemin, fullPage: true, ...JPEG });
  await seule.close();
}

async function avecPhoto(page) {
  await page.getByLabel('Choisir une photo').setInputFiles(PHOTO);
  await page.getByAltText('Photo de l’annonce').waitFor();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const navigateur = await lancer();
  await fetch(`${API}/essai?raz=1`);
  const taches = [];
  for (const [largeur, hauteur] of [
    [375, 667],
    [390, 844],
    [820, 1180],
    [1440, 900],
  ])
    for (const photo of [false, true])
      for (const theme of photo ? ['dark'] : ['dark', 'light'])
        taches.push(async () => {
          const page = await ouvrir(navigateur, { largeur, hauteur, theme });
          await choisir(page);
          await jeudiMidi(page);
          if (photo) await avecPhoto(page);
          const nom = `${largeur}${photo ? '-photo' : ''}${theme === 'light' ? '-clair' : ''}.jpg`;
          const cadre = await mail(page);
          await page.screenshot({ path: `${dossier}parcours-${nom}`, fullPage: true, ...JPEG });
          if (theme === 'dark') {
            await creation(page, `${dossier}creation-${nom}`);
            // Ce que montre vraiment l'écran quand on arrive sur l'invitation.
            await cadre.evaluate((element) => {
              element.scrollIntoView({ block: 'start' });
              scrollBy(0, -72);
            });
            await page.waitForTimeout(200);
            await page.screenshot({ path: `${dossier}ecran-${nom}`, ...JPEG });
          }
          await page.context().close();
        });
  for (const [nom, plat, rang] of [
    ['huitres-six', /^Huîtres/, 0],
    ['agneau-4-convives', /^Épaule/],
    ['formule', /^Le midi en semaine/],
    ['intitule-long', /^Volaille/],
  ])
    taches.push(async () => {
      const page = await ouvrir(navigateur, { largeur: 375, hauteur: 667 });
      await choisir(page, plat, rang);
      await jeudiMidi(page);
      await creation(page, `${dossier}cas-${nom}.jpg`);
      await page.context().close();
    });
  // Quatre à la fois : assez pour aller vite, sans saturer la machine.
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let tache; (tache = taches.shift()); ) await tache();
    }),
  );
  for (const maison of ['cantine', 'nocturne', 'comptoir']) {
    await fetch(`${API}/essai?maison=${maison}`);
    const page = await ouvrir(navigateur, { largeur: 390, hauteur: 844 });
    await choisir(page);
    await jeudiMidi(page);
    const { title, accent, paper } = MAISONS[maison];
    const masquer = (html) =>
      html.replaceAll(title, '<span style="background:currentColor">Nom masqué</span>');
    // Mêmes deux couleurs pour les trois : ce qui reste différent ne leur doit rien.
    const neutre = (html) =>
      masquer(html).replaceAll(accent, '#222222').replaceAll(paper, '#f4f4f4');
    await creation(page, `${dossier}maison-${maison}.jpg`);
    await creation(page, `${dossier}maison-${maison}-masquee.jpg`, masquer);
    await creation(page, `${dossier}maison-${maison}-sans-couleur.jpg`, neutre);
    await avecPhoto(page);
    await creation(page, `${dossier}maison-${maison}-masquee-photo.jpg`, masquer);
    await page.context().close();
  }
  await fetch(`${API}/essai?raz=1`);
  const planche = await navigateur.newPage({ viewport: { width: 1600, height: 900 } });
  await planche.goto(new URL('./planche.html', import.meta.url).href);
  await planche.screenshot({
    path: fileURLToPath(new URL('./planche.jpg', import.meta.url)),
    fullPage: true,
    ...JPEG,
  });
  await navigateur.close();
  // eslint-disable-next-line no-console
  console.log(`Captures écrites dans ${dossier}`);
}
