/** Heure murale d'un fuseau, au format d'un champ `datetime-local` (AAAA-MM-JJTHH:mm). */
export function toZonedInput(date: Date, timeZone: string): string {
  // `sv-SE` écrit déjà AAAA-MM-JJ HH:mm.
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(date)
    .replace(' ', 'T');
}

/** L'inverse : « 18 h à Nouméa » reste 18 h à Nouméa, quel que soit le fuseau du navigateur. */
export function fromZonedInput(input: string, timeZone: string): Date | null {
  const wanted = Date.parse(`${input}Z`);
  if (Number.isNaN(wanted)) return null;
  let guess = wanted;
  // Deux passes : la seconde corrige un décalage lu de l'autre côté d'un changement d'heure.
  for (let pass = 0; pass < 2; pass += 1) {
    guess += wanted - Date.parse(`${toZonedInput(new Date(guess), timeZone)}Z`);
  }
  return new Date(guess);
}

/** Jour civil (AAAA-MM-JJ) d'un instant dans un fuseau. */
export const zonedDayKey = (date: Date, timeZone: string) =>
  toZonedInput(date, timeZone).slice(0, 10);

/** Heure murale HH:mm d'un instant dans un fuseau. */
export const zonedClock = (date: Date, timeZone: string) => toZonedInput(date, timeZone).slice(11);

/**
 * Tous les instants qui portent cette heure murale, du premier au dernier : aucun pour une heure
 * sautée au passage à l'heure d'été, deux pour une heure doublée au retour à l'heure d'hiver.
 */
export function zonedInstants(input: string, timeZone: string): Date[] {
  const wanted = Date.parse(`${input}Z`);
  if (Number.isNaN(wanted)) return [];
  // Décalages en vigueur la veille et le lendemain : ils couvrent les deux côtés d'un changement.
  const offsets = [-1, 1].map((day) => {
    const probe = wanted + day * 86_400_000;
    return Date.parse(`${toZonedInput(new Date(probe), timeZone)}Z`) - probe;
  });
  return [...new Set(offsets.map((offset) => wanted - offset))]
    .sort((a, b) => a - b)
    .map((time) => new Date(time))
    .filter((date) => toZonedInput(date, timeZone) === input);
}

/** L'instant d'une heure du restaurant, ou le motif à corriger : jamais de correction silencieuse. */
export function slotInstant(date: string, time: string, timeZone: string): Date | string {
  if (!date || !time) return 'Veuillez saisir une date et une heure valides.';
  const instants = zonedInstants(`${date}T${time}`, timeZone);
  if (instants.length === 1) return instants[0];
  return instants.length === 0
    ? 'Cette heure n’existe pas ce jour-là (passage à l’heure d’été). Choisissez-en une autre.'
    : 'Cette heure existe deux fois ce jour-là (retour à l’heure d’hiver). Choisissez une autre heure.';
}
