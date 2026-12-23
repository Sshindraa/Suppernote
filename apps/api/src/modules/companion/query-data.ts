/**
 * Requête du Companion (outil query_data) : le modèle compose une requête, le serveur la valide,
 * la borne au restaurant, calcule et ne renvoie que des totaux. Les sources, leurs champs et leurs
 * mesures viennent du catalogue (catalog.ts) : ce fichier ne contient que le moteur.
 */
import { normalizeOpeningHours } from '@suppernote/shared';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { WaitingListDisabledError } from '../agentic-reservations/core/waiting-list.errors';
import { evaluateCapability } from '../entitlements/entitlement.service';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
  restaurantClockParts,
  startOfRestaurantDay,
} from '../../shared/timezone/restaurant-day';
import {
  RESERVATION_STATES,
  SOURCES,
  filtersOf,
  type Item,
  type Measure,
  type Scalar,
  type Source,
} from './catalog';

const DAY_MS = 86_400_000;
const MAX_SPAN_DAYS = 400;
const MAX_DAY_GROUP_SPAN_DAYS = 62;
const TIME_GROUPS = ['day', 'weekday', 'hour'] as const;

// 0 = dimanche … 6 = samedi, comme normalizeOpeningHours.
const WEEKDAY_NAMES = [
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
  'vendredi',
  'samedi',
] as const;
const WEEKDAY_RANK: Record<string, number> = Object.fromEntries(
  ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'].map((name, rank) => [
    name,
    rank,
  ]),
);

// Jour, jour de semaine et heure dans le fuseau demandé (défaut Europe/Paris pour compatibilité).
export function clockPartsInTimeZone(date: Date, timeZone: string = 'Europe/Paris') {
  const tz = normalizeRestaurantTimeZone(timeZone);
  const parts = restaurantClockParts(date, tz);
  return {
    dayKey: parts.dayKey,
    weekday: parts.weekday,
    hour: parts.hour,
    wall: Date.UTC(
      Number(parts.dayKey.slice(0, 4)),
      Number(parts.dayKey.slice(5, 7)) - 1,
      Number(parts.dayKey.slice(8, 10)),
      parts.hour,
      parts.minute,
      parts.second,
    ),
  };
}

/** Compatibilité : jour et heure à Paris (les tests et appels historiques). */
export function parisParts(date: Date) {
  return clockPartsInTimeZone(date, 'Europe/Paris');
}

/** Compatibilité : minuit à Paris pour une clé AAAA-MM-JJ. */
export function parisMidnight(dayKey: string): Date {
  return startOfRestaurantDay(dayKey, 'Europe/Paris');
}

export function addDays(dayKey: string, days: number): string {
  return addDaysToDateKey(dayKey, days);
}

const invalid = (detail: string): QueryError => ({ error: 'invalid_query', detail });

function rangeProblem(query: { from: string; to: string; group_by?: string }): string | null {
  const span = (Date.parse(query.to) - Date.parse(query.from)) / DAY_MS;
  if (span < 0) return 'to est antérieur à from';
  if (span > MAX_SPAN_DAYS) return `plage de ${MAX_SPAN_DAYS} jours au plus`;
  if (query.group_by === 'day' && span > MAX_DAY_GROUP_SPAN_DAYS) {
    return `regroupement par jour sur ${MAX_DAY_GROUP_SPAN_DAYS} jours au plus`;
  }
  return null;
}

const isRealDay = (value: string) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
export const DateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isRealDay, 'date inexistante');
export const COMPARE_MODES = ['previous_period', 'last_year', 'usual'] as const;
type CompareMode = (typeof COMPARE_MODES)[number];
const WeekdaySchema = z.number().int().min(0).max(6);
const enumOf = (values: readonly string[]) => z.enum(values as [string, ...string[]]);
// Valeurs fermées d'une dimension : texte, nombre ou booléen, chacun exact.
const literalUnion = (values: readonly Scalar[]) =>
  z.union(
    values.map((value) => z.literal(value as string | number | boolean)) as unknown as [
      z.ZodLiteral,
      z.ZodLiteral,
      ...z.ZodLiteral[],
    ],
  );

// Un schéma par source, à partir de sa fiche : seuls les champs de la fiche sont acceptés.
function sourceSchema(name: string, source: Source) {
  const dates = Object.keys(source.dates);
  const filters: Record<string, z.ZodType> = { weekdays: z.array(WeekdaySchema).optional() };
  if (source.states) filters.states = z.array(enumOf(source.states.values)).optional();
  for (const [filterName, filter] of Object.entries(filtersOf(source))) {
    const values = source.dimensions[filter.dimension].values ?? [];
    filters[filterName] =
      filter.kind === 'flag' ? z.boolean().optional() : z.array(literalUnion(values)).optional();
  }
  return z
    .object({
      entity: z.literal(name),
      metric: enumOf(Object.keys(source.measures)),
      date_field: dates.length > 1 ? enumOf(dates) : z.literal(dates[0]).optional(),
      group_by: enumOf([...TIME_GROUPS, ...Object.keys(source.dimensions)]).optional(),
      filters: z.object(filters).strict().optional(),
      compare: enumOf(COMPARE_MODES).optional(),
      from: DateSchema,
      to: DateSchema,
    })
    .strict();
}

const QuerySchema = z.discriminatedUnion(
  'entity',
  Object.entries(SOURCES).map(([name, source]) => sourceSchema(name, source)) as unknown as [
    z.ZodObject,
    z.ZodObject,
    ...z.ZodObject[],
  ],
);

/** Requête validée : la forme commune à toutes les sources, précisée par la fiche. */
interface ParsedQuery {
  entity: string;
  metric: string;
  date_field?: string;
  group_by?: string;
  filters?: Record<string, unknown>;
  compare?: CompareMode;
  from: string;
  to: string;
}

export interface QueryGroup {
  key: string | number;
  value: number | null;
}
/** Valeur, référence et écart calculés par le serveur ; delta_pct est null si la référence vaut 0. */
export interface Compared {
  value: number | null;
  reference: number | null;
  delta: number | null;
  delta_pct: number | null;
}
export interface QueryResult {
  query: unknown;
  total: number | null | Compared;
  groups?: Array<QueryGroup | (Compared & { key: string | number })>;
  /** Période de référence utilisée par compare (previous_period, last_year). */
  reference_from?: string;
  reference_to?: string;
}
/** Source indisponible pour ce restaurant : le modèle le dit, sans annoncer zéro. */
export interface QueryUnavailable {
  unavailable: 'plan' | 'disabled';
}
export interface QueryError {
  error: 'invalid_query';
  detail: string;
}

const roundTo = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

function measureValue(measure: Measure, group: Item[]): number | null {
  if (measure.kind === 'count') return group.length;
  const values = group.map((item) => item.fields[measure.field as string]);
  const decimals = measure.decimals ?? 0;
  if (measure.kind === 'sum') {
    return roundTo(
      values.reduce<number>((sum, value) => sum + Number(value ?? 0), 0),
      decimals,
    );
  }
  const present = values.filter((value) => value !== null && value !== undefined).map(Number);
  if (present.length === 0) return null;
  return roundTo(present.reduce((sum, value) => sum + value, 0) / present.length, decimals);
}

function timeKey(groupBy: 'day' | 'weekday' | 'hour', at: Date, timeZone: string): string | number {
  const parts = clockPartsInTimeZone(at, timeZone);
  if (groupBy === 'day') return parts.dayKey;
  if (groupBy === 'hour') return parts.hour;
  return WEEKDAY_NAMES[parts.weekday];
}

const ascending = (a: Scalar, b: Scalar) =>
  (a as string | number) < (b as string | number)
    ? -1
    : (a as string | number) > (b as string | number)
      ? 1
      : 0;

interface Group {
  key: Scalar;
  value: number | null;
}

function compareGroups(groupBy: string, order: 'key' | 'value' | undefined, a: Group, b: Group) {
  if (groupBy === 'weekday') return WEEKDAY_RANK[String(a.key)] - WEEKDAY_RANK[String(b.key)];
  if (groupBy === 'day' || groupBy === 'hour' || order === 'key') return ascending(a.key, b.key);
  return (b.value ?? 0) - (a.value ?? 0);
}

// Totaux d'un ensemble, puis un groupe par clé (ordre de la fiche, sinon décroissant).
function summarize(
  items: Item[],
  groupBy: string | undefined,
  dimension: { labels?: Record<string, string>; order?: 'key' | 'value' } | undefined,
  value: (group: Item[]) => number | null,
  keyOf: (item: Item) => Scalar,
): Pick<QueryResult, 'total' | 'groups'> {
  const total = value(items);
  if (!groupBy) return { total };
  const buckets = new Map<Scalar, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }
  // Un groupe à zéro n'apprend rien au modèle : il n'est pas renvoyé.
  const groups: Group[] = [...buckets]
    .map(([key, bucket]) => ({ key, value: value(bucket) }))
    .filter((group) => group.value !== 0);
  groups.sort((a, b) => compareGroups(groupBy, dimension?.order, a, b));
  return {
    total,
    groups: groups.map(({ key, value: groupValue }) => ({
      key: (dimension?.labels?.[String(key)] ?? key) as string | number,
      value: groupValue,
    })),
  };
}

const shiftYears = (dayKey: string, years: number): string => {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year + years, month - 1, day)).toISOString().slice(0, 10);
};

const lastDayOf = (yearMonth: string): number => {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

const monthBefore = (yearMonth: string): string => {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
};

/**
 * Référence de previous_period. Un mois civil complet se compare au mois civil précédent ; un mois
 * en cours (du 1er au jour J) au même intervalle du mois précédent, borné à sa fin ; une semaine
 * lundi-dimanche à la semaine précédente. Les autres périodes gardent la même durée juste avant.
 */
export function previousPeriodOf(from: string, to: string): [string, string] {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (days === 7 && new Date(`${from}T00:00:00Z`).getUTCDay() === 1) {
    return [addDays(from, -7), addDays(to, -7)];
  }
  const month = from.slice(0, 7);
  if (days > 1 && from.endsWith('-01') && to.slice(0, 7) === month) {
    const previous = monthBefore(month);
    const day = Number(to.slice(8));
    const end = day === lastDayOf(month) ? lastDayOf(previous) : Math.min(day, lastDayOf(previous));
    return [`${previous}-01`, `${previous}-${String(end).padStart(2, '0')}`];
  }
  return [addDays(from, -days), addDays(to, -days)];
}

// Périodes de référence de compare, pour une période de n jours : null si usual ne s'applique pas.
function referencePeriods(
  mode: CompareMode,
  from: string,
  to: string,
): Array<[string, string]> | null {
  if (mode === 'last_year') return [[shiftYears(from, -1), shiftYears(to, -1)]];
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (mode === 'previous_period') return [previousPeriodOf(from, to)];
  if (days !== 1 && days !== 7) return null;
  return [1, 2, 3, 4].map((weeks) => [addDays(from, -7 * weeks), addDays(to, -7 * weeks)]);
}

// Écart entre une valeur et sa référence, arrondi à 0,1.
function compared(value: number | null, reference: number | null): Compared {
  const delta = value === null || reference === null ? null : roundTo(value - reference, 1);
  return {
    value,
    reference,
    delta,
    delta_pct:
      delta === null || reference === null || reference === 0
        ? null
        : roundTo((delta / reference) * 100, 1),
  };
}

// Moyenne des références présentes (sans null) ; null si aucune.
function meanOf(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null);
  if (present.length === 0) return null;
  return roundTo(present.reduce((sum, value) => sum + value, 0) / present.length, 1);
}

// Totaux et groupes avec leur référence, calculés par le serveur.
function summarizeCompared(
  items: Item[],
  references: Item[][],
  groupBy: string | undefined,
  dimension: { labels?: Record<string, string>; order?: 'key' | 'value' } | undefined,
  value: (group: Item[]) => number | null,
  keyOf: (item: Item) => Scalar,
): Pick<QueryResult, 'total' | 'groups'> {
  const total = compared(value(items), meanOf(references.map((set) => value(set))));
  if (!groupBy) return { total };
  const bucketsOf = (set: Item[]) => {
    const buckets = new Map<Scalar, Item[]>();
    for (const item of set) {
      const key = keyOf(item);
      buckets.set(key, [...(buckets.get(key) ?? []), item]);
    }
    return buckets;
  };
  const main = bucketsOf(items);
  const refs = references.map(bucketsOf);
  const keys = [...new Set([...main.keys(), ...refs.flatMap((map) => [...map.keys()])])];
  // Un groupe à zéro dans l'actuelle comme dans la référence n'apprend rien : il n'est pas renvoyé.
  const groups = keys
    .map((key) => ({
      key,
      ...compared(value(main.get(key) ?? []), meanOf(refs.map((map) => value(map.get(key) ?? [])))),
    }))
    .filter((group) => group.value !== 0 || group.reference !== 0);
  groups.sort((a, b) =>
    compareGroups(
      groupBy,
      dimension?.order,
      { key: a.key, value: a.value },
      { key: b.key, value: b.value },
    ),
  );
  return {
    total,
    groups: groups.map(({ key, ...rest }) => ({
      key: (dimension?.labels?.[String(key)] ?? key) as string | number,
      ...rest,
    })),
  };
}

/**
 * Valide la requête du modèle, puis la calcule. Une requête invalide renvoie { error } au modèle :
 * elle ne lève jamais d'exception.
 */
export async function computeQueryData(
  restaurantId: string,
  input: unknown,
): Promise<QueryResult | QueryUnavailable | QueryError> {
  const parsed = QuerySchema.safeParse(input);
  if (!parsed.success) {
    return invalid(
      parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'requête'} : ${issue.message}`)
        .join(' ; '),
    );
  }
  // Le schéma des sources est construit à l'exécution : sa forme commune est celle de ParsedQuery.
  const query = parsed.data as unknown as ParsedQuery;
  const problem = rangeProblem(query);
  if (problem) return invalid(problem);
  const periods = query.compare ? referencePeriods(query.compare, query.from, query.to) : [];
  if (!periods) return invalid('compare usual : période d’un jour ou d’une semaine seulement');

  const source = SOURCES[query.entity as keyof typeof SOURCES] as Source;
  if (source.formula && !(await evaluateCapability(restaurantId, source.formula)).allowed) {
    return { unavailable: 'plan' };
  }
  const restaurant = await db.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: { openingHours: true, timezone: true },
  });
  const timeZone = normalizeRestaurantTimeZone(restaurant?.timezone);
  try {
    await source.guard?.(restaurantId);
  } catch (error) {
    if (error instanceof WaitingListDisabledError) return { unavailable: 'disabled' };
    throw error;
  }

  const filters = Object.fromEntries(
    Object.entries((query.filters ?? {}) as Record<string, unknown>).filter(
      ([, value]) => value !== undefined,
    ),
  );
  const dateField = query.date_field ?? Object.keys(source.dates)[0];
  const groupBy = query.group_by;
  const dimension =
    groupBy && !TIME_GROUPS.some((time) => time === groupBy)
      ? source.dimensions[groupBy]
      : undefined;

  // Les horaires ne se lisent que si une dimension ou un filtre les demande.
  const specs = filtersOf(source);
  const hoursDimension = [groupBy, ...Object.keys(filters).map((name) => specs[name]?.dimension)]
    .map((name) => (name ? source.dimensions[name] : undefined))
    .find((dim) => dim?.requiresHours);
  let openingHours: unknown;
  if (hoursDimension) {
    if (normalizeOpeningHours(restaurant?.openingHours).length === 0) {
      return invalid(`horaires d’ouverture absents : ${hoursDimension.label} non calculable`);
    }
    openingHours = restaurant?.openingHours;
  }

  const states = source.states
    ? ((filters.states ?? filters.state ?? [...source.states.default]) as string[])
    : [];
  const matches = (item: Item): boolean =>
    Object.entries(filters).every(([name, value]) => {
      if (name === 'states') return true;
      if (name === 'weekdays') {
        return (value as number[]).includes(
          clockPartsInTimeZone(item.dates[dateField], timeZone).weekday,
        );
      }
      const filter = specs[name];
      const key = source.dimensions[filter.dimension].key(item);
      return filter.kind === 'flag' ? key === value : (value as Scalar[]).includes(key);
    });
  // Lecture d'une période, filtrée comme la période demandée ; jours civils du restaurant, [début, fin).
  const readFiltered = async (start: string, end: string): Promise<Item[]> => {
    const range = {
      gte: startOfRestaurantDay(start, timeZone),
      lt: startOfRestaurantDay(addDaysToDateKey(end, 1), timeZone),
    };
    const items = await source.read({
      restaurantId,
      dateField,
      range,
      states,
      openingHours,
      timeZone,
    });
    return items.filter(matches);
  };
  const kept = await readFiltered(query.from, query.to);

  const keyOf = (item: Item): Scalar => {
    if (!groupBy) return null;
    if (TIME_GROUPS.some((time) => time === groupBy)) {
      return timeKey(groupBy as 'day' | 'weekday' | 'hour', item.dates[dateField], timeZone);
    }
    return dimension?.key(item) ?? null;
  };

  const normalized = {
    ...query,
    date_field: dateField,
    filters: { ...filters, ...(source.states ? { states } : {}) },
  };
  const measureOf = (group: Item[]) => measureValue(source.measures[query.metric], group);
  if (!query.compare) {
    return { query: normalized, ...summarize(kept, groupBy, dimension, measureOf, keyOf) };
  }
  const references = await Promise.all(periods!.map(([start, end]) => readFiltered(start, end)));
  // Période de référence renvoyée pour les modes à une période : le modèle la cite, elle n'est pas calculée.
  const reference =
    query.compare === 'usual'
      ? {}
      : { reference_from: periods![0][0], reference_to: periods![0][1] };
  return {
    query: normalized,
    ...reference,
    ...summarizeCompared(kept, references, groupBy, dimension, measureOf, keyOf),
  };
}

const unique = (values: readonly string[]) => [...new Set(values)];
const sources = Object.entries(SOURCES) as Array<[string, Source]>;

/** Description de query_data, générée depuis le catalogue. */
export function queryDataDescription(): string {
  const measures = sources
    .map(
      ([name, source]) =>
        `${name} : ${Object.entries(source.measures)
          .map(([metric, spec]) => `${metric} = ${spec.definition}`)
          .join(' ; ')}`,
    )
    .join(' ; ');
  const dates = sources
    .filter(([, source]) => Object.keys(source.dates).length > 1)
    .map(
      ([name, source]) =>
        `${name} : ${Object.entries(source.dates)
          .map(([key, label]) => `${key} = ${label}`)
          .join(' ; ')}`,
    )
    .join(' ; ');
  const dimensions = sources
    .map(
      ([name, source]) =>
        `pour ${name}, ${Object.entries(source.dimensions)
          .map(([key, spec]) => `${key} (${spec.label})`)
          .join(', ')}`,
    )
    .join(' ; ');
  const filterNames = sources
    .flatMap(([, source]) => Object.keys(filtersOf(source)))
    .concat(sources.some(([, source]) => source.states) ? ['states'] : [], ['weekdays']);
  const stateNotes = sources.flatMap(([, source]) => (source.states ? [source.states.note] : []));
  return [
    `Requête sur une source du restaurant (entity) : le serveur calcule et ne renvoie que des totaux. Sources : ${sources.map(([name, source]) => `${name} = ${source.description}`).join(' ; ')}.`,
    `Mesures — ${measures}.`,
    `date_field (obligatoire si la source a plusieurs dates ; sinon la date unique) : ${dates}.`,
    `Regroupements (group_by, facultatif) : day (AAAA-MM-JJ), weekday (lundi à dimanche), hour (heure de début, 0 à 23) ; ${dimensions}.`,
    `Filtres (facultatifs) : ${unique(filterNames).join(', ')} (weekdays : 0 = dimanche … 6 = samedi).`,
    ...stateNotes,
    `from et to : AAAA-MM-JJ, premier et dernier jour inclus, jours civils du fuseau du restaurant ; écart ≤ ${MAX_SPAN_DAYS} jours ; regroupement par jour ≤ ${MAX_DAY_GROUP_SPAN_DAYS} jours.`,
    `compare (facultatif) : previous_period = la même durée juste avant, sauf un mois civil (le mois civil précédent), un mois en cours du 1er à un jour J (le même intervalle du mois précédent, borné à sa fin) ou une semaine lundi-dimanche (la semaine précédente) ; last_year = les mêmes dates un an avant ; usual = le même jour de semaine sur les 4 semaines précédentes, en moyenne (période d’un jour ou d’une semaine seulement). Avec compare, chaque total et chaque groupe donne value, reference (la référence), delta (la différence) et delta_pct (le pourcentage d’écart, null si la référence vaut 0), tous calculés par le serveur : ne recalculez rien. Avec previous_period ou last_year, la réponse donne aussi reference_from et reference_to : la période de référence utilisée, à citer.`,
  ].join(' ');
}

/** Périmètre du prompt, généré depuis le catalogue ; une source indisponible ne doit jamais valoir zéro. */
export function queryScope(): string {
  return sources
    .map(
      ([, source]) =>
        source.description +
        (source.formula
          ? ' (si la réponse est unavailable « plan » : « non inclus dans votre formule », sans annoncer zéro)'
          : '') +
        (source.guard
          ? ' (si la réponse est unavailable « disabled » : « non activée pour ce restaurant », sans annoncer zéro)'
          : ''),
    )
    .join(', ');
}

/** Paramètres JSON de query_data, générés depuis le catalogue. */
export function queryDataParameters() {
  const filterProperties: Record<string, unknown> = {
    weekdays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
  };
  if (sources.some(([, source]) => source.states)) {
    filterProperties.states = {
      type: 'array',
      items: { type: 'string', enum: [...RESERVATION_STATES] },
    };
  }
  for (const [, source] of sources) {
    for (const [name, filter] of Object.entries(filtersOf(source))) {
      const values = source.dimensions[filter.dimension].values ?? [];
      filterProperties[name] =
        filter.kind === 'flag'
          ? { type: 'boolean' }
          : {
              type: 'array',
              items: { type: typeof values[0] === 'number' ? 'integer' : 'string', enum: values },
            };
    }
  }
  return {
    type: 'object',
    properties: {
      entity: { type: 'string', enum: sources.map(([name]) => name) },
      metric: {
        type: 'string',
        enum: unique(sources.flatMap(([, source]) => Object.keys(source.measures))),
      },
      date_field: {
        type: 'string',
        enum: unique(sources.flatMap(([, source]) => Object.keys(source.dates))),
      },
      group_by: {
        type: 'string',
        enum: unique([
          ...TIME_GROUPS,
          ...sources.flatMap(([, source]) => Object.keys(source.dimensions)),
        ]),
      },
      filters: { type: 'object', properties: filterProperties, additionalProperties: false },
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
    required: ['entity', 'metric', 'from', 'to'],
    additionalProperties: false,
  };
}
