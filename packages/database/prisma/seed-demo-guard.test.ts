import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateShowcaseTarget } from './seed-demo-guard';

const LOCAL = 'postgresql://sokar:pw@localhost:5432/sokar';
const STAGING = 'postgresql://sokar:pw@localhost:5432/sokar_staging';
const laptop = { staging: false, machineHostname: 'MacBook-Pro.local' };

test('vitrine de démo : cibles acceptées', () => {
  assert.equal(evaluateShowcaseTarget({ DATABASE_URL: LOCAL }, laptop).allowed, true);
  assert.equal(
    evaluateShowcaseTarget(
      { DATABASE_URL: `${STAGING}?sslmode=disable` },
      { staging: true, machineHostname: 'suppernote' },
    ).allowed,
    true,
  );
});

test('vitrine de démo : production refusée', () => {
  // Base de prod sur le VPS : même URL que le poste local, seul le nom de machine les distingue.
  assert.equal(
    evaluateShowcaseTarget(
      { DATABASE_URL: LOCAL },
      { staging: false, machineHostname: 'suppernote' },
    ).allowed,
    false,
  );
  assert.equal(
    evaluateShowcaseTarget(
      { DATABASE_URL: LOCAL },
      { staging: true, machineHostname: 'suppernote' },
    ).allowed,
    false,
  );
  assert.equal(
    evaluateShowcaseTarget({ DATABASE_URL: LOCAL, NODE_ENV: 'production' }, laptop).allowed,
    false,
  );
  assert.equal(
    evaluateShowcaseTarget(
      { DATABASE_URL: 'postgresql://sokar:pw@db.suppernote.com:5432/sokar' },
      laptop,
    ).allowed,
    false,
  );
});

test('vitrine de démo : staging seulement sur option explicite', () => {
  assert.equal(evaluateShowcaseTarget({ DATABASE_URL: STAGING }, laptop).allowed, false);
  assert.equal(evaluateShowcaseTarget({ DATABASE_URL: undefined }, laptop).allowed, false);
});
