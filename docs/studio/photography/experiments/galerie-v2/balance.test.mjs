// node --test balance.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { order } = createRequire(import.meta.url)('./balance.js');

const CASES = [0, 1, 2, 3, 4, 5];
const PEOPLE = [1, 2, 3, 4, 5, 6];
const counts = (orders, variants) =>
  variants.map((v) => variants.map((_, pos) => orders.filter((o) => o[pos] === v).length));

for (const variants of [
  ['original', 'corrigee'],
  ['original', 'corrigee', 'typo'],
]) {
  const share = CASES.length / variants.length;
  test(`${variants.length} variantes : équilibre par participant`, () => {
    for (const p of PEOPLE)
      for (const row of counts(
        CASES.map((i) => order(p, i, variants)),
        variants,
      ))
        assert.deepEqual(
          row,
          variants.map(() => share),
        );
  });
  test(`${variants.length} variantes : équilibre par cas entre participants`, () => {
    for (const i of CASES)
      for (const row of counts(
        PEOPLE.map((p) => order(p, i, variants)),
        variants,
      ))
        assert.deepEqual(
          row,
          variants.map(() => share),
        );
  });
}
test('reprise : même participant, même ordre', () => {
  assert.deepEqual(order(4, 2, ['a', 'b', 'c']), order(4, 2, ['a', 'b', 'c']));
});
test('numéro invalide refusé', () => {
  for (const p of [0, -1, 1.5, NaN, undefined]) assert.throws(() => order(p, 0, ['a', 'b']));
});
