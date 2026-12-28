/**
 * Gestes réels jusqu'au brouillon, sur un téléphone de 375 × 667 : node gestes.mjs
 * DASH=http://127.0.0.1:3198 mesure une autre version du dashboard.
 */
import { lancer, mail, ouvrir } from './captures.mjs';

const API = process.env.API ?? 'http://127.0.0.1:4197';
const navigateur = await lancer();
await fetch(`${API}/essai?raz=1`);

async function mesurer(nom, jeudi) {
  const page = await ouvrir(navigateur, { largeur: 375, hauteur: 667 });
  let touchers = 0;
  let defilement = 0;
  /** Défile juste ce qu'il faut entre l'en-tête et la barre du bas ; `haut` cale l'élément en haut. */
  const montrer = async (cible, haut = false) => {
    await cible.waitFor();
    defilement += await cible.evaluate((element, caler) => {
      const { top, bottom } = element.getBoundingClientRect();
      const depart = scrollY;
      const [min, max] = [72, innerHeight - 90];
      scrollBy({
        top: caler || top < min ? top - min : Math.max(0, bottom - max),
        behavior: 'instant',
      });
      return Math.abs(scrollY - depart);
    }, haut);
  };
  const toucher = async (cible, flottant = false) => {
    if (!flottant) await montrer(cible);
    await cible.tap();
    touchers += 1;
  };
  await toucher(page.getByRole('button', { name: /^Joue de porc/ }).first());
  if (jeudi) {
    await toucher(page.getByLabel('Date du service'));
    await toucher(page.getByRole('dialog').getByRole('button', { name: /jeudi 7 janvier/ }), true);
    await toucher(page.getByRole('button', { name: 'Midi', exact: true }));
  }
  const cadre = await mail(page);
  await page.waitForTimeout(400);
  const avant = defilement;
  await montrer(cadre, true);
  const lecture = defilement - avant;
  const offre = await cadre.evaluate((element) => {
    const bas = (racine, motif) => {
      const textes = racine.createTreeWalker(racine.body, NodeFilter.SHOW_TEXT);
      for (let noeud; (noeud = textes.nextNode()); ) {
        const debut = noeud.data.search(motif);
        if (debut < 0) continue;
        const portion = racine.createRange();
        portion.setStart(noeud, debut);
        portion.setEnd(noeud, debut + 4);
        return portion.getBoundingClientRect().bottom;
      }
      return 0;
    };
    const racine = element.contentDocument;
    return {
      prix: Math.round(bas(racine, /17\s€/)),
      bouton: Math.round(bas(racine, /Réserver une table/)),
    };
  });
  await toucher(page.getByRole('button', { name: 'Enregistrer en brouillon' }));
  await page.getByText('Brouillon enregistré').waitFor();
  // eslint-disable-next-line no-console
  console.log(
    `${nom} : ${touchers} touchers, ${Math.round(defilement)} px de défilement ` +
      `(dont ${Math.round(lecture)} pour atteindre l'invitation) ; prix lu à ${offre.prix} px, ` +
      `bouton à ${offre.bouton} px du haut de l'invitation, pour ${667 - 72 - 90} px visibles`,
  );
  await page.context().close();
}

await mesurer('Pour jeudi midi', true);
await mesurer('Pour ce soir (date et service déjà réglés)', false);
await fetch(`${API}/essai?raz=1`);
await navigateur.close();
