function relLum([r, g, b]) {
  const f = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const l1 = relLum(a);
  const l2 = relLum(b);
  return ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
}
function blend(fg, bg, a) {
  return fg.map((v, i) => v * a + bg[i] * (1 - a));
}
const brand = [142, 135, 123];
const darkCard = [22, 22, 22];
const lightCard = [250, 249, 248];
for (const a of [0.38, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 1]) {
  // eslint-disable-next-line no-console
  console.log(
    `alpha=${a} dark=${contrast(blend(brand, darkCard, a), darkCard)} light=${contrast(blend(brand, lightCard, a), lightCard)}`,
  );
}
// Texte muted-foreground (dark: 40 7.4% 68.2% => ~ rgb(178,175,169)?; light: 38 7.8% 42% => ~rgb(115,112,105))
// eslint-disable-next-line no-console
console.log('muted dark on card', contrast([178, 175, 169], darkCard));
// eslint-disable-next-line no-console
console.log('muted light on card', contrast([112, 109, 102], lightCard));
// eslint-disable-next-line no-console
console.log('muted light on bg', contrast([112, 109, 102], [244, 244, 241]));
// eslint-disable-next-line no-console
console.log('foreground dark on card', contrast([245, 245, 242], darkCard));
// eslint-disable-next-line no-console
console.log('foreground light on card', contrast([17, 17, 17], lightCard));
