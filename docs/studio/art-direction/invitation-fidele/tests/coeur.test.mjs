// Sans navigateur : faits publiables, formulations, motif de retouche, texte du gérant. « node --test » suffit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faitsPublies, offreDuService, faitsFermeture } from '../src/faits.mjs';
import { choisirAccroche, etablir, objet } from '../src/redaction.mjs';
import { lireMotif, retoucher, ecartsTexte, reprendreBrouillon } from '../src/retouche.mjs';
import { MAISON, OFFRE } from '../src/exemple.mjs';

const net = (t) => t.replace(/[\u00a0\u202f]/g, ' ');
const de = (o = {}) => faitsPublies({ offre: { ...OFFRE, ...o }, maison: MAISON });
const faits = de().faits,
  ctx = { date: OFFRE.date };
const preuve = (type, extra = {}) => ({
  type,
  maison: MAISON.id,
  date: OFFRE.date,
  service: 'midi',
  source: 'saisi par le gérant',
  ...extra,
});
const mot = (texte, extra = {}) => ({ texte, maison: MAISON.id, portee: 'style', ...extra });

// Cas inédits, avec et sans preuve
for (const [phrase, type, extra] of [
  ['Servi en terrasse.', 'terrasse'],
  [
    'Les dernières places pour mardi.',
    'dernieres_places',
    { releve: '2027-01-11', restantes: 4, seuil: 6 },
  ],
  ['Comme chaque mardi, on vous attend.', 'chaque_semaine'],
]) {
  test(`« ${phrase} » sans preuve : pas d’accroche`, () => {
    const r = choisirAccroche(phrase, faits, ctx);
    assert.equal(r.gardee, false);
    assert.equal(r.texte, '');
  });
  test(`« ${phrase} » avec preuve datée : gardée telle quelle`, () => {
    const r = choisirAccroche(phrase, faits, {
      ...ctx,
      aujourdhui: '2027-01-11',
      preuves: [preuve(type, extra)],
    });
    assert.equal(r.gardee, true);
    assert.equal(r.texte, phrase);
  });
}
test('une preuve d’un autre jour, d’un autre service ou sans source ne vaut rien', () => {
  for (const p of [
    preuve('terrasse', { date: '2027-01-13' }),
    preuve('terrasse', { service: 'soir' }),
    preuve('terrasse', { source: '' }),
  ])
    assert.equal(etablir('Servi en terrasse.', faits, { ...ctx, preuves: [p] }), null);
});
test('« dernières places » relevé la veille de la veille : périmé', () => {
  assert.equal(
    etablir('Les dernières places pour mardi.', faits, {
      ...ctx,
      aujourdhui: '2027-01-11',
      preuves: [preuve('dernieres_places', { releve: '2027-01-10' })],
    }),
    null,
  );
});
test('phrase chaleureuse connue : gardée ; tournure nouvelle : simplifiée tant que la maison ne l’approuve pas', () => {
  assert.equal(choisirAccroche('Au plaisir de vous accueillir.', faits, ctx).gardee, true);
  const nouvelle = 'Quel bonheur de vous retrouver autour de la table.';
  assert.equal(choisirAccroche(nouvelle, faits, ctx).gardee, false);
  assert.equal(
    choisirAccroche(nouvelle, faits, { ...ctx, approuves: [mot(nouvelle)] }).gardee,
    true,
  );
});
test('mots approuvés pour un service ou un jour : pas ailleurs', () => {
  const approuves = [mot('Alors, on vous voit à midi ?', { service: 'midi' })];
  assert.ok(etablir('Alors, on vous voit à midi ?', faits, { ...ctx, approuves }));
  assert.equal(
    etablir('Alors, on vous voit à midi ?', { ...faits, service: 'soir' }, { ...ctx, approuves }),
    null,
  );
});
test('un mot-clé dans un fait ne censure rien : le nom du plat passe tel quel', () => {
  const f = de({ plat: 'Tarte terrasse, dernières prunes' }).faits;
  assert.match(objet(f), /tarte terrasse, dernières prunes/);
});

// Offre
test('les quatre types d’offre ne sont pas interchangeables', () => {
  const sujet = (o, ordre) => net(objet(de(o).faits, ordre));
  assert.match(sujet({}), /, plat du jour à 17 €$/);
  assert.match(
    sujet({ type: 'formule', libelle: 'Formule déjeuner', composition: 'plat et dessert' }),
    /, formule à 17 €$/,
  );
  assert.match(
    net(
      de({ type: 'formule', libelle: 'Formule déjeuner', composition: 'plat et dessert' }).faits
        .unite,
    ),
    /Formule déjeuner : plat et dessert/,
  );
  assert.match(sujet({ type: 'personne' }), /, 17 € par personne$/);
  assert.match(sujet({ type: 'groupe', groupeMin: 8 }), /17 € par personne dès 8 personnes$/);
  assert.match(sujet({ type: 'formule' }, 'PRICE_FIRST'), /^17 € la formule · /);
  assert.match(sujet({}, 'PRICE_FIRST'), /^17 € le plat du jour · /);
});
for (const [cas, o] of [
  ['portée inconnue', { type: null }],
  ['groupe sans effectif', { type: 'groupe' }],
  ['prix non confirmé', { prixConfirme: false }],
  ['prix manquant', { prixCents: null }],
]) {
  test(`${cas} : aucun montant, aucun statut interne chez le client, une note pour le gérant`, () => {
    const r = de(o);
    assert.equal(r.faits.prix, null);
    assert.equal(r.notes.length, 1);
    for (const ordre of ['DEFAULT', 'PRICE_FIRST'])
      assert.doesNotMatch(objet(r.faits, ordre), /€|confirm|formule|préciser/i);
  });
}
test('changement de date sans offre : à compléter, rien d’hérité', () => {
  assert.deepEqual(Object.keys(offreDuService([OFFRE], '2027-01-13', 'midi')), ['etat', 'raison']);
  assert.equal(
    offreDuService([OFFRE, { ...OFFRE, plat: 'Autre' }], OFFRE.date, 'midi').etat,
    'bloque',
  );
});
test('fermeture : une seule heure, pendant le service', () => {
  const f = (liste) =>
    faitsFermeture({ fermetures: liste, date: '2027-01-16', service: 'soir', maison: MAISON });
  const une = { date: '2027-01-16', service: 'soir', heure: '21 h' };
  assert.equal(f([une]).etat, 'ok');
  assert.equal(f([une, { ...une, heure: '20 h' }]).etat, 'bloque');
  assert.equal(f([{ ...une, heure: '23 h' }]).etat, 'bloque');
});

// Retouche (scénarisée : le motif est lu par mots repères, pas compris)
const depart = { gabarit: 'premier-jet', voix: null, allege: false };
test('même offre et même photo : « trop chargé » et « on ne parle jamais comme ça » diffèrent', () => {
  const a = retoucher(depart, 'trop chargé', true),
    b = retoucher(depart, 'on ne parle jamais comme ça', true);
  assert.deepEqual([a.allege, a.voix], [true, null]);
  assert.deepEqual([b.gabarit, b.allege, b.voix], ['premier-jet', false, 'directe']);
  assert.match(b.message, /photo/i);
});
test('motif ambigu ou vide : une autre piste, sans prétendre avoir compris', () => {
  for (const motif of ['bof', '', 'le texte est trop chargé']) {
    assert.equal(lireMotif(motif), 'ambigu', motif);
    const r = retoucher(depart, motif, false);
    assert.equal(r.gabarit, 'second-jet');
    assert.match(r.message, /autre piste/i);
    assert.doesNotMatch(r.message, /compris que/i);
  }
  assert.equal(retoucher(depart, '', true).gabarit, 'balance');
});

// Texte saisi par le gérant
test('texte du gérant qui contredit l’offre : écart montré, texte intact, correction au choix', () => {
  const texte = 'Notre formule à 18 € vous attend jeudi.';
  const e = ecartsTexte(texte, faits);
  assert.equal(e.length, 3);
  assert.equal(
    net(e.find((x) => x.remplacement).remplacement),
    'Notre formule à 17 € vous attend jeudi.',
  );
  assert.equal(texte, 'Notre formule à 18 € vous attend jeudi.');
  assert.deepEqual(ecartsTexte('On vous attend mardi, 17 € le plat.', faits), []);
});
test('ancien brouillon manuel rouvert après changement de prix : conservé et signalé', () => {
  const brouillon = {
    mot: 'Venez goûter la joue à 16 €.',
    facts: { date: OFFRE.date, dish: OFFRE.plat, priceCents: 1600 },
    former: { prices: [], dishes: [] },
  };
  const r = reprendreBrouillon(brouillon, OFFRE);
  assert.equal(r.mot, brouillon.mot);
  assert.equal(r.ecarts.length, 1);
  assert.match(net(r.ecarts[0].message), /16 €.*17 €/);
  const sansOrigine = reprendreBrouillon({ mot: 'Formule à 16 € ce midi.' }, OFFRE);
  assert.equal(sansOrigine.mot, 'Formule à 16 € ce midi.');
  assert.ok(sansOrigine.ecarts.length >= 1);
});
test('« dernières places » sans date de relevé ni date du jour : aucune fraîcheur', () => {
  assert.equal(
    etablir('Les dernières places pour mardi.', faits, {
      date: OFFRE.date,
      preuves: [preuve('dernieres_places', { restantes: 4, seuil: 6 })],
    }),
    null,
  );
});

// Contrat de réutilisation
const jour = { date: OFFRE.date, aujourdhui: '2027-01-11' };
const passe = (texte, contexte, f = faits) => etablir(texte, f, { ...jour, ...contexte }) !== null;
test('ancien texte libre sans portée explicite : jamais réutilisé, même chaleureux', () => {
  assert.equal(
    passe('Venez comme vous êtes.', { approuves: [{ texte: 'Venez comme vous êtes.' }] }),
    false,
  );
  assert.equal(
    passe('Venez comme vous êtes.', {
      approuves: [{ texte: 'Venez comme vous êtes.', maison: MAISON.id }],
    }),
    false,
  );
});
test('formule de style correctement limitée : gardée chez elle, pas ailleurs', () => {
  const c = {
    approuves: [
      mot('Alors, on vous voit à midi ?', { service: 'midi', jours: ['mardi', 'jeudi'] }),
    ],
  };
  assert.equal(passe('Alors, on vous voit à midi ?', c), true);
  assert.equal(
    passe('Alors, on vous voit à midi ?', c, { ...faits, maisonId: 'autre-maison' }),
    false,
  );
  assert.equal(passe('Alors, on vous voit à midi ?', c, { ...faits, maisonId: undefined }), false);
  assert.equal(passe('Alors, on vous voit à midi ?', c, { ...faits, service: 'soir' }), false);
  assert.equal(passe('Alors, on vous voit à midi ?', c, { ...faits, jour: 'mercredi' }), false);
});
test('jour incompatible : ni par l’approbation, ni par la preuve, même sans « jours » déclaré', () => {
  assert.equal(passe('À vendredi !', { approuves: [mot('À vendredi !')] }), false);
  assert.equal(
    passe('Comme chaque jeudi.', {
      preuves: [preuve('chaque_semaine')],
      approuves: [mot('Comme chaque jeudi.')],
    }),
    false,
  );
});
test('une approbation ne remplace jamais une preuve', () => {
  for (const texte of [
    'Servi en terrasse.',
    'La terrasse vous attend.',
    'Dernières tables ce midi !',
    'Comme tous les mardis.',
  ]) {
    assert.equal(passe(texte, { approuves: [mot(texte)] }), false, texte);
  }
});
test('expression de la maison liée à une preuve : gardée avec la preuve, retirée sans', () => {
  const approuves = [mot('Le soleil est pour vous.', { portee: 'preuve', exige: 'terrasse' })];
  assert.equal(passe('Le soleil est pour vous.', { approuves }), false);
  assert.equal(
    passe('Le soleil est pour vous.', { approuves, preuves: [preuve('terrasse')] }),
    true,
  );
  assert.equal(
    passe('Le soleil est pour vous.', {
      approuves,
      preuves: [preuve('terrasse', { maison: 'autre-maison' })],
    }),
    false,
  );
});
test('preuve expirée ou occasion passée : retirée', () => {
  assert.equal(
    passe('Servi en terrasse.', { preuves: [preuve('terrasse', { jusquau: '2027-01-10' })] }),
    false,
  );
  assert.equal(
    passe('Servi en terrasse.', {
      aujourdhui: undefined,
      preuves: [preuve('terrasse', { jusquau: '2027-01-12' })],
    }),
    false,
  );
  assert.equal(
    passe('Servi en terrasse.', { aujourdhui: '2027-01-13', preuves: [preuve('terrasse')] }),
    false,
  );
});
test('« dernières places » : il faut un nombre relevé ce jour, pas seulement une date', () => {
  const p = (extra) => ({
    preuves: [preuve('dernieres_places', { releve: jour.aujourdhui, ...extra })],
  });
  assert.equal(passe('Les dernières places pour mardi.', p({})), false);
  assert.equal(passe('Les dernières places pour mardi.', p({ restantes: 20, seuil: 6 })), false);
  assert.equal(passe('Les dernières places pour mardi.', p({ restantes: 0, seuil: 6 })), false);
  assert.equal(passe('Les dernières places pour mardi.', p({ restantes: 4, seuil: 6 })), true);
});
test('texte approuvé pour une occasion : pas réutilisé à une autre date', () => {
  const approuves = [mot('On a hâte.', { portee: 'occasion', date: OFFRE.date, service: 'midi' })];
  assert.equal(passe('On a hâte.', { approuves }), true);
  assert.equal(
    passe('On a hâte.', { approuves, date: '2027-01-19', aujourdhui: '2027-01-18' }),
    false,
  );
});
test('contrainte que le programme ne sait pas évaluer : pas de réutilisation', () => {
  assert.equal(passe('On a hâte.', { approuves: [mot('On a hâte.', { saison: 'été' })] }), false);
});
test('type d’offre changé : l’ancien libellé ne survit pas, ni dans le corps ni dans l’objet', () => {
  for (const [o, interdit] of [
    [{ type: 'formule' }, /plat du jour/i],
    [{ type: 'personne' }, /plat du jour/i],
    [{ type: 'plat', libelle: 'Formule déjeuner' }, /formule/i],
  ]) {
    const f = de(o).faits;
    assert.doesNotMatch(
      net(`${f.unite} ${objet(f)} ${objet(f, 'PRICE_FIRST')}`),
      interdit,
      JSON.stringify(o),
    );
  }
});
