import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import ReservationsPage from './page';

const mocks = vi.hoisted(() => ({
  orgId: 'org_test',
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  searchParams: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: 'org_test',
    activeSite: { id: 'org_test', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    status: 'ready',
  }),
}));
vi.mock('@/lib/api', () => ({ useApi: () => mocks }));
vi.mock('@/components/reservation/customer-changes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/reservation/customer-changes')>()),
  useCustomerChanges: () => [],
}));
vi.mock('@/lib/useMediaQuery', () => ({ useIsMobile: () => false }));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  usePathname: () => '/dashboard/reservations',
  useSearchParams: () => mocks.searchParams,
}));

// Vraie boîte de dialogue, contrairement à page.test.tsx : ouverte depuis le menu, elle gelait la page.
describe('annulation depuis le menu d’une réservation', () => {
  it('laisse la page cliquable après confirmation', async () => {
    mocks.get.mockResolvedValue([
      {
        id: 'r1',
        restaurantId: 'org_test',
        reservedAt: '2099-06-05T19:00:00.000Z',
        partySize: 2,
        customerName: 'Alice',
        customerPhone: null,
        status: 'CONFIRMED',
        estimatedRevenue: 70,
        tableId: null,
        table: null,
      },
    ]);
    mocks.del.mockResolvedValue(undefined);
    mocks.patch.mockResolvedValue({});
    mocks.post.mockResolvedValue({});
    render(<ReservationsPage />);

    fireEvent.keyDown(await screen.findByRole('button', { name: 'Autres actions pour Alice' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Annuler' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la réservation' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
  });
});
