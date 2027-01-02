/**
 * Établissements qui recueillent des abonnés : ids séparés par des virgules dans
 * `AUDIENCE_RESTAURANT_IDS`. Absent ou vide : aucun. La désinscription et les droits des personnes
 * ne passent jamais par ici.
 */
export function audienceOpen(restaurantId: string, ids = process.env.AUDIENCE_RESTAURANT_IDS) {
  return Boolean(restaurantId) && (ids ?? '').split(',').some((id) => id.trim() === restaurantId);
}
