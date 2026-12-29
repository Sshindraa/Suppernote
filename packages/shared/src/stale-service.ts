/**
 * Mentions d'un message qui contredisent à coup sûr le service annoncé. Au moindre doute, rien :
 * un message qui cite aussi le bon service, une fermeture ou une habitude n'est pas en défaut.
 */
export type AnnouncedService = { date: string; service: 'midi' | 'soir' };

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];
const DAY = `(?:${WEEKDAYS.join('|')})`;
const MEAL = '(?:déjeuner|dîner|midi|soir)';
const DATE = `(?<![\\d/])(\\d{1,2})(?:er)?\\s+(${MONTHS.join('|')})(?![a-zé])`;
/** Ce qui précède une date citée à dessein. */
const DELIBERATE = /(chaque|tous les|ferm[a-zé]*|depuis|comme|merci|jusqu)[^.!?\n]{0,20}$/;
const NEAR_MEAL = new RegExp(`(?<![a-zé])${MEAL}(?![a-zé])`);

const mealOf = (word: string) => (/déjeuner|midi/.test(word) ? 'midi' : 'soir');

export function staleServiceMentions(text: string, { date, service }: AnnouncedService): string[] {
  const target = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(target.getTime())) return [];
  const weekday = WEEKDAYS[target.getUTCDay()]!;
  const lower = text.toLowerCase().replace(/’/g, "'");
  const found: string[] = [];
  let targetCited = false;

  // Jour de semaine et repas accolés : « jeudi midi », « au dîner du jeudi ».
  const pairs = new RegExp(
    `(?<![a-zé])(?:(${DAY})(?:,? au)? (${MEAL})|(${MEAL}) (?:du |de ce |de )(${DAY}))(?![a-zé])(?!\\s+\\d)`,
    'g',
  );
  for (const match of lower.matchAll(pairs)) {
    const [cited, meal] = match[1] ? [match[1], match[2]!] : [match[4]!, match[3]!];
    if (cited === weekday && mealOf(meal) === service) targetCited = true;
    else if (!DELIBERATE.test(lower.slice(0, match.index))) found.push(match[0]);
  }

  // Date complète : celle d'un autre jour, passée ce jour-là ou présentée comme un repas.
  for (const match of lower.matchAll(new RegExp(DATE, 'g'))) {
    const day = Number(match[1]);
    const month = MONTHS.indexOf(match[2]!);
    if (day === target.getUTCDate() && month === target.getUTCMonth()) {
      targetCited = true;
      continue;
    }
    const before = lower.slice(0, match.index);
    if (DELIBERATE.test(before)) continue;
    // L'année manque : on prend l'occurrence la plus proche du service.
    const near = [-1, 0, 1]
      .map((shift) => Date.UTC(target.getUTCFullYear() + shift, month, day, 12))
      .sort((a, b) => Math.abs(a - target.getTime()) - Math.abs(b - target.getTime()))[0]!;
    const around =
      (before.split(/[.!?\n]/).pop() ?? '').slice(-25) +
      lower
        .slice(match.index + match[0].length)
        .split(/[.!?\n]/)[0]!
        .slice(0, 25);
    if (near < target.getTime() || NEAR_MEAL.test(around)) found.push(match[0]);
  }

  return targetCited ? [] : [...new Set(found)];
}

/** Les champs d'une invitation, jugés un par un : l'objet ne se rattrape pas avec le corps. */
export function staleInvitation(
  fields: { subject?: string | null; body?: string | null; headline?: string | null },
  target: AnnouncedService,
): Array<{ field: 'subject' | 'body' | 'headline'; mentions: string[] }> {
  return (['subject', 'headline', 'body'] as const).flatMap((field) => {
    const mentions = staleServiceMentions(fields[field] ?? '', target);
    return mentions.length ? [{ field, mentions }] : [];
  });
}
