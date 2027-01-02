import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BillingPage, stripeDocumentUrl } from './billing-page';
import type { BillingDetails, BillingStatus } from '@/types/api';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  orgId: 'org_1',
  role: 'OWNER',
  siteId: 'site_1',
  refresh: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ useApi: () => mocks }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    accountId: 'account_1',
    status: 'ready',
    activeSite: { role: mocks.role },
    activeSiteId: mocks.siteId,
  }),
}));
vi.mock('./trial', () => ({
  useBillingStatus: () => ({ refresh: mocks.refresh }),
  TrialTrack: () => <p>Calendrier de votre essai</p>,
  TrialRecap: () => <p>Bilan de votre essai</p>,
}));

let status: BillingStatus;
let details: BillingDetails;
let assign: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.orgId = 'org_1';
  mocks.role = 'OWNER';
  status = {
    plan: 'essential',
    subscriptionStatus: 'active',
    billingInterval: 'monthly',
    currentPeriodEnd: '2026-11-21T00:00:00Z',
    cancelAtPeriodEnd: false,
    entitledSiteCount: 1,
    accountScoped: true,
  };
  details = {
    hasCustomer: true,
    hasPaymentMethod: true,
    subscription: {
      status: 'active',
      canUpdatePlan: true,
      plan: 'essential',
      recurringAmount: 19900,
      currency: 'eur',
      interval: 'month',
      intervalCount: 1,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: status.currentPeriodEnd,
      nextPayment: { amount: 19900, date: '2026-11-21T00:00:00Z' },
      scheduledChange: null,
    },
    paymentMethod: { brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 },
    invoices: [
      {
        number: 'INV-001',
        createdAt: '2026-10-21T12:00:00Z',
        status: 'paid',
        total: 19900,
        currency: 'eur',
        pdfUrl: 'https://pay.stripe.com/invoice/test/pdf',
        hostedUrl: null,
      },
    ],
    hasMoreInvoices: false,
  };
  mocks.get.mockImplementation(async (path: string) =>
    path === 'billing/status' ? status : details,
  );
  mocks.post.mockResolvedValue({ url: 'https://billing.stripe.com/p/test' });
  window.history.replaceState({}, '', '/dashboard/billing');
  assign = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

function stubNavigation() {
  vi.stubGlobal('window', {
    ...window,
    document: window.document,
    location: { assign, search: '', pathname: '/dashboard/billing' },
    history: { replaceState: vi.fn() },
    setInterval: window.setInterval.bind(window),
    clearInterval: window.clearInterval.bind(window),
  });
}

const row = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement!;

describe('Mon abonnement', () => {
  it('shows real billing amount, masked card and downloadable invoice inside Suppernote', async () => {
    render(<BillingPage />);
    expect(await screen.findByRole('heading', { name: 'Mon abonnement' })).toBeInTheDocument();
    expect(screen.getByText('visa ···· 4242')).toBeInTheDocument();
    expect(screen.getByText('Payée')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Télécharger la facture INV-001' })).toHaveAttribute(
      'href',
      details.invoices[0].pdfUrl,
    );
    expect(row('Aujourd’hui')).toHaveTextContent('Rien à payer');
    expect(row('Prochain paiement')).toHaveTextContent(/199,00\s€.*21 novembre 2026/);
    expect(screen.getByRole('button', { name: 'Annuel · −10 %' })).toBeInTheDocument();
  });
  it('renders the account summary while Stripe is still loading', async () => {
    mocks.get.mockImplementation((path: string) =>
      path === 'billing/status' ? Promise.resolve(status) : new Promise(() => {}),
    );
    render(<BillingPage />);
    expect(await screen.findByRole('heading', { name: 'Mon abonnement' })).toBeInTheDocument();
    expect(screen.getByText('Abonnement actif')).toBeInTheDocument();
    expect(screen.queryByText('Aucun moyen de paiement enregistré.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Vos factures apparaîtront/)).not.toBeInTheDocument();
  });
  it('does not offer an unsupported plan change for a multi-item subscription', async () => {
    details.subscription!.canUpdatePlan = false;
    render(<BillingPage />);
    await screen.findByText('INV-001');
    expect(screen.queryByRole('button', { name: 'Modifier la formule' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Passer à/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'hello@suppernote.com' })).toHaveAttribute(
      'href',
      'mailto:hello@suppernote.com',
    );
  });
  it('offers the other plan only, and never a dead end for several establishments', async () => {
    stubNavigation();
    render(<BillingPage />);
    await screen.findByText('INV-001');
    expect(screen.queryByRole('button', { name: /Passer à Essential/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Passer à Multi/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nous écrire' })).toHaveAttribute(
      'href',
      'mailto:hello@suppernote.com',
    );
    fireEvent.click(screen.getByRole('button', { name: /Passer à Pro/ }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('billing/portal-session', {
        intent: 'subscription_update',
        returnTo: 'billing',
      }),
    );
  });
  it('says what to pay today after a refused card', async () => {
    details.subscription!.status = 'past_due';
    details.invoices[0].status = 'open';
    render(<BillingPage />);
    await screen.findByText('INV-001');
    expect(row('Aujourd’hui')).toHaveTextContent(/199,00\s€ à régler/);
  });
  it('announces no further debit once cancellation is scheduled', async () => {
    details.subscription!.cancelAtPeriodEnd = true;
    details.subscription!.nextPayment = null;
    render(<BillingPage />);
    await screen.findByText('INV-001');
    expect(row('Prochain paiement')).toHaveTextContent('Aucun prélèvement à venir');
    expect(screen.getByText(/jusqu’au 21 novembre 2026/)).toBeInTheDocument();
  });
  it('shows a plan change already scheduled instead of asking to contact the team', async () => {
    details.subscription!.canUpdatePlan = false;
    details.subscription!.scheduledChange = {
      plan: 'pro',
      interval: 'year',
      date: '2026-11-21T00:00:00Z',
    };
    render(<BillingPage />);
    await screen.findByText('INV-001');
    expect(screen.getByText(/passera à Pro, payée à l’année, le 21 novembre 2026/)).toBeDefined();
    expect(screen.queryByRole('link', { name: 'hello@suppernote.com' })).not.toBeInTheDocument();
  });
  it('does not request or display private billing for a manager', async () => {
    mocks.role = 'MANAGER';
    render(<BillingPage />);
    await screen.findByRole('heading', { name: 'Mon abonnement' });
    expect(mocks.get).not.toHaveBeenCalledWith('billing/details', expect.anything());
    expect(screen.queryByText('4242', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gérer l’abonnement' })).not.toBeInTheDocument();
  });
  it('offers a retry for a Stripe outage and does not invent an empty invoice list', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === 'billing/details') throw new Error('Stripe offline');
      return status;
    });
    render(<BillingPage />);
    await screen.findByRole('heading', { name: 'Mon abonnement' });
    expect(
      screen.getAllByText(/informations de paiement sont momentanément indisponibles/),
    ).toHaveLength(2);
    expect(screen.queryByText(/Vos factures apparaîtront/)).not.toBeInTheDocument();
    mocks.get.mockImplementation(async (path: string) =>
      path === 'billing/status' ? status : details,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Réessayer' })[0]);
    expect(await screen.findByText('INV-001')).toBeInTheDocument();
  });
  it('opens the payment method flow with no client-supplied customer ID', async () => {
    stubNavigation();
    render(<BillingPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mettre à jour' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/test'));
    expect(mocks.post).toHaveBeenCalledWith('billing/portal-session', {
      intent: 'payment_method',
      returnTo: 'billing',
    });
  });
  it('opens cancellation confirmation without canceling directly', async () => {
    stubNavigation();
    render(<BillingPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Gérer la résiliation/ }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('billing/portal-session', {
        intent: 'subscription_cancel',
        returnTo: 'billing',
      }),
    );
  });
  it('shows a trial, its actual end date, and the missing payment method', async () => {
    status.subscriptionStatus = 'trialing';
    status.trial = { startedAt: '2026-10-21', endsAt: '2026-11-04', totalDays: 14, daysLeft: 14 };
    details.subscription!.status = 'trialing';
    details.subscription!.currentPeriodEnd = '2026-11-04';
    details.hasPaymentMethod = false;
    details.paymentMethod = null;
    details.invoices = [];
    render(<BillingPage />);
    expect(await screen.findByText('Essai gratuit')).toBeInTheDocument();
    await screen.findByRole('button', { name: /Ajouter un moyen de paiement/ });
    expect(row('Aujourd’hui')).toHaveTextContent('Rien à payer');
    expect(row('Prochain paiement')).toHaveTextContent(/Sans carte.*rien n’est débité/);
    expect(
      screen.getByRole('button', { name: /Ajouter un moyen de paiement/ }),
    ).toBeInTheDocument();
  });
  it('does not trust a forged success query parameter as a paid subscription', async () => {
    window.history.replaceState({}, '', '/dashboard/billing?billing=success');
    status.subscriptionStatus = 'canceled';
    details.subscription!.status = 'canceled';
    render(<BillingPage />);
    expect(await screen.findByText('Abonnement terminé')).toBeInTheDocument();
    expect(screen.queryByText('Abonnement actif')).not.toBeInTheDocument();
  });
  it('explique le transfert 7 jours quand l’abonnement est terminé', async () => {
    status.suspended = true;
    status.subscriptionStatus = 'canceled';
    details.subscription!.status = 'canceled';
    render(<BillingPage />);
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(alert).toHaveTextContent(/7 jours/));
    expect(alert).toHaveTextContent(/transférés vers votre ligne de restaurant/);
    expect(alert).toHaveTextContent(/réactiver immédiatement l’assistant/);
    expect(screen.queryByText(/ne répond plus/)).toBeNull();
  });
  it('renvoie au propriétaire quand le rôle n’est pas OWNER', async () => {
    mocks.role = 'MANAGER';
    status.suspended = true;
    status.subscriptionStatus = 'canceled';
    details.subscription!.status = 'canceled';
    render(<BillingPage />);
    const alert = await screen.findByRole('alert');
    await waitFor(() =>
      expect(alert).toHaveTextContent(/Le propriétaire du compte doit choisir une formule/),
    );
    expect(alert).not.toHaveTextContent(/réactiver immédiatement/);
  });
  it('clears invoice data when the account changes and ignores the previous pending response', async () => {
    const view = render(<BillingPage />);
    await screen.findByText('INV-001');
    mocks.orgId = 'org_2';
    let resolveDetails!: (value: BillingDetails) => void;
    mocks.get.mockImplementation((path: string) =>
      path === 'billing/status'
        ? Promise.resolve(status)
        : new Promise((resolve) => {
            resolveDetails = resolve;
          }),
    );
    view.rerender(<BillingPage />);
    expect(screen.queryByText('INV-001')).not.toBeInTheDocument();
    resolveDetails({ ...details, invoices: [] });
    await screen.findByText(/Vos factures apparaîtront/);
  });
  it('starts checkout for the chosen offer and annual cadence without creating a second trial', async () => {
    status.subscriptionStatus = 'canceled';
    details.subscription!.status = 'canceled';
    mocks.post.mockResolvedValue({ url: 'https://checkout.stripe.com/c/pay/test' });
    stubNavigation();
    render(<BillingPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Annuel/ }));
    fireEvent.click(screen.getByRole('button', { name: /Choisir Pro/ }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('billing/checkout-session', {
        plan: 'pro',
        billing: 'annual',
        returnTo: 'billing',
      }),
    );
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/test');
  });
  it('says what is missing when the trial cannot start before setup', async () => {
    status.subscriptionStatus = null;
    details.subscription = null;
    mocks.post.mockRejectedValue(
      Object.assign(new Error('Ajoutez vos horaires, vos tables et vos règles.'), {
        code: 'BILLING_SETUP_INCOMPLETE',
      }),
    );
    render(<BillingPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Choisir Pro/ }));
    expect(await screen.findByText(/Ajoutez vos horaires/)).toBeInTheDocument();
  });
  it('handles action errors and permits a retry', async () => {
    mocks.post.mockRejectedValueOnce(new Error('failed'));
    render(<BillingPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mettre à jour' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Impossible d’ouvrir la page de paiement',
    );
    expect(screen.getByRole('button', { name: 'Mettre à jour' })).toBeEnabled();
  });
});

describe('invoice documents', () => {
  it.each([
    'javascript:alert(1)',
    'https://evil.example/file',
    'https://pay.stripe.com.evil.example/pdf',
    'http://pay.stripe.com/pdf',
  ])('rejects %s', (url) => expect(stripeDocumentUrl(url)).toBeUndefined());
});
