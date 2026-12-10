import { logger } from '../logger/pino';
import type {
  NotificationChannel,
  NotificationProvider,
  NotificationSendResult,
} from '../queue/notification-idempotency';

/**
 * Destinataires réservés à la fiction : rien ne doit leur partir, quel que soit l'écran qui déclenche l'envoi.
 * - Téléphone : plage ARCEP « 06 39 98 xx xx », réservée aux œuvres de fiction et jamais attribuée
 *   (données de démo de `seed-demo-showcase`).
 * - E-mail : domaines réservés aux exemples (RFC 2606), jamais délivrables.
 */
export const FICTIONAL_RECIPIENT_REASON = 'FICTIONAL_RECIPIENT';

export function isFictionalPhone(phone: string): boolean {
  return /^\+3363998\d{4}$/.test(phone.replace(/[\s.-]/g, ''));
}

export function isReservedEmail(email: string): boolean {
  return /@(?:[^@]+\.)?example\.(?:com|net|org)$|\.(?:example|invalid|test)$/i.test(email.trim());
}

/**
 * Envoi ignoré, traité comme abouti : le fournisseur n'est pas appelé, et l'appelant ne relance pas
 * et ne range rien en échec (décision Hamza du 2026-12-10). Aucun identifiant de message.
 */
export function skipFictionalRecipient(
  provider: NotificationProvider,
  channel: NotificationChannel,
): NotificationSendResult {
  logger.info({ provider, channel, reason: FICTIONAL_RECIPIENT_REASON }, 'Notification skipped');
  return { outcome: 'success', provider, channel, reason: FICTIONAL_RECIPIENT_REASON };
}
