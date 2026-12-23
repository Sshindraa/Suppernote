/**
 * Outil explain_change : explique un écart. Il renvoie le total et sa référence, les groupes qui
 * portent l'écart (drivers), et les autres sources qui varient dans le même temps (alongside).
 * Tout passe par le moteur de query_data : rien ici n'est propre à une fiche. Une variation
 * simultanée n'est jamais une cause, et le modèle ne calcule aucun écart.
 */
import { z } from 'zod';
import { SOURCES, type Dimension, type Source } from './catalog';
import {
  COMPARE_MODES,
  DateSchema,
  computeQueryData,
  type Compared,
  type QueryError,
  type QueryResult,
  type QueryUnavailable,
} from './query-data';

const DAY_MS = 86_400_000;
const DRIVER_LIMIT = 5;
const ALONGSIDE_MIN_PCT = 25;
const ALONGSIDE_MIN_REFERENCE = 5;
const LOW_VOLUME_REFERENCE = 5;
const TIME_DIMENSIONS = [
  { name: 'weekday', label: 'jour de la semaine' },
  { name: 'hour', label: 'heure de début' },
] as const;

const ExplainArgs = z
  .object({
    source: z.enum(Object.keys(SOURCES) as [string, ...string[]]),
    measure: z.string().optional(),
    date_field: z.string().optional(),
    compare: z.enum(COMPARE_MODES),
    from: DateSchema,
    to: DateSchema,
  })
  .strict();

export interface Driver {
  dimension: string;
  key: string | number;
  value: number | null;
  reference: number | null;
  delta: number;
  /** Part de l'écart total porté par ce groupe, en pour cent arrondi à l'unité ; null si l'écart total vaut 0 ou si cette part sort de 0 à 100. */
  share_pct: number | null;
}

export interface Alongside {
  source: string;
  label: string;
  value: number | null;
  reference: number | null;
  delta_pct: number;
}

/** Explication d'une mesure de la fiche. */
export interface MeasureExplanation {
  measure: string;
  total: Compared;
  drivers: Driver[];
  low_volume: boolean;
  /** Période de référence de compare (previous_period, last_year). */
  reference_from?: string;
  reference_to?: string;
}

export interface Explanation {
  /** Libellé de chaque dimension citée par les drivers, une seule fois. */
  labels: Record<string, string>;
  source: string;
  compare: string;
  from: string;
  to: string;
  /** Une entrée par mesure demandée, ou par mesure de la fiche si aucune n'est donnée. */
  measures: MeasureExplanation[];
  /** Variations simultanées des autres fiches : elles ne sont pas des causes. */
  alongside: Alongside[];
  /** Période de référence de la première mesure (previous_period, last_year). */
  reference_from?: string;
  reference_to?: string;
}

const isResult = (value: QueryResult | QueryUnavailable | QueryError): value is QueryResult =>
  'total' in value;

/** Part d'un écart dans l'écart total, en pour cent arrondi ; null hors de 0 à 100 (écart total faible, sens opposés). */
const sharePct = (delta: number, total: number | null): number | null => {
  if (total === null || total === 0) return null;
  const share = (delta / total) * 100;
  return share < 0 || share > 100 ? null : Math.round(share);
};

/** Le total, les drivers et le volume d'une mesure, depuis le moteur de query_data. */
async function explainMeasure(
  restaurantId: string,
  args: { source: string; date_field?: string; compare: string; from: string; to: string },
  measure: string,
): Promise<MeasureExplanation | QueryUnavailable | QueryError> {
  const source = SOURCES[args.source as keyof typeof SOURCES] as Source;
  const base = {
    entity: args.source,
    metric: measure,
    date_field: args.date_field,
    compare: args.compare,
    from: args.from,
    to: args.to,
  };

  const total = await computeQueryData(restaurantId, base);
  if (!isResult(total)) return total;
  const totalCompared = total.total as Compared;

  // Drivers : chaque dimension fermée de la fiche, et le jour de la semaine et l'heure si la période
  // dépasse un jour.
  const span = (Date.parse(args.to) - Date.parse(args.from)) / DAY_MS + 1;
  const dimensions: Array<{ name: string; label: string }> = [
    ...(Object.entries(source.dimensions) as Array<[string, Dimension]>)
      .filter(([, dimension]) => dimension.values !== undefined)
      .map(([name, dimension]) => ({ name, label: dimension.label })),
    ...(span > 1 ? TIME_DIMENSIONS : []),
  ];
  const drivers: Driver[] = [];
  for (const dimension of dimensions) {
    const grouped = await computeQueryData(restaurantId, { ...base, group_by: dimension.name });
    if (!isResult(grouped) || !grouped.groups) continue;
    for (const group of grouped.groups as Array<Compared & { key: string | number }>) {
      if (group.delta === null) continue;
      drivers.push({
        dimension: dimension.name,
        key: group.key,
        value: group.value,
        reference: group.reference,
        delta: group.delta,
        share_pct: sharePct(group.delta, totalCompared.delta),
      });
    }
  }
  drivers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    measure,
    total: totalCompared,
    drivers: drivers.slice(0, DRIVER_LIMIT),
    low_volume: totalCompared.reference === null || totalCompared.reference < LOW_VOLUME_REFERENCE,
    reference_from: total.reference_from,
    reference_to: total.reference_to,
  };
}

export async function explainChange(
  restaurantId: string,
  input: unknown,
): Promise<Explanation | QueryUnavailable | QueryError> {
  const parsed = ExplainArgs.safeParse(input);
  if (!parsed.success) {
    return {
      error: 'invalid_query',
      detail: parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'requête'} : ${issue.message}`)
        .join(' ; '),
    };
  }
  const args = parsed.data;
  const source = SOURCES[args.source as keyof typeof SOURCES] as Source;
  const measures = args.measure !== undefined ? [args.measure] : Object.keys(source.measures);

  const explained: MeasureExplanation[] = [];
  for (const measure of measures) {
    const result = await explainMeasure(restaurantId, args, measure);
    if (!('measure' in result)) return result;
    explained.push(result);
  }

  // Alongside : le nombre d'éléments de chaque autre source sur les mêmes dates, avec le même compare.
  // Il ne dépend pas de la mesure : on le calcule une fois.
  const alongside: Alongside[] = [];
  for (const [name, other] of Object.entries(SOURCES)) {
    if (name === args.source) continue;
    const dates = Object.keys(other.dates);
    const dateField =
      args.date_field !== undefined && dates.includes(args.date_field) ? args.date_field : dates[0];
    const result = await computeQueryData(restaurantId, {
      entity: name,
      metric: 'count',
      date_field: dateField,
      compare: args.compare,
      from: args.from,
      to: args.to,
    });
    if (!isResult(result)) continue;
    const compared = result.total as Compared;
    if (
      compared.delta_pct === null ||
      compared.reference === null ||
      compared.reference < ALONGSIDE_MIN_REFERENCE ||
      Math.abs(compared.delta_pct) < ALONGSIDE_MIN_PCT
    ) {
      continue;
    }
    alongside.push({
      source: name,
      label: other.label,
      value: compared.value,
      reference: compared.reference,
      delta_pct: compared.delta_pct,
    });
  }
  alongside.sort((a, b) => Math.abs(b.delta_pct) - Math.abs(a.delta_pct));

  // Libellé de chaque dimension citée : une fois ici, et non dans chaque driver.
  const labels = Object.fromEntries(
    [...new Set(explained.flatMap((entry) => entry.drivers.map((driver) => driver.dimension)))].map(
      (name) => [
        name,
        TIME_DIMENSIONS.find((time) => time.name === name)?.label ??
          source.dimensions[name]?.label ??
          name,
      ],
    ),
  );

  return {
    labels,
    source: args.source,
    compare: args.compare,
    from: args.from,
    to: args.to,
    measures: explained,
    alongside,
    reference_from: explained[0]?.reference_from,
    reference_to: explained[0]?.reference_to,
  };
}

const unique = (values: readonly string[]) => [...new Set(values)];

/** Description d'explain_change, générée depuis le catalogue. */
export function explainChangeDescription(): string {
  const sources = Object.entries(SOURCES)
    .map(([name, source]) => `${name} = ${source.description}`)
    .join(' ; ');
  return [
    `Explique un écart entre une période et sa référence (compare, même sens que query_data). Sources (source) : ${sources}.`,
    'measure est facultatif : sans lui, le résultat explique chaque mesure de la fiche. Pour chaque mesure, measures donne le total avec sa référence, un écart et un pourcentage calculés par le serveur, et les groupes qui portent l’écart (drivers, cinq au plus : dimension donne leur dimension, labels le libellé de chaque dimension, delta leur écart ; share_pct leur part de l’écart total en pour cent, arrondie à l’unité, ou null si cette part sort de 0 à 100, ce qui arrive quand l’écart total est faible ou que les groupes vont en sens opposé).',
    'alongside donne les autres sources qui varient dans le même temps (seulement si l’écart est d’au moins 25 % et la référence d’au moins 5). low_volume vrai signifie une référence inférieure à 5 : ne concluez rien alors.',
    'Les variations simultanées ne sont pas des causes. date_field est obligatoire si la source a plusieurs dates. Avec previous_period, reference_from et reference_to donnent la période de référence : citez-la.',
  ].join(' ');
}

/** Paramètres JSON d'explain_change, générés depuis le catalogue. */
export function explainChangeParameters() {
  const all = Object.values(SOURCES);
  return {
    type: 'object',
    properties: {
      source: { type: 'string', enum: Object.keys(SOURCES) },
      measure: {
        type: 'string',
        enum: unique(all.flatMap((source) => Object.keys(source.measures))),
      },
      date_field: {
        type: 'string',
        enum: unique(all.flatMap((source) => Object.keys(source.dates))),
      },
      compare: { type: 'string', enum: [...COMPARE_MODES] },
      from: {
        type: 'string',
        description: 'Premier jour inclus, AAAA-MM-JJ (fuseau horaire du restaurant).',
      },
      to: {
        type: 'string',
        description: 'Dernier jour inclus, AAAA-MM-JJ (fuseau horaire du restaurant).',
      },
    },
    required: ['source', 'compare', 'from', 'to'],
    additionalProperties: false,
  };
}
