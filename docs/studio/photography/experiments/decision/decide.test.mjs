// node --test decide.test.mjs   — cas fictifs couvrant les situations A à F.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, resolveDraft, framing, keptSize } from './decide.mjs';

const ok = { email: 'allowed', instagram_post: 'allowed', story: 'allowed' };
const good = { sharpness: 300, longSide: 3000, meanLuma: 120, clippedHigh: 0.01 };
const dish = { kind: 'plat', dishId: 'blanquette', dishVersion: 2 };
const A = 'maison-a';
const own = { houseId: A, provenance: 'prise_dans_la_maison' };
const photo = (over = {}) => ({
  ...own,
  id: 'p1',
  subject: 'plat',
  dishId: 'blanquette',
  dishVersion: 2,
  origin: 'original',
  aspect: '3:2',
  subjectFitsAspects: ['4:5'],
  rights: ok,
  quality: good,
  ...over,
});
const base = (over = {}) => ({
  houseId: A,
  intent: 'faim',
  subject: dish,
  support: 'email',
  aspect: '3:2',
  assets: [],
  house: {},
  ...over,
});

test('A — belle photo autorisée : conservée telle quelle', () => {
  const r = decide(base({ assets: [photo()] }));
  assert.equal(r.decision, 'conserver');
});
test('A — autre format : recadrage seulement si le sujet tient', () => {
  assert.equal(decide(base({ aspect: '4:5', assets: [photo()] })).decision, 'recadrer');
  const r = decide(base({ aspect: '9:16', assets: [photo()] }));
  assert.equal(r.layout, 'photo_entiere_dans_la_composition');
});
test('B — photo de téléphone sombre : correction réversible', () => {
  const r = decide(base({ assets: [photo({ quality: { ...good, meanLuma: 50 } })] }));
  assert.equal(r.decision, 'corriger');
  assert.ok(r.actions.includes('Utiliser la version originale'));
});
test('C — vrai plat flou : pas de reconstruction, on redemande', () => {
  const r = decide(
    base({
      assets: [photo({ quality: { ...good, sharpness: 20 } })],
      photoRequest: { subjectAvailableBeforeSend: true },
    }),
  );
  assert.equal(r.decision, 'demander_photo');
  assert.notEqual(
    decide(base({ assets: [photo({ quality: { ...good, sharpness: 20 } })] })).decision,
    'reconstruire',
  );
});
test('D — salle disponible, pas le plat : la salle pour « venir », sans la légender comme le plat', () => {
  const salle = {
    ...own,
    id: 's1',
    subject: 'salle',
    origin: 'original',
    aspect: '3:2',
    rights: ok,
    quality: good,
  };
  const r = decide(base({ intent: 'venir', assets: [salle] }));
  assert.equal(r.assetId, 's1');
  assert.equal(r.neverCaptionAsDish, true);
});
test('E — rien : typographie, jamais une image inventée', () => {
  assert.equal(decide(base()).decision, 'typographie');
});
test('F — pas de sollicitation en plein service ni deux fois en quinze jours', () => {
  for (const p of [
    { inServiceRush: true },
    { daysSinceLastAsk: 3 },
    { declinedThisSubject: true },
  ]) {
    const r = decide(base({ photoRequest: { subjectAvailableBeforeSend: true, ...p } }));
    assert.equal(r.decision, 'typographie');
  }
});
test('droit par support : une photo autorisée par e-mail ne sert pas en story', () => {
  const r = decide(base({ support: 'story', assets: [photo({ rights: { email: 'allowed' } })] }));
  assert.equal(r.decision, 'typographie');
});
test('nouvelle version du plat : l’ancienne photo n’est plus proposée', () => {
  const r = decide(base({ assets: [photo({ dishVersion: 1 })] }));
  assert.equal(r.decision, 'typographie');
});
test('image générée ou refusée : jamais retenue comme photo du plat', () => {
  assert.equal(decide(base({ assets: [photo({ origin: 'generated' })] })).decision, 'typographie');
  assert.equal(decide(base({ assets: [photo({ rejected: true })] })).decision, 'typographie');
});
test('récemment utilisée : une autre passe devant', () => {
  const r = decide(base({ assets: [photo({ lastUsedDaysAgo: 3 }), photo({ id: 'p2' })] }));
  assert.equal(r.assetId, 'p2');
});
test('information de service : aucun plat', () => {
  assert.equal(decide(base({ intent: 'information', assets: [photo()] })).decision, 'typographie');
});
test('déterministe : même entrée, même sortie', () => {
  const q = base({ assets: [photo()] });
  assert.deepEqual(decide(q), decide(q));
});

// --- Lot E.8 : cas reproduits avant correction ---
const B = 'maison-b';
const salleDe = (houseId) => ({
  houseId,
  provenance: 'prise_dans_la_maison',
  id: 'x',
  subject: 'salle',
  origin: 'original',
  aspect: '3:2',
  rights: ok,
  quality: good,
});

test('E8.1 maison — la photo de B (même plat, même version, droits ok) n’est jamais choisie pour A', () => {
  const r = decide(base({ assets: [photo({ houseId: B })] }));
  assert.equal(r.decision, 'typographie');
  assert.equal(r.assetId, undefined);
});
test('E8.1 maison — toutes les branches : façade, salle, équipe, geste, illustration', () => {
  for (const [intent, subject] of [
    ['information', 'facade'],
    ['venir', 'salle'],
    ['confiance', 'equipe'],
    ['savoir_faire', 'geste'],
  ]) {
    const r = decide(base({ intent, assets: [{ ...salleDe(B), subject }] }));
    assert.equal(r.assetId, undefined, intent);
  }
  const dessin = { ...salleDe(B), subject: 'illustration', origin: 'illustration' };
  assert.equal(
    decide(
      base({
        assets: [dessin],
        house: { allowsIllustration: true, ownIllustrationAvailable: true },
      }),
    ).decision,
    'typographie',
  );
});
test('E8.1 maison — identifiant absent ou provenance inconnue : pas une validation', () => {
  assert.equal(decide(base({ assets: [photo({ houseId: undefined })] })).decision, 'typographie');
  assert.equal(
    decide(base({ houseId: undefined, assets: [photo({ houseId: undefined })] })).decision,
    'typographie',
  );
  assert.equal(
    decide(base({ assets: [photo({ provenance: undefined })] })).decision,
    'typographie',
  );
  assert.equal(
    decide(base({ assets: [photo({ provenance: 'trouvee_en_ligne' })] })).decision,
    'typographie',
  );
  assert.equal(decide(base({ assets: [photo({ origin: undefined })] })).decision, 'typographie');
});
test('E8.2 plat — deux identifiants ou deux versions manquants ne correspondent jamais', () => {
  for (const over of [
    { dishId: undefined, dishVersion: undefined },
    { dishVersion: undefined },
    { dishId: undefined },
    { dishId: '' },
  ]) {
    const r = decide(base({ subject: { kind: 'plat', ...over }, assets: [photo(over)] }));
    assert.equal(r.assetId, undefined, JSON.stringify(over));
  }
});

const sombre = (over = {}, q = {}) =>
  photo({
    aspect: '3:2',
    quality: { ...good, width: 6000, height: 4000, longSide: 6000, meanLuma: 50, ...q },
    ...over,
  });
const story = (asset) => decide(base({ support: 'story', aspect: '9:16', assets: [asset] }));
test('E8.3 story — photo sombre horizontale, le plat tient : corriger PUIS recadrer', () => {
  const r = story(sombre({ subjectFitsAspects: ['9:16'] }));
  assert.equal(r.decision, 'corriger');
  assert.equal(r.framing, 'recadrage');
});
test('E8.3 story — le plat ne tient pas : corriger et garder le cadre entier', () => {
  const r = story(sombre({ subjectFitsAspects: ['4:5'] }));
  assert.equal(r.decision, 'corriger');
  assert.equal(r.layout, 'photo_entiere_dans_la_composition');
});
test('E8.3 story — le plat tient mais le recadrage serait trop petit : cadre entier', () => {
  const r = story(
    sombre({ subjectFitsAspects: ['9:16'] }, { width: 1920, height: 1280, longSide: 1920 }),
  );
  assert.equal(r.framing, 'entier');
  assert.equal(r.layout, 'photo_entiere_dans_la_composition');
});
test('E8.3 — trop petite même en cadre entier : typographie', () => {
  const r = story(photo({ quality: { ...good, width: 640, height: 427, longSide: 640 } }));
  assert.equal(r.assetId, undefined);
});

const draft = () => ({
  houseId: A,
  subject: dish,
  support: 'email',
  assetId: 'p1',
  variants: [
    { support: 'email', assetId: 'p1' },
    { support: 'story', assetId: 'p1' },
  ],
  thumbnails: [{ support: 'email', assetId: 'p1' }],
});
const shown = (view) =>
  [
    view.assetId,
    ...view.variants.map((v) => v.assetId),
    ...view.thumbnails.map((t) => t.assetId),
  ].filter(Boolean);
test('E8.4 brouillon — les droits sont relus par support, variantes et miniatures comprises', () => {
  const saved = draft();
  const view = resolveDraft(saved, {
    houseId: A,
    assets: [photo({ rights: { email: 'allowed' } })],
    today: '2026-12-22',
  });
  assert.equal(view.variants[0].assetId, 'p1');
  assert.equal(view.variants[1].assetId, null);
  assert.equal(view.variants[1].render, 'typographie');
  assert.deepEqual(saved, draft(), 'le brouillon enregistré reste intact');
});
test('E8.4 brouillon — refusée, expirée ou retirée : disparaît partout', () => {
  for (const over of [
    { rejected: true },
    { expired: true },
    { expiresAt: '2026-12-01' },
    { withdrawn: true },
    { rights: {} },
  ]) {
    const view = resolveDraft(draft(), { houseId: A, assets: [photo(over)], today: '2026-12-22' });
    assert.deepEqual(shown(view), [], JSON.stringify(over));
    assert.ok(view.signals.length > 0);
    assert.equal(view.render, 'typographie');
  }
  assert.deepEqual(
    shown(resolveDraft(draft(), { houseId: A, assets: [], today: '2026-12-22' })),
    [],
    'supprimée',
  );
});
test('E8.4 brouillon — ouvert par une autre maison : rien ne s’affiche', () => {
  assert.deepEqual(
    shown(resolveDraft(draft(), { houseId: B, assets: [photo()], today: '2026-12-22' })),
    [],
  );
});
test('E8.4 doute — la typographie reste toujours proposée', () => {
  for (const q of [base(), base({ assets: [photo()] }), base({ intent: 'information' })])
    assert.equal(decide(q).fallback, 'typographie');
});
test('E8.4 brouillon — le plat a changé depuis l’enregistrement', () => {
  const view = resolveDraft(draft(), {
    houseId: A,
    assets: [photo()],
    subject: { ...dish, dishVersion: 3 },
    today: '2026-12-22',
  });
  assert.deepEqual(shown(view), []);
  assert.equal(view.signals[0].code, 'plat_change');
});

test('E.8 bis : la copie gardée ne change l’admissibilité d’aucun support', () => {
  const supports = [
    ['email', '3:2'],
    ['instagram_post', '4:5'],
    ['story', '9:16'],
  ];
  const sources = [
    [2160, 3840],
    [3024, 4032],
    [4032, 3024],
    [4032, 2268],
    [3000, 3000],
    [1080, 1920],
    [960, 1280],
    [640, 480],
    [8000, 2000],
  ];
  for (const [w, h] of sources) {
    const [kw, kh] = keptSize(
      w,
      h,
      supports.map(([s]) => s),
    );
    assert.ok(kw <= w && kh <= h, `jamais agrandie ${w}×${h}`);
    assert.ok(Math.max(kw, kh) <= 3600);
    for (const [support, aspect] of supports) {
      const read = (width, height) => framing({ quality: { width, height } }, { support, aspect });
      assert.equal(read(kw, kh), read(w, h), `${w}×${h} en ${support}`);
    }
  }
});

test('E.8 bis : une verticale 2160×3840 reste admissible en story', () => {
  const [width, height] = keptSize(2160, 3840, ['email', 'instagram_post', 'story']);
  assert.deepEqual([width, height], [1200, 2133]); // l’e-mail demande 1200 px de large
  assert.equal(
    framing({ quality: { width, height } }, { support: 'story', aspect: '9:16' }),
    'identique',
  );
});
