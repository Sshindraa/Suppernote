import { expect, it } from 'vitest';
import { countOffscreen } from './OffscreenTables';

it('compte une seule fois chaque table dont le centre est hors du cadre', () => {
  const at = (x: number, y: number) => ({
    left: x - 10,
    right: x + 10,
    top: y - 10,
    bottom: y + 10,
  });
  const view = { left: 100, right: 300, top: 100, bottom: 300 };
  expect(
    countOffscreen(
      [
        at(200, 200),
        at(105, 200),
        at(50, 200),
        at(50, 50),
        at(350, 200),
        at(200, 90),
        at(200, 400),
      ],
      view,
    ),
  ).toEqual({ left: 2, right: 1, up: 1, down: 1 });
});
