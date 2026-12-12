import { logger } from '../../../shared/logger/pino';
import { voiceActiveSessionsGauge } from '../../../shared/observability/metrics';

/**
 * Délai laissé aux appels en cours à l'arrêt de l'API (doit rester sous `kill_timeout` de PM2).
 * Couvre un appel de réservation entier : les nouveaux appels sont refusés pendant ce temps.
 */
export const VOICE_SHUTDOWN_GRACE_MS = 150_000;

let draining = false;

/** Vrai dès que l'arrêt a commencé : un nouvel appel serait coupé, il reçoit le message d'occupation. */
export function isVoiceDraining(): boolean {
  return draining;
}

export async function activeVoiceSessions(): Promise<number> {
  const { values } = await voiceActiveSessionsGauge.get();
  return values[0]?.value ?? 0;
}

/**
 * Attend la fin des appels vocaux avant de fermer l'API (sessions en mémoire : fermer les coupe),
 * sans en accepter de nouveaux.
 * Rend le nombre d'appels encore actifs à l'échéance, 0 si tout est terminé.
 */
export async function waitForVoiceCallsToEnd(
  options: {
    graceMs?: number;
    pollMs?: number;
    activeCount?: () => Promise<number>;
  } = {},
): Promise<number> {
  const {
    graceMs = VOICE_SHUTDOWN_GRACE_MS,
    pollMs = 500,
    activeCount = activeVoiceSessions,
  } = options;
  draining = true;
  const deadline = Date.now() + graceMs;
  let active = await activeCount();
  if (active > 0)
    logger.info({ active, graceMs }, '[shutdown] waiting for live voice calls to end');
  while (active > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    active = await activeCount();
  }
  if (active > 0) logger.warn({ active }, '[shutdown] voice calls still live at deadline, closing');
  return active;
}
