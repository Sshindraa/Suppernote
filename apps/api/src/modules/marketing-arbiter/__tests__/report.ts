/** Met en forme le rejeu. Aucune donnée nominative : des maisons fictives et des comptes. */
import { createHash } from 'node:crypto';
import type { Decision, ServiceInput } from '../types';
import { BASELINE_B1, BASELINE_B1_CASES } from './baseline-lot-b1';

export type Row = {
  index: number;
  week: number;
  date: string;
  house: string;
  decision: Decision;
  service: ServiceInput;
  objective: boolean;
  list: { emptyPlaces: number; forecastSource: string } | null;
  study: Advice;
  /** Fin réellement simulée à H−2, lue seulement après coup. */
  h2Actual: number | null;
};

/** L'hypothèse « la progression habituelle suffit à rejoindre le minimum H−2 », jugée après coup. */
function progressionCheck(rows: Row[]): string[] {
  const lines = rows.flatMap((r) => {
    const { target, comparables } = r.service;
    if (!target.ok || !target.value || !comparables.ok || r.h2Actual === null) return [];
    const pairs = comparables.value.filter((c) => c.h2 !== null);
    if (pairs.length < 8) return [];
    const gains = pairs.map((c) => c.h2! - c.confirmed).sort((a, b) => a - b);
    const gain =
      (gains[Math.floor((gains.length - 1) / 2)]! + gains[Math.ceil((gains.length - 1) / 2)]!) / 2;
    const estimate = target.value.confirmed + gain;
    const min = Math.min(...pairs.map((c) => c.h2!));
    const right = estimate >= min === r.h2Actual >= min;
    return [
      {
        right,
        text: `| ${r.index} | ${r.house}, ${short(r.date)} | ${estimate} | ${r.h2Actual} | ${min} | ${right ? 'tenue' : 'échec'} |`,
      },
    ];
  });
  return [
    `${lines.length} occasions ont huit paires complètes. La prévision « rejoint » ou « ne rejoint pas » le minimum H−2 a échoué ${lines.filter((l) => !l.right).length} fois. La règle d’attente elle-même ne s’est déclenchée dans aucune des 36 décisions.`,
    '',
    '| # | Occasion | Fin estimée | Fin simulée | Minimum H−2 | Résultat |',
    '| --- | --- | --- | --- | --- | --- |',
    ...lines.map((l) => l.text),
  ];
}
export type Advice = 'Solliciter' | 'Attendre' | 'Vérifier la réservation' | 'Ne rien faire';
export type Case = { name: string; expected: string; decision: Decision };

const ADVICE: Record<Decision['choice'], Advice> = {
  SOLLICITER: 'Solliciter',
  ATTENDRE: 'Attendre',
  VERIFIER_PARCOURS: 'Vérifier la réservation',
  SILENCE: 'Ne rien faire',
};
const CATEGORY: Record<Decision['category'], string> = {
  OCCASION: 'occasion',
  ATTENTE: 'attente',
  PAS_D_OCCASION: 'pas d’occasion',
  REFUS_GERANT: 'refus du gérant',
  DONNEES_INSUFFISANTES: 'données insuffisantes',
};
const day = (d: Date) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
const short = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const listAdvice = (row: Row): Advice => (row.list ? 'Solliciter' : 'Ne rien faire');
const label = (d: Decision) => `${ADVICE[d.choice]} (${CATEGORY[d.category]}, \`${d.reason}\`)`;

function detail(d: Decision): string[] {
  const facts = d.facts.map((f) => `${f.label} : ${f.value} [${f.origin}]`).join(' ; ');
  return [
    `- Faits : ${facts || 'aucun fait lu n’a été nécessaire'}.`,
    `- Inconnues : ${d.unknowns.join(' ') || 'aucune signalée'}`,
    `- Écarté : ${d.discarded.option}, car ${d.discarded.why}.`,
    `- Prochain contrôle : ${d.nextCheck ? day(d.nextCheck) : 'aucun'}.`,
    ...(d.question ? [`- Question : « ${d.question} »`] : []),
    ...(d.fragile ? [`- Fragile : ${d.fragile}`] : []),
    `- Lien de réservation à la réception : ${d.link.toLowerCase()}.`,
    ...(d.publicCible ? [`- Public visé : ${d.publicCible} habitués, pas les autres libres.`] : []),
    ...(d.observation ? ['- En observation : jamais proposée au gérant pendant l’essai.'] : []),
    ...(d.condition ? [`- Note interne : ${d.condition}`] : []),
  ];
}

export function replayReport(rows: Row[], cases: Case[]): string {
  const count = (pick: (row: Row) => string) => {
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(pick(row), (totals.get(pick(row)) ?? 0) + 1);
    return [...totals].map(([k, n]) => `${k} : ${n}`).join(', ');
  };
  return [
    '# Rejeu des 36 situations',
    '',
    '> Fichier généré par le test de rejeu. Données de test entièrement fictives : les « relevés » sont des données de test, et les résultats ne prouvent rien sur un effet commercial.',
    '',
    `- Arbitre : ${count((r) => ADVICE[r.decision.choice])}.`,
    `- Silences de l’arbitre par motif : ${count((r) => (r.decision.choice === 'SILENCE' ? CATEGORY[r.decision.category] : 'hors silence'))}.`,
    `- Liste actuelle : ${count(listAdvice)}.`,
    `- Même avis que la liste actuelle : ${rows.filter((r) => ADVICE[r.decision.choice] === listAdvice(r)).length} sur ${rows.length}.`,
    `- Même avis que l’étude : ${rows.filter((r) => ADVICE[r.decision.choice] === r.study).length} sur ${rows.length}.`,
    `- « Toujours se taire » diffère de l’arbitre ${rows.filter((r) => r.decision.choice !== 'SILENCE').length} fois sur ${rows.length}.`,
    '',
    '## Hypothèse de progression, jugée après coup',
    '',
    ...progressionCheck(rows),
    '',
    '## Décisions',
    ...rows.flatMap((r) => [
      '',
      `### ${r.index}. ${r.house}, jeudi ${short(r.date)} (semaine ${r.week})`,
      '',
      `**${label(r.decision)}**. Liste actuelle : ${r.list ? `signale ${r.list.emptyPlaces} places (${r.list.forecastSource})` : 'ne signale rien'}. Étude : ${r.study.toLowerCase()}.`,
      '',
      ...detail(r.decision),
    ]),
    '',
    '## Cas limites',
    ...cases.flatMap((c) => [
      '',
      `### ${c.name}`,
      '',
      `**${label(c.decision)}**`,
      '',
      ...detail(c.decision),
    ]),
    '',
  ].join('\n');
}

/** Ordre des deux avis : variable mais reproductible. */
const listFirst = (row: Row) =>
  createHash('sha256').update(`ordre-${row.index}`).digest()[0]! % 2 === 0;
const alias = (row: Row) => `Maison ${Math.ceil(row.index / 12)}`;

export function choiceSheet(rows: Row[]): string {
  const facts = (r: Row) => {
    const s = r.service;
    const target = s.target.ok ? s.target.value : null;
    const comps = s.comparables.ok ? s.comparables.value : [];
    const booking = s.booking.ok ? s.booking.value : null;
    const audience = s.audience.ok ? s.audience.value : null;
    const state = {
      RESERVABLE: 'possible',
      COMPLET: 'service complet',
      FERME: 'service fermé',
      INCERTAIN: 'incertaine, réservations temporaires en cours',
      REFUS_DELAI: `refusée à l’heure habituelle : ${booking?.minLeadTimeMinutes} min d’avance demandées`,
      RESTRICTION: 'fermée en ligne par la maison',
    };
    return [
      `- Carnet deux jours avant : ${target ? `${target.confirmed} confirmés, ${target.pending} en attente` : 'pas de relevé'}.`,
      `- Mêmes jeudis, deux jours avant puis deux heures avant : ${comps.map((c) => `${c.confirmed}/${c.h2 ?? '?'}`).join(', ') || 'aucun'}.`,
      `- Réservation en ligne : ${booking ? state[booking.state] : 'illisible'}.`,
      `- Contacts autorisés : ${audience ? `${audience.eligible}, dont ${audience.protected} déjà visés à moins de 7 jours (ou 30 selon la maison)` : 'illisible'}.`,
      `- Demande du gérant : ${s.request ? 'oui' : 'non'}. Offre confirmée : ${s.offerConfirmed ? 'oui' : 'non'}. Objectif autre que remplir : ${r.objective ? 'oui' : 'non'}.`,
    ];
  };
  return [
    '# Fiche 1 : votre choix, avant de voir les avis',
    '',
    'Remplissez cette fiche entièrement avant d’ouvrir la fiche 2. Notez aussi le temps passé.',
    ...rows.flatMap((r) => [
      '',
      `## Occasion ${r.index} · ${alias(r)}, jeudi ${short(r.date)}`,
      '',
      ...facts(r),
      '',
      'Mon choix : ☐ Solliciter ☐ Attendre ☐ Vérifier la réservation ☐ Ne rien faire ☐ Je ne peux pas juger',
      'Temps de lecture : ____ s',
    ]),
    '',
  ].join('\n');
}

export function adviceSheet(rows: Row[]): string {
  return [
    '# Fiche 2 : deux avis anonymes',
    '',
    'À ouvrir seulement après avoir rempli la fiche 1. L’ordre des deux avis change d’une occasion à l’autre.',
    ...rows.flatMap((r) => {
      const [x, y] = listFirst(r)
        ? [listAdvice(r), ADVICE[r.decision.choice]]
        : [ADVICE[r.decision.choice], listAdvice(r)];
      return [
        '',
        `## Occasion ${r.index}`,
        '',
        `- Avis X : ${x}. ☐ juste ☐ alerte inutile ☐ occasion manquée`,
        `- Avis Y : ${y}. ☐ juste ☐ alerte inutile ☐ occasion manquée`,
      ];
    }),
    '',
  ].join('\n');
}

export function keySheet(rows: Row[]): string {
  return [
    '# Clé des avis (à ne pas montrer au gérant)',
    '',
    '| Occasion | Maison | Avis X | Avis Y |',
    '| --- | --- | --- | --- |',
    ...rows.map((r) => {
      const [x, y] = listFirst(r) ? ['liste actuelle', 'arbitre'] : ['arbitre', 'liste actuelle'];
      return `| ${r.index} | ${alias(r)} = ${r.house} | ${x} | ${y} |`;
    }),
    '',
  ].join('\n');
}

const RECUL = ['MOINS_DE_QUATRE_COMPARABLES', 'CONSTAT_DESCRIPTIF'];
const CAUSES: Array<[string, (reason: string) => boolean]> = [
  ['Manque de recul : moins de quatre relevés', (r) => r === 'MOINS_DE_QUATRE_COMPARABLES'],
  ['Manque de recul : quatre à sept relevés', (r) => r === 'CONSTAT_DESCRIPTIF'],
  ['Donnée absente : présence non établie', (r) => r === 'AFFINITE_INCONNUE'],
  ['Donnée absente : canal des réservations tardives', (r) => r === 'HABITUDE_EN_LIGNE_INCONNUE'],
];

/** Seulement ce qui bouge depuis le lot B.1, puis les abstentions par cause. */
export function changesReport(rows: Row[], cases: Case[]): string {
  const changed = rows.flatMap((r) => {
    const [advice, reason, link] = BASELINE_B1[r.index - 1]!;
    const now = [ADVICE[r.decision.choice], r.decision.reason, r.decision.link];
    if (now[0] === advice && now[1] === reason && now[2] === link) return [];
    return [
      `| ${r.index} | ${r.house} ${short(r.date)} | ${advice} (\`${reason}\`) | ${label(r.decision)} |`,
    ];
  });
  const verdicts = rows.filter((r) => ADVICE[r.decision.choice] !== BASELINE_B1[r.index - 1]![0]);
  const abstained = rows.filter((r) => {
    const reason = BASELINE_B1[r.index - 1]![1];
    return CAUSES.some(([, match]) => match(reason));
  });
  const causes = CAUSES.map(([name, match]) => {
    const found = abstained.filter((r) => match(BASELINE_B1[r.index - 1]![1]));
    return `| ${name} | ${found.length} | ${found.map((r) => r.index).join(', ')} |`;
  });
  const recul = abstained.filter((r) => RECUL.includes(BASELINE_B1[r.index - 1]![1]));
  const unattested = recul.filter(
    (r) => r.service.audience.ok && r.service.audience.value.history.attested === 0,
  );
  const otherCases = cases.filter((c) => {
    const before = BASELINE_B1_CASES[c.name]!;
    return ADVICE[c.decision.choice] !== before[0] || c.decision.reason !== before[1];
  });
  return [
    '# Changements depuis le lot B.1',
    '',
    '> Généré par le test de rejeu. Données fictives. La référence est `REFERENCE-LOT-B1.md`.',
    '',
    `## 36 situations : ${verdicts.length} avis changés, ${changed.length} lignes différentes`,
    '',
    '| # | Cas | Lot B.1 | Lot B.2 |',
    '| --- | --- | --- | --- |',
    ...changed,
    '',
    `## Les ${abstained.length} abstentions initiales, par cause principale`,
    '',
    '| Cause | Nombre | Cas |',
    '| --- | --- | --- |',
    ...causes,
    '',
    `Sur les ${recul.length} cas de recul, ${unattested.length} n’ont aussi aucune présence établie : le temps réglera le rythme, pas la question de savoir à qui écrire.`,
    '',
    `## 28 contre-exemples : ${otherCases.length} changent`,
    '',
    '| Cas | Lot B.1 | Lot B.2 |',
    '| --- | --- | --- |',
    ...otherCases.map((c) => {
      const [advice, reason] = BASELINE_B1_CASES[c.name]!;
      return `| ${c.name} | ${advice} (\`${reason}\`) | ${label(c.decision)} |`;
    }),
    '',
  ].join('\n');
}

export type Variant = {
  group: string;
  name: string;
  expected: string;
  unknown: string;
  why: string;
  decision: Decision;
};

export function variantsReport(list: Variant[]): string {
  const groups = [...new Set(list.map((v) => v.group))];
  return [
    '# Variantes appariées',
    '',
    '> Généré par le test de rejeu. Données fictives. Mêmes volumes et mêmes règles : un seul fait change d’une ligne à l’autre.',
    ...groups.flatMap((group) => [
      '',
      `## ${group}`,
      '',
      '| Fait nouveau | Décision | Reste inconnu | Pourquoi |',
      '| --- | --- | --- | --- |',
      ...list
        .filter((v) => v.group === group)
        .map((v) => `| ${v.name} | ${label(v.decision)} | ${v.unknown} | ${v.why} |`),
    ]),
    '',
  ].join('\n');
}
