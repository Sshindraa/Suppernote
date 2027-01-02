import type Stripe from 'stripe';

/** À incrémenter à chaque changement de règle : les réglages sont alors recréés chez Stripe. */
const VERSION = 'billing-v1';

/**
 * Réglages du portail Stripe tenus par le code, pas par le tableau de bord Stripe : ceux par
 * défaut mettaient fin à l'essai (débit immédiat) et laissaient choisir n'importe quelle quantité.
 */
export async function portalConfigurationId(stripe: Stripe, priceIds: string[]): Promise<string> {
  const signature = [VERSION, ...priceIds].join(':');
  const existing = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const match = existing.data.find((item) => item.metadata?.suppernote_portal === signature);
  if (match) return match.id;

  const byProduct = new Map<string, string[]>();
  for (const price of await Promise.all(priceIds.map((id) => stripe.prices.retrieve(id)))) {
    const product = typeof price.product === 'string' ? price.product : price.product.id;
    byProduct.set(product, [...(byProduct.get(product) ?? []), price.id]);
  }
  // `trial_update_behavior` et `adjustable_quantity` sont absents des types du SDK installé.
  const subscriptionUpdate = {
    enabled: byProduct.size > 0,
    default_allowed_updates: ['price'],
    proration_behavior: 'create_prorations',
    trial_update_behavior: 'continue_trial',
    products: [...byProduct].map(([product, prices]) => ({
      product,
      prices,
      adjustable_quantity: { enabled: false },
    })),
    // Une baisse de formule ou un retour au mensuel prend effet à l'échéance, sans avoir à rendre.
    schedule_at_period_end: {
      conditions: [{ type: 'decreasing_item_amount' }, { type: 'shortening_interval' }],
    },
  } as unknown as Stripe.BillingPortal.ConfigurationCreateParams.Features.SubscriptionUpdate;

  const created = await stripe.billingPortal.configurations.create({
    metadata: { suppernote_portal: signature },
    features: {
      customer_update: { enabled: true, allowed_updates: ['name', 'email', 'address', 'phone'] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: {
        enabled: true,
        mode: 'at_period_end',
        cancellation_reason: {
          enabled: true,
          options: ['too_expensive', 'switched_service', 'unused', 'other'],
        },
      },
      subscription_update: subscriptionUpdate,
    },
  });
  return created.id;
}
