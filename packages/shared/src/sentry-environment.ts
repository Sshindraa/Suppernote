/**
 * Hors production, chaque environnement a ses propres incidents. Sans cela, un bug vu d'abord en
 * staging et arrivant ensuite en production rejoint le même incident : Sentry ne le signale pas
 * comme nouveau. La production garde son regroupement habituel.
 */
export function groupSentryByEnvironment<T>(value: T): T {
  const event = value as { environment?: string; fingerprint?: string[] };
  if (event.environment && event.environment !== 'production') {
    event.fingerprint = [...(event.fingerprint ?? ['{{ default }}']), event.environment];
  }
  return value;
}
