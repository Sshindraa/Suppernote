/**
 * Un seul horaire de service (créneau effectif) et des actions qui suivent le rôle, observés au
 * niveau HTTP (vrai `useApi`, `fetch` doublé). Cas de référence : une table demandée à 20 h a été
 * déplacée à 20 h 30 par la récupération d'un retard ; une autre est prévue à 20 h 15.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json } from '@/test/fake-api';
import ReservationsPage from './page';

const state = vi.hoisted(() => ({
  siteId: 'site_a',
  siteStatus: 'ready',
  role: 'MANAGER' as string | undefined,
  mobile: false,
  toastError: vi.fn(),
}));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: state.siteId,
    activeSite: {
      id: state.siteId,
      role: state.role,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    status: state.siteStatus,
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

/** Instant à l'heure de l'appareil, le 22 décembre 2026. */
const at = (hour: number, minute: number, second = 0) =>
  new Date(2026, 11, 22, hour, minute, second);
const iso = (hour: number, minute: number) => at(hour, minute).toISOString();

type Row = Record<string, unknown> & { id: string };
let rows: Row[];
let patchReply: () => Response;
let writes: { method: string; path: string; body: unknown }[];

function reservation(id: string, name: string, extra: Record<string, unknown> = {}): Row {
  return {
    id,
    restaurantId: 'site_a',
    reservedAt: iso(20, 0),
    startsAt: iso(20, 0),
    partySize: 2,
    customerName: name,
    customerPhone: null,
    status: 'CONFIRMED',
    state: 'CONFIRMED',
    estimatedRevenue: null,
    tableId: 't1',
    table: { name: 'T1' },
    ...extra,
  };
}

const moved = () => reservation('a', 'Alice', { startsAt: iso(20, 30) });
const next = () => reservation('b', 'Bob', { reservedAt: iso(20, 15), startsAt: iso(20, 15) });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(at(20, 10));
  Object.assign(state, { siteId: 'site_a', siteStatus: 'ready', role: 'MANAGER', mobile: false });
  state.toastError.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  writes = [];
  rows = [moved(), next()];
  patchReply = () => json(200, {});
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/proxy/', '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      writes.push({ method, path, body: init?.body && JSON.parse(String(init.body)) });
      return patchReply();
    }
    if (path.startsWith('v2/reservations/day') || path === 'reservations') return json(200, rows);
    return json(200, []);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Noms dans l'ordre affiché (tableau). */
const displayedNames = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => /Alice|Bob|Chloé/.exec(row.textContent ?? '')?.[0]);

async function menuItems(name: string): Promise<string[]> {
  fireEvent.pointerDown(screen.getByRole('button', { name: `Autres actions pour ${name}` }), {
    button: 0,
    ctrlKey: false,
  });
  const menu = await screen.findByRole('menu');
  const labels = screen.getAllByRole('menuitem').map((item) => item.textContent ?? '');
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return labels;
}

const advanceTo = async (time: Date) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(Math.max(0, time.getTime() - Date.now()));
  });
};

describe('Carnet : créneau effectif', () => {
  it('place 20 h 15 avant la table déplacée à 20 h 30 et affiche 20 h 30', async () => {
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(displayedNames()).toEqual(['Bob', 'Alice']);
    expect(screen.getByText('20:30')).toBeInTheDocument();
    expect(screen.queryByText('20:00')).toBeNull();
  });

  it('recherche toutes dates : garde l’ordre décroissant sur l’heure affichée, stable à égalité', async () => {
    rows = [
      reservation('c', 'Chloé Test', { startsAt: iso(21, 0) }),
      reservation('b', 'Bob Test', { reservedAt: iso(20, 15), startsAt: iso(21, 0) }),
      reservation('a', 'Alice Test', { reservedAt: iso(20, 30), startsAt: iso(20, 30) }),
    ];
    render(<ReservationsPage />);
    await screen.findByText('Alice Test');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Test' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Chercher sur toutes les dates' }));
    });
    await screen.findByText('Date et heure');
    expect(displayedNames()).toEqual(['Bob', 'Chloé', 'Alice']);
  });
});

describe('Carnet : « Marquer absent » suit la règle du serveur', () => {
  it('apparaît à l’instant exact du créneau, sans recharger l’écran', async () => {
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(await menuItems('Alice')).toEqual(['Annuler']);
    expect(await menuItems('Bob')).toEqual(['Annuler']);
    await advanceTo(at(20, 15));
    expect(await menuItems('Bob')).toEqual(['Annuler', 'Marquer absent']);
    await advanceTo(at(20, 29, 30));
    expect(await menuItems('Alice')).toEqual(['Annuler']);
    await advanceTo(at(20, 30));
    expect(await menuItems('Alice')).toEqual(['Annuler', 'Marquer absent']);
  });

  it('retard seulement annoncé : le créneau reste à 20 h et l’arrivée estimée est à part', async () => {
    rows = [
      reservation('a', 'Alice', {
        reportedDelay: { minutes: 20, reportedAt: iso(19, 50), expectedAt: iso(20, 20) },
      }),
    ];
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(screen.getByText('20:00')).toBeInTheDocument();
    expect(screen.queryByText('20:20')).toBeNull();
    expect(screen.getByText('Retard annoncé · vers 20 h 20')).toBeInTheDocument();
    expect(await menuItems('Alice')).toEqual(['Annuler', 'Marquer absent']);
  });

  it('déplacement concurrent : message en français, relecture, aucune relance', async () => {
    rows = [reservation('a', 'Alice')];
    patchReply = () => {
      rows = [moved()];
      return json(409, { error: 'NO_SHOW requires a startsAt in the past' });
    };
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Autres actions pour Alice' }), {
      button: 0,
      ctrlKey: false,
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Marquer absent' }));
    });
    expect(await screen.findByText('20:30')).toBeInTheDocument();
    const [message] = state.toastError.mock.calls[0];
    expect(message).toMatch(/Alice/);
    expect(message).toMatch(/n’a pas été marquée absente/);
    expect(message).not.toMatch(/NO_SHOW|startsAt/);
    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'reservations/a/no-show',
        body: { expected: { state: 'CONFIRMED', startsAt: iso(20, 0) } },
      },
    ]);
    expect(await menuItems('Alice')).toEqual(['Annuler']);
  });

  it('table installée : la correction « Marquer absent » reste proposée', async () => {
    rows = [reservation('a', 'Alice', { state: 'SEATED', status: 'SEATED' })];
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(screen.getByRole('button', { name: 'Terminer' })).toBeEnabled();
    expect(await menuItems('Alice')).toEqual(['Marquer absent']);
  });
});

const pending = () =>
  reservation('p', 'Alice', { state: 'PENDING', status: 'PENDING', tableId: null, table: null });
const commands = () => [
  screen.queryByRole('button', { name: 'Confirmer' }),
  screen.queryByRole('button', { name: /Autres actions|Afficher les actions/ }),
  screen.queryByRole('button', { name: '+ Réservation' }),
];

describe.each([
  ['tableau', false],
  ['cartes', true],
])('Carnet : droits (%s)', (_label, mobile) => {
  beforeEach(() => {
    state.mobile = mobile;
    rows = [pending()];
  });

  it('lecture seule : la demande reste lisible, sans aucune commande d’écriture', async () => {
    state.role = 'READ_ONLY';
    render(<ReservationsPage />);
    fireEvent.click(await screen.findByText('Alice'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(commands()).toEqual([null, null, null]);
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
    expect(screen.getByText(/Lecture seule/)).toBeInTheDocument();
  });

  it('droits en cours de chargement : aucune commande à déclencher, même au clavier', async () => {
    state.role = undefined;
    state.siteStatus = 'loading';
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(commands()).toEqual([null, null, null]);
    expect(screen.queryByText(/Lecture seule/)).toBeNull();
  });

  it('équipe de service : garde la confirmation, la création et la modification', async () => {
    state.role = 'STAFF';
    render(<ReservationsPage />);
    expect(await screen.findByRole('button', { name: 'Confirmer' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '+ Réservation' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Alice'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Modifier' })).toBeInTheDocument();
  });

  it('responsable : « + Réservation » et « Modifier » restent proposés', async () => {
    render(<ReservationsPage />);
    expect(await screen.findByRole('button', { name: '+ Réservation' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Alice'));
    expect(await screen.findByRole('button', { name: 'Modifier' })).toBeInTheDocument();
  });

  it('changement d’établissement : les commandes suivent le rôle du nouvel établissement', async () => {
    const view = render(<ReservationsPage />);
    await screen.findByRole('button', { name: 'Confirmer' });
    state.siteId = 'site_b';
    state.role = 'READ_ONLY';
    view.rerender(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    expect(writes).toEqual([]);
  });
});
