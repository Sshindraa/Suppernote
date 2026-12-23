/**
 * L'heure de la maison (Europe/Paris) sur un appareil réglé à New York, et les gestes d'une table
 * installée. Observé au niveau HTTP : vrai `useApi`, `fetch` doublé.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { json } from '@/test/fake-api';
import ReservationsPage from './page';

const state = vi.hoisted(() => ({
  siteId: 'site_a',
  timeZone: 'Europe/Paris' as string | undefined,
  urlDate: '2027-01-15' as string | null,
  refresh: vi.fn(),
  replace: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: state.siteId,
    activeSite: { id: state.siteId, role: 'MANAGER', timezone: state.timeZone },
    status: 'ready',
    refresh: state.refresh,
  }),
}));
vi.mock('sonner', () => ({ toast: { success: state.toastSuccess, error: state.toastError } }));
vi.mock('@/lib/useMediaQuery', () => ({ useIsMobile: () => false }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace }),
  usePathname: () => '/dashboard/reservations',
  useSearchParams: () => new URLSearchParams(state.urlDate ? { date: state.urlDate } : {}),
}));
vi.mock('@/components/reservation/customer-changes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/reservation/customer-changes')>()),
  useCustomerChanges: () => [],
}));

// Le calendrier a ses propres tests : ici, un champ simple pour choisir la date.
vi.mock('@/components/reservation/reservation-date-picker', () => ({
  ReservationDatePicker: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (v: string) => void;
  }) => (
    <input aria-label="Date" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

// Menu puis vraie fenêtre : jsdom boucle entre les deux pièges à focus (la recette navigateur les
// vérifie ensemble). Ici, le contenu et les deux boutons du dialogue.
vi.mock('@/components/ConfirmDialog', () => ({
  ConfirmDialog: (props: {
    open: boolean;
    description: string;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => void;
    onCancel: () => void;
  }) =>
    props.open ? (
      <div role="dialog">
        <p>{props.description}</p>
        <button onClick={props.onCancel}>{props.cancelLabel}</button>
        <button onClick={props.onConfirm}>{props.confirmLabel}</button>
      </div>
    ) : null,
}));

type Row = Record<string, unknown> & { id: string };
let rows: Row[];
let reply: (path: string, body: { startsAt?: string }) => Response;
let writes: { method: string; path: string; body: unknown }[];
let reads: string[];

function reservation(extra: Record<string, unknown> = {}): Row {
  return {
    id: 'a',
    restaurantId: 'site_a',
    reservedAt: '2027-01-15T19:30:00.000Z',
    startsAt: '2027-01-15T19:30:00.000Z',
    partySize: 2,
    customerName: 'Alice',
    customerPhone: null,
    status: 'CONFIRMED',
    state: 'CONFIRMED',
    estimatedRevenue: null,
    tableId: 't1',
    table: { name: 'T1' },
    ...extra,
  };
}

beforeAll(() => vi.stubEnv('TZ', 'America/New_York'));
afterAll(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2027-01-15T12:00:00.000Z'));
  Object.assign(state, { siteId: 'site_a', timeZone: 'Europe/Paris', urlDate: '2027-01-15' });
  for (const mock of [state.refresh, state.replace, state.toastError, state.toastSuccess])
    mock.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  writes = [];
  reads = [];
  rows = [reservation()];
  reply = (_path, body) => {
    if (body.startsAt) rows = [reservation({ startsAt: body.startsAt })];
    return json(200, {});
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/proxy/', '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      writes.push({ method, path, body });
      return reply(path, body);
    }
    reads.push(path);
    if (path.startsWith('v2/reservations/day')) return json(200, rows);
    return json(200, []);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const dayReads = () => reads.filter((path) => path.startsWith('v2/reservations/day'));
const click = async (name: string | RegExp, role = 'button') => {
  await act(async () => {
    fireEvent.click(screen.getByRole(role, { name }));
  });
};
async function openEditor() {
  fireEvent.click(await screen.findByText('Alice'));
  await click('Modifier');
}
const change = (label: string, value: string) =>
  fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(label), { target: { value } });

describe('Carnet à New York, restaurant à Paris', () => {
  it('affiche 20:30, déplace à 21:00 et envoie 20:00 UTC', async () => {
    render(<ReservationsPage />);
    await screen.findByText('20:30');
    await openEditor();
    expect(screen.getByLabelText('Heure')).toHaveValue('20:30');
    change('Heure', '21:00');
    expect(screen.getByText(/15\/01\/2027 20:30 → 15\/01\/2027 21:00/)).toBeInTheDocument();
    await click(/Enregistrer/);
    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'reservations/a/staff-modification',
        body: { startsAt: '2027-01-15T20:00:00.000Z' },
      },
    ]);
    expect(state.toastSuccess).toHaveBeenCalledWith('Réservation déplacée au 15/01 à 21:00');
    expect(await screen.findByText('21:00')).toBeInTheDocument();
  });

  it('nom ou note seuls : aucun créneau envoyé', async () => {
    render(<ReservationsPage />);
    await openEditor();
    change('Nom', 'Alicia');
    await click(/Enregistrer/);
    expect(writes[0].body).toEqual({ customerName: 'Alicia' });
  });

  it('minuit à Paris, appareil à la veille : ouvre le carnet du 16', async () => {
    vi.setSystemTime(new Date('2027-01-15T23:30:00.000Z'));
    state.urlDate = null;
    render(<ReservationsPage />);
    await waitFor(() => expect(dayReads()).toContain('v2/reservations/day?date=2027-01-16'));
    expect(dayReads().every((path) => path.endsWith('2027-01-16'))).toBe(true);
  });

  it('jour choisi dans l’URL : conservé, et un jour choisi à l’écran y est écrit', async () => {
    render(<ReservationsPage />);
    await screen.findByText('Alice');
    expect(dayReads()[0]).toBe('v2/reservations/day?date=2027-01-15');
    await click('Jour suivant');
    expect(state.replace).toHaveBeenCalledWith('/dashboard/reservations?date=2027-01-16', {
      scroll: false,
    });
  });

  it('sans fuseau : propose de relire, ne lit aucun jour deviné et n’affiche aucune heure', async () => {
    state.timeZone = undefined;
    state.urlDate = null;
    render(<ReservationsPage />);
    expect(await screen.findByText(/Heure du restaurant indisponible/)).toBeInTheDocument();
    expect(dayReads()).toEqual([]);
    expect(screen.queryByRole('button', { name: '+ Réservation' })).toBeNull();
    await click('Relire');
    expect(state.refresh).toHaveBeenCalled();
  });

  it.each([
    ['2027-03-28', /n’existe pas/],
    ['2027-10-31', /existe deux fois/],
  ])('%s à 02:30 : refusé avant tout envoi', async (date, message) => {
    render(<ReservationsPage />);
    await openEditor();
    change('Date', date);
    change('Heure', '02:30');
    await click(/Enregistrer/);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(writes).toEqual([]);
  });

  it('heure inchangée pendant le second 02:30 : l’instant enregistré n’est pas renvoyé', async () => {
    rows = [reservation({ startsAt: '2027-10-31T01:30:00.000Z' })];
    state.urlDate = '2027-10-31';
    render(<ReservationsPage />);
    await openEditor();
    expect(screen.getByLabelText('Heure')).toHaveValue('02:30');
    change('Nom', 'Alicia');
    await click(/Enregistrer/);
    expect(writes[0].body).toEqual({ customerName: 'Alicia' });
  });
});

describe('Changement d’établissement', () => {
  it('la réponse tardive de l’ancien ne s’affiche pas, et le jour suit le nouveau fuseau', async () => {
    vi.setSystemTime(new Date('2027-01-15T23:30:00.000Z'));
    state.urlDate = null;
    let late!: (response: Response) => void;
    vi.stubGlobal('fetch', (url: string) => {
      reads.push(url.replace('/api/proxy/', ''));
      if (reads.length === 1) return new Promise<Response>((resolve) => (late = resolve));
      return Promise.resolve(json(200, []));
    });
    const { rerender } = render(<ReservationsPage />);
    await waitFor(() => expect(dayReads()).toHaveLength(1));
    Object.assign(state, { siteId: 'site_b', timeZone: 'America/New_York' });
    rerender(<ReservationsPage />);
    await waitFor(() => expect(dayReads().at(-1)).toBe('v2/reservations/day?date=2027-01-15'));
    await act(async () => late(json(200, rows)));
    expect(screen.queryByText('Alice')).toBeNull();
  });
});

const seated = () => reservation({ state: 'SEATED', status: 'SEATED' });
const more = () => screen.queryByRole('button', { name: 'Autres actions pour Alice' });
async function askNoShow() {
  fireEvent.pointerDown(await screen.findByRole('button', { name: 'Autres actions pour Alice' }), {
    button: 0,
    ctrlKey: false,
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Marquer absent' }));
  });
}

describe('Table installée', () => {
  it('avant l’heure : aucune écriture proposée, puis les deux à 20 h 30 pile', async () => {
    vi.setSystemTime(new Date('2027-01-15T19:10:00.000Z'));
    rows = [seated()];
    render(<ReservationsPage />);
    expect(await screen.findByText('Fin possible à 20 h 30')).toBeInTheDocument();
    expect(screen.getByText('Installée')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Terminer' })).toBeNull();
    expect(more()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20 * 60_000);
    });
    expect(screen.getByRole('button', { name: 'Terminer' })).toBeEnabled();
    expect(more()).not.toBeNull();
    expect(screen.queryByText(/Fin possible/)).toBeNull();
  });

  it('retour d’un onglet en veille : les actions se mettent à jour', async () => {
    vi.setSystemTime(new Date('2027-01-15T19:10:00.000Z'));
    rows = [seated()];
    render(<ReservationsPage />);
    await screen.findByText('Fin possible à 20 h 30');
    vi.setSystemTime(new Date('2027-01-15T19:40:00.000Z'));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByRole('button', { name: 'Terminer' })).toBeEnabled();
  });

  beforeEach(() => vi.setSystemTime(new Date('2027-01-15T19:35:00.000Z')));

  it('« Marquer absent » demande confirmation : annuler n’écrit rien', async () => {
    rows = [seated()];
    render(<ReservationsPage />);
    await askNoShow();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Cette table est indiquée comme installée.');
    expect(dialog).toHaveTextContent('Alice · 2 personnes · 20:30');
    await click('Annuler');
    expect(writes).toEqual([]);
  });

  it('confirme une seule fois, avec l’état et le créneau lus, même en double clic', async () => {
    rows = [seated()];
    render(<ReservationsPage />);
    await askNoShow();
    const confirm = screen.getByRole('button', { name: 'Marquer absent' });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'reservations/a/no-show',
        body: { expected: { state: 'SEATED', startsAt: '2027-01-15T19:30:00.000Z' } },
      },
    ]);
  });

  it.each([
    [409, /a changé/, 'Installée'],
    [404, /indisponible/, 'Installée'],
  ])('refus %i : relit, dit ce qui se passe, sans repli', async (status, message, badge) => {
    rows = [seated()];
    reply = () => {
      rows = [seated()];
      return json(status, { error: 'x', code: 'RESERVATION_CHANGED' });
    };
    render(<ReservationsPage />);
    await askNoShow();
    const before = dayReads().length;
    await click('Marquer absent');
    expect(state.toastError.mock.calls[0][0]).toMatch(message);
    expect(dayReads().length).toBeGreaterThan(before);
    expect(screen.getByText(badge)).toBeInTheDocument();
    expect(writes).toHaveLength(1);
  });
});
