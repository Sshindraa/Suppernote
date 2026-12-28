/**
 * Mémoire 01 — agrégats du carnet par service et échéance.
 *
 * Ce module ne fait aucune recommandation et ne suggère aucune campagne. Il mesure ce que le
 * restaurant savait à trois échéances fixes avant un service ouvert, puis compare des services
 * comparables. Aucune identité client, réservation ou session n'est conservée.
 */

export const SERVICE_BOOK_DEADLINES = ['J_MINUS_2', 'J_MINUS_1', 'H_MINUS_2'] as const;
export type ServiceBookDeadline = (typeof SERVICE_BOOK_DEADLINES)[number];

/** Version de la définition des compteurs et de l'empreinte (à incrémenter si les règles changent). */
export const SERVICE_BOOK_DEFINITION_VERSION = 1;

/** Heure locale des échéances J−2 et J−1 (J−1 16 h n'est pas H−24). */
export const J_MINUS_DEADLINE_LOCAL_TIME = '16:00';
export const J_MINUS_2_DAYS_BEFORE = 2;
export const J_MINUS_1_DAYS_BEFORE = 1;

/** H−2 = deux heures réelles avant le début résolu du service. */
export const H_MINUS_2_HOURS = 2;

/** Tolérance de retard d'une lecture valide (proposition de départ : 5 minutes). */
export const SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS = 5 * 60;

/** Période de détection des mesures manquées après la tolérance (un tick de 5 min). */
export const SERVICE_BOOK_MISSED_DETECTION_SECONDS = 5 * 60;

/** Politique de comparaison V1 : 8 occurrences valides les plus récentes sur 12 semaines. */
export const SERVICE_BOOK_COMPARISON_WINDOW_WEEKS = 12;
export const SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES = 8;
export const SERVICE_BOOK_MIN_COMPARABLES_FOR_DESCRIPTIVE = 4;
export const SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON = 8;

/**
 * Rétention proposée pour le pilote : 84 jours de comparaison + 42 jours d'évaluation, comptés depuis
 * la date locale du service. Le 126e jour est gardé, le 127e efface.
 */
export const SERVICE_BOOK_RETENTION_DAYS = SERVICE_BOOK_COMPARISON_WINDOW_WEEKS * 7 + 42;

/**
 * Statuts des réservations comptés dans un instantané (règles partagées avec `service-context`) :
 * - confirmés : CONFIRMED + SEATED + HONORED, hors tests et hors passages spontanés (WALK_IN) ;
 * - en attente : PENDING, y compris validation humaine ou empreinte bancaire encore attendue ;
 * - jamais comptés : CANCELLED, NO_SHOW, FAILED, EXPIRED, tests, WALK_IN.
 * Un PENDING n'entre jamais dans les couverts confirmés.
 */
export const SERVICE_BOOK_COUNTED_CONFIRMED_STATES = ['CONFIRMED', 'SEATED', 'HONORED'] as const;
export const SERVICE_BOOK_PENDING_STATE = 'PENDING' as const;
