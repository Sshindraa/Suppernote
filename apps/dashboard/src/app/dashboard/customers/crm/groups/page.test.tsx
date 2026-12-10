import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-error';
import CustomerGroupsPage from './page';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({ ...apiMocks, orgId: 'org_test_123' }),
}));

const suggestion = {
  phoneLast4: '5678',
  customers: [
    {
      customerId: 'local-1',
      restaurantId: 'site-1',
      restaurantName: 'Site Bastille',
      customerName: 'Alice Martin',
      groupId: null,
    },
    {
      customerId: 'other-1',
      restaurantId: 'site-2',
      restaurantName: 'Site Opéra',
      customerName: 'A. Martin',
      groupId: null,
    },
  ],
};

const detail = {
  id: 'group-1',
  name: 'Alice Martin',
  consentStatus: 'OPTED_IN',
  memberCount: 2,
  summary: {
    siteCount: 2,
    visits365d: 6,
    noShows365d: 1,
    covers365d: 14,
    spend365d: '390.50',
    lastVisitAt: '2026-12-01T20:00:00.000Z',
  },
  members: [
    {
      customerId: 'local-1',
      restaurantId: 'site-1',
      restaurantName: 'Site Bastille',
      customerName: 'Alice Martin',
      phoneLast4: '5678',
      visits365d: 4,
    },
    {
      customerId: 'other-1',
      restaurantId: 'site-2',
      restaurantName: 'Site Opéra',
      customerName: 'A. Martin',
      phoneLast4: '5678',
      visits365d: 2,
    },
  ],
};

function mockLoad(options: { suggestions?: unknown[]; groups?: unknown[] } = {}) {
  apiMocks.get.mockImplementation(async (path: string) => {
    if (path === 'entitlements') {
      return { restaurantId: 'site-1', capabilities: { 'customers.group': true } };
    }
    if (path === 'customer-groups') return { data: options.groups ?? [] };
    if (path === 'customer-groups/suggestions') return { data: options.suggestions ?? [] };
    if (path === 'customer-groups/group-1') return { data: detail };
    throw new Error(`unexpected ${path}`);
  });
}

describe('CustomerGroupsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the empty states', async () => {
    mockLoad();
    render(<CustomerGroupsPage />);

    expect(await screen.findByText(/Aucun client de ce restaurant/)).toBeInTheDocument();
    expect(screen.getByText(/Aucun groupe pour l’instant/)).toBeInTheDocument();
  });

  it('creates a group only after the customer consent is ticked', async () => {
    mockLoad({ suggestions: [suggestion] });
    apiMocks.post
      .mockResolvedValueOnce({ data: { id: 'group-1' } })
      .mockResolvedValueOnce({ data: {} });
    render(<CustomerGroupsPage />);

    fireEvent.click(await screen.findByRole('button', { name: /Créer un groupe pour ce client/ }));
    const create = screen.getByRole('button', { name: 'Créer le groupe' });
    expect(create).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(create);

    await waitFor(() => expect(apiMocks.post).toHaveBeenCalledTimes(2));
    expect(apiMocks.post).toHaveBeenNthCalledWith(
      1,
      'customer-groups',
      { name: 'Alice Martin', consentStatus: 'OPTED_IN' },
      expect.objectContaining({ headers: expect.any(Object) }),
    );
    expect(apiMocks.post).toHaveBeenNthCalledWith(2, 'customer-groups/group-1/members', {
      customerId: 'local-1',
      source: 'PHONE_MATCH',
    });
    expect(await screen.findByText(/Groupe créé/)).toBeInTheDocument();
  });

  it('joins the group the other restaurant already created', async () => {
    mockLoad({
      suggestions: [
        {
          ...suggestion,
          customers: [suggestion.customers[0], { ...suggestion.customers[1], groupId: 'group-9' }],
        },
      ],
    });
    apiMocks.post.mockResolvedValue({ data: {} });
    render(<CustomerGroupsPage />);

    fireEvent.click(await screen.findByRole('button', { name: /Ajouter au groupe existant/ }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('customer-groups/group-9/members', {
        customerId: 'local-1',
        source: 'PHONE_MATCH',
      }),
    );
  });

  it('shows the multi-site summary and lets the site remove only its own card', async () => {
    mockLoad({
      groups: [{ id: 'group-1', name: 'Alice Martin', consentStatus: 'OPTED_IN', memberCount: 2 }],
    });
    render(<CustomerGroupsPage />);

    fireEvent.click(await screen.findByRole('button', { name: /Alice Martin/ }));

    expect(await screen.findByText('Sur 12 mois, tous restaurants')).toBeInTheDocument();
    expect(screen.getByText(/390,50/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Retirer/ })).toHaveLength(1);
  });

  it('shows the standard lock card while the feature is closed', async () => {
    apiMocks.get.mockRejectedValue(
      new ApiError('Service unavailable', 503, 'CUSTOMER_GROUPS_DISABLED'),
    );
    render(<CustomerGroupsPage />);

    expect(await screen.findByLabelText('Clients du groupe')).toBeInTheDocument();
    expect(screen.queryByText('À rapprocher')).not.toBeInTheDocument();
  });

  it('translates an API conflict into French', async () => {
    mockLoad({
      suggestions: [
        {
          ...suggestion,
          customers: [suggestion.customers[0], { ...suggestion.customers[1], groupId: 'group-9' }],
        },
      ],
    });
    apiMocks.post.mockRejectedValue(
      new ApiError('Conflict', 409, 'CUSTOMER_GROUP_MEMBER_ALREADY_LINKED'),
    );
    render(<CustomerGroupsPage />);

    fireEvent.click(await screen.findByRole('button', { name: /Ajouter au groupe existant/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ce client est déjà dans un autre groupe.',
    );
  });
});
