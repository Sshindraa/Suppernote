// La semaine entière, sans navigateur. node --test docs/studio/integrated-experience/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { remember } from '../noyau/memoire.mjs';
import { compose, changes, snapshot } from '../noyau/textes.mjs';
import {
  today,
  arbitrate,
  assessPhoto,
  blockers,
  follow,
  audience,
  sendAt,
  photoFits,
} from '../noyau/decisions.mjs';
import { MOMENTS } from '../noyau/semaine.mjs';

const EXP = { mode: 'experimental', releve: 'retard' };
const GOOD = { longEdge: 2400, width: 2400, height: 1800 };
let n = 0;
const ev = (house, at, type, props = {}) => ({ id: `e${n++}`, house, at, type, ...props });
const cantine = (at, type, p) => ev('cantine', at, type, p);
const carmelo = (at, type, p) => ev('carmelo', at, type, p);
const photo = (house, at, photoId, dishId, certainty = 'deduit', quality = GOOD) => [
  ev(house, at, 'photo', {
    photoId,
    provenance: 'prise_dans_la_maison',
    version: 'originale',
    hasCorrected: false,
    quality,
    demo: true,
  }),
  ...(dishId === undefined ? [] : [ev(house, at, 'photo_dish', { photoId, dishId, certainty })]),
];
/** La validation telle que l'écran l'écrit. */
function validation(
  journal,
  house,
  at,
  key,
  support = 'email',
  photoId = null,
  intent = 'annonce',
) {
  const m = remember(house, at, journal);
  const [, date] = key.split(':');
  const when = support === 'email' ? sendAt(m, date) : null;
  const reach =
    support === 'email' && key.startsWith('service') ? audience(m, journal, date, when).ids : null;
  return ev(house, at, 'validation', {
    key,
    support,
    validation: {
      sendAt: when,
      audience: reach,
      photoId,
      intent,
      snapshot: snapshot(compose(m, { key, support })),
    },
  });
}
const state = (journal, house, at, key) => {
  const m = remember(house, at, journal);
  const v = m.validations.find((x) => x.key === key);
  return v && follow(m, journal, v);
};

test('un service sous son rythme : une seule invitation proposée, pour jeudi', () => {
  const t = today('cantine', '2027-01-05T10:00', [], EXP);
  assert.equal(t.primary.type, 'inviter');
  assert.equal(t.primary.key, 'service:2027-01-07');
  assert.equal(t.later.filter((i) => i.type === 'inviter').length, 0);
});

test('un service complet : rien à envoyer, même avec la photo du plat', () => {
  const journal = photo('cantine', '2027-01-04T12:40', 'f1', 'lentilles');
  const m = remember('cantine', '2027-01-07T11:00', journal);
  assert.equal(arbitrate(m, journal, '2027-01-07').reason, 'SERVICE_COMPLET');
  const verdict = assessPhoto(m, journal, m.photos[0]);
  assert.equal(verdict.outcome, 'rien');
  assert.ok(!verdict.override, '« préparer quand même » n’est pas offert');
});

test('une photo prise sans intention ne prépare rien', () => {
  const journal = photo('cantine', '2027-01-04T12:40', 'f1', 'lentilles');
  const m = remember('cantine', '2027-01-04T12:40', journal);
  assert.equal(m.drafts.size, 0);
  assert.equal(m.validations.length, 0);
  assert.equal(assessPhoto(m, journal, m.photos[0]).outcome, 'rien');
});

test('une déduction reste une déduction, et ne remplace jamais une confirmation', () => {
  assert.equal(
    MOMENTS.cantine.find((x) => x.at === '2027-01-06T11:45').seen.length,
    2,
    'la reconnaissance hésite',
  );
  const journal = photo('cantine', '2027-01-06T11:45', 'f1', 'soupe');
  assert.equal(remember('cantine', '2027-01-06T11:45', journal).photos[0].dishSource, 'deduit');
  journal.push(
    cantine('2027-01-06T11:46', 'photo_dish', {
      photoId: 'f1',
      dishId: 'veloute',
      certainty: 'confirme',
    }),
  );
  journal.push(
    cantine('2027-01-06T11:47', 'photo_dish', {
      photoId: 'f1',
      dishId: 'soupe',
      certainty: 'deduit',
    }),
  );
  const [p] = remember('cantine', '2027-01-06T12:00', journal).photos;
  assert.deepEqual([p.dishId, p.dishSource], ['veloute', 'confirme']);
});

test('un plat qui revient retrouve sa photo', () => {
  const journal = photo('cantine', '2027-01-04T12:40', 'f1', 'lentilles');
  const m = remember('cantine', '2027-01-09T09:00', journal);
  assert.equal(assessPhoto(m, journal, m.photos[0]).date, '2027-01-13');
});

test('changement de prix : ce qui était programmé attend, le brouillon reste tel quel', () => {
  const key = 'service:2027-01-07';
  const journal = [];
  journal.push(validation(journal, 'cantine', '2027-01-05T10:00', key));
  assert.equal(state(journal, 'cantine', '2027-01-05T10:00', key).state, 'programmee');
  const after = state(journal, 'cantine', '2027-01-05T16:00', key);
  assert.equal(after.state, 'a_revoir');
  assert.ok(after.reasons.some((r) => r.code === 'prix' && r.text.includes('17 €')));
  assert.equal(today('cantine', '2027-01-05T16:00', journal, EXP).primary.type, 'revoir');
  assert.equal(
    state(journal, 'cantine', '2027-01-06T11:00', key).state,
    'non_partie',
    'rien n’est parti avec l’ancien prix',
  );
});

test('un texte écrit par le gérant n’est jamais réécrit, il est signalé', () => {
  const key = 'service:2027-01-07';
  const before = remember('cantine', '2027-01-05T10:00', []);
  const draft = { key, support: 'email', subject: 'Jeudi, lentilles à 16 €' };
  draft.snapshot = snapshot(compose(before, draft));
  const after = remember('cantine', '2027-01-05T16:00', []);
  const content = compose(after, draft);
  assert.equal(content.subject, 'Jeudi, lentilles à 16 €');
  assert.match(changes(draft.snapshot, after, content).manual.join(' '), /16/);
});

test('droit retiré : la photo sort de tout, ce qui l’utilisait ne part pas', () => {
  const key = 'service:2027-01-07';
  const journal = [...photo('carmelo', '2027-01-05T15:00', 'f1', 'tagliolini')];
  journal.push(carmelo('2027-01-06T10:00', 'photo_right', { photoId: 'f1', support: 'email' }));
  journal.push(validation(journal, 'carmelo', '2027-01-06T10:00', key, 'email', 'f1'));
  const after = state(journal, 'carmelo', '2027-01-06T15:00', key);
  assert.equal(after.state, 'a_revoir');
  assert.ok(after.reasons.some((r) => r.code === 'photo'));
  assert.equal(state(journal, 'carmelo', '2027-01-06T18:00', key).state, 'non_partie');
  const [p] = remember('carmelo', '2027-01-06T15:00', journal).photos;
  assert.equal(photoFits(p, 'email'), false);
});

test('communication récente : pas de second e-mail, quelle que soit la porte d’entrée', () => {
  const journal = photo('cantine', '2027-01-07T15:00', 'f1', 'dinde');
  journal.push(validation(journal, 'cantine', '2027-01-05T16:00', 'service:2027-01-07'));
  const at = '2027-01-07T15:00';
  const m = remember('cantine', at, journal);
  const spontaneous = arbitrate(m, journal, '2027-01-08');
  assert.notEqual(spontaneous.choice, 'SOLLICITER');
  const verdict = assessPhoto(m, journal, m.photos[0]);
  assert.equal(verdict.outcome, 'rien');
  assert.equal(verdict.reason, spontaneous.reason, 'même règle par la photo et par l’accueil');
  const draft = {
    key: 'service:2027-01-08',
    support: 'email',
    sendAt: sendAt(m, '2027-01-08'),
    audience: ['—'],
  };
  assert.ok(blockers(m, draft, journal).some((r) => r.code === 'recente'));
  assert.ok(
    !blockers(m, { ...draft, support: 'story', audience: null }, journal).some(
      (r) => r.code === 'recente',
    ),
    'une story ne sollicite personne',
  );
});

test('public insuffisant : vendredi, les habitués ont déjà été sollicités', () => {
  const t = today('carmelo', '2027-01-07T16:00', [], EXP);
  assert.ok(
    t.silent.some((i) => i.key === 'service:2027-01-08' && i.code === 'AUCUN_HABITUE_LIBRE'),
    JSON.stringify(t.silent),
  );
  assert.equal(t.handled.length, 0, 'un silence n’est pas une prise en charge');
});

test('réservation en ligne en panne : signalée d’abord, aucun e-mail ne part', () => {
  const at = '2027-01-06T18:00';
  assert.equal(today('cantine', at, [], EXP).primary.type, 'lien');
  const m = remember('cantine', at, []);
  const item = { key: 'service:2027-01-07', support: 'email' };
  assert.ok(blockers(m, item).some((r) => r.code === 'lien'));
  assert.ok(!blockers(m, { ...item, support: 'instagram_post' }).some((r) => r.code === 'lien'));
});

test('fermeture exceptionnelle : une annonce à préparer, aucune invitation ce jour-là', () => {
  const t = today('cantine', '2027-01-08T09:00', [], EXP);
  const all = [t.primary, ...t.later].filter(Boolean);
  assert.ok(all.some((i) => i.type === 'fermeture' && i.key === 'fermeture:2027-01-12'));
  assert.ok(!all.some((i) => i.key === 'service:2027-01-12'));
});

test('campagne préparée puis abandonnée : rien ne reste, rien ne part', () => {
  const key = 'service:2027-01-11';
  const journal = [
    cantine('2027-01-08T15:00', 'draft', { key, draft: { support: 'email', mot: 'À lundi.' } }),
  ];
  assert.equal(
    today('cantine', '2027-01-08T15:00', journal, EXP).later.filter((i) => i.type === 'brouillon')
      .length,
    1,
  );
  journal.push(cantine('2027-01-08T15:05', 'draft_deleted', { key }));
  const m = remember('cantine', '2027-01-08T15:05', journal);
  assert.equal(m.drafts.size, 0);
  assert.equal(m.validations.length, 0);
});

test('correction mémorisée : reprise à l’occasion suivante, avec sa provenance', () => {
  const journal = [
    carmelo('2027-01-06T10:00', 'preference', { name: 'mot', value: 'La truffe est arrivée.' }),
  ];
  const m = remember('carmelo', '2027-01-08T10:00', journal);
  assert.equal(compose(m, { key: 'service:2027-01-08' }).mot, 'La truffe est arrivée.');
  assert.equal(m.preferences.mot.source, 'vous');
});

test('données insuffisantes : Studio le dit et ne propose rien', () => {
  const sat = remember('carmelo', '2027-01-08T10:00', []);
  assert.match(
    arbitrate(sat, [], '2027-01-09').reason,
    /MOINS_DE_QUATRE_COMPARABLES|CONSTAT_DESCRIPTIF/,
  );
  const monday = today('cantine', '2027-01-04T09:30', [], EXP);
  assert.equal(monday.primary, null);
});

test('refus : rien d’autre n’est proposé pour ce jour', () => {
  const journal = [cantine('2027-01-05T10:00', 'refusal', { key: 'service:2027-01-07' })];
  assert.equal(today('cantine', '2027-01-05T10:05', journal, EXP).primary, null);
});

test('revenir en arrière : les gestes plus tardifs ne comptent pas encore ; en annuler un change la suite', () => {
  const key = 'service:2027-01-07';
  const journal = [];
  journal.push(validation(journal, 'cantine', '2027-01-05T10:00', key));
  assert.equal(remember('cantine', '2027-01-04T09:30', journal).validations.length, 0);
  assert.equal(remember('cantine', '2027-01-05T11:00', journal).validations.length, 1);
  assert.equal(today('cantine', '2027-01-05T11:00', journal, EXP).primary, null);
  journal.pop();
  assert.equal(today('cantine', '2027-01-05T11:00', journal, EXP).primary.key, key);
});
