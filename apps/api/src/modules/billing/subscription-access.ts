import type { Prisma } from '@prisma/client';
import { matches, type Rule } from '../restaurants/role-policy';
import { testBookingMode } from '../connect/test-booking';
import { db } from '../../shared/db/client';

/**
 * Essai obligatoire : un compte créé par inscription autonome (`subscriptionRequired`) n'exploite
 * le produit qu'avec un essai ou un abonnement en cours. Les autres comptes ne changent pas.
 */
// `past_due` : Stripe relance encore la carte, l'accès reste ouvert.
const LIVE_STATUSES = ['trialing', 'active', 'past_due'];
// La fin d'essai attend la confirmation de Stripe (abonnement payant ou supprimé) : un jour de
// marge avant de fermer si ce signal n'arrive pas.
const TRIAL_END_GRACE_MS = 24 * 60 * 60 * 1000;

export const SUBSCRIPTION_ACCESS_SELECT = {
  select: {
    subscriptionRequired: true,
    billing: {
      select: {
        subscriptionStatus: true,
        subscriptionCurrentPeriodEnd: true,
        subscriptionCancelAtPeriodEnd: true,
      },
    },
  },
} as const;

type AccessBilling = {
  subscriptionStatus?: string | null;
  subscriptionCurrentPeriodEnd?: Date | string | null;
  subscriptionCancelAtPeriodEnd?: boolean | null;
};
type AccessAccount =
  | { subscriptionRequired?: boolean; billing?: AccessBilling | null }
  | null
  | undefined;

/**
 * Échéance dépassée alors que le statut enregistré est resté ouvert (webhook perdu ou en retard).
 * Un abonnement actif qui se renouvelle n'expire pas ici : Stripe le passe en `past_due`.
 */
function isExpired(billing: AccessBilling, now: Date): boolean {
  const { subscriptionStatus: status, subscriptionCurrentPeriodEnd: end } = billing;
  if (!end || status === 'past_due') return false;
  const canceling = billing.subscriptionCancelAtPeriodEnd === true;
  if (status !== 'trialing' && !canceling) return false;
  return new Date(end).getTime() < now.getTime() - (canceling ? 0 : TRIAL_END_GRACE_MS);
}

export function isSubscriptionMissing(account: AccessAccount, now = new Date()): boolean {
  if (account?.subscriptionRequired !== true) return false;
  const billing = account.billing;
  return (
    !billing || !LIVE_STATUSES.includes(billing.subscriptionStatus ?? '') || isExpired(billing, now)
  );
}

/**
 * Numéro Suppernote : un compte inscrit seul ne l'obtient qu'une fois son abonnement payé, jamais à
 * l'inscription, pendant l'essai ou avec un paiement en échec. Les autres comptes ne changent pas.
 */
export function awaitsFirstPayment(account: AccessAccount): boolean {
  return account?.subscriptionRequired === true && account.billing?.subscriptionStatus !== 'active';
}

/**
 * Créneaux et bouton « Réserver » montrés au public : fermés sans abonnement, sauf lien de test
 * signé, pour que le restaurateur essaie son parcours avant de démarrer son essai.
 */
export function isBookingClosed(
  restaurant: { id: string; account?: AccessAccount },
  testBookingToken?: unknown,
): boolean {
  if (!isSubscriptionMissing(restaurant.account)) return false;
  const token = typeof testBookingToken === 'string' ? testBookingToken : undefined;
  return testBookingMode(token, restaurant.id) !== true;
}

/** La même règle en requête, pour les listes publiques et MCP. À placer dans un `AND`. */
export function subscriptionAccessWhere(now = new Date()): Prisma.RestaurantWhereInput {
  const billing: Prisma.RestaurantAccountBillingWhereInput = {
    OR: [
      { subscriptionStatus: 'past_due' },
      { subscriptionStatus: { in: LIVE_STATUSES }, subscriptionCurrentPeriodEnd: null },
      { subscriptionStatus: 'active', subscriptionCancelAtPeriodEnd: false },
      {
        subscriptionStatus: { in: LIVE_STATUSES },
        subscriptionCurrentPeriodEnd: { gte: now },
      },
      {
        subscriptionStatus: 'trialing',
        subscriptionCancelAtPeriodEnd: false,
        subscriptionCurrentPeriodEnd: { gte: new Date(now.getTime() - TRIAL_END_GRACE_MS) },
      },
    ],
  };
  return {
    OR: [
      { accountId: null },
      { account: { is: { subscriptionRequired: false } } },
      { account: { is: { billing: { is: billing } } } },
    ],
  };
}

export async function lacksSubscription(accountId: string | undefined): Promise<boolean> {
  if (!accountId) return false;
  return isSubscriptionMissing(
    await db.restaurantAccount.findUnique({
      where: { id: accountId },
      ...SUBSCRIPTION_ACCESS_SELECT,
    }),
  );
}

/**
 * Écritures permises sans abonnement : configurer avant l'essai, souscrire, exercer ses droits et
 * honorer ce que des clients ont déjà réservé ou payé. Tout le reste est fermé par défaut : une
 * nouvelle route l'est donc aussi tant qu'on ne l'ajoute pas ici.
 */
export const WITHOUT_SUBSCRIPTION_RULES: readonly Rule[] = [
  // Compte et facturation.
  { path: '/api/auth/sync' },
  { path: '/billing', below: true },
  // Mise en route.
  { path: '/restaurant/onboarding', below: true },
  { path: '/api/restaurant/onboarding', below: true },
  { path: '/restaurant/line', below: true },
  { path: '/api/restaurant/line', below: true },
  { path: '/restaurant/test-booking-link' },
  { methods: ['PATCH'], path: '/restaurants/:id' },
  { path: '/restaurants/:id/connect', below: true },
  { path: '/api/restaurants/:id/connect', below: true },
  { path: '/restaurants/:id/images', below: true },
  { path: '/api/restaurants/:id/images', below: true },
  { path: '/restaurants/:id/personality' },
  { path: '/api/agentic/exposure-settings' },
  { path: '/api/agentic/opt-in' },
  // Données personnelles et retrait d'accès.
  { path: '/api/rgpd', below: true },
  { path: '/crm/customers/:id/export', below: true },
  { path: '/crm/privacy' },
  { methods: ['DELETE'], path: '/crm/customers/:id/marketing-permissions/:channel' },
  { methods: ['DELETE'], path: '/calls/:id' },
  { methods: ['DELETE'], path: '/team/members/:userId' },
  { methods: ['DELETE'], path: '/team/invitations/:invitationId' },
  { methods: ['DELETE'], path: '/restaurants/sites/:id/members/:clerkUserId' },
  { methods: ['DELETE'], path: '/api/agentic/mcp-clients/:id' },
  // Réservations, paiements et cartes déjà pris.
  { methods: ['PATCH', 'DELETE'], path: '/reservations/:id' },
  { path: '/reservations/:id/confirm' },
  { path: '/reservations/:id/no-show' },
  { path: '/reservations/:id/staff-modification' },
  { path: '/reservations/:id/payment/refund' },
  { path: '/reservations/:id/payment/expire' },
  { methods: ['PATCH'], path: '/restaurants/:id/floor-plan/reservations', below: true },
  { methods: ['DELETE'], path: '/restaurants/:id/waiting-list/:entryId' },
  { path: '/restaurants/:id/gift-cards/:giftCardId/redeem' },
  { path: '/restaurants/:id/gift-cards/:giftCardId/cancel' },
  { path: '/restaurants/:id/gift-cards/:giftCardId/operations', below: true },
  { path: '/restaurants/:id/gift-cards/operations/lookup' },
  { path: '/loyalty/grants/:id/redeem' },
  { path: '/event-orders/:id/cancel' },
  { path: '/event-orders/:id/refund' },
  { path: '/event-tickets/:id/check-in' },
  { path: '/event-tickets/check-in' },
  { path: '/experience-reservations/:id/cancel' },
];

export function isAllowedWithoutSubscription(method: string, route: string | undefined): boolean {
  const verb = method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(verb)) return true;
  return (
    route !== undefined && WITHOUT_SUBSCRIPTION_RULES.some((rule) => matches(rule, verb, route))
  );
}

export const SUBSCRIPTION_REQUIRED_MESSAGE =
  'Démarrez votre essai gratuit ou choisissez une formule pour utiliser Suppernote.';
