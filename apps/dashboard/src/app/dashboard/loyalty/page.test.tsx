import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import LoyaltyPage from './page';

const apiMocks = vi.hoisted(() => ({
  role: 'OWNER',
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({
    get: apiMocks.get,
    post: apiMocks.post,
    patch: apiMocks.patch,
  }),
}));

vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { role: apiMocks.role, name: 'Restaurant démo' } }),
}));
const benefit = {
  id: 'benefit-1',
  key: 'birthday-dessert',
  name: 'Dessert anniversaire',
  description: 'À servir avec le café.',
  rule: 'BIRTHDAY_MONTH',
  ruleValue: null,
  costCents: 500,
  currency: 'EUR',
  validityDays: 30,
  maxUsesPerCustomer: 1,
  status: 'ACTIVE',
  grantCount: 1,
};

const grant = {
  id: 'grant-1',
  benefitId: 'benefit-1',
  customerId: 'customer-1',
  reservationId: null,
  status: 'ISSUED',
  issuedAt: '2026-09-14T10:00:00.000Z',
  expiresAt: '2099-10-14T10:00:00.000Z',
  redeemedAt: null,
  voidedAt: null,
  redemptionNote: null,
  benefit: {
    key: 'birthday-dessert',
    name: 'Dessert anniversaire',
    costCents: 500,
    currency: 'EUR',
  },
  customerName: 'Alice Martin',
  phoneLast4: '1234',
};

const customers = [
  {
    id: 'customer-1',
    name: 'Alice Martin',
    phone: '+33601021234',
    isVip: false,
    notes: null,
    lastSeenAt: null,
  },
  {
    id: 'customer-2',
    name: 'Bob VIP',
    phone: '+33655667788',
    isVip: true,
    notes: null,
    lastSeenAt: null,
  },
];

describe('LoyaltyPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.role = 'OWNER';
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('loyalty/benefits')) return Promise.resolve({ data: [benefit] });
      if (path.startsWith('loyalty/grants')) return Promise.resolve({ data: [grant] });
      if (path.startsWith('customers')) return Promise.resolve({ data: customers, total: 2 });
      return Promise.resolve({ data: [] });
    });
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'loyalty/benefits') return Promise.resolve({ data: benefit });
      if (path === 'loyalty/grants') {
        return Promise.resolve({
          data: { ...grant, code: 'ABC123DEF456', replayed: false },
        });
      }
      if (path === 'loyalty/grants/grant-1/void') {
        return Promise.resolve({
          data: { ...grant, status: 'VOID', voidedAt: '2026-09-14T11:00:00.000Z' },
        });
      }
      return Promise.resolve({
        data: { ...grant, status: 'REDEEMED', redeemedAt: '2026-09-14T11:00:00.000Z' },
      });
    });
    apiMocks.patch.mockResolvedValue({ data: { ...benefit, status: 'INACTIVE' } });
  });

  async function tab(name: RegExp) {
    fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0 });
  }
  async function selectCustomer() {
    fireEvent.click(await screen.findByRole('button', { name: 'Offrir à un client' }));
    fireEvent.change(screen.getByLabelText('Rechercher un client'), { target: { value: 'Alice' } });
    fireEvent.click(await screen.findByRole('button', { name: /Alice Martin · •••• 1234/ }));
    expect(apiMocks.get).toHaveBeenCalledWith('customers?limit=8&offset=0&search=Alice');
    expect(screen.queryByText(/33601021234/)).toBeNull();
    return screen.getByRole('button', { name: 'Confirmer l’attribution' });
  }
  it('ouvre directement les modèles, conserve les brouillons et crée seulement sur demande', async () => {
    apiMocks.get.mockResolvedValue({ data: [] });
    render(<LoyaltyPage />);
    const name = await screen.findByLabelText('Nom de l’avantage');
    expect(name).toHaveValue('Café offert');
    expect(screen.queryByText('Taux d’utilisation')).toBeNull();
    expect(screen.queryByLabelText(/Référence interne|Réservation liée/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Nombre de visites requis'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: /Dessert offert/ }));
    expect(screen.getByLabelText('Qui peut en profiter ?')).toHaveValue('BIRTHDAY_MONTH');
    fireEvent.click(screen.getByRole('button', { name: /Apéritif offert/ }));
    expect(screen.getByLabelText('Qui peut en profiter ?')).toHaveValue('VIP');
    fireEvent.click(screen.getByRole('button', { name: /Café offert/ }));
    expect(screen.getByText('7 visites minimum')).toBeInTheDocument();
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Créer l’avantage' }));
    expect(await screen.findByRole('button', { name: 'Offrir à un client' })).toBeInTheDocument();
    expect(apiMocks.post).toHaveBeenCalledWith('loyalty/benefits', {
      name: 'Café offert',
      key: 'cafe-offert',
      description: null,
      rule: 'MIN_VISITS',
      ruleValue: 7,
      validityDays: 30,
      maxUsesPerCustomer: 1,
    });
  });
  it('charge le suivi sans télécharger le fichier client et permet une mise en pause', async () => {
    render(<LoyaltyPage />);
    expect(await screen.findByText('Dessert anniversaire')).toBeInTheDocument();
    expect(screen.getByText('Taux d’utilisation')).toBeInTheDocument();
    expect(screen.getAllByText(/5,00/).length).toBeGreaterThan(0);
    expect(apiMocks.get).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Mettre en pause' }));
    expect(await screen.findByText('En pause')).toBeInTheDocument();
    expect(apiMocks.patch).toHaveBeenCalledWith('loyalty/benefits/benefit-1', {
      status: 'INACTIVE',
    });
    expect(screen.queryByText('Offrir à un client')).toBeNull();
    await tab(/À utiliser/);
    expect(screen.getByRole('button', { name: 'Valider en salle' })).toBeEnabled();
  });
  it('crée un avantage avec des libellés métier et des valeurs par défaut', async () => {
    render(<LoyaltyPage />);
    await screen.findByRole('heading', { name: 'Fidélité' });

    fireEvent.click(await screen.findByRole('button', { name: 'Créer un avantage' }));
    fireEvent.change(screen.getByLabelText('Nom de l’avantage'), {
      target: { value: 'Café VIP' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Créer l’avantage' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('loyalty/benefits', {
        key: 'cafe-vip',
        name: 'Café VIP',
        description: null,
        rule: 'ANY',
        validityDays: 30,
        maxUsesPerCustomer: 1,
      }),
    );
    expect(await screen.findByText('Offrir à un client')).toBeInTheDocument();
  });

  it('convertit les montants en euros vers les centimes attendus par l’API', async () => {
    render(<LoyaltyPage />);
    await screen.findByRole('heading', { name: 'Fidélité' });

    fireEvent.click(await screen.findByRole('button', { name: 'Créer un avantage' }));
    fireEvent.change(screen.getByLabelText('Nom de l’avantage'), {
      target: { value: 'Menu fidélité' },
    });
    fireEvent.change(screen.getByLabelText('Qui peut en profiter ?'), {
      target: { value: 'MIN_ESTIMATED_SPEND' },
    });
    fireEvent.change(screen.getByLabelText('Dépense cumulée minimale (€)'), {
      target: { value: '100,50' },
    });
    fireEvent.change(screen.getByLabelText('Coût unitaire estimé (€)'), {
      target: { value: '8,50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Créer l’avantage' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('loyalty/benefits', {
        key: 'menu-fidelite',
        name: 'Menu fidélité',
        description: null,
        rule: 'MIN_ESTIMATED_SPEND',
        ruleValue: 10050,
        costCents: 850,
        validityDays: 30,
        maxUsesPerCustomer: 1,
      }),
    );
  });

  it('affiche le code une seule fois après confirmation et réutilise la clé en cas de panne', async () => {
    apiMocks.post.mockRejectedValueOnce(toApiError(503, {}));
    render(<LoyaltyPage />);
    const confirm = await selectCustomer();
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await screen.findByRole('alert');
    fireEvent.click(confirm);
    expect(await screen.findByText('ABC123DEF456')).toBeInTheDocument();
    expect(apiMocks.post).toHaveBeenCalledWith(
      'loyalty/grants',
      { benefitId: benefit.id, customerId: grant.customerId },
      { headers: { 'Idempotency-Key': expect.stringMatching(/^dashboard-/) } },
    );
    expect(apiMocks.post.mock.calls[0]).toEqual(apiMocks.post.mock.calls[1]);
    fireEvent.click(screen.getByText('J’ai noté le code'));
    expect(screen.queryByText('ABC123DEF456')).toBeNull();
    await tab(/Avantages/);
    expect(screen.getByText(/30 jours · 2 attributions/)).toBeInTheDocument();
  });
  it('ne compte pas une attribution rejouée deux fois', async () => {
    apiMocks.post.mockResolvedValueOnce({ data: { ...grant, replayed: true, code: null } });
    render(<LoyaltyPage />);
    fireEvent.click(await selectCustomer());
    expect(await screen.findByText(/avait déjà été attribué/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    await tab(/Avantages/);
    expect(screen.getByText(/30 jours · 1 attribution/)).toBeInTheDocument();
  });
  it('permet à l’équipe de valider le code en salle sans gérer les avantages', async () => {
    apiMocks.role = 'STAFF';
    render(<LoyaltyPage />);
    const redeem = await screen.findByRole('button', { name: 'Valider en salle' });
    expect(screen.queryByText('Créer un avantage')).toBeNull();
    expect(screen.queryByLabelText(/Autres actions/)).toBeNull();
    fireEvent.click(redeem);
    const submit = screen.getByRole('button', { name: 'Valider le code' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Code présenté par le client'), {
      target: { value: 'ABC123XYZ456' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('12 caractères');
    expect(submit).toBeDisabled();
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Code présenté par le client'), {
      target: { value: 'abc123 def456' },
    });
    fireEvent.click(submit);
    await screen.findByText('Aucun code en attente de validation.');
    expect(apiMocks.post).toHaveBeenCalledWith('loyalty/grants/grant-1/redeem', {
      code: 'ABC123DEF456',
    });
    await tab(/Historique/);
    expect(screen.getByText('Utilisé')).toBeInTheDocument();
    await tab(/Avantages/);
    expect(screen.queryByText('Offrir à un client')).toBeNull();
    expect(screen.queryByText('Mettre en pause')).toBeNull();
  });
  it('écarte les codes expirés avant le passage du traitement serveur', async () => {
    apiMocks.get
      .mockResolvedValueOnce([benefit])
      .mockResolvedValueOnce([{ ...grant, expiresAt: '2020-01-01' }]);
    render(<LoyaltyPage />);
    await tab(/À utiliser/);
    expect(screen.queryByText('Valider en salle')).toBeNull();
    await tab(/Historique/);
    expect(screen.getByText('Expiré')).toBeInTheDocument();
  });
  it('permet d’annuler une attribution en attente avec confirmation', async () => {
    render(<LoyaltyPage />);
    await screen.findByRole('heading', { name: 'Fidélité' });

    await tab(/À utiliser/);
    fireEvent.pointerDown(
      await screen.findByRole('button', {
        name: 'Autres actions pour Dessert anniversaire · Alice Martin',
      }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Annuler l’attribution' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/ne pourra plus être utilisé/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler l’attribution' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('loyalty/grants/grant-1/void', {}),
    );
    await screen.findByText('Aucun code en attente de validation.');
    await tab(/Historique/);
    expect(screen.getByText('Annulé')).toBeInTheDocument();
  });

  it('présente à l’équipe un état vide sans formulaire de gestion', async () => {
    apiMocks.role = 'STAFF';
    apiMocks.get.mockResolvedValue({ data: [] });
    render(<LoyaltyPage />);
    expect(await screen.findByText('Aucun avantage à valider')).toBeInTheDocument();
    expect(screen.queryByLabelText('Nom de l’avantage')).toBeNull();
    expect(screen.getByRole('button', { name: 'Actualiser' })).toBeEnabled();
  });
  it('présente les modèles au propriétaire du site de démo historique', async () => {
    vi.stubEnv('NEXT_PUBLIC_DEMO_RESTAURANT_ID', 'demo');
    vi.stubEnv('NEXT_PUBLIC_DEMO_STAGING', '1');
    try {
      apiMocks.role = 'ORG_MEMBER';
      apiMocks.get.mockResolvedValue({ data: [] });
      render(<LoyaltyPage />);
      expect(await screen.findByLabelText('Nom de l’avantage')).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('explique une attribution refusée et laisse choisir un autre client', async () => {
    apiMocks.post.mockRejectedValueOnce(
      toApiError(422, { error: 'LOYALTY_CUSTOMER_NOT_ELIGIBLE' }),
    );
    render(<LoyaltyPage />);
    fireEvent.click(await selectCustomer());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ce client ne remplit pas les conditions de cet avantage.',
    );
    fireEvent.click(screen.getByText('Changer'));
    expect(screen.getByLabelText('Rechercher un client')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('recherche par téléphone masqué sans inclure les avantages déjà utilisés', async () => {
    const items = Array.from({ length: 5 }, (_, i) => ({
      ...grant,
      id: String(i),
      phoneLast4: String(1110 + i),
    }));
    apiMocks.get
      .mockResolvedValueOnce([benefit])
      .mockResolvedValueOnce([...items, { ...grant, status: 'REDEEMED', phoneLast4: '1112' }]);
    render(<LoyaltyPage />);
    await tab(/À utiliser/);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '1112' } });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText(/•••• 1112/)).toBeInTheDocument();
  });
  it('propose les formules quand la fidélité est hors formule', async () => {
    apiMocks.get.mockRejectedValue(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<LoyaltyPage />);

    expect(await screen.findByRole('link', { name: 'Voir les formules' })).toHaveAttribute(
      'href',
      '/pricing',
    );
  });

  it('propose de réessayer après une panne, sans listes vides trompeuses', async () => {
    apiMocks.get.mockRejectedValue(toApiError(503, {}));
    render(<LoyaltyPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('momentanément indisponible');
    expect(screen.queryByText('Aucun avantage configuré.')).toBeNull();
    expect(screen.queryByLabelText('Nom de l’avantage')).toBeNull();
    expect(screen.getByRole('button', { name: /réessayer/i })).toBeInTheDocument();
  });
});
