import { describe, expect, it } from 'vitest';
import { advice, fixLight, photoStats } from './photo';

/** Damier de deux gris : une image nette, à la luminosité voulue. */
function checker(low: number[], high: number[], side = 32) {
  const data = new Uint8ClampedArray(side * side * 4);
  for (let i = 0; i < side * side; i++)
    data.set([...((i + Math.floor(i / side)) % 2 ? high : low), 255], i * 4);
  return { data, side };
}

const read = ({ data, side }: ReturnType<typeof checker>) => photoStats(data, side, side);

describe('photo d’un plat', () => {
  it('éclaircit une photo sombre et conseille de la reprendre près de la fenêtre', () => {
    const photo = checker([20, 20, 20], [80, 80, 80]);
    const stats = read(photo);
    expect(advice(stats)).toContain('sombre');
    expect(fixLight(photo.data, stats)).toBe(true);
    expect(read(photo).meanLuma).toBeGreaterThan(stats.meanLuma);
  });

  it('atténue une lumière orangée sans dépasser ses bornes', () => {
    const photo = checker([40, 30, 20], [220, 200, 185]);
    const stats = read(photo);
    expect(stats.cast).toBeGreaterThan(0.04);
    expect(fixLight(photo.data, stats)).toBe(true);
    expect(read(photo).cast).toBeLessThan(stats.cast);
  });

  it('laisse telle quelle une photo correcte', () => {
    const photo = checker([10, 10, 10], [230, 230, 230]);
    const before = photo.data.slice();
    const stats = read(photo);
    expect(advice(stats)).toBe('');
    expect(fixLight(photo.data, stats)).toBe(false);
    expect(photo.data).toEqual(before);
  });

  it('signale une photo sans aucun détail', () => {
    expect(advice(read(checker([128, 128, 128], [128, 128, 128])))).toContain('floue');
  });
});
