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
