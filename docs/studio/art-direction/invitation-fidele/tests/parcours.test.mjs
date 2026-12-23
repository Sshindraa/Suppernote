// Le parcours du gérant, aux quatre largeurs. CAPTURES=dossier pour garder les images.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, RACINE } from './aide.mjs';

const C = process.env.CAPTURES;
let nav;
before(async () => {
  nav = await chromium.launch();
});
after(async () => nav.close());

async function ouvrir(f, w, h) {
  const page = await nav.newPage({ viewport: { width: w, height: h } });
  const problemes = [];
  page.on('pageerror', (e) => problemes.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problemes.push(m.text()));
  page.on(
    'request',
    (r) => !/^(file|data|about):/.test(r.url()) && problemes.push('requête externe ' + r.url()),
  );
  await page.goto('file://' + path.join(RACINE, f));
  await page.waitForTimeout(250);
  return { page, problemes };
}
const corps = async (page) => {
  await page.waitForTimeout(200);
  return (await page.frameLocator('#apercu').locator('body').innerText()).replace(
    /[\u00a0\u202f]/g,
    ' ',
  );
};
const objet = async (page) => (await page.textContent('#objet')).replace(/[\u00a0\u202f]/g, ' ');

for (const [w, h] of [
  [375, 667],
  [390, 844],
  [820, 1180],
  [1440, 900],
]) {
  test(`parcours à ${w} px`, async () => {
    const { page, problemes } = await ouvrir('parcours.html', w, h);
    const vue = async (etape) => {
      await page.waitForTimeout(200);
      const g = await page.evaluate(() => {
        const m = document.querySelector('main').getBoundingClientRect(),
          a = document.querySelector('aside').getBoundingClientRect(),
          d = document.querySelector('#apercu').contentDocument.documentElement;
        const petits = [
          ...document.querySelectorAll(
            'aside button, aside input:not([type=checkbox]), aside select, aside textarea, aside .case',
          ),
        ].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).length;
        return {
          recouvre:
            a.left < m.right - 1 &&
            a.top < m.bottom - 1 &&
            a.right > m.left + 1 &&
            a.bottom > m.top + 1,
          apercu: m.height,
          deborde:
            document.documentElement.scrollWidth > innerWidth || d.scrollWidth > d.clientWidth,
          petits,
          controle: window.__controle,
        };
      });
      assert.equal(g.recouvre, false, etape);
      assert.equal(g.deborde, false, etape);
      assert.equal(g.petits, 0, etape);
      assert.ok(g.apercu >= h * 0.34, `${etape} : aperçu ${g.apercu} px`);
      assert.deepEqual(g.controle, [], etape);
      assert.deepEqual(await coupes(), [], `${etape} : mot coupé`);
      if (C) await page.screenshot({ path: `${C}/${w}-${etape}.png` });
    };
    const refus = async (motif, photo) => {
      await page.click('#corriger');
      await page.click('#c-style');
      await page.fill('#i-refus', motif);
      if (photo) await page.check('#i-photo');
      await page.click('#f-refus button.principal');
      return corps(page);
    };
    const faits = async (valeurs) => {
      await page.click('#corriger');
      await page.click('#c-faits');
      if (valeurs.prix !== undefined) await page.fill('#i-prix', valeurs.prix);
      if (valeurs.type !== undefined) await page.selectOption('#i-type', valeurs.type);
      await page.click('#f-faits button.principal');
      return corps(page);
    };
    const forme = () =>
      page.evaluate(() =>
        [...document.querySelector('#apercu').contentDocument.body.querySelectorAll('*')]
          .map((e) => e.tagName + '.' + (e.getAttribute('class') ?? ''))
          .join(' '),
      );

    const polices = () =>
      page.evaluate(async () => {
        const d = document.querySelector('#apercu').contentDocument;
        await d.fonts.ready;
        return [...d.fonts]
          .filter((f) => f.status === 'loaded')
          .map((f) => f.family.replace(/"/g, ''));
      });
    assert.ok(
      (await polices()).includes('Young Serif'),
      'la police de la maison n’est pas chargée dans l’aperçu',
    );

    const coupes = () =>
      page.evaluate(() => {
        const d = document.querySelector('#apercu').contentDocument,
          w = d.createTreeWalker(d.body, 4),
          pris = [];
        while (w.nextNode()) {
          const t = w.currentNode;
          for (const m of t.textContent.matchAll(/\S+/g)) {
            const r = d.createRange();
            r.setStart(t, m.index);
            r.setEnd(t, m.index + m[0].length);
            if (
              new Set(
                [...r.getClientRects()]
                  .filter((c) => c.width > 1)
                  .map((c) => Math.round(c.top / 8)),
              ).size > 1
            )
              pris.push(m[0]);
          }
        }
        return pris;
      });

    // Une invitation d'emblée, aucune question
    await vue('1-premiere');
    const premier = await corps(page);
    assert.match(premier, /Joue de porc[\s\S]*17 € Plat du jour/);
    assert.match(await objet(page), /plat du jour à 17 €/);
    assert.equal(await page.isVisible('#i-photo'), false);
    assert.equal(await page.isVisible('#retour1'), false);

    // Portée inconnue : le montant disparaît, le gérant sait pourquoi
    await page.click('#corriger');
    await vue('2-corriger');
    await page.click('[data-vue=quoi] [data-retour]');
    assert.doesNotMatch(await faits({ type: '' }), /€|préciser/);
    assert.match(await page.textContent('#notes'), /ce qu’il couvre/);
    await vue('3-portee-inconnue');
    await faits({ type: 'plat', prix: '18' });
    assert.match(await objet(page), /18 €/);
    assert.equal(await page.evaluate(() => window.__etat.style), null);

    // Texte du gérant : écart montré au champ, rien n'est réécrit sans geste
    await page.click('#corriger');
    await page.click('#c-mot');
    await page.fill('#i-mot', 'Toujours à 17 € ce mardi.');
    assert.match(await page.textContent('#e-mot'), /17 €.*18/s);
    await vue('4-ecart');
    assert.equal(await page.inputValue('#i-mot'), 'Toujours à 17 € ce mardi.');
    await page.click('#f-mot button.principal');
    assert.ok((await corps(page)).includes('Toujours à 17 € ce mardi.'));
    await page.click('#corriger');
    await page.click('#c-mot');
    await page.click('#e-mot button');
    assert.match(await page.inputValue('#i-mot'), /Toujours à 18/);
    await page.click('#f-mot button.principal');
    const corrige = await corps(page),
      formeDepart = await forme();

    // Même photo, deux motifs, deux corrections
    const allege = await refus('trop chargé', false),
      formeAllegee = await forme();
    assert.equal(
      allege.replace(/\s+/g, ' ').toLowerCase(),
      corrige.replace(/\s+/g, ' ').toLowerCase(),
    );
    assert.notEqual(formeAllegee, formeDepart);
    await vue('5-allegee');
    await page.click('#retour1');
    const voix = await refus('on ne parle jamais comme ça', false);
    assert.notEqual(voix, corrige);
    assert.equal((await forme()) === formeAllegee, false);
    await vue('6-voix');
    assert.match(voix, /18 €[\s\S]*Toujours à 18 €/);
    await page.click('#retour1');
    const chargePhoto = await refus('trop chargé', true);
    const fa = await forme();
    await page.click('#retour1');
    const voixPhoto = await refus('on ne parle jamais comme ça', true);
    const fb = await forme();
    assert.notEqual(chargePhoto, voixPhoto);
    assert.notEqual(fa, fb);

    // Motif ambigu avec photo : autre piste ; puis retour au premier jet, faits et texte conservés
    await page.click('#retour1');
    await refus('bof', true);
    assert.match(await page.textContent('#message'), /autre piste/);
    await vue('7-autre-piste');
    await page.click('#retour1');
    assert.equal(await corps(page), corrige);

    // Le style n'est retenu que sur demande ; rien ne part
    await page.click('#oui');
    await vue('8-gardee');
    assert.equal(await page.evaluate(() => window.__etat.style), null);
    assert.equal(await page.locator('[data-vue=gardee] button[disabled]').count(), 1);
    await page.check('#style');
    assert.equal((await page.evaluate(() => window.__etat.style)).gabarit, 'premier-jet');
    assert.deepEqual(problemes, []);
    await page.close();
  });
}
test('banc : les deux erreurs avant et après, preuve et motif scénarisé', async () => {
  const { page, problemes } = await ouvrir('banc.html', 390, 844);
  const lignes = await page.locator('#erreurs tr').allInnerTexts();
  assert.match(lignes[0], /table est au bout/);
  assert.match(lignes[1], /formule[\s\S]*plat du jour/);
  assert.match(await page.textContent('#verdict'), /Non établie/);
  await page.check('[data-preuve=terrasse]');
  assert.match(await page.textContent('#verdict'), /Gardée/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.match(await page.textContent('body'), /SCÉNARISÉ/);
  assert.deepEqual(problemes, []);
  if (C) await page.screenshot({ path: `${C}/banc.png`, fullPage: true });
  await page.close();
});
