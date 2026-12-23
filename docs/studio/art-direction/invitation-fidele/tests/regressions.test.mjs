// Les deux erreurs observées sur la treizième maison, sur le second jet d'origine, sans retouche à la main.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, piece, lire } from './aide.mjs';
import { MAISON, OFFRE } from '../src/exemple.mjs';

let nav;
before(async () => {
  nav = await chromium.launch();
});
after(async () => nav.close());
const options = { offre: OFFRE, maison: MAISON };

test('le second jet est bien celui d’origine : la phrase inventée est toujours dans le gabarit', () => {
  assert.match(lire('gabarits/second-jet.html'), /Poussez la porte, la table est au bout\./);
});
test('aucune disposition de la salle n’arrive chez le client', async () => {
  const { texte } = await piece(nav, 'second-jet.html', options);
  assert.doesNotMatch(texte, /table est au bout|poussez la porte/i);
});
test('une autre invention, jamais vue, n’arrive pas non plus', async () => {
  const { texte } = await piece(nav, 'second-jet.html', options, {
    preparer: () => {
      document.querySelector('.accroche').textContent =
        'Notre salle voûtée vous attend près du poêle.';
    },
  });
  assert.doesNotMatch(texte, /voûtée|poêle/i);
});
for (const ordre of ['DEFAULT', 'PRICE_FIRST']) {
  test(`plat du jour à 17 € : l’objet (${ordre}) ne promet pas une formule`, async () => {
    const { objet } = await piece(nav, 'second-jet.html', { ...options, ordre });
    const o = objet.replace(/[\u00a0\u202f]/g, ' ');
    assert.doesNotMatch(o, /formule/i);
    assert.match(o, /17 €/);
    assert.match(o, /plat du jour/i);
  });
}
