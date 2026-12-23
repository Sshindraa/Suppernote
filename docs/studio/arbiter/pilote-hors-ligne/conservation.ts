/**
 * Limites de conservation, illustrées sur des objets FICTIFS en mémoire. SIMULÉ en entier : le
 * produit n'a aucune purge. Aucune durée n'est ici approuvée.
 */
import { addDaysToDateKey } from '../../../../apps/api/src/shared/timezone/restaurant-day';

export type Releve = { restaurantId: string; operatingDate: string };

/** Glissante : ne garde que les jours d'exploitation des `jours` derniers jours. */
export function purgeGlissante<T extends Releve>(
  rows: T[],
  aujourdhui: string,
  jours: number,
): T[] {
  const limite = addDaysToDateKey(aujourdhui, -jours);
  return rows.filter((row) => row.operatingDate >= limite);
}

/** Retrait d'une maison, ou fin de pilote : tout ce qui concerne les maisons citées disparaît. */
export function retirerMaisons<T extends Releve>(rows: T[], maisons: readonly string[]): T[] {
  return rows.filter((row) => !maisons.includes(row.restaurantId));
}
