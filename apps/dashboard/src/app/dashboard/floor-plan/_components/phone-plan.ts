import type { FloorPlan, FloorPlanTable } from '@/types/api';

/** Écart gardé entre deux colonnes : la place des chaises des deux côtés. */
const MIN_GAP = 36;
/** Étirement vertical maximal : au-delà la salle devient méconnaissable. */
const MAX_STRETCH = 1.5;
/** Les rondes, plus petites à toucher, grandissent un peu sans se déformer. */
const ROUND_GROWTH = 1.25;

/**
 * Plan de service sur téléphone (affichage seulement, jamais enregistré). Les vides entre colonnes
 * sont resserrés et la salle est étirée en hauteur, pour des tables plus grandes à toucher.
 * La même transformation s'applique aux murs et aux zones : l'ordre et l'absence de chevauchement
 * sont conservés.
 */
export function toPhonePlan(
  plan: FloorPlan,
  /** Taille affichée d'une table : la base peut n'en porter aucune. */
  sizeOf: (table: FloorPlanTable) => { width: number; height: number },
): FloorPlan {
  const tables = [...plan.sections.flatMap((section) => section.tables), ...(plan.tables ?? [])];
  const shownSize = (t: FloorPlanTable) => {
    const { width, height } = sizeOf(t);
    const growth = t.shape === 'round' ? ROUND_GROWTH : 1;
    return { width: width * growth, height: height * growth };
  };
  const columns = tables
    .flatMap((table) => {
      if (table.positionX === null) return [];
      const turned = table.rotation % 180 !== 0;
      const { width, height } = shownSize(table);
      const half = (turned ? Math.max(width, height) : width) / 2;
      const center = table.positionX + sizeOf(table).width / 2;
      return [[center - half, center + half]];
    })
    .sort((a, b) => a[0] - b[0]);
  if (columns.length === 0) return plan;

  // Vides à retirer : [début, largeur en trop].
  const cuts: [number, number][] = [];
  let end = 0;
  for (const [left, right] of columns) {
    if (left - end > MIN_GAP) cuts.push([end, left - end - MIN_GAP]);
    end = Math.max(end, right);
  }
  if (plan.width - end > MIN_GAP) cuts.push([end, plan.width - end - MIN_GAP]);
  const x = (value: number) =>
    cuts.reduce(
      (moved, [from, extra]) => moved - Math.min(extra, Math.max(0, value - from)),
      value,
    );

  // Un téléphone est environ 1,4 fois plus haut que large.
  const stretch = Math.min(MAX_STRETCH, Math.max(1, (1.4 * x(plan.width)) / plan.height));
  const y = (value: number) => value * stretch;

  const table = (t: FloorPlanTable): FloorPlanTable => {
    if (t.positionX === null || t.positionY === null) return t;
    // Seules les tables droites et rectangulaires grandissent ; les rondes restent rondes.
    const grows = t.shape !== 'round' && t.rotation % 180 === 0;
    const size = sizeOf(t);
    const shown = shownSize(t);
    const height = grows ? y(shown.height) : shown.height;
    return {
      ...t,
      width: shown.width,
      height,
      positionX: x(t.positionX + size.width / 2) - shown.width / 2,
      positionY: y(t.positionY + size.height / 2) - height / 2,
    };
  };

  return {
    ...plan,
    width: x(plan.width),
    height: y(plan.height),
    tables: plan.tables?.map(table),
    sections: plan.sections.map((s) => ({ ...s, tables: s.tables.map(table) })),
    walls: plan.walls?.map((w) => ({ ...w, x1: x(w.x1), x2: x(w.x2), y1: y(w.y1), y2: y(w.y2) })),
    zones: plan.zones?.map((z) => ({
      ...z,
      x: x(z.x),
      width: x(z.x + z.width) - x(z.x),
      y: y(z.y),
      height: y(z.height),
    })),
  };
}
