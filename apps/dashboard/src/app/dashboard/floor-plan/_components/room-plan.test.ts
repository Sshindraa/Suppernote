import { describe, expect, it } from 'vitest';
import type { FloorPlan, FloorPlanTable } from '@/types/api';
import { toCapacityPlan } from './room-plan';

const table = (id: string, capacity: number, positionX: number, width = 144) =>
  ({
    id,
    capacity,
    positionX,
    positionY: 0,
    width,
    height: 104,
    rotation: 0,
    shape: 'rect',
  }) as FloorPlanTable;
const plan = (tables: FloorPlanTable[]) => ({ sections: [], tables }) as unknown as FloorPlan;
const sizeOf = (t: FloorPlanTable) => ({ width: t.width!, height: t.height! });

describe('toCapacityPlan', () => {
  it('allonge les tables selon leurs places, centre inchangé', () => {
    const [two, eight] = toCapacityPlan(
      plan([table('a', 2, 0), table('b', 8, 400)]),
      sizeOf,
    ).tables!;
    expect(two.width).toBeLessThan(144);
    expect(eight.width).toBeGreaterThan(144);
    expect(eight.positionX! + eight.width! / 2).toBeCloseTo(400 + 72, 0);
  });

  it('respecte des tailles déjà réglées', () => {
    const drawn = plan([table('a', 2, 0, 100), table('b', 8, 400)]);
    expect(toCapacityPlan(drawn, sizeOf)).toBe(drawn);
  });

  it('ne change rien si deux tables se toucheraient', () => {
    const tight = plan([table('a', 8, 0), table('b', 8, 180)]);
    expect(toCapacityPlan(tight, sizeOf)).toBe(tight);
  });
});
