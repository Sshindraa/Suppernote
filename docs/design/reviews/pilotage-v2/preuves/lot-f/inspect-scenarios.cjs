const fs = require('fs');
const d = JSON.parse(
  fs.readFileSync(
    '/Users/hamza/Projects/Suppernote/docs/design/reviews/pilotage-v2/preuves/lot-e/fixtures/scenarios.json',
    'utf8',
  ),
);
for (const id of [
  'avant-dejeuner',
  'pendant-diner',
  'avant-diner',
  'tres-charge',
  'aucune-activite',
  'demande-validation-humaine',
]) {
  const s = d.scenarios[id];
  const ctx = s.routes['dashboard/service-context'];
  // eslint-disable-next-line no-console
  console.log(
    '===',
    id,
    '| op:',
    ctx.operationalContext,
    '| generatedAt:',
    ctx.generatedAt,
    '| civilTime:',
    ctx.civilTime,
  );
  for (const svc of ctx.services) {
    const wins = svc.arrivals?.windows ?? [];
    // eslint-disable-next-line no-console
    console.log(
      '  service',
      svc.startLocal,
      '-',
      svc.endLocal,
      'status',
      svc.status,
      '| covers confirmed',
      svc.indicators?.covers?.confirmedForService,
      'stillExpected',
      svc.indicators?.covers?.stillExpected,
      '| windows',
      wins.length,
      'nonEmpty',
      wins.filter((w) => w.covers > 0).length,
      'pending',
      wins.filter((w) => w.pendingCovers > 0).length,
      '| win sample',
      wins
        .slice(0, 7)
        .map((w) => `${w.startLocal.slice(11)}:${w.covers}/${w.pendingCovers}`)
        .join(' '),
    );
  }
  const att = s.routes['decisions/summary'];
  // eslint-disable-next-line no-console
  console.log(
    '  decisions actionRequired',
    att.actionRequiredCount,
    'priorities',
    att.priorities?.map((p) => `${p.domain}:${p.title}`).join(' | '),
  );
  const calls = s.routes['calls/performance?periode=today'];
  // eslint-disable-next-line no-console
  console.log(
    '  callsReceived',
    calls.summary?.callsReceived,
    'linked',
    calls.summary?.linkedReservations,
    'messages',
    calls.activity?.messagesLeft,
  );
  const stats = s.routes['dashboard/stats?period=7d'];
  // eslint-disable-next-line no-console
  console.log('  stats', JSON.stringify(stats.summary ?? stats).slice(0, 220));
}
