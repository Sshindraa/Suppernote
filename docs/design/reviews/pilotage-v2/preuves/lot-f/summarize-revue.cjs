const fs = require('fs');
const log = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
// eslint-disable-next-line no-console
console.log('frames:', log.frames.length);
// eslint-disable-next-line no-console
console.log('checks:', JSON.stringify(log.checks, null, 1).slice(0, 6000));
// eslint-disable-next-line no-console
console.log('\n--- frames ---');
for (const f of log.frames) {
  const bits = [];
  if (f.scrollWidth !== f.innerWidth) bits.push(`OVERFLOW ${f.scrollWidth}/${f.innerWidth}`);
  if (f.lowContrastCount)
    bits.push(`low=${f.lowContrastCount} ${JSON.stringify(f.lowContrast.slice(0, 3))}`);
  if (f.orphanEuros && f.orphanEuros.length) bits.push(`euro=${JSON.stringify(f.orphanEuros)}`);
  if (f.consoleErrors) bits.push(`console=${f.consoleErrors}`);
  // eslint-disable-next-line no-console
  console.log(
    `${f.file} | y=${f.scrollY}/${f.scrollHeight} | small=${f.smallTargetCount} ${f.mobileBar ? `bar=${JSON.stringify(f.mobileBar)}` : ''} ${bits.join(' ')}`,
  );
}
