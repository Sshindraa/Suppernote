// F.1 : le but d'un envoi, sa réévaluation à l'heure prévue, ce qui reste utile ensuite, et les deux modes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { remember } from '../noyau/memoire.mjs';
import { compose, snapshot } from '../noyau/textes.mjs';
import { today, assessPhoto, audience, sendAt, follow, rhythmAt } from '../noyau/decisions.mjs';

const exp = (releve = 'retard') => ({ mode: 'experimental', releve });
const PILOTE = { mode: 'pilote', releve: 'retard' };
const JEUDI = 'service:2027-01-07';
let n = 0;
const ev = (house, at, type, props = {}) => ({ id: `p${n++}`, house, at, type, ...props });

/** Programmer comme l'écran le fait. */
function program(
  journal,
  intent,
  { house = 'cantine', at = '2027-01-05T10:00', key = JEUDI, photoId = null } = {},
) {
  const m = remember(house, at, journal);
  const [kind, date] = key.split(':');
  const when = sendAt(m, date);
  const reach =
    kind === 'service'
      ? audience(m, journal, date, when).ids
      : Array.from({ length: m.house.contacts }, (_, i) => `c${i}`);
  journal.push(
    ev(house, at, 'validation', {
      key,
      support: 'email',
      validation: {
        sendAt: when,
        audience: reach,
        photoId,
        intent,
        snapshot: snapshot(compose(m, { key, support: 'email' })),
      },
    }),
  );
  return journal;
}
const followed = (journal, at, reglages = exp(), house = 'cantine') => {
  const m = remember(house, at, journal, reglages);
  return follow(m, journal, m.validations[0]);
};
const texts = (t) =>
  [t.primary, ...t.later, ...t.handled]
    .filter(Boolean)
    .map((i) => i.title ?? i.text)
    .join(' | ');

test('deux services identiques : seul le but change la suite', () => {
  // Programmés mardi après le changement de prix, pour que seul le remplissage puisse les départager.
  const rythme = program([], 'rythme', { at: '2027-01-05T16:00' });
  const annonce = program([], 'annonce', { at: '2027-01-05T16:00' });
  const at = '2027-01-06T11:00';
  assert.equal(followed(rythme, at, exp('rythme')).state, 'non_partie');
  assert.equal(followed(rythme, at, exp('rythme')).reasons[0].code, 'rythme');
  assert.equal(
    followed(annonce, at, exp('rythme')).state,
    'envoyee',
    'un retour à la normale n’annule pas une annonce demandée',
  );
});

for (const house of ['cantine', 'carmelo']) {
  test(`${house} : un retard qui persiste malgré la hausse laisse partir`, () => {
    const journal =
      house === 'cantine'
        ? program([], 'rythme', { at: '2027-01-05T16:00' })
        : program([], 'rythme', { house, at: '2027-01-06T10:00' });
    const at = house === 'cantine' ? '2027-01-06T11:00' : '2027-01-06T18:00';
    const m = remember(house, at, journal, exp());
    const sent = m.validations[0].sendAt;
    const then = remember(house, sent, journal, exp());
    assert.ok(
      then.facts.releves.at(-1).confirmed > then.facts.carnet['2027-01-07'].confirmed,
      'le carnet a monté',
    );
    assert.equal(followed(journal, at, exp(), house).state, 'envoyee');
    assert.equal(followed(journal, at, exp('rythme'), house).reasons[0].code, 'rythme');
  });
}

test('relevé manquant : suspendu, on dit ce qui manque, sans conclure au rattrapage', () => {
  const v = followed(
    program([], 'rythme', { at: '2027-01-05T16:00' }),
    '2027-01-06T11:00',
    exp('absent'),
  );
  assert.equal(v.state, 'non_partie');
  assert.equal(v.reasons[0].code, 'comparaison');
  assert.match(v.reasons[0].text, /Il manque le relevé de mercredi à 10 h/);
  assert.doesNotMatch(v.reasons[0].text, /a retrouvé/);
});

test('le seuil du relevé de mardi ne sert pas à mercredi', () => {
  // 15 couverts : au-dessus du minimum J−2 (14), sous le minimum de la veille à 10 h (18).
  const journal = [
    ev('cantine', '2027-01-06T10:00', 'releve_envoi', {
      date: '2027-01-07',
      retard: 15,
      rythme: 15,
    }),
  ];
  const check = rhythmAt(
    remember('cantine', '2027-01-06T10:00', journal, exp()),
    '2027-01-07',
    '2027-01-06T10:00',
  );
  assert.deepEqual([check.state, check.low], ['retard', 18]);
});

test('un relevé vaut cinq minutes, comme dans le carnet du produit', () => {
  const at = '2027-01-13T10:00';
  const read = (taken) =>
    rhythmAt(
      remember(
        'cantine',
        at,
        [ev('cantine', taken, 'releve_envoi', { date: '2027-01-14', retard: 9, rythme: 9 })],
        exp(),
      ),
      '2027-01-14',
      at,
    ).state;
  assert.equal(read('2027-01-13T09:55'), 'retard');
  assert.equal(read('2027-01-13T09:54'), 'inconnu');
});

test('jeudi complet : la retenue devient une ligne, la raison de mercredi reste', () => {
  const journal = program([], 'rythme');
  const wednesday = today('cantine', '2027-01-06T11:00', journal, exp());
  assert.equal(wednesday.primary.type, 'revoir');
  assert.match(wednesday.primary.why, /^Envoi suspendu mercredi après le changement de prix\./);

  const thursday = today('cantine', '2027-01-07T11:00', journal, exp());
  assert.ok(
    ![thursday.primary, ...thursday.later].some((i) => i?.type === 'revoir'),
    texts(thursday),
  );
  assert.deepEqual(
    thursday.handled.map((i) => i.text),
    ['Jeudi midi est complet. L’invitation n’est pas partie.'],
  );
  assert.equal(
    thursday.followed[0].history,
    'Envoi suspendu mercredi après le changement de prix.',
  );
});

test('service passé : une ligne le lendemain, puis plus rien', () => {
  const journal = program([], 'rythme');
  const friday = today('cantine', '2027-01-08T09:00', journal, exp());
  assert.ok(
    friday.handled.some(
      (i) => i.text === 'Le service de jeudi midi est passé. L’invitation n’est pas partie.',
    ),
    texts(friday),
  );
  assert.doesNotMatch(texts(today('cantine', '2027-01-09T09:00', journal, exp())), /jeudi/i);
});

test('retour arrière : chaque heure retrouve son état, et y revenir donne la même chose', () => {
  const journal = program([], 'rythme');
  assert.equal(followed(journal, '2027-01-05T11:00').state, 'programmee');
  const before = followed(journal, '2027-01-05T16:00');
  assert.equal(before.state, 'a_revoir');
  assert.match(
    today('cantine', '2027-01-05T16:00', journal, exp()).primary.why,
    /suspendu tant que vous n’avez pas relu/,
  );
  assert.equal(followed(journal, '2027-01-06T11:00').state, 'non_partie');
  assert.deepEqual(followed(journal, '2027-01-05T16:00'), before);
});

test('un envoi retenu ne repart pas seul quand le lien revient', () => {
  // Programmé après le changement de prix ; le lien tombe mercredi soir, revient jeudi à 8 h, avant l'envoi de 10 h.
  const journal = program([], 'annonce', { at: '2027-01-06T11:45' });
  assert.equal(followed(journal, '2027-01-06T12:00').state, 'programmee');
  assert.equal(followed(journal, '2027-01-07T09:00').state, 'a_revoir');
  const after = followed(journal, '2027-01-07T10:15');
  assert.deepEqual([after.state, after.reasons[0].code], ['non_partie', 'lien']);
  assert.match(
    today('cantine', '2027-01-07T09:00', journal, exp()).primary.why,
    /Ce n’est plus le cas/,
  );
});

test('droit retiré : retenu quel que soit le but, et la ligne suffit une fois le service passé', () => {
  for (const intent of ['rythme', 'annonce']) {
    const journal = [
      ev('carmelo', '2027-01-05T15:00', 'photo', {
        photoId: 'f1',
        provenance: 'prise_dans_la_maison',
        version: 'originale',
        hasCorrected: false,
        quality: { longEdge: 2400, width: 2400, height: 1800 },
      }),
      ev('carmelo', '2027-01-05T15:00', 'photo_dish', {
        photoId: 'f1',
        dishId: 'tagliolini',
        certainty: 'confirme',
      }),
      ev('carmelo', '2027-01-06T10:00', 'photo_right', { photoId: 'f1', support: 'email' }),
    ];
    program(journal, intent, { house: 'carmelo', at: '2027-01-06T10:00', photoId: 'f1' });
    const v = followed(journal, '2027-01-06T18:00', exp(), 'carmelo');
    assert.deepEqual([v.state, v.reasons[0].code], ['non_partie', 'photo'], intent);
    assert.equal(v.history, 'Envoi suspendu mercredi après le retrait du droit sur la photo.');
    const later = today('carmelo', '2027-01-08T10:00', journal, exp());
    assert.ok(
      later.handled.some((i) => i.type === 'retenu'),
      texts(later),
    );
    assert.notEqual(later.primary?.type, 'revoir');
  }
});

test('mode pilote : aucune suggestion spontanée, ni à l’accueil, ni dans « Peut attendre », ni par une photo', () => {
  for (const [house, at] of [
    ['cantine', '2027-01-05T10:00'],
    ['cantine', '2027-01-06T11:45'],
    ['carmelo', '2027-01-06T10:00'],
  ]) {
    const t = today(house, at, [], PILOTE);
    assert.ok(![t.primary, ...t.later].some((i) => i?.type === 'inviter'), texts(t));
    assert.ok(t.observed.length > 0, 'l’expérimentateur la voit au banc');
    assert.ok(today(house, at, [], exp()).primary, 'le mode expérimental la montre');
  }
  const journal = [
    ev('cantine', '2027-01-05T10:00', 'photo', {
      photoId: 'f1',
      provenance: 'prise_dans_la_maison',
      version: 'originale',
      hasCorrected: false,
      quality: { longEdge: 2400, width: 2400, height: 1800 },
    }),
    ev('cantine', '2027-01-05T10:00', 'photo_dish', {
      photoId: 'f1',
      dishId: 'lentilles',
      certainty: 'deduit',
    }),
  ];
  const hidden = remember('cantine', '2027-01-05T10:00', journal, PILOTE);
  const verdict = assessPhoto(hidden, journal, hidden.photos[0]);
  assert.deepEqual([verdict.outcome, verdict.reason, verdict.override], ['rien', 'neutre', true]);
  const shown = remember('cantine', '2027-01-05T10:00', journal, exp());
  assert.equal(assessPhoto(shown, journal, shown.photos[0]).outcome, 'inviter');
});

test('mode pilote : les demandes, les faits modifiés et les alertes restent là', () => {
  assert.equal(
    today('cantine', '2027-01-06T11:00', program([], 'annonce'), PILOTE).primary.type,
    'revoir',
  );
  assert.equal(today('cantine', '2027-01-06T18:00', [], PILOTE).primary.type, 'lien');
  const friday = today('cantine', '2027-01-08T09:00', [], PILOTE);
  assert.equal(friday.primary.type, 'fermeture');
});

test('une annonce de fermeture ne prive personne d’une invitation', () => {
  const journal = program([], 'service', { at: '2027-01-08T09:00', key: 'fermeture:2027-01-12' });
  const m = remember('cantine', '2027-01-08T15:00', journal);
  assert.equal(audience(m, journal, '2027-01-13', '2027-01-12T10:00').ids.length, m.house.contacts);
});

test('une liste validée ne part pas amputée', () => {
  const journal = program([], 'annonce', { at: '2027-01-05T16:00' });
  // Entre la validation et l'envoi, quelques destinataires reçoivent autre chose.
  journal.push(
    ev('cantine', '2027-01-05T17:00', 'validation', {
      key: 'service:2027-01-06',
      support: 'email',
      validation: {
        sendAt: '2027-01-05T17:00',
        audience: ['c0', 'c1'],
        photoId: null,
        intent: 'annonce',
        snapshot: snapshot(
          compose(remember('cantine', '2027-01-05T17:00', journal), {
            key: 'service:2027-01-06',
            support: 'email',
          }),
        ),
      },
    }),
  );
  const m = remember('cantine', '2027-01-06T11:00', journal);
  const v = follow(
    m,
    journal,
    m.validations.find((x) => x.key === JEUDI),
  );
  assert.deepEqual([v.state, v.reasons[0].code], ['non_partie', 'recente']);
  assert.match(v.reasons[0].text, /la liste validée/);
});

test('un brouillon pour un service complet ne demande plus rien', () => {
  const journal = [
    ev('cantine', '2027-01-05T10:00', 'draft', {
      key: JEUDI,
      draft: { support: 'email', intent: 'annonce' },
    }),
  ];
  assert.equal(today('cantine', '2027-01-06T11:00', journal, PILOTE).later.length, 1);
  assert.equal(
    today('cantine', '2027-01-07T11:00', journal, PILOTE).later.filter(
      (i) => i.type === 'brouillon',
    ).length,
    0,
  );
  assert.equal(remember('cantine', '2027-01-07T11:00', journal).drafts.size, 1, 'il reste gardé');
});
