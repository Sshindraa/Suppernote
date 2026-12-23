const fs = require('fs');
const d = JSON.parse(
  fs.readFileSync(
    '/Users/hamza/Projects/Suppernote/docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json',
    'utf8',
  ),
);
// eslint-disable-next-line no-console
console.log('top keys', Object.keys(d));
// eslint-disable-next-line no-console
console.log('scenarios', Object.keys(d.scenarios));
for (const [id, s] of Object.entries(d.scenarios)) {
  // eslint-disable-next-line no-console
  console.log(
    id,
    '| keys:',
    Object.keys(s).join(','),
    '| routes:',
    Object.keys(s.routes || {}).join(' ; '),
  );
}
