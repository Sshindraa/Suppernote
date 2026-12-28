/**
 * Qui a le droit d'envoyer. `MARKETING_SENDS_ENABLED` reste exigé, et ne suffit pas : il faut soit un
 * essai, soit l'ouverture à tous demandée par `MARKETING_SENDS_ALL_RESTAURANTS=true`. Une ligne
 * d'essai effacée par accident ferme donc les envois au lieu de les ouvrir à toute la plateforme.
 *
 * L'essai s'ouvre par `MARKETING_PILOT_RESTAURANT_ID`. Dès que la ligne est posée, même vide, seul ce
 * restaurant envoie, par e-mail, aux adresses de `MARKETING_RECIPIENT_ALLOWLIST` ; un réglage manquant,
 * une seule entrée illisible, ou l'ouverture à tous laissée active n'autorisent personne.
 */
import { normalizeCustomerEmail } from '../customers/customer-crm.service';

type Environment = Record<string, string | undefined>;

const openToAll = (environment: Environment) =>
  environment.MARKETING_SENDS_ALL_RESTAURANTS === 'true';

/** `undefined` : pas d'essai. `null` : essai demandé, réglages inutilisables. */
export function marketingPilot(
  environment: Environment = process.env,
): { restaurantId: string; recipients: Set<string> } | null | undefined {
  const restaurantId = environment.MARKETING_PILOT_RESTAURANT_ID?.trim();
  if (restaurantId === undefined) return undefined;
  if (openToAll(environment)) return null;
  const recipients = new Set<string>();
  for (const entry of (environment.MARKETING_RECIPIENT_ALLOWLIST ?? '').split(',')) {
    const email = normalizeCustomerEmail(entry);
    if (!email) return null;
    recipients.add(email);
  }
  return /^[\w-]+$/.test(restaurantId) ? { restaurantId, recipients } : null;
}

/** Vrai quand cet envoi n'est autorisé ni par l'essai en cours ni par l'ouverture à tous. */
export function outsideMarketingPilot(
  restaurantId: string,
  channel: string,
  environment: Environment = process.env,
): boolean {
  const pilot = marketingPilot(environment);
  if (pilot === undefined) return !openToAll(environment);
  return pilot?.restaurantId !== restaurantId || channel !== 'EMAIL';
}

/** Les envois par e-mail sont-ils ouverts pour ce restaurant ? */
export function marketingSendsOpen(
  restaurantId: string,
  environment: Environment = process.env,
): boolean {
  return (
    environment.MARKETING_SENDS_ENABLED === 'true' &&
    !outsideMarketingPilot(restaurantId, 'EMAIL', environment)
  );
}
