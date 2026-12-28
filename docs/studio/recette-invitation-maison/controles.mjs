/**
 * Contrôles du parcours réel dans un navigateur, avec la fausse API : node controles.mjs
 * Rien ne part : la fausse API n'a ni base ni fournisseur. Voir README.md pour le lancement.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { choisir, jeudiMidi, JPEG, lancer, mail, ouvrir } from './captures.mjs';

const API = process.env.API ?? 'http://127.0.0.1:4197';
const PHOTO = fileURLToPath(new URL('../ressources-demo/01-studio.jpg', import.meta.url));
const ici = (nom) => fileURLToPath(new URL(`./captures/apres/${nom}`, import.meta.url));
const essai = (requete) => fetch(`${API}/essai?${requete}`);
const journal = async () => (await fetch(`${API}/journal`)).json();
const campagnes = async () =>
  (await journal()).filter(
    ({ chemin }) =>
      /campaigns(\/[^/]+\/\w+)?$/.test(chemin) && !chemin.endsWith('audience-preview'),
  );
const texteMail = async (page) =>
  (await mail(page)).evaluate((cadre) => cadre.contentDocument.body.innerText);
const photoMail = async (page) =>
  (await mail(page)).evaluate(
    (cadre) => cadre.contentDocument.querySelectorAll('img[alt="Photo du plat"]').length,
  );
const enregistrer = (page) =>
  page.getByRole('button', { name: 'Enregistrer en brouillon' }).click();
const message = (page) => page.getByLabel('Votre message');

const navigateur = await lancer();
const TEL = { largeur: 375, hauteur: 667 };
async function controle(nom, requete, action, ecran = TEL) {
  if (requete !== null) await essai(`raz=1${requete ? `&${requete}` : ''}`);
  const page = await ouvrir(navigateur, ecran);
  const erreurs = [];
  page.on('pageerror', (erreur) => erreurs.push(erreur.message));
  try {
    const note = await action(page);
    assert.deepEqual(erreurs, []);
    // eslint-disable-next-line no-console
    console.log(`OK     ${nom}${note ? ` : ${note}` : ''}`);
  } catch (erreur) {
    process.exitCode = 1;
    // eslint-disable-next-line no-console
    console.log(`ÉCHEC  ${nom} : ${erreur.message.slice(0, 600)}`);
  }
  await page.context().close();
}

await controle('Brouillon seul, aucun départ', '', async (page) => {
  await choisir(page);
  await jeudiMidi(page);
  await mail(page);
  await enregistrer(page);
  await page.getByText('Brouillon enregistré').waitFor();
  const demandes = await campagnes();
  assert.equal(demandes.length, 1);
  assert.match(demandes[0].chemin, /marketing\/campaigns$/);
  assert.equal(demandes[0].corps.house.headline, '');
  assert.match(
    demandes[0].corps.bodyTemplate,
    /Jeudi midi, 7 janvier\nJoue de porc braisée, purée de céleri\n17\s€/,
  );
  assert.equal(demandes[0].corps.subject, 'Jeudi midi : Joue de porc braisée, purée de céleri');
  writeFileSync(process.env.CHARGE ?? '/dev/null', JSON.stringify(demandes[0].corps));
  return 'une seule création, ni préparation ni envoi';
});

await controle('Au clavier seul', '', async (page) => {
  let touches = 0;
  const actif = () =>
    page.evaluate(() =>
      (
        document.activeElement.innerText ||
        document.activeElement.getAttribute('aria-label') ||
        ''
      ).trim(),
    );
  const aller = async (motif) => {
    for (let i = 0; i < 80; i += 1) {
      if (motif.test(await actif())) return;
      await page.keyboard.press('Tab');
      touches += 1;
    }
    throw new Error(`jamais atteint : ${motif}`);
  };
  const valider = () => page.keyboard.press('Enter');
  await aller(/^Joue de porc/);
  await valider();
  await page.waitForTimeout(150);
  assert.match(await actif(), /Changer de plat/);
  await page.keyboard.press('Tab');
  touches += 1;
  await valider();
  await page.getByRole('dialog').waitFor();
  // Le calendrier s'ouvre sur le lundi 4 ; les flèches mènent au jeudi 7.
  for (let i = 0; i < 40 && (await actif()) !== '4'; i += 1) await page.keyboard.press('Tab');
  for (const jour of ['5', '6', '7']) {
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (attendu) => document.activeElement.innerText.trim() === attendu,
      jour,
    );
  }
  await valider();
  await page.waitForFunction(() => /^jeu\. 7/.test(document.activeElement.innerText));
  await aller(/^Midi$/);
  await valider();
  await mail(page);
  await aller(/^Enregistrer en brouillon$/);
  const contour = await page.evaluate(() => getComputedStyle(document.activeElement).boxShadow);
  assert.notEqual(contour, 'none');
  await valider();
  await page.getByText('Brouillon enregistré').waitFor();
  return `${touches} tabulations`;
});

await controle('Photo prise avant le plat, puis autre plat', '', async (page) => {
  await page.getByLabel('Choisir une photo').setInputFiles(PHOTO);
  await page.getByAltText('Photo de l’annonce').waitFor();
  await choisir(page);
  assert.equal(await photoMail(page), 1);
  await page.getByRole('button', { name: 'Changer de plat' }).click();
  await choisir(page, /^Bavette/);
  assert.equal(await photoMail(page), 0);
  await page.getByText(/restée avec « Joue de porc/).waitFor();
  await page.getByRole('button', { name: 'Changer de plat' }).click();
  await choisir(page);
  assert.equal(await photoMail(page), 1);
});

await controle('Photo du site : proposée, jamais reprise d’office', '', async (page) => {
  await choisir(page, /^Tagliolini/);
  assert.equal(await photoMail(page), 0);
  await page.getByRole('button', { name: 'Reprendre cette photo' }).click();
  await page.getByAltText('Photo de l’annonce').waitFor();
  assert.equal(await photoMail(page), 1);
});

await controle('Deux homonymes', '', async (page) => {
  await page.getByRole('button', { name: /^Huîtres.*Les douze/s }).click();
  const texte = await texteMail(page);
  assert.match(texte, /32\s€/);
  assert.match(texte, /Les douze/);
  assert.doesNotMatch(texte, /17\s€|Les six/);
});

await controle('Formule ambiguë', '', async (page) => {
  await choisir(page, /^Le midi en semaine/);
  assert.doesNotMatch(await texteMail(page), /22\s€/);
  await page.getByRole('button', { name: /Ajouter 22/ }).click();
  assert.match(await texteMail(page), /22\s€/);
  assert.match(await texteMail(page), /Entrée et plat, ou plat et dessert/);
});

await controle('Prix changé sur la carte, mots du gérant gardés', '', async (page) => {
  await choisir(page);
  await jeudiMidi(page);
  const avant = await message(page).inputValue();
  await message(page).fill(avant.replace('À bientôt,', 'La purée est de Paul.\nÀ bientôt,'));
  await essai('prix=18');
  await enregistrer(page);
  const alerte = page.getByRole('alert').filter({ hasText: 'Votre carte publiée a changé' });
  await alerte.waitFor();
  assert.equal((await campagnes()).length, 0);
  assert.match(await alerte.innerText(), /17\s€[\s\S]*18\s€/);
  assert.ok(await alerte.evaluate((element) => element === document.activeElement));
  // Les deux réponses restent visibles au-dessus de la barre du bas.
  await page.waitForTimeout(400);
  const garder = await page.getByRole('button', { name: 'Garder mon annonce' }).boundingBox();
  assert.ok(garder.y + garder.height < 667 - 84, `réponse à ${garder.y} px`);
  await page.screenshot({ path: ici('carte-changee-375.jpg'), ...JPEG });
  await page.getByRole('button', { name: 'Reprendre la carte' }).click();
  assert.match(await message(page).inputValue(), /18\s€[\s\S]*La purée est de Paul\./);
  await enregistrer(page);
  await page.getByText('Brouillon enregistré').waitFor();
  const [demande] = await campagnes();
  assert.match(demande.corps.bodyTemplate, /18\s€[\s\S]*La purée est de Paul\./);
  assert.doesNotMatch(demande.corps.bodyTemplate, /17\s€/);
});

await controle('Description ajoutée sur la carte, annonce gardée', '', async (page) => {
  await choisir(page);
  await jeudiMidi(page);
  await mail(page);
  await essai('description=Pour 4 convives');
  await enregistrer(page);
  await page.getByRole('alert').filter({ hasText: 'Pour 4 convives' }).waitFor();
  await page.getByRole('button', { name: 'Garder mon annonce' }).click();
  await enregistrer(page);
  await page.getByText('Brouillon enregistré').waitFor();
  assert.doesNotMatch((await campagnes())[0].corps.bodyTemplate, /convives/);
});

await controle('Plat retiré de la carte', '', async (page) => {
  await choisir(page);
  await mail(page);
  await essai('retirer=1');
  await enregistrer(page);
  await page.getByText(/n’est plus sur votre carte publiée/).waitFor();
  assert.equal((await campagnes()).length, 0);
});

await controle('Carte illisible au moment d’enregistrer', '', async (page) => {
  await choisir(page);
  await mail(page);
  await essai('panne=1');
  await enregistrer(page);
  await page.getByText('Brouillon enregistré').waitFor();
  await page.getByText(/n’a pas pu être relue/).waitFor();
});

await controle('Envois ouverts : la confirmation précède tout', 'envois=1', async (page) => {
  await choisir(page);
  await jeudiMidi(page);
  await mail(page);
  await page.getByRole('button', { name: 'Envoyer l’annonce' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).waitFor();
  assert.equal((await campagnes()).length, 0);
});

await controle('Intitulé extrême : tout se lit', '', async (page) => {
  await choisir(page, /^Volaille/);
  const mesure = await (
    await mail(page)
  ).evaluate((cadre) => {
    const racine = cadre.contentDocument.documentElement;
    return {
      cadre: [cadre.clientWidth, cadre.clientHeight],
      contenu: [racine.scrollWidth, cadre.contentDocument.body.scrollHeight],
    };
  });
  assert.deepEqual(mesure.cadre, mesure.contenu);
  assert.match(await texteMail(page), /marais nantais[\s\S]*verre de jus/);
  return `aperçu ${mesure.cadre.join(' × ')} px, sans texte caché`;
});

// Lecture seule : ces écrans peuvent se contrôler ensemble.
await essai('raz=1');
const ecrans = [];
for (const [largeur, hauteur] of [
  [375, 667],
  [390, 844],
  [820, 1180],
  [1440, 900],
])
  for (const theme of ['dark', 'light'])
    ecrans.push(
      controle(
        `Écran ${largeur} px, thème ${theme === 'dark' ? 'sombre' : 'clair'}`,
        null,
        async (page) => {
          await choisir(page);
          await mail(page);
          const { deborde, petits } = await page.evaluate(() => ({
            deborde: document.documentElement.scrollWidth - innerWidth,
            petits: [
              ...document.querySelectorAll(
                'main fieldset button, main fieldset label:has(input[type=file])',
              ),
            ]
              .filter(
                // Ce que le doigt atteint, pas seulement ce qui est dessiné.
                (element) => {
                  if (!element.offsetParent) return false;
                  element.scrollIntoView({ block: 'center' });
                  const { x, y, width, height } = element.getBoundingClientRect();
                  return [-21.5, 21.5].some(
                    (ecart) =>
                      !element.contains(
                        document.elementFromPoint(x + width / 2, y + height / 2 + ecart),
                      ),
                  );
                },
              )
              .map(
                (element) =>
                  `${element.innerText.trim()} ${Math.round(element.getBoundingClientRect().height)}`,
              ),
          }));
          assert.equal(deborde, 0);
          return petits.length
            ? `cibles sous 44 px : ${petits.join(', ')}`
            : 'cibles d’au moins 44 px';
        },
        { largeur, hauteur, theme },
      ),
    );
await Promise.all(ecrans);

await controle('Images bloquées', '', async (page) => {
  await page.getByLabel('Choisir une photo').setInputFiles(PHOTO);
  await choisir(page);
  await jeudiMidi(page);
  const html = await (await mail(page)).evaluate((cadre) => cadre.srcdoc);
  const seule = await navigateur.newPage({ viewport: { width: 375, height: 667 } });
  // Une messagerie qui bloque les images garde la place du texte de remplacement.
  await seule.setContent(
    html.replaceAll(/src="data:[^"]+"/g, 'src="https://bloquee.invalid/x.jpg"'),
  );
  const texte = await seule.evaluate(() => document.body.innerText);
  const bas = await seule
    .getByRole('link', { name: 'Réserver une table' })
    .evaluate((lien) => lien.getBoundingClientRect().bottom);
  await seule.screenshot({ path: ici('images-bloquees-375.jpg'), fullPage: true, ...JPEG });
  await seule.close();
  assert.match(texte, /Jeudi midi[\s\S]*Joue de porc[\s\S]*17\s€[\s\S]*Réserver une table/);
  return `jour, plat, prix et bouton dans les ${Math.round(bas)} premiers px`;
});

await essai('raz=1');
await navigateur.close();
