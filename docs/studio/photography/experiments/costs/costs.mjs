// Modèle de coût du lot E. node costs.mjs
// PUBLIÉ = tarif lu le 22/12/2026. HYP = hypothèse, à remplacer par des mesures.

const published = {
  visionIn: 2,
  visionOut: 10, // Claude Sonnet 5.6, $/MTok
  r2GbMonth: 0.015,
  r2GbMonth2027: 0.0185,
  r2ClassA: 4.5e-6,
  r2ClassB: 0.36e-6,
  genImage: { bas: 0.013, moyen: 0.054, haut: 0.151 }, // Higgsfield MS 1K, Seedream 5 Pro, Gemini 3.1 Flash 4K
};

const scenarios = {
  bas: {
    inTok: 1800,
    outTok: 300,
    imagesPerCreation: 1,
    mbPerImage: 3,
    reviewShare: 0.005,
    reviewMin: 2,
    opsFixed: 100,
    opsPerResto: 0.02,
    devMonthly: 500,
    genTries: 2,
    accept: 0.7,
  },
  moyen: {
    inTok: 3000,
    outTok: 600,
    imagesPerCreation: 2,
    mbPerImage: 5,
    reviewShare: 0.02,
    reviewMin: 4,
    opsFixed: 500,
    opsPerResto: 0.1,
    devMonthly: 1500,
    genTries: 3,
    accept: 0.5,
  },
  haut: {
    inTok: 6000,
    outTok: 1200,
    imagesPerCreation: 4,
    mbPerImage: 12,
    reviewShare: 0.08,
    reviewMin: 8,
    opsFixed: 1500,
    opsPerResto: 0.4,
    devMonthly: 4000,
    genTries: 6,
    accept: 0.3,
  },
};
const HOURLY = 30; // HYP : coût horaire d'une revue humaine, $
const RETENTION_MONTHS = 24; // HYP
const EGRESS = 0; // R2 : sortie gratuite (publié)
const frequencies = { mensuelle: 1, hebdomadaire: 4.33, '3 par semaine': 13, quotidienne: 30 };
const sizes = [1, 100, 1000, 10000];

export function cost(name, restaurants, creations, { generation = 0 } = {}) {
  const s = scenarios[name];
  const n = restaurants * creations;
  const analysis =
    (n * s.imagesPerCreation * (s.inTok * published.visionIn + s.outTok * published.visionOut)) /
    1e6;
  const classic = 0; // sur l'appareil
  const stored =
    restaurants * creations * s.imagesPerCreation * RETENTION_MONTHS * ((s.mbPerImage * 3) / 1024); // original + 2 dérivés, régime établi
  const storage = stored * published.r2GbMonth;
  const ops = n * s.imagesPerCreation * (3 * published.r2ClassA + 30 * published.r2ClassB);
  const human = ((n * s.reviewShare * s.reviewMin) / 60) * HOURLY;
  // part `generation` des créations avec génération : essais / taux d'acceptation
  const genCalls = (n * generation * s.genTries) / s.accept;
  const gen = genCalls * published.genImage[name];
  const genQC = (genCalls * (s.inTok * published.visionIn + s.outTok * published.visionOut)) / 1e6;
  const genHuman = ((n * generation * s.reviewMin) / 60) * HOURLY;
  const running = s.opsFixed + restaurants * s.opsPerResto + s.devMonthly;
  const variable = analysis + classic + storage + ops + EGRESS + human + gen + genQC + genHuman;
  return {
    analysis,
    storage,
    ops,
    human,
    gen: gen + genQC,
    genHuman,
    variable,
    running,
    total: variable + running,
  };
}

const f = (x) =>
  x >= 1000
    ? Math.round(x).toLocaleString('fr-FR')
    : x >= 10
      ? x.toFixed(0)
      : x >= 0.1
        ? x.toFixed(2)
        : x.toFixed(3);

for (const [label, opt] of [
  ['V1 sans génération', {}],
  ['avec génération sur 20 % des créations', { generation: 0.2 }],
]) {
  // eslint-disable-next-line no-console
  console.log(`\n### ${label}\n`);
  // eslint-disable-next-line no-console
  console.log(
    '| Restaurants | Fréquence | Variable bas | Variable moyen | Variable haut | Par restaurant (moyen, variable) | Par création (moyen, variable) | Total moyen avec exploitation |',
  );
  // eslint-disable-next-line no-console
  console.log('|---:|---|---:|---:|---:|---:|---:|---:|');
  for (const r of sizes)
    for (const [fq, c] of Object.entries(frequencies)) {
      const lo = cost('bas', r, c, opt),
        mi = cost('moyen', r, c, opt),
        hi = cost('haut', r, c, opt);
      // eslint-disable-next-line no-console
      console.log(
        `| ${r.toLocaleString('fr-FR')} | ${fq} | ${f(lo.variable)} | ${f(mi.variable)} | ${f(hi.variable)} | ${f(mi.variable / r)} | ${f(mi.variable / (r * c))} | ${f(mi.total)} |`,
      );
    }
}
// eslint-disable-next-line no-console
console.log('\n### Détail : 1 000 restaurants, hebdomadaire, moyen\n');
// eslint-disable-next-line no-console
for (const g of [0, 0.2])
  // eslint-disable-next-line no-console
  console.log(
    g,
    Object.fromEntries(
      Object.entries(cost('moyen', 1000, 4.33, { generation: g })).map(([k, v]) => [
        k,
        +v.toFixed(2),
      ]),
    ),
  );
// eslint-disable-next-line no-console
console.log('\n### Image générée exploitable (calcul + contrôle automatique + revue humaine)\n');
for (const name of Object.keys(scenarios)) {
  const s = scenarios[name];
  const call =
    published.genImage[name] +
    (s.inTok * published.visionIn + s.outTok * published.visionOut) / 1e6;
  const machine = (call * s.genTries) / s.accept,
    human = (s.reviewMin / 60) * HOURLY;
  // eslint-disable-next-line no-console
  console.log(
    name,
    'machine',
    machine.toFixed(3),
    'humain',
    human.toFixed(2),
    'total',
    (machine + human).toFixed(2),
  );
}
