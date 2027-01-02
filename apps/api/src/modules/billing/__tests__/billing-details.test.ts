import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeApp, getApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import { getBillingDetails, createBillingPortalSession } from '../billing.service';

const read = (globalThis as unknown as { __stripeRead: Record<string, ReturnType<typeof vi.fn>> })
  .__stripeRead;
const portal = (
  globalThis as unknown as { __stripeBillingPortalSessionCreate: ReturnType<typeof vi.fn> }
).__stripeBillingPortalSessionCreate;
const scope = { restaurantId: 'test-rest-1', accountId: 'test-account-1' };
const globals = globalThis as unknown as Record<string, ReturnType<typeof vi.fn>>;
const listConfigurations = globals.__stripeBillingPortalConfigurationList;
const createConfiguration = globals.__stripeBillingPortalConfigurationCreate;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STRIPE_SECRET_KEY = 'sk_test_unit';
  vi.mocked(db.restaurant.findUnique).mockResolvedValue({
    id: scope.restaurantId,
    accountId: scope.accountId,
  } as never);
  vi.mocked(db.restaurant.findFirst).mockResolvedValue({ id: 'primary-site' } as never);
  vi.mocked(db.restaurantAccountBilling.findUnique).mockResolvedValue({
    stripeCustomerId: 'cus_account',
    stripeSubscriptionId: 'sub_account',
  } as never);
  vi.mocked(db.restaurantBilling.findUnique).mockResolvedValue({
    stripeCustomerId: 'cus_site_wrong',
    stripeSubscriptionId: 'sub_wrong',
  } as never);
  read.customer.mockResolvedValue({
    id: 'cus_account',
    invoice_settings: {
      default_payment_method: {
        card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 },
        billing_details: { name: 'NEVER_RETURN' },
      },
    },
  });
  read.subscription.mockResolvedValue({
    id: 'sub_account',
    customer: 'cus_account',
    status: 'active',
    currency: 'eur',
    cancel_at_period_end: false,
    current_period_end: 1800000000,
    items: {
      data: [
        {
          quantity: 1,
          price: {
            id: 'price_existing',
            unit_amount: 19900,
            currency: 'eur',
            recurring: { interval: 'month', interval_count: 1 },
          },
        },
      ],
    },
  });
  read.invoices.mockResolvedValue({
    has_more: true,
    data: [
      {
        number: 'INV-1',
        created: 1790000000,
        status: 'paid',
        total: 19900,
        currency: 'eur',
        customer: 'cus_account',
        customer_email: 'NEVER_RETURN',
        invoice_pdf: 'https://pay.stripe.com/invoice/test/pdf',
        hosted_invoice_url: 'https://invoice.stripe.com/i/test',
      },
      { status: 'draft' },
    ],
  });
});
afterAll(closeApp);

describe('billing details, account isolation and portal flows', () => {
  it('uses the account anchor, returns only minimal payment/invoice data', async () => {
    const result = await getBillingDetails(scope);
    expect(read.customer).toHaveBeenCalledWith('cus_account', expect.anything());
    expect(read.subscription).toHaveBeenCalledWith('sub_account', expect.anything());
    expect(read.invoices).toHaveBeenCalledWith({ customer: 'cus_account', limit: 20 });
    expect(result.paymentMethod).toEqual({
      brand: 'visa',
      last4: '4242',
      expMonth: 12,
      expYear: 2030,
    });
    expect(result.subscription?.recurringAmount).toBe(19900);
    expect(result.invoices).toHaveLength(1);
    expect(result.hasMoreInvoices).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(
      /NEVER_RETURN|cus_account|sub_account|price_existing/,
    );
  });
  it('sums multiple subscription items and quantities without guessing mixed intervals', async () => {
    const subscription = {
      customer: 'cus_account',
      status: 'active',
      currency: 'eur',
      cancel_at_period_end: false,
      items: {
        data: [
          {
            quantity: 1,
            price: {
              unit_amount: 19900,
              currency: 'eur',
              recurring: { interval: 'month', interval_count: 1 },
            },
          },
        ],
      },
    };
    read.subscription.mockResolvedValue(subscription);
    subscription.items.data.push({
      quantity: 2,
      price: {
        unit_amount: 9900,
        currency: 'eur',
        recurring: { interval: 'month', interval_count: 1 },
      },
    });
    const multi = await getBillingDetails(scope);
    expect(multi.subscription?.recurringAmount).toBe(39700);
    expect(multi.subscription?.canUpdatePlan).toBe(false);
    subscription.items.data[1].price.recurring.interval = 'year';
    expect((await getBillingDetails(scope)).subscription?.recurringAmount).toBeNull();
  });
  it('announces the next debit from the Stripe preview, at the end of the period', async () => {
    read.preview.mockResolvedValueOnce({ amount_due: 25900, currency: 'eur' });
    const details = await getBillingDetails(scope);
    expect(details.subscription?.nextPayment).toEqual({
      amount: 25900,
      date: new Date(1800000000 * 1000).toISOString(),
    });
    expect(read.preview).toHaveBeenCalledWith({
      customer: 'cus_account',
      subscription: 'sub_account',
    });
  });
  it.each([
    ['canceled', false],
    ['active', true],
  ])('announces no debit for a %s subscription (cancelling: %s)', async (status, cancelling) => {
    const subscription = await (read.subscription as unknown as () => Promise<object>)();
    read.subscription.mockResolvedValueOnce({
      ...subscription,
      status,
      cancel_at_period_end: cancelling,
    });
    expect((await getBillingDetails(scope)).subscription?.nextPayment).toBeNull();
    expect(read.preview).not.toHaveBeenCalled();
  });
  it('still shows the page when the preview is unavailable', async () => {
    read.preview.mockRejectedValueOnce(new Error('stripe down'));
    expect((await getBillingDetails(scope)).subscription?.nextPayment).toBeNull();
  });
  it('reports a plan change scheduled for the end of the period', async () => {
    process.env.STRIPE_PRICE_ESSENTIAL_MONTHLY = 'price_em';
    const subscription = await (read.subscription as unknown as () => Promise<object>)();
    read.subscription.mockResolvedValueOnce({
      ...subscription,
      schedule: {
        phases: [
          { start_date: 1700000000, items: [{ price: 'price_other' }] },
          { start_date: 4100000000, items: [{ price: 'price_em' }] },
        ],
      },
    });
    const details = await getBillingDetails(scope);
    expect(details.subscription?.scheduledChange).toEqual({
      plan: 'essential',
      interval: 'month',
      date: new Date(4100000000 * 1000).toISOString(),
    });
    expect(details.subscription?.canUpdatePlan).toBe(false);
  });
  it('does not fall back to another site customer when the account row has none', async () => {
    vi.mocked(db.restaurantAccountBilling.findUnique).mockResolvedValue({
      stripeCustomerId: null,
    } as never);
    const result = await getBillingDetails(scope);
    expect(result.hasCustomer).toBe(false);
    expect(read.customer).not.toHaveBeenCalled();
  });
  it('rejects an inconsistent subscription/customer association', async () => {
    read.subscription.mockResolvedValueOnce({ customer: 'cus_other' });
    await expect(getBillingDetails(scope)).rejects.toThrow();
  });
  it('handles no payment method without leaking any customer object', async () => {
    read.customer.mockResolvedValueOnce({ invoice_settings: {} });
    expect((await getBillingDetails(scope)).hasPaymentMethod).toBe(false);
  });
  it.each(['payment_method', 'subscription_update', 'subscription_cancel'] as const)(
    'opens the %s flow in French and returns to Suppernote',
    async (intent) => {
      await createBillingPortalSession({ ...scope, intent, returnTo: 'billing' });
      expect(portal).toHaveBeenCalledWith(
        expect.objectContaining({
          customer: 'cus_account',
          locale: 'fr',
          return_url: expect.stringContaining('/dashboard/billing?billing=portal-return'),
          flow_data: expect.objectContaining({
            type: intent === 'payment_method' ? 'payment_method_update' : intent,
          }),
        }),
      );
    },
  );
  function catalogue() {
    process.env.STRIPE_PRICE_ESSENTIAL_MONTHLY = 'price_em';
    process.env.STRIPE_PRICE_ESSENTIAL_ANNUAL = 'price_ea';
    process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_pm';
    process.env.STRIPE_PRICE_PRO_ANNUAL = 'price_pa';
  }

  it('opens the portal with Suppernote settings: trial kept, quantity locked, downgrades deferred', async () => {
    catalogue();
    await createBillingPortalSession({ ...scope, intent: 'subscription_update' });
    const settings = createConfiguration.mock.calls[0][0];
    expect(settings.features.subscription_update).toMatchObject({
      default_allowed_updates: ['price'],
      trial_update_behavior: 'continue_trial',
      proration_behavior: 'create_prorations',
      schedule_at_period_end: {
        conditions: [{ type: 'decreasing_item_amount' }, { type: 'shortening_interval' }],
      },
    });
    const products = settings.features.subscription_update.products;
    expect(products.flatMap((product: { prices: string[] }) => product.prices)).toEqual([
      'price_em',
      'price_ea',
      'price_pm',
      'price_pa',
    ]);
    for (const product of products) {
      expect(product.adjustable_quantity).toEqual({ enabled: false });
    }
    expect(portal).toHaveBeenCalledWith(expect.objectContaining({ configuration: 'bpc_test' }));
  });

  it('reuses the settings already created for the same prices', async () => {
    catalogue();
    await createBillingPortalSession(scope);
    const { metadata } = createConfiguration.mock.calls[0][0];
    createConfiguration.mockClear();
    listConfigurations.mockResolvedValueOnce({ data: [{ id: 'bpc_existing', metadata }] });
    await createBillingPortalSession(scope);
    expect(createConfiguration).not.toHaveBeenCalled();
    expect(portal).toHaveBeenLastCalledWith(
      expect.objectContaining({ configuration: 'bpc_existing' }),
    );
  });

  it('never opens the default portal when the settings cannot be prepared', async () => {
    catalogue();
    createConfiguration.mockRejectedValueOnce(new Error('stripe down'));
    await expect(createBillingPortalSession(scope)).rejects.toThrow();
    expect(portal).not.toHaveBeenCalled();
  });

  it('uses the full portal when the subscription has its own payment method', async () => {
    read.subscription.mockResolvedValueOnce({ default_payment_method: 'pm_subscription' });
    await createBillingPortalSession({ ...scope, intent: 'payment_method', returnTo: 'billing' });
    expect(portal).toHaveBeenCalledWith(
      expect.not.objectContaining({ flow_data: expect.anything() }),
    );
  });
  it('rejects invoice requests without authentication', async () => {
    const response = await (await getApp()).inject({ method: 'GET', url: '/billing/details' });
    expect(response.statusCode).toBe(401);
  });
  it.each(['MANAGER', 'STAFF', 'READ_ONLY'])(
    'denies private billing details to %s',
    async (role) => {
      const response = await (
        await getApp()
      ).inject({
        method: 'GET',
        url: '/billing/details',
        headers: { authorization: 'Bearer test', 'x-test-site-role': role },
      });
      expect(response.statusCode).toBe(403);
      expect(read.customer).not.toHaveBeenCalled();
    },
  );
  it('marks private invoice responses no-store', async () => {
    const response = await (
      await getApp()
    ).inject({ method: 'GET', url: '/billing/details', headers: { authorization: 'Bearer test' } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('rejects client-supplied Stripe IDs and redirect targets', async () => {
    const response = await (
      await getApp()
    ).inject({
      method: 'POST',
      url: '/billing/portal-session',
      headers: { authorization: 'Bearer test' },
      payload: { customer: 'cus_other', returnTo: 'https://evil.example' },
    });
    expect(response.statusCode).toBe(400);
    expect(portal).not.toHaveBeenCalled();
  });
  it('returns an explicit provider failure without pretending invoices are empty', async () => {
    read.invoices.mockRejectedValueOnce(new Error('private provider error'));
    const response = await (
      await getApp()
    ).inject({ method: 'GET', url: '/billing/details', headers: { authorization: 'Bearer test' } });
    expect(response.statusCode).toBe(502);
    expect(response.body).not.toContain('private provider error');
  });
});
