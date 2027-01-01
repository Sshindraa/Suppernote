/**
 * Seul un abonné aux nouvelles n'a pas de numéro (voir `marketing/news-subscription.service.ts`).
 * Les écrans et traitements clients l'écartent avec `phone: { not: null }` ; ceci le dit au typage.
 */
export function hasPhone<T extends { phone: string | null }>(row: T): row is T & { phone: string } {
  return row.phone !== null;
}
