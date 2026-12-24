import type { FloorPlan, FloorPlanTable } from '@/types/api';

type Size = { width: number; height: number };

/** Allongement d'une table selon ses places, rapporté à une table de 4. */
const growthFor = (capacity: number) =>
  capacity <= 2 ? 0.8 : capacity <= 4 ? 1 : capacity <= 6 ? 1.3 : 1.6;

/**
 * Plan de service (affichage seulement, jamais enregistré). Quand aucune table rectangulaire n'a
 * été dimensionnée (toutes identiques), sa longueur suit ses places, centre inchangé. Dès que le
 * restaurateur a réglé une taille, ou si deux tables se toucheraient, le plan reste tel quel.
 */
export function toCapacityPlan(
  plan: FloorPlan,
  sizeOf: (table: FloorPlanTable) => Size,
): FloorPlan {
  const tables = [...plan.sections.flatMap((section) => section.tables), ...(plan.tables ?? [])];
  const rects = tables.filter((t) => t.shape !== 'round');
  if (new Set(rects.map((t) => `${sizeOf(t).width}x${sizeOf(t).height}`)).size !== 1) return plan;

  const resize = (t: FloorPlanTable): FloorPlanTable => {
    if (t.shape === 'round' || t.positionX === null) return t;
    const { width, height } = sizeOf(t);
    const next = Math.round(width * growthFor(t.capacity));
    return { ...t, width: next, height, positionX: t.positionX + (width - next) / 2 };
  };

  const boxes = tables.map(resize).flatMap((t) => {
    if (t.positionX === null || t.positionY === null) return [];
    const { width, height } = sizeOf(t);
    const turned = t.rotation % 180 !== 0;
    const [w, h] = turned ? [height, width] : [width, height];
    return [{ x: t.positionX + (width - w) / 2, y: t.positionY + (height - h) / 2, w, h }];
  });
  const touching = boxes.some((a, i) =>
    boxes
      .slice(i + 1)
      .some(
        (b) =>
          a.x < b.x + b.w + CHAIR_ROOM &&
          b.x < a.x + a.w + CHAIR_ROOM &&
          a.y < b.y + b.h + CHAIR_ROOM &&
          b.y < a.y + a.h + CHAIR_ROOM,
      ),
  );
  if (touching) return plan;

  return {
    ...plan,
    sections: plan.sections.map((s) => ({ ...s, tables: s.tables.map(resize) })),
    tables: plan.tables?.map(resize),
  };
}

/** Écart minimal entre deux tables agrandies : la place des chaises. */
const CHAIR_ROOM = 24;
