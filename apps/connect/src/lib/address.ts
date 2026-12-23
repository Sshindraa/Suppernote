type Address = { line1: string; postalCode?: string; city: string };

/**
 * `line1` est souvent l'adresse complète (« 12 rue X, 69000 Lyon ») : on n'ajoute la ville
 * que si elle manque. `short` omet le code postal.
 */
export function formatAddress({ line1, postalCode, city }: Address, short = false) {
  const complete = postalCode
    ? line1.includes(postalCode)
    : line1.toLowerCase().includes(city.toLowerCase());
  if (line1 && complete) return line1;
  const town = short ? city : [postalCode, city].filter(Boolean).join(' ');
  return [line1, town].filter(Boolean).join(', ');
}
