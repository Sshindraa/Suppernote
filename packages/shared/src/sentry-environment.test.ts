import { describe, expect, it } from 'vitest';
import { groupSentryByEnvironment } from './sentry-environment';

describe('regroupement Sentry par environnement', () => {
  it('garde la production dans son regroupement habituel', () => {
    expect(groupSentryByEnvironment({ environment: 'production' })).toEqual({
      environment: 'production',
    });
  });

  it('sépare le staging sans perdre un regroupement déjà choisi', () => {
    expect(groupSentryByEnvironment({ environment: 'staging' })).toEqual({
      environment: 'staging',
      fingerprint: ['{{ default }}', 'staging'],
    });
    expect(
      groupSentryByEnvironment({ environment: 'staging', fingerprint: ['dead-letter'] })
        .fingerprint,
    ).toEqual(['dead-letter', 'staging']);
  });
});
