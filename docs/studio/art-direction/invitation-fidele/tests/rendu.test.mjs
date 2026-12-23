// Rendu final dans Chromium : ce qui est réellement écrit sur la pièce.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, piece } from './aide.mjs';
import { MAISON, OFFRE } from '../src/exemple.mjs';

let nav;
before(async () => {
  nav = await chromium.launch();
});
after(async () => nav.close());
const base = { offre: OFFRE, maison: MAISON };
const PIECES = ['premier-jet.html', 'second-jet.html', 'balance.html'];
const fermeture = {
  fermeture: {
    fermetures: [{ date: '2027-01-16', service: 'soir', heure: '21 h' }],
    date: '2027-01-16',
    service: 'soir',
  },
  maison: MAISON,
};
const controle = (page, objet) => page.evaluate((o) => window.Studio.controler(document, o), objet);
const forme = (page) =>
  page.evaluate(() =>
    [...document.body.querySelectorAll('*')]
      .map((e) => `${e.tagName}.${e.getAttribute('class') ?? ''}`)
      .filter((x) => !x.startsWith('BR'))
      .join(' '),
  );
const accroche = (texte) => ({
  preparer: `document.querySelector('.accroche').textContent=${JSON.stringify(texte)}`,
});

test('les trois compositions passent le contrôle final et disent le même fait', async () => {
  for (const g of PIECES) {
    const r = await piece(nav, g, base);
    assert.deepEqual(await controle(r.page, r.objet), [], g);
    assert.match(r.texte, /Joue de porc braisée, purée de céleri[\s\S]*17 € Plat du jour/i, g);
    assert.doesNotMatch(r.texte, /formule|\{\{|undefined|null/i, g);
  }
});
test('texte fixe ajouté dans le corps, le pied, un SVG, une infobulle ou le CSS : aucun n’arrive', async () => {
  const r = await piece(nav, 'balance.html', base, {
    preparer: () => {
      document
        .querySelector('.pied')
        .insertAdjacentHTML('beforeend', '<p>Table près du poêle.</p>');
      document
        .querySelector('h2')
        .insertAdjacentHTML(
          'afterend',
          '<svg><text y="20">Vue sur le jardin</text></svg><span title="Salle voûtée" aria-label="Salle voûtée"></span>',
        );
      document.head.insertAdjacentHTML(
        'beforeend',
        '<style>h2::after{content:" du marché"}</style>',
      );
      document.body.insertAdjacentHTML('beforeend', '<img alt="Terrasse ombragée" src="x.png">');
    },
  });
  assert.doesNotMatch(await r.page.content(), /poêle|jardin|voûtée|du marché|ombragée/);
  assert.deepEqual(await controle(r.page, r.objet), []);
});
test('texte ajouté après composition, objet changé ou image : le contrôle final le signale', async () => {
  const r = await piece(nav, 'balance.html', base);
  await r.page.evaluate(() => {
    document.querySelector('h2').insertAdjacentHTML('afterend', '<p>En terrasse.</p>');
    document.body.insertAdjacentHTML('beforeend', '<img src="data:,">');
  });
  const e = await controle(r.page, r.objet + ' en terrasse');
  assert.equal(e.length, 3, e.join(' | '));
});
test('proposition libre dans le gabarit : gardée avec preuve, simplifiée sans', async () => {
  const sans = await piece(nav, 'second-jet.html', base, accroche('Servi en terrasse.'));
  assert.doesNotMatch(sans.texte, /terrasse/i);
  const avec = await piece(
    nav,
    'second-jet.html',
    {
      ...base,
      contexte: {
        aujourdhui: '2027-01-11',
        preuves: [
          {
            type: 'terrasse',
            maison: MAISON.id,
            date: OFFRE.date,
            service: 'midi',
            source: 'gérant',
          },
        ],
      },
    },
    accroche('Servi en terrasse.'),
  );
  assert.match(avec.texte, /Servi en terrasse\./);
});
test('nom de plat contenant un mot « sensible » : affiché en entier', async () => {
  const r = await piece(nav, 'premier-jet.html', {
    ...base,
    offre: { ...OFFRE, plat: 'Tarte terrasse, dernières prunes' },
  });
  assert.match(r.texte, /Tarte terrasse, dernières prunes/);
});
test('portée du prix inconnue : ni montant ni statut interne dans la pièce', async () => {
  for (const g of PIECES) {
    const r = await piece(nav, g, { ...base, offre: { ...OFFRE, type: null } });
    assert.doesNotMatch(r.texte + r.objet, /€|Plat du jour|confirm|préciser/i, g);
  }
});
test('formule réelle : annoncée comme formule, avec sa composition', async () => {
  const r = await piece(nav, 'premier-jet.html', {
    ...base,
    offre: {
      ...OFFRE,
      type: 'formule',
      libelle: 'Formule déjeuner',
      composition: 'plat et dessert',
    },
  });
  assert.match(r.objet, /formule à/);
  assert.match(r.texte, /Formule déjeuner : plat et dessert/);
});
test('fermeture exceptionnelle : annoncée une fois, date écrite une fois, pas d’horaires habituels', async () => {
  const r = await piece(nav, 'fermeture-story.html', fermeture, { largeur: 1080 });
  assert.equal(r.texte.match(/ferm/gi).length, 1, r.texte);
  assert.equal(r.texte.match(/janvier/gi).length, 1, r.texte);
  assert.match(r.texte, /21 h/);
  assert.doesNotMatch(r.texte, /22 h|19 h/);
  assert.deepEqual(await controle(r.page, r.objet), []);
});
test('date sans offre : à compléter, pièce vide', async () => {
  const r = await piece(nav, 'premier-jet.html', {
    maison: MAISON,
    fermeture: { fermetures: [], date: '2027-01-13', service: 'soir' },
  });
  assert.equal(r.etat, 'a_completer');
  assert.equal(r.texte.trim(), '');
});
test('mot du gérant : reproduit à la lettre, même s’il contredit l’offre', async () => {
  const mot = 'Notre formule à 18 € vous attend en terrasse.';
  const r = await piece(nav, 'second-jet.html', { ...base, mot });
  assert.ok(r.texte.includes(mot));
  assert.deepEqual(await controle(r.page, r.objet), []);
});
test('voix retravaillée : mêmes formes, texte différent', async () => {
  for (const g of PIECES) {
    const a = await piece(nav, g, base),
      b = await piece(nav, g, { ...base, voix: 'directe' });
    assert.notEqual(a.texte, b.texte, g);
    assert.match(b.texte, /À mardi \?/, g);
    assert.equal(await b.page.locator('svg').count(), await a.page.locator('svg').count(), g);
    assert.match(b.texte, /Joue de porc[\s\S]*17 €/, g);
  }
});
test('composition allégée : même texte, moins de dessin', async () => {
  for (const g of PIECES) {
    const a = await piece(nav, g, base),
      b = await piece(nav, g, { ...base, allege: true });
    const mots = (t) => t.replace(/\s+/g, ' ').trim().toLowerCase();
    assert.equal(mots(b.texte), mots(a.texte), g);
    assert.equal(await b.page.locator('svg,[aria-hidden="true"]').count(), 0, g);
    assert.notEqual(await forme(b.page), await forme(a.page), g);
  }
});
test('composition allégée : chaque texte reste lisible, désinscription comprise', async () => {
  for (const g of PIECES) {
    const r = await piece(nav, g, { ...base, allege: true });
    const faibles = await r.page.evaluate(() => {
      const rgb = (c) => c.match(/[\d.]+/g).map(Number);
      const lum = ([r, v, b]) =>
        [r, v, b]
          .map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
          .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
      const fond = (e) => {
        for (; e; e = e.parentElement) {
          const c = rgb(getComputedStyle(e).backgroundColor);
          if (c[3] !== 0) return c;
        }
        return [255, 255, 255];
      };
      return [...document.body.querySelectorAll('*')]
        .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
        .filter((e) => {
          const a = lum(rgb(getComputedStyle(e).color)),
            b = lum(fond(e));
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5;
        })
        .map((e) => e.textContent.trim());
    });
    assert.deepEqual(faibles, [], g);
  }
});

// Une approbation de texte ne remplace jamais une preuve, et ne franchit ni jour ni service.
const CONTOURNEMENTS = [
  { texte: 'Servi en terrasse.' },
  { texte: 'Les dernières places pour mardi.' },
  { texte: 'À vendredi !', jours: ['vendredi'] },
];
const plat = (t) => t.replace(/[\u00a0\u202f]/g, ' ');
for (const mot of CONTOURNEMENTS) {
  const contexte = { aujourdhui: '2027-01-11', preuves: [], approuves: [mot] };
  test(`voix directe : « ${mot.texte} » approuvée ne passe pas sans preuve ni le bon jour`, async () => {
    const r = await piece(nav, 'second-jet.html', { ...base, voix: 'directe', contexte });
    assert.ok(!r.texte.includes(plat(mot.texte)), `dans le rendu : ${mot.texte}`);
  });
  test(`rédaction ordinaire : « ${mot.texte} » approuvée ne passe pas davantage`, async () => {
    const r = await piece(nav, 'second-jet.html', { ...base, contexte }, accroche(mot.texte));
    assert.ok(!r.texte.includes(plat(mot.texte)), `dans le rendu : ${mot.texte}`);
  });
}

const MOT_MAISON = {
  texte: 'Alors, on vous voit à midi ?',
  maison: MAISON.id,
  portee: 'style',
  service: 'midi',
};
const rien = { aujourdhui: '2027-01-11', preuves: [], approuves: CONTOURNEMENTS };
test('trois gabarits, voix par défaut, directe et sobre : aucun des trois contournements', async () => {
  for (const g of PIECES)
    for (const voix of [null, 'directe', 'sobre']) {
      const r = await piece(nav, g, { ...base, voix, contexte: rien });
      assert.doesNotMatch(r.texte, /terrasse|dernières places|vendredi/i, `${g} ${voix}`);
      assert.deepEqual(await controle(r.page, r.objet), [], `${g} ${voix}`);
    }
});
test('phrase propre à la maison : gardée en voix directe sur les trois gabarits, pas chez une autre maison', async () => {
  const contexte = { aujourdhui: '2027-01-11', approuves: [...CONTOURNEMENTS, MOT_MAISON] };
  for (const g of PIECES) {
    const chezElle = await piece(nav, g, { ...base, voix: 'directe', contexte });
    assert.match(chezElle.texte, /Alors, on vous voit à midi \?/, g);
    assert.deepEqual(await controle(chezElle.page, chezElle.objet), [], g);
    const ailleurs = await piece(nav, g, {
      ...base,
      maison: { ...MAISON, id: 'autre-maison' },
      voix: 'directe',
      contexte,
    });
    assert.doesNotMatch(ailleurs.texte, /Alors, on vous voit/, g);
  }
});
test('sans mots applicables, la voix directe suit la maison : pas la même phrase partout, ou aucune', async () => {
  const jouer = (formules) =>
    piece(nav, 'second-jet.html', { ...base, maison: { ...MAISON, formules }, voix: 'directe' });
  assert.match(
    (await jouer(['Au plaisir de vous accueillir.'])).texte,
    /Au plaisir de vous accueillir/,
  );
  assert.doesNotMatch(
    (await jouer([])).texte,
    /À mardi|Nous vous invitons|Au plaisir|Nous serions heureux/,
  );
});
test('accroche non établie : le plat se suffit, aucune phrase de remplacement', async () => {
  for (const g of ['premier-jet.html', 'second-jet.html']) {
    const r = await piece(nav, g, base, accroche('Servi en terrasse.'));
    assert.doesNotMatch(r.texte, /terrasse|Nous vous invitons/i, g);
  }
});
test('contrôle final indépendant : une phrase émise à tort est signalée dans le corps, le pied et l’objet', async () => {
  for (const cible of ['h2', '.pied']) {
    const r = await piece(nav, 'balance.html', { ...base, contexte: rien });
    await r.page.evaluate((c) => {
      document.querySelector(c).insertAdjacentHTML('beforeend', '<p>Servi en terrasse.</p>');
      document.__studio.emis.add('servi en terrasse'); // comme si la composition l’avait choisie
    }, cible);
    const e = await controle(r.page, r.objet);
    assert.ok(
      e.some((x) => /non admissible/.test(x)),
      `${cible} : ${e.join(' | ')}`,
    );
  }
  const r = await piece(nav, 'balance.html', base);
  await r.page.evaluate(() => {
    document.__studio.objet += ', servi en terrasse';
  });
  assert.ok((await controle(r.page, r.objet + ', servi en terrasse')).some((x) => /objet/.test(x)));
});
test('preuve périmée au moment de réutiliser la pièce : le contrôle la signale', async () => {
  const contexte = {
    aujourdhui: '2027-01-11',
    preuves: [
      {
        type: 'terrasse',
        maison: MAISON.id,
        date: OFFRE.date,
        service: 'midi',
        source: 'gérant',
        jusquau: '2027-01-11',
      },
    ],
  };
  const r = await piece(
    nav,
    'second-jet.html',
    { ...base, contexte },
    accroche('Servi en terrasse.'),
  );
  assert.match(r.texte, /Servi en terrasse/);
  assert.deepEqual(await controle(r.page, r.objet), []);
  const plusTard = await r.page.evaluate(
    (o) =>
      window.Studio.controler(document, o, { ...document.__studio.ctx, aujourdhui: '2027-01-12' }),
    r.objet,
  );
  assert.ok(
    plusTard.some((x) => /non admissible/.test(x)),
    plusTard.join(' | '),
  );
});
test('tarif devenu formule avec l’ancien libellé : corps et objet suivent le type', async () => {
  for (const ordre of ['DEFAULT', 'PRICE_FIRST']) {
    const r = await piece(nav, 'premier-jet.html', {
      ...base,
      ordre,
      offre: { ...OFFRE, type: 'formule' },
    });
    assert.doesNotMatch(r.texte + r.objet, /plat du jour/i, ordre);
    assert.match(r.objet, /formule/i, ordre);
  }
});
