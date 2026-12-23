import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, fakeRedis } from './fake-db';
import {
  adviceSheet,
  changesReport,
  choiceSheet,
  keySheet,
  replayReport,
  type Advice,
  type Case,
  type Row,
  type Variant,
  variantsReport,
} from './report';
import { STUDY } from './study';
import type { Tables } from './fake-db';

import { replay, world, thursday, evaluationAt, local } from './replay';
import { listFillSuggestions } from '../../marketing/fill-suggestions.service';

const state = vi.hoisted(() => ({ db: null as any, redis: null as any }));
vi.mock('../../../shared/db/client', () => ({
  db: new Proxy({}, { get: (_t, model) => state.db[model as string] }),
}));
vi.mock('../../../shared/redis/client', () => ({
  redisCache: new Proxy({}, { get: (_t, method) => state.redis[method as string] }),
}));

const WEEKS = Array.from({ length: 12 }, (_, i) => i + 1);

async function occasion(
  index: number,
  w: number,
  declared = {},
  change: (tables: Tables) => void = () => {},
) {
  const house = STUDY[index]!;
  const tables = world(house, w);
  change(tables);
  state.db = fakeDb(tables);
  state.redis = fakeRedis();
  return replay(house, w, declared);
}

/** Verdicts de l'étude, pour comparer après coup. L'arbitre ne les reçoit jamais. */
const STUDY_VERDICTS = ['.S.S......SS', '..SS.S.S..VS', '..S.....S.A.'];
const CODES: Record<string, Advice> = {
  S: 'Solliciter',
  A: 'Attendre',
  V: 'Vérifier la réservation',
  '.': 'Ne rien faire',
};
const studyAdvice = (i: number, w: number) => CODES[STUDY_VERDICTS[i]![w - 1]!]!;

async function allRows(): Promise<Row[]> {
  const rows: Row[] = [];
  for (const [i, house] of STUDY.entries()) {
    for (const w of WEEKS) {
      vi.useRealTimers();
      const result = await occasion(i, w);
      vi.useFakeTimers({ now: evaluationAt(w), toFake: ['Date'] });
      state.redis = fakeRedis();
      const list = await listFillSuggestions({ restaurantId: house.id });
      vi.useRealTimers();
      const found = list.find((s) => s.date === thursday(w));
      rows.push({
        index: rows.length + 1,
        week: w,
        date: result.priority.serviceKey.slice(0, 10),
        house: house.label,
        decision: result.priority,
        service: result.services.find((s) => s.key === result.priority.serviceKey)!,
        objective: !!result.input.objective,
        list: found
          ? { emptyPlaces: found.emptyPlaces, forecastSource: found.forecastSource }
          : null,
        study: studyAdvice(i, w),
        h2Actual: house.h2[w - 1] ?? null,
      });
    }
  }
  return rows;
}

/** Une campagne ajoutée au monde fictif, sur les `count` premiers contacts. */
const campaign = (house: number, count: number, status: string, sentAt: Date | null) => ({
  restaurantId: STUDY[house]!.id,
  status,
  scheduledAt: sentAt,
  automationDispatches: [],
  legacyReactivation: null,
  audienceMembers: Array.from({ length: count }, (_, i) => ({
    customerId: `${STUDY[house]!.id}-c${i}`,
    inclusionReason: 'CHANNEL_OPT_IN',
    message: { status: sentAt ? 'SENT' : 'PENDING', sentAt },
  })),
});

/** Saisie par l'équipe : la présence est établie, et datée du soir même. */
function attend(tables: Tables, reservation: Tables[string][number]) {
  reservation.state = 'HONORED';
  (tables.reservationAuditLog ??= []).push({
    reservationId: reservation.id,
    toState: 'HONORED',
    createdAt: new Date(reservation.reservedAt.getTime() + 3 * 3600_000),
  });
}

/** Visites passées rattachées aux contacts : sans elles, l'affinité d'un contact est inconnue. */
const visits =
  (house: number, contacts: number[], dates = ['2026-11-26', '2026-12-03']) =>
  (tables: Tables) => {
    const at = STUDY[house]!.service === 'midi' ? '12:30' : '19:30';
    for (const contact of contacts) {
      for (const date of dates) {
        const reservation = {
          id: `visite-${contact}-${date}`,
          restaurantId: STUDY[house]!.id,
          isTest: false,
          state: 'CONFIRMED',
          partySize: 0,
          customerId: `${STUDY[house]!.id}-c${contact}`,
          reservedAt: local(`${date}T${at}`),
          createdAt: local(`${date}T09:00`),
        };
        tables.reservation!.push(reservation);
        attend(tables, reservation);
      }
    }
  };
const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);
const lateChannel = (channel: string) => (tables: Tables) => {
  for (const r of tables.reservation!) r.channel = channel;
};

/** Contre-exemples : chacun change un seul fait, ou une déclaration, du même monde fictif. */
async function edgeCases(): Promise<Case[]> {
  const cases: Case[] = [];
  const add = async (name: string, expected: string, ...args: Parameters<typeof occasion>) => {
    cases.push({ name, expected, decision: (await occasion(...args)).priority });
  };
  const asked = { requested: true, offerConfirmed: true };
  const wednesday = local('2026-12-16T10:30');
  await add(
    'Cantine 17/12, demandée, envoi jeudi 10 h 30, intention inconnue',
    'DELAI_BLOQUE_LE_LIEN',
    1,
    11,
    asked,
  );
  await add(
    'Cantine 17/12, demandée, envoi jeudi 10 h 30, délai voulu',
    'INFORMATION_SANS_LIEN',
    1,
    11,
    { ...asked, bookingIntent: 'VOULU' },
  );
  await add('Cantine 17/12, demandée, envoi mercredi 10 h 30', 'DEMANDE_DU_GERANT', 1, 11, {
    ...asked,
    sendAt: wednesday,
  });
  await add('Cantine 17/12, restriction d’intention inconnue', 'CANAL_INDETERMINE', 1, 11);
  await add(
    'Cantine 17/12, mêmes réservations tardives faites en ligne',
    'DELAI_A_CONFIRMER',
    1,
    11,
    {},
    lateChannel('WEB'),
  );
  await add(
    'Cantine 17/12, réservations tardives prises au téléphone',
    'CANAL_INDETERMINE',
    1,
    11,
    {},
    lateChannel('PHONE'),
  );
  await add('Cantine 17/12, restriction voulue', 'LIEN_BLOQUE', 1, 11, { bookingIntent: 'VOULU' });
  await add('Cantine 17/12, sans aucun blocage', 'AFFINITE_INCONNUE', 1, 11, {}, (tables) => {
    tables.restaurantExposureSettings![0]!.minLeadTimeMinutes = 30;
  });
  await add('Carmelo 10/12, 61 contacts sur 86 déjà visés', 'AFFINITE_INCONNUE', 0, 10);
  await add(
    'Carmelo 10/12, aucun habitué du jeudi parmi les 25',
    'AUCUN_HABITUE_LIBRE',
    0,
    10,
    {},
    visits(0, [70], ['2026-12-01']),
  );
  await add(
    'Carmelo 10/12, un seul habitué du jeudi parmi les 25',
    'SOUS_LE_RYTHME',
    0,
    10,
    {},
    visits(0, [70]),
  );
  await add(
    'Carmelo 10/12, sept habitués du jeudi parmi les 25',
    'SOUS_LE_RYTHME',
    0,
    10,
    {},
    visits(0, range(70, 7)),
  );
  await add(
    'Carmelo 17/12, personne de protégé, sept habitués, heure supposée',
    'SOUS_LE_RYTHME',
    0,
    11,
    {},
    visits(0, range(0, 7)),
  );
  for (const [time, expected] of [
    ['09:59', 'PUBLIC_DEJA_SOLLICITE'],
    ['10:00', 'SOUS_LE_RYTHME'],
    ['10:01', 'SOUS_LE_RYTHME'],
  ]) {
    await add(
      `Carmelo 17/12, sept habitués, envoi déclaré mercredi ${time}`,
      expected!,
      0,
      11,
      { sendAt: local(`2026-12-16T${time}`) },
      visits(0, range(0, 7)),
    );
  }
  await add(
    'Carmelo 17/12, sept habitués, aucune heure d’envoi',
    'HEURE_D_ENVOI_ABSENTE',
    0,
    11,
    { sendAt: null },
    visits(0, range(0, 7)),
  );
  await add('Carmelo 17/12, envoi dès le mardi 16 h', 'AFFINITE_INCONNUE', 0, 11, {
    sendAt: local('2026-12-10T16:00'),
  });
  await add('Carmelo 17/12, envoi le mercredi une minute plus tôt', 'AFFINITE_INCONNUE', 0, 11, {
    sendAt: local('2026-12-16T09:59'),
  });
  await add('Table 17/12, remplissage explicitement suspendu', 'OBJECTIF_AUTRE', 2, 11, {
    fillSuspended: true,
  });
  await add('Table 17/12, suspension expirée', 'PROGRESSION_HABITUELLE', 2, 11, {
    fillSuspended: true,
    objectiveUntil: local('2026-12-01T00:00'),
  });
  await add(
    'Carmelo 10/12, chevauchement inconnu (campagne en pause)',
    'CHEVAUCHEMENT_INCERTAIN',
    0,
    10,
    {},
    (t) => {
      t.marketingCampaign = [campaign(0, 61, 'PAUSED', null)];
    },
  );
  await add(
    'Carmelo 17/12, SMS envoyé à tous la veille (personne à solliciter)',
    'PERSONNE_A_SOLLICITER',
    0,
    11,
    {},
    (t) => {
      t.marketingCampaign!.push(campaign(0, 86, 'SENT', local('2026-12-14T10:00')));
    },
  );
  await add('Cantine 12/11, plat retiré après approbation', 'ANNONCE_A_RETIRER', 1, 6, {
    approvedOfferWithdrawn: true,
  });
  await add('Table 24/12, service complet', 'SERVICE_COMPLET', 2, 12);
  await add('Carmelo 17/12, relevé J−2 manquant', 'RELEVE_ABSENT', 0, 11, {}, (t) => {
    t.serviceBookSnapshot = t.serviceBookSnapshot!.filter((r) => r.operatingDate !== '2026-12-17');
  });
  await add(
    'Carmelo 17/12, 27 couverts : la semaine à 24 décide',
    'DANS_LE_RYTHME',
    0,
    11,
    {},
    (t) => {
      t.serviceBookSnapshot!.find(
        (r) => r.operatingDate === '2026-12-17' && r.deadline === 'J_MINUS_2',
      )!.confirmedCovers = 27;
    },
  );
  await add(
    'Cantine 24/12, sans la demande de fermeture (veille de fête)',
    'AFFINITE_INCONNUE',
    1,
    12,
    { requested: false },
  );
  return cases;
}

/** Rattache des réservations existantes à sept contacts : mêmes volumes, deux jeudis passés. */
const attach = (tables: Tables, present: boolean) => {
  for (const date of ['2026-11-26', '2026-12-03']) {
    const evening = local(`${date}T19:30`).getTime();
    tables
      .reservation!.filter((r) => r.reservedAt.getTime() === evening)
      .slice(0, 7)
      .forEach((reservation, i) => {
        reservation.customerId = `${STUDY[0]!.id}-c${70 + i}`;
        if (present) attend(tables, reservation);
      });
  }
};

/** Ne touche que les réservations saisies le jour même : les « tardives ». */
const onLate = (change: Record<string, unknown>) => (tables: Tables) => {
  for (const r of tables.reservation!) {
    const sameDay =
      r.createdAt.toISOString().slice(0, 10) === r.reservedAt.toISOString().slice(0, 10);
    if (sameDay) Object.assign(r, change, change.callId ? { callId: `appel-${r.id}` } : {});
  }
};

/** Variantes appariées : un seul fait change d'une ligne à la suivante. */
async function variants(): Promise<Variant[]> {
  const list: Variant[] = [];
  const add = async (
    group: string,
    name: string,
    expected: string,
    unknown: string,
    why: string,
    ...args: Parameters<typeof occasion>
  ) => {
    list.push({
      group,
      name,
      expected,
      unknown,
      why,
      decision: (await occasion(...args)).priority,
    });
  };

  const carmelo = 'Carmelo, jeudi 17/12 (sans demande)';
  await add(
    carmelo,
    'Historique non rattaché',
    'AFFINITE_INCONNUE',
    'Qui vient le jeudi.',
    'Le carnet est bas, mais rien ne dit à qui ce soir convient.',
    0,
    11,
  );
  await add(
    carmelo,
    'Réservations rattachées, sans présence',
    'AFFINITE_INCONNUE',
    'Si ces personnes sont venues.',
    'Une réservation confirmée n’est pas une visite.',
    0,
    11,
    {},
    (t) => attach(t, false),
  );
  await add(
    carmelo,
    'Présences établies, deux jeudis',
    'SOUS_LE_RYTHME',
    'Si ces sept contacts reviendront ; ce que les 79 autres préfèrent.',
    'Rythme bas et sept habitués libres : invitation pour eux seuls, en observation.',
    0,
    11,
    {},
    (t) => attach(t, true),
  );

  const cases = [
    [
      'Canal non renseigné',
      'CANAL_INDETERMINE',
      {},
      'Si ces huit services tardifs sont passés par le web.',
      'Silence : l’habitude n’est ni montrée ni écartée.',
    ],
    [
      'Téléphone, appel rattaché',
      'HABITUDE_EN_LIGNE_NON_OBSERVEE',
      { channel: 'PHONE', callId: true },
      'Si ces clients utiliseraient un lien web.',
      'Silence : aucune réservation tardive web observée.',
    ],
    [
      'Web, attesté',
      'DELAI_A_CONFIRMER',
      { channel: 'WEB' },
      'Si le délai de 24 h est voulu.',
      'Une question : des clients réservaient tard sur le lien, que le délai refuse désormais.',
    ],
  ] as const;
  for (const requested of [false, true]) {
    const group = `La Cantine, jeudi 17/12 (${requested ? 'invitation demandée' : 'sans demande'})`;
    for (const [name, expected, change, unknown, why] of cases) {
      await add(
        group,
        name,
        requested ? 'DELAI_BLOQUE_LE_LIEN' : expected,
        requested ? 'Si le délai de 24 h est voulu.' : unknown,
        requested
          ? 'Une question : l’invitation demandée mènerait à un refus, quel que soit le canal passé.'
          : why,
        1,
        11,
        requested ? { requested: true, offerConfirmed: true } : {},
        onLate(change),
      );
    }
  }

  const table = 'La Table, jeudi 17/12 (cadence de 30 jours dans les deux cas)';
  await add(
    table,
    'Objectif « bons cadeaux »',
    'PROGRESSION_HABITUELLE',
    'Si la fin de semaine suivra la progression habituelle.',
    'Silence envers le gérant : attente. De toute façon aucun contact n’est libre avant le 31/12.',
    2,
    11,
  );
  await add(
    table,
    'Objectif et remplissage suspendu',
    'OBJECTIF_AUTRE',
    'Quand la suspension sera levée plus tôt que prévu.',
    'Silence : le gérant l’a demandé.',
    2,
    11,
    { fillSuspended: true },
  );
  return list;
}

beforeEach(() => vi.useRealTimers());

describe('rejeu des 36 situations', () => {
  it('décide 36 fois sans rien écrire, ni en base ni dans Redis', async () => {
    let count = 0;
    for (const [i] of STUDY.entries()) {
      for (const w of WEEKS) {
        const result = await occasion(i, w);
        expect(state.redis.writes).toEqual([]);
        expect(result.services.every((s) => s.booking.ok && s.audience.ok)).toBe(true);
        count++;
      }
    }
    expect(count).toBe(36);
  });

  it('ne sollicite jamais spontanément avant huit relevés', async () => {
    for (const [i] of STUDY.entries()) {
      for (const w of WEEKS.slice(0, 8)) {
        expect((await occasion(i, w)).priority.reason).not.toBe('SOUS_LE_RYTHME');
      }
    }
  });

  it('ne recommande jamais une invitation avec un lien bloqué ou invérifiable', async () => {
    const all = [
      ...(await allRows()).map((r) => r.decision),
      ...(await edgeCases()).map((c) => c.decision),
    ];
    const invitations = all.filter((d) =>
      ['SOUS_LE_RYTHME', 'DEMANDE_DU_GERANT'].includes(d.reason),
    );
    expect(invitations.map((d) => d.link)).toEqual(invitations.map(() => 'UTILISABLE'));
  });

  it('change un fait à la fois et garde les volumes et la cadence', async () => {
    const list = await variants();
    expect(list.map((v) => [v.group, v.name, v.decision.reason])).toEqual(
      list.map((v) => [v.group, v.name, v.expected]),
    );
    const established = list.find((v) => v.name === 'Présences établies, deux jeudis')!.decision;
    expect([established.publicCible, established.observation]).toEqual([7, true]);
    for (const v of list.filter((v) => v.group.startsWith('La Table'))) {
      expect(v.decision.choice).not.toBe('SOLLICITER');
      expect(v.decision.facts.map((f) => f.value).join(' ')).toContain('0 libres');
    }
    const volume = (t: Tables) => t.reservation!.length;
    const paired = world(STUDY[0]!, 11);
    const before = volume(paired);
    attach(paired, true);
    expect(volume(paired)).toBe(before);
  });

  it('ne dépend ni du nom ni de l’identifiant de la maison', async () => {
    const house = STUDY[0]!;
    const before = (await occasion(0, 11)).priority;
    const renamed = { ...house, id: 'zzz', label: 'Autre nom' };
    state.db = fakeDb(world(renamed, 11));
    const after = (await replay(renamed, 11)).priority;
    expect([after.choice, after.reason]).toEqual([before.choice, before.reason]);
  });

  it('la liste actuelle tourne sur les mêmes données, mais écrit son cache', async () => {
    vi.useFakeTimers({ now: evaluationAt(11), toFake: ['Date'] });
    state.db = fakeDb(world(STUDY[1]!, 11));
    state.redis = fakeRedis();
    const list = await listFillSuggestions({ restaurantId: STUDY[1]!.id });
    expect(list.map((s) => s.date)).toContain(thursday(11));
    expect(state.redis.writes).toContain(`set marketing:fill-suggestions:${STUDY[1]!.id}`);
    // La disponibilité sous-jacente met aussi son propre cache.
    expect(state.redis.writes.some((w: string) => w.startsWith('set availability:'))).toBe(true);
    expect(local('2026-12-15T16:00').toISOString()).toBe('2026-12-15T15:00:00.000Z');
  });

  it('écrit le rapport et les fiches quand ARBITER_REPORT=1', async () => {
    const rows = await allRows();
    const cases = await edgeCases();
    expect(rows).toHaveLength(36);
    expect(cases.map((c) => [c.name, c.decision.reason])).toEqual(
      cases.map((c) => [c.name, c.expected]),
    );
    if (process.env.ARBITER_REPORT !== '1') return;
    const dir = path.resolve(__dirname, '../../../../../../docs/studio/arbiter');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'REJEU.md'), replayReport(rows, cases));
    writeFileSync(path.join(dir, 'CHANGEMENTS-LOT-B2.md'), changesReport(rows, cases));
    writeFileSync(path.join(dir, 'VARIANTES.md'), variantsReport(await variants()));
    writeFileSync(path.join(dir, 'FICHE-1-VOTRE-CHOIX.md'), choiceSheet(rows));
    writeFileSync(path.join(dir, 'FICHE-2-DEUX-AVIS.md'), adviceSheet(rows));
    writeFileSync(path.join(dir, 'FICHE-CLE.md'), keySheet(rows));
  });
});
