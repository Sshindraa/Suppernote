import { isValidE164Phone, normalizePhone } from '@suppernote/shared';

/** Ne jamais chercher un profil avec « anonymous », un numéro tronqué ou une valeur de repli. */
export function callerPhone(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || /[^0-9+\s().-]/.test(raw)) return;
  const normalized = normalizePhone(raw);
  return isValidE164Phone(normalized) ? normalized : undefined;
}

/** Coordonnée volontaire pour la réservation, jamais une preuve d'identité pour relire le CRM. */
export function declaredBookingPhone(text: string): string | undefined {
  return callerPhone(
    text.replace(
      /^(?:mon (?:numéro|téléphone)(?: de téléphone)?(?: est|,? c['’]est)?|vous pouvez me joindre au)\s*[: ,]?(?:le )?\s*/iu,
      '',
    ),
  );
}
