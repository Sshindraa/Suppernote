import { describe, expect, it } from 'vitest';
import type { FloorPlan, FloorPlanTable } from '@/types/api';
import { toPhonePlan } from './phone-plan';

const size = (t: FloorPlanTable) => ({ width: t.width ?? 0, height: t.height ?? 0 });
const table = (
  id: string,
  positionX: number,
  shape: FloorPlanTable['shape'] = 'rect',
): FloorPlanTable => ({
  id,
  name: id,
  capacity: 4,
  minCapacity: 1,
  isActive: true,
  positionX,
  positionY: 100,
  width: 100,
  height: 100,
  rotation: 0,
  shape,
});
const plan: FloorPlan = {
  id: 'p',
  name: 'Salle',
  isDefault: true,
  isActive: true,
  width: 800,
  height: 400,
  sections: [],
  tables: [table('a', 200), table('b', 600, 'round')],
  walls: [{ id: 'w', name: null, type: 'wall', x1: 0, y1: 0, x2: 800, y2: 400 }],
};

describe('toPhonePlan', () => {
  it('resserre les vides, étire la hauteur et déplace les murs avec les tables', () => {
    const phone = toPhonePlan(plan, size);
    const [a, b] = phone.tables!;
    // La ronde passe à 125 ; les vides autour sont ramenés à 36.
    expect([a.positionX, b.positionX, phone.width]).toEqual([36, 172, 333]);
    expect(phone.walls![0]).toMatchObject({ x1: 0, x2: 333, y2: phone.height });
    // 1,4 × 333 / 400 = 1,1655 : la rectangulaire s’allonge, la ronde grossit en restant ronde.
    expect(a.height).toBeCloseTo(116.55);
    expect([b.width, b.height]).toEqual([125, 125]);
  });

  it('ne touche pas un plan sans table placée', () => {
    const empty = { ...plan, tables: [] };
    expect(toPhonePlan(empty, size)).toBe(empty);
  });
});
