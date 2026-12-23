// Règles « de la carte publiée à l'invitation d'un service ». Sans navigateur.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cartePubliee,
  depuisPlat,
  lireLigne,
  depuisLigne,
  corrigerPrix,
  preciserPortee,
  ecart,
  reprendre,
  garder,
  rattacher,
} from '../src/carte.mjs';
import { REMISE, COMPTOIR, publier, modifier } from '../src/donnees.mjs';

const JEUDI = { date: '2027-01-14', service: 'midi' };
const carte = (c = REMISE) => cartePubliee(c);
const joue = (c = REMISE) =>
  carte(c).plats.find((p) => p.categorie === 'Plats' && p.nom.startsWith('Joue'));
const brouillon = (c = REMISE) => depuisPlat(c, joue(c), JEUDI);
const change = (fn) => publier(REMISE, modifier(REMISE.published, fn));
const plat = (d, nom) => d.menu.flatMap((c) => c.dishes).find((x) => x.name.startsWith(nom));

test('la carte publiée seule est une source : ni le brouillon, ni la formule qu’il prépare', () => {
  const noms = carte().plats.map((p) => p.nom);
  assert.ok(noms.some((n) => n.startsWith('Joue')));
  assert.ok(!noms.some((n) => /formule de la semaine/i.test(n)));
  assert.ok(!carte().plats.some((p) => p.prixCents === 2100 && /semaine/i.test(p.nom)));
});
test('jamais publié, rubrique masquée, lien seul, carte vide : aucun plat proposé', () => {
  assert.equal(cartePubliee({ ...REMISE, published: null, history: [] }).etat, 'absente');
  assert.equal(
    carte(
      change((d) => {
        d.hidden = ['carte'];
      }),
    ).etat,
    'masquee',
  );
  const lien = carte(
    change((d) => {
      d.menu = [];
      d.menuUrl = 'https://exemple.test/carte.pdf';
    }),
  );
  assert.deepEqual(
    [lien.etat, lien.plats.length, lien.lien],
    ['lien', 0, 'https://exemple.test/carte.pdf'],
  );
  assert.equal(
    carte(
      change((d) => {
        d.menu = [];
      }),
    ).etat,
    'vide',
  );
});
test('un plat n’a pas d’identifiant : deux plats de même nom restent distincts', () => {
  const memes = carte().plats.filter((p) => p.nom === joue().nom);
  assert.equal(memes.length, 2);
  assert.notEqual(memes[0].prixCents, memes[1].prixCents);
  assert.ok(!('id' in joue()));
});
test('plat choisi pour jeudi : nom et prix recopiés, aucune précision ajoutée', () => {
  const b = brouillon();
  assert.equal(b.restaurant, 'la-remise');
  assert.deepEqual(
    [
      b.offre.date,
      b.offre.service,
      b.offre.plat,
      b.offre.prixCents,
      b.offre.type,
      b.offre.prixConfirme,
      b.offre.mention,
    ],
    ['2027-01-14', 'midi', joue().nom, 1700, 'carte', true, null],
  );
  assert.equal(b.offre.libelle, null, '« plat du jour » n’est écrit nulle part sur la carte');
});
test('portée ambiguë : aucun montant tant que le gérant ne précise pas, et il peut continuer sans', () => {
  const formule = carte().plats.find((p) => p.categorie === 'Formules du midi');
  assert.equal(formule.portee, 'ambigue');
  const b = depuisPlat(REMISE, formule, JEUDI);
  assert.equal(b.offre.type, null);
  assert.equal(preciserPortee(b, 'formule').offre.type, 'formule');
  const sans = preciserPortee(b, 'sans-prix');
  assert.deepEqual([sans.offre.prixCents, sans.offre.prixConfirme], [null, false]);
});
test('prix de jeudi à 18 € : la carte publiée et son brouillon ne bougent pas', () => {
  const avant = JSON.stringify(REMISE);
  const b = corrigerPrix(brouillon(), 1800);
  assert.deepEqual([b.offre.prixCents, b.exception, b.source.prixCents], [1800, true, 1700]);
  assert.equal(JSON.stringify(REMISE), avant);
});
test('vendredi n’hérite de rien', () => {
  const b = depuisPlat(REMISE, null, { date: '2027-01-15', service: 'midi' });
  assert.equal(b, null);
});
test('brouillon Connect modifié sans publication : aucun signal', () => {
  const c = {
    ...REMISE,
    revision: REMISE.revision + 3,
    draft: modifier(REMISE.draft, (d) => {
      plat(d, 'Joue').price = '20';
    }),
  };
  assert.equal(ecart(brouillon(), c), null);
});
test('catégories et plats réordonnés, republication identique, autre plat modifié : aucun signal', () => {
  assert.equal(
    ecart(
      brouillon(),
      change((d) => {
        d.menu.reverse();
        d.menu.forEach((c) => c.dishes.reverse());
      }),
    ),
    null,
  );
  assert.equal(ecart(brouillon(), publier(REMISE, REMISE.published)), null);
  assert.equal(
    ecart(
      brouillon(),
      change((d) => {
        plat(d, 'Crème').price = '8';
      }),
    ),
    null,
  );
});
test('prix republié : proposé, jamais appliqué seul', () => {
  const c = change((d) => {
    plat(d, 'Joue').price = '19';
  });
  const b = brouillon(),
    e = ecart(b, c);
  assert.deepEqual([e.genre, e.plat.prixCents, e.exception], ['prix', 1900, false]);
  assert.equal(b.offre.prixCents, 1700);
  assert.equal(reprendre(b, e.plat, c).offre.prixCents, 1900);
  assert.equal(ecart(reprendre(b, e.plat, c), c), null);
});
test('prix republié après une exception pour jeudi : l’exception reste', () => {
  const c = change((d) => {
    plat(d, 'Joue').price = '19';
  });
  const b = corrigerPrix(brouillon(), 1800),
    e = ecart(b, c);
  assert.deepEqual([e.genre, e.exception], ['prix', true]);
  const g = garder(b, c);
  assert.equal(g.offre.prixCents, 1800);
  assert.equal(ecart(g, c), null);
  assert.equal(
    ecart(
      g,
      publier(
        c,
        modifier(c.published, (d) => {
          plat(d, 'Joue').price = '22';
        }),
      ),
    ).genre,
    'prix',
    'un nouveau changement se signale de nouveau',
  );
});
test('plat retiré ou renommé : signalé, et aucun rapprochement sur le seul nom ou la position', () => {
  const retire = change((d) => {
    const c = d.menu.find((x) => x.name === 'Plats');
    c.dishes = c.dishes.filter((x) => !x.name.startsWith('Joue'));
  });
  const e = ecart(brouillon(), retire);
  assert.equal(e.genre, 'introuvable');
  assert.equal(e.candidats.length, 1, 'le même nom en formule à 22 € est montré, pas choisi');
  assert.equal(e.candidats[0].prixCents, 2200);
  const renomme = change((d) => {
    plat(d, 'Joue').name = 'Joue de bœuf braisée';
  });
  assert.equal(ecart(brouillon(), renomme).genre, 'introuvable');
  assert.equal(
    ecart(
      brouillon(),
      change((d) => {
        d.hidden = ['carte'];
      }),
    ).genre,
    'carte-retiree',
  );
});
test('une ligne collée : reprise, incertitudes nommées, aucun lien suivi', () => {
  const l = lireLigne('Jeudi midi — lentilles et saucisse fumée — 16 € le plat', JEUDI);
  assert.deepEqual(
    [l.plat, l.prixCents, l.type, l.incertain],
    ['Lentilles et saucisse fumée', 1600, 'plat', []],
  );
  const b = depuisLigne(REMISE, l, JEUDI);
  assert.equal(b.source.genre, 'ligne');
  assert.equal(
    ecart(
      b,
      change((d) => {
        d.menu = [];
      }),
    ),
    null,
  );
});
test('ligne collée ambiguë : pas de portée devinée, pas de montant choisi entre deux, jour contraire signalé', () => {
  assert.deepEqual(
    [
      lireLigne('lentilles et saucisse — 16 €', JEUDI).type,
      lireLigne('lentilles et saucisse — 16 €', JEUDI).incertain,
    ],
    ['carte', []],
  );
  const avec = lireLigne('Joue avec dessert — 20 €', JEUDI);
  assert.equal(avec.type, null);
  assert.ok(avec.incertain.some((x) => /couvre/.test(x)));
  const deux = lireLigne('Lentilles — 16 € le plat, 21 € la formule', JEUDI);
  assert.equal(deux.prixCents, null);
  assert.ok(deux.incertain.some((x) => /deux montants/i.test(x)));
  assert.ok(
    lireLigne('Vendredi soir — lentilles — 16 € le plat', JEUDI).incertain.some((x) =>
      /vendredi/i.test(x),
    ),
  );
  assert.equal(lireLigne('https://exemple.test/menu', JEUDI).plat, '');
});
test('deux restaurants : le plat, le prix et les écarts ne traversent pas', () => {
  assert.notEqual(joue(COMPTOIR).prixCents, joue().prixCents);
  const b = brouillon();
  assert.throws(() => ecart(b, COMPTOIR), /établissement/);
  assert.throws(() => reprendre(b, joue(COMPTOIR), COMPTOIR), /établissement/);
  assert.throws(() => depuisPlat(REMISE, joue(COMPTOIR), JEUDI), /établissement/);
  assert.equal(
    ecart(
      brouillon(COMPTOIR),
      change((d) => {
        plat(d, 'Joue').price = '30';
      }) && COMPTOIR,
    ),
    null,
  );
});
test('les données fictives ont les champs du contrat Connect', async () => {
  const fs = await import('node:fs');
  let dossier = new URL('../', import.meta.url),
    source = null;
  for (let i = 0; i < 6 && !source; i++, dossier = new URL('../', dossier)) {
    const f = new URL('packages/shared/src/connect-site.ts', dossier);
    if (fs.existsSync(f)) source = fs.readFileSync(f, 'utf8');
  }
  const champs = (type) =>
    [
      ...source
        .match(new RegExp(`export type ${type} = \\{([\\s\\S]*?)\\n?\\s*\\};`))[1]
        .matchAll(/(\w+)\??:/g),
    ]
      .map((m) => m[1])
      .sort();
  for (const d of [REMISE.published, REMISE.draft, COMPTOIR.published])
    assert.deepEqual(Object.keys(d).sort(), champs('ConnectDesign'));
  assert.deepEqual(Object.keys(REMISE.published.menu[0].dishes[0]).sort(), champs('SiteDish'));
  assert.deepEqual(['draft', 'history', 'published', 'revision'], champs('ConnectWorkspaceData'));
});
test('« c’est le même plat » : le gérant rattache un candidat lui-même', () => {
  const renomme = change((d) => {
    plat(d, 'Joue').name = 'Joue de porc confite';
  });
  const b = brouillon(),
    nouveau = cartePubliee(renomme).plats.find((p) => p.nom === 'Joue de porc confite');
  const r = rattacher(b, nouveau, renomme);
  assert.deepEqual([r.offre.plat, r.offre.prixCents], ['Joue de porc confite', 1700]);
  assert.equal(ecart(r, renomme), null);
  const x = rattacher(corrigerPrix(b, 1800), nouveau, renomme);
  assert.equal(x.offre.prixCents, 1800, 'l’exception de jeudi reste');
});

// --- Le prix et ce qui l'accompagne ------------------------------------------------------------------
const avecHuitres = () =>
  change((d) => {
    d.menu
      .find((c) => c.name === 'Plats')
      .dishes.push({ name: 'Huîtres', description: 'Les six', price: '17', image: '' });
  });
const platDe = (c, debut) =>
  cartePubliee(c).plats.find((p) => p.categorie === 'Plats' && p.nom.startsWith(debut));
const convives = () =>
  change((d) => {
    plat(d, 'Joue').description = 'Pour 4 convives';
  });

test('une quantité dans la description suit le prix, telle qu’écrite', () => {
  const c = avecHuitres(),
    b = depuisPlat(c, platDe(c, 'Huîtres'), JEUDI);
  assert.deepEqual([b.offre.type, b.offre.prixCents, b.offre.mention], ['carte', 1700, 'Les six']);
  assert.equal(corrigerPrix(b, 1800).offre.mention, 'Les six', 'un prix corrigé garde la quantité');
});
test('même prix, mais « Pour 4 convives » republié : l’ancienne et la nouvelle mention sont données', () => {
  const c = convives(),
    e = ecart(brouillon(), c);
  assert.deepEqual(
    [e.genre, e.avant, e.plat.description],
    ['mention', 'Cuisson longue, jus réduit', 'Pour 4 convives'],
  );
  const b = { ...corrigerPrix(brouillon(), 1800), mot: 'Venez tôt.' };
  const r = reprendre(b, ecart(b, c).plat, c);
  assert.deepEqual(
    [r.offre.mention, r.offre.prixCents, r.exception, r.mot],
    ['Pour 4 convives', 1800, true, 'Venez tôt.'],
  );
  assert.equal(ecart(r, c), null);
  const g = garder(b, c);
  assert.deepEqual([g.offre.mention, g.offre.prixCents, ecart(g, c)], [null, 1800, null]);
});
test('une description réécrite, de portée incertaine : montrée, jamais interprétée', () => {
  const e = ecart(
    brouillon(),
    change((d) => {
      plat(d, 'Joue').description = 'Autre phrase';
    }),
  );
  assert.deepEqual(
    [e.genre, e.avant, e.plat.description],
    ['mention', 'Cuisson longue, jus réduit', 'Autre phrase'],
  );
});
test('ponctuation, majuscules, espaces et ligne déplacée : aucune fausse alerte', () => {
  const c = change((d) => {
    const p = plat(d, 'Joue');
    p.name = 'Joue de porc braisée – purée de céleri';
    p.description = ' Cuisson longue ; jus réduit. ';
    d.menu.find((x) => x.name === 'Plats').dishes.reverse();
    d.menu.reverse();
  });
  assert.equal(ecart(brouillon(), c), null);
});
test('description modifiée dans le seul brouillon Connect : rien', () => {
  const c = {
    ...REMISE,
    draft: modifier(REMISE.draft, (d) => {
      plat(d, 'Joue').description = 'Pour 4 convives';
    }),
  };
  assert.equal(ecart(brouillon(), c), null);
});
test('ligne collée : ce qui n’est ni le plat ni le prix n’est pas perdu', () => {
  const l = lireLigne('Huîtres — les six — 17 €', JEUDI);
  assert.deepEqual([l.plat, l.mention, l.prixCents, l.type], ['Huîtres', 'les six', 1700, 'carte']);
  assert.equal(depuisLigne(REMISE, l, JEUDI).offre.mention, 'les six');
});
test('une simple phrase d’ingrédients retirée ne dérange pas ; une condition retirée, si', () => {
  assert.equal(
    ecart(
      brouillon(),
      change((d) => {
        plat(d, 'Joue').description = '';
      }),
    ),
    null,
  );
  const c = avecHuitres(),
    b = depuisPlat(c, platDe(c, 'Huîtres'), JEUDI);
  const sans = publier(
    c,
    modifier(c.published, (d) => {
      plat(d, 'Huîtres').description = '';
    }),
  );
  assert.equal(ecart(b, sans).genre, 'mention');
  assert.equal(reprendre(b, ecart(b, sans).plat, sans).offre.mention, null);
});
test('ligne collée : le plat n’est ni la quantité, ni l’en-tête le plus court', () => {
  const lu = (t) => {
    const l = lireLigne(t, JEUDI);
    return [l.plat, l.mention];
  };
  assert.deepEqual(lu('Huîtres — la douzaine — 17 €'), ['Huîtres', 'la douzaine']);
  assert.deepEqual(lu('La douzaine — Huîtres — 17 €'), ['Huîtres', 'La douzaine']);
  assert.deepEqual(lu('Plat du jour — lentilles et saucisse fumée — 16 €'), [
    'Lentilles et saucisse fumée',
    'Plat du jour',
  ]);
});
test('rattacher un autre plat efface la précision donnée pour l’ancien', () => {
  const renomme = change((d) => {
    plat(d, 'Joue').name = 'Joue de porc confite';
  });
  const nouveau = cartePubliee(renomme).plats.find((p) => p.nom === 'Joue de porc confite');
  const r = rattacher(preciserPortee(brouillon(), 'plat'), nouveau, renomme);
  assert.deepEqual([r.offre.type, r.offre.precise], ['carte', false]);
});
