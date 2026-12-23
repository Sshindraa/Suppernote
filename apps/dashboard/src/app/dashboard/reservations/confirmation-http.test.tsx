/**
 * Confirmation depuis Réservations, observée au niveau HTTP (vrai `useApi`, `fetch` doublé) :
 * une seule route d'écriture, et toujours l'heure et la taille affichées à la personne.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi, type FakeReply } from '@/test/fake-api';
import ReservationsPage from './page';

const state = vi.hoisted(() => ({ siteId: 'site_a', mobile: false, toastError: vi.fn() }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: state.siteId,
    // Même fuseau que l'appareil du test.
    activeSite: { id: state.siteId, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    status: 'ready',
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.toastError } }));
vi.mock('@/lib/useMediaQuery', () => ({ useIsMobile: () => state.mobile }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/dashboard/reservations',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/reservation/customer-changes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/reservation/customer-changes')>()),
  useCustomerChanges: () => [],
}));

// L'heure du créneau (`startsAt`) diffère de l'heure demandée à l'origine (`reservedAt`) :
// c'est elle que le serveur compare, donc elle que l'écran doit montrer.
const RESERVED_AT = '2099-06-05T17:00:00.000Z';
const STARTS_AT = '2099-06-05T18:15:00.000Z';
const hour = (iso: string) => format(new Date(iso), 'HH:mm');

type Row = Record<string, unknown>;
let row: Row;
let confirm: () => FakeReply | Promise<FakeReply>;
let api: ReturnType<typeof createFakeApi>;

const ok = (): FakeReply => {
  row = { ...row, state: 'CONFIRMED', status: 'CONFIRMED' };
  return { status: 200, body: row };
};
const refuse =
  (status: number, code?: string, message = 'Refus') =>
  (): FakeReply => ({ status, body: { error: message, code } });

beforeEach(() => {
  state.siteId = 'site_a';
  state.mobile = false;
  state.toastError.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  row = {
    id: 'r1',
    restaurantId: 'site_a',
    reservedAt: RESERVED_AT,
    startsAt: STARTS_AT,
    partySize: 4,
    customerName: 'Sarah B.',
    customerPhone: null,
    status: 'PENDING',
    state: 'PENDING',
    estimatedRevenue: null,
    tableId: null,
    table: null,
  };
  confirm = ok;
  api = createFakeApi(
    (path) => ({
      status: 200,
      body: path.startsWith('v2/reservations/day') && state.siteId === 'site_a' ? [row] : [],
    }),
    () => confirm(),
  );
  vi.stubGlobal('fetch', api.fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(api.writes.filter((write) => write.method !== 'POST')).toEqual([]);
});

const expected = (startsAt = STARTS_AT, partySize = 4) => ({
  method: 'POST',
  path: 'reservations/r1/confirm',
  body: { expected: { startsAt, partySize } },
});
const confirmButton = () => screen.findByRole('button', { name: 'Confirmer' });
const reread = () => screen.findByRole('button', { name: 'Actualiser la demande' });
const click = async (button: HTMLElement) => {
  await act(async () => {
    fireEvent.click(button);
  });
};

describe('Réservations : confirmation protégée', () => {
  it('montre l’heure du créneau et l’envoie, une seule fois malgré le double clic', async () => {
    render(<ReservationsPage />);
    const button = await confirmButton();
    expect(screen.getByText(hour(STARTS_AT))).toBeInTheDocument();
    expect(screen.queryByText(hour(RESERVED_AT))).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(api.writes).toEqual([expected()]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull());
  });

  it('sans heure de créneau (ancienne ligne), envoie l’heure demandée affichée', async () => {
    row = { ...row, startsAt: null };
    render(<ReservationsPage />);
    await click(await confirmButton());
    expect(api.writes).toEqual([expected(RESERVED_AT)]);
  });

  it('409 : refuse, attend une relecture, puis confirme la nouvelle taille sur un nouveau geste', async () => {
    confirm = () => {
      row = { ...row, partySize: 6 };
      return { status: 409, body: { error: 'x', code: 'RESERVATION_CHANGED' } };
    };
    render(<ReservationsPage />);
    await click(await confirmButton());
    expect(await screen.findByText(/Cette demande a changé/)).toBeInTheDocument();
    expect(await screen.findByText('6')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    await click(await reread());
    expect(api.writes).toEqual([expected()]);
    confirm = ok;
    await click(await confirmButton());
    expect(api.writes).toEqual([expected(), expected(STARTS_AT, 6)]);
  });

  it('une taille changée pendant la relecture automatique impose de relire avant d’écrire', async () => {
    render(<ReservationsPage />);
    await confirmButton();
    row = { ...row, partySize: 6 };
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText(/Cette demande a changé/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    await click(await reread());
    expect(api.writes).toEqual([]);
    await click(await confirmButton());
    expect(api.writes).toEqual([expected(STARTS_AT, 6)]);
  });

  it.each([404, 405])(
    '%i (ancienne API) : aucun repli, une actualisation ne confirme rien',
    async (status) => {
      confirm = refuse(status);
      render(<ReservationsPage />);
      await click(await confirmButton());
      expect(
        await screen.findByText(
          'Confirmation indisponible. Actualisez le carnet avant de réessayer.',
        ),
      ).toBeInTheDocument();
      await click(await reread());
      expect(api.writes).toEqual([expected()]);
      expect(await confirmButton()).toBeEnabled();
    },
  );

  it('réponse perdue après succès : ni échec affirmé ni second envoi', async () => {
    confirm = () => {
      ok();
      return 'réponse perdue';
    };
    render(<ReservationsPage />);
    await click(await confirmButton());
    expect(await screen.findByText(/Nous ne savons pas si la confirmation/)).toBeInTheDocument();
    await click(await reread());
    await waitFor(() => expect(screen.queryByText(/Nous ne savons pas/)).toBeNull());
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    expect(api.writes).toEqual([expected()]);
  });

  it('empreinte attendue : message, relecture automatique, bouton bloqué', async () => {
    confirm = () => {
      row = {
        ...row,
        confirmationRequirements: {
          requiresManualValidation: false,
          requiresCardGuarantee: true,
          guaranteeState: 'AWAITING',
        },
      };
      return { status: 409, body: { error: 'Empreinte attendue.', code: 'GUARANTEE_PENDING' } };
    };
    render(<ReservationsPage />);
    await click(await confirmButton());
    expect(await screen.findByRole('button', { name: 'Empreinte attendue' })).toBeDisabled();
    expect(api.writes).toEqual([expected()]);
  });

  it('refus de droit : message du serveur, aucune relance', async () => {
    confirm = refuse(403, undefined, 'Cette action est réservée aux responsables.');
    render(<ReservationsPage />);
    await click(await confirmButton());
    expect(state.toastError).toHaveBeenCalledWith(
      'Sarah B. : Cette action est réservée aux responsables.',
    );
    expect(await confirmButton()).toBeEnabled();
    expect(api.writes).toEqual([expected()]);
  });

  it('réponse tardive après changement d’établissement : rien ne s’affiche sur l’autre', async () => {
    let answer: (reply: FakeReply) => void = () => {};
    confirm = () => new Promise<FakeReply>((resolve) => (answer = resolve));
    const view = render(<ReservationsPage />);
    await click(await confirmButton());
    state.siteId = 'site_b';
    view.rerender(<ReservationsPage />);
    await waitFor(() => expect(screen.getByText(/Aucune réservation le /)).toBeInTheDocument());
    await act(async () => answer({ status: 409, body: { code: 'RESERVATION_CHANGED' } }));
    expect(state.toastError).not.toHaveBeenCalled();
    expect(screen.queryByText('Sarah B.')).toBeNull();
  });

  it('sur téléphone : même route, même blocage et même reprise', async () => {
    state.mobile = true;
    confirm = refuse(404);
    render(<ReservationsPage />);
    await click(await confirmButton());
    expect(await screen.findByText(/Confirmation indisponible/)).toBeInTheDocument();
    await click(await reread());
    expect(api.writes).toEqual([expected()]);
    expect(await confirmButton()).toBeEnabled();
  });
});
