const fs = require('fs');
const file = process.argv[2];
const log = JSON.parse(fs.readFileSync(file, 'utf8'));
// eslint-disable-next-line no-console
console.log('checks', JSON.stringify(log.checks, null, 1));
for (const c of log.captures) {
  const bits = [];
  if (c.contrastLowCount)
    bits.push(`lowContrast=${c.contrastLowCount} ${JSON.stringify(c.contrastLow)}`);
  if (c.overflowing && c.overflowing.length)
    bits.push(`overflowing=${JSON.stringify(c.overflowing)}`);
  if (c.money && c.money.length) bits.push(`money=${JSON.stringify(c.money)}`);
  if (c.smallTargetCount)
    bits.push(`smallTargets=${c.smallTargetCount} ${JSON.stringify(c.smallTargets)}`);
  if (c.bottomNav && c.bottomNav.overlapContent)
    bits.push(`bottomNav=${JSON.stringify(c.bottomNav)}`);
  // eslint-disable-next-line no-console
  console.log(
    c.file,
    '|',
    c.dimensions,
    '|',
    c.h1,
    '|',
    c.sections.map((s) => `${s.label}:${s.height}`).join(','),
    bits.length ? '\n   ' + bits.join('\n   ') : '',
  );
}
