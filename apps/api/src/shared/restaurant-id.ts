/**
 * Identifiant d'un restaurant : le premier établissement d'un compte reprend son organisation Clerk
 * (`org_…`), les suivants et les anciens sont des UUID. Les deux restent valides.
 */
export const RESTAURANT_ID_PATTERN =
  /^(?:org_[A-Za-z0-9]{1,64}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
