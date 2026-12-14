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
