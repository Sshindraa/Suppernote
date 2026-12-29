import { useSyncExternalStore, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CallsPage from './page';
import {
  makeDetailResponse,
  makeHistoryItem,
  makeHistoryResponse,
  makePerformanceResponse,
  makeRequestItem,
  makeRequestsResponse,
  makeSummary,
} from './__tests__/fixtures';
import type {
  CallDetailResponse,
  CallsHistoryResponse,
  CallsPerformanceResponse,
  CallsRequestsResponse,
} from './types';

interface RequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  siteId: undefined as string | undefined,
  activeSite: { role: 'OWNER' } as { role: string } | null,
  isMobile: false,
  params: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({ get: mocks.get, patch: mocks.patch, siteId: mocks.siteId }),
}));
vi.mock('@/lib/useMediaQuery', () => ({
  useMediaQuery: () => mocks.isMobile,
  useIsMobile: () => mocks.isMobile,
}));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: mocks.activeSite }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  usePathname: () => '/dashboard/calls',
  useSearchParams: () => mocks.params,
}));

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div role="menu">{children}</div>,
  DropdownMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect?: () => void }) => (
    <button type="button" role="menuitem" onClick={onSelect}>
      {children}
    </button>
  ),
}));

let navStack: string[] = ['/dashboard/calls'];
let navIndex = 0;
let navVersion = 0;
const navListeners = new Set<() => void>();
let layoutWidth = 1280;
let pushStateSpy: ReturnType<typeof vi.spyOn>;
let replaceStateSpy: ReturnType<typeof vi.spyOn>;
let backSpy: ReturnType<typeof vi.spyOn>;
let pauseSpy: ReturnType<typeof vi.spyOn>;

const NEXT_INTERNAL_STATE = {
  __NA: true,
  __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: 'test' },
} as const;

function isNextInternalHistoryState(state: unknown): boolean {
  const data = state as { __NA?: boolean; _N?: boolean } | null | undefined;
  return Boolean(data?.__NA || data?._N);
}

function withNextInternalState(state: unknown): Record<string, unknown> {
  const base = state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
  return { ...base, ...NEXT_INTERNAL_STATE };
}

function applyNavigation(href: string, mode: 'push' | 'replace' | 'back') {
  if (mode === 'back') {
    if (navIndex > 0) navIndex -= 1;
  } else {
    const url = new URL(href, 'http://localhost');
    const target = `${url.pathname}${url.search}`;
    if (mode === 'push') {
      navStack = [...navStack.slice(0, navIndex + 1), target];
      navIndex = navStack.length - 1;
    } else {
      navStack[navIndex] = target;
    }
  }
  const current = new URL(navStack[navIndex] ?? '/dashboard/calls', 'http://localhost');
  mocks.params = new URLSearchParams(current.search);
  navVersion += 1;
  for (const listener of navListeners) listener();
}

function subscribeNav(listener: () => void) {
  navListeners.add(listener);
  return () => {
    navListeners.delete(listener);
  };
}

function getNavVersion() {
  return navVersion;
}

function TestHarness() {
  useSyncExternalStore(subscribeNav, getNavVersion, getNavVersion);
  return <CallsPage />;
}

function renderCalls(path = '/dashboard/calls?periode=all') {
  const url = new URL(path, 'http://localhost');
  navStack = [`${url.pathname}${url.search}`];
  navIndex = 0;
  mocks.params = new URLSearchParams(url.search);
  return render(<TestHarness />);
}

let historyImpl: (url: string, options?: RequestOptions) => Promise<CallsHistoryResponse>;
let requestsImpl: (url: string, options?: RequestOptions) => Promise<CallsRequestsResponse>;
let detailImpl: (url: string, options?: RequestOptions) => Promise<CallDetailResponse>;
let performanceImpl: (url: string, options?: RequestOptions) => Promise<CallsPerformanceResponse>;
let patchImpl: (url: string, body: unknown) => Promise<unknown>;

function historyCalls() {
  return mocks.get.mock.calls
    .map(([url, options]) => ({ url: String(url), options: options as RequestOptions | undefined }))
    .filter((call) => call.url.startsWith('calls/history'));
}

function perfCalls() {
  return mocks.get.mock.calls
    .map(([url, options]) => ({ url: String(url), options: options as RequestOptions | undefined }))
    .filter((call) => call.url.startsWith('calls/performance'));
}

function requestsCalls() {
  return mocks.get.mock.calls
    .map(([url, options]) => ({ url: String(url), options: options as RequestOptions | undefined }))
    .filter((call) => call.url.startsWith('calls/requests'));
}

function detailCalls() {
  return mocks.get.mock.calls
    .map(([url, options]) => ({ url: String(url), options: options as RequestOptions | undefined }))
    .filter((call) => call.url.includes('/detail'));
}

function detailFor(callId: string): CallDetailResponse {
  const base = makeDetailResponse();
  const names: Record<string, string> = { c1: 'Client Un', c2: 'Client Deux' };
  return makeDetailResponse({
    call: { ...base.call, id: callId },
    client: { ...base.client!, name: names[callId] ?? 'Client Fictif' },
    navigation: {
      previousId: callId === 'c2' ? 'c1' : null,
      nextId: callId === 'c1' ? 'c2' : null,
    },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitHistory() {
  await screen.findByText(/1 à 25 sur 942 appels/);
}

async function openDetailButton() {
  const buttons = await screen.findAllByRole('button', {
    name: /Ouvrir le détail de l’appel de/,
  });
  return buttons[0];
}

beforeEach(() => {
  vi.resetAllMocks();
  navStack = ['/dashboard/calls?periode=all'];
  navIndex = 0;
  layoutWidth = 1280;
  mocks.params = new URLSearchParams('periode=all');
  mocks.activeSite = { role: 'OWNER' };
  mocks.isMobile = false;

  mocks.router.push.mockImplementation((href: string) => applyNavigation(href, 'push'));
  mocks.router.replace.mockImplementation((href: string) => applyNavigation(href, 'replace'));
  mocks.router.back.mockImplementation(() => applyNavigation('', 'back'));
  const originalPushState = window.history.pushState.bind(window.history);
  const originalReplaceState = window.history.replaceState.bind(window.history);
  // État de l'entrée d'historique tel que Next l'initialise (contient `__NA`).
  originalReplaceState(withNextInternalState(null), '', '/dashboard/calls');
  // Reproduit le patch de l'app-router Next 16.4.6 : un state portant `__NA`/`_N` est
  // un appel interne qui court-circuite la synchro du routeur (useSearchParams) ;
  // sinon Next recopie son état interne puis applique l'URL au routeur.
  pushStateSpy = vi.spyOn(window.history, 'pushState').mockImplementation((data, _unused, url) => {
    const internal = isNextInternalHistoryState(data);
    originalPushState(internal ? data : withNextInternalState(data), _unused, url);
    if (!internal) applyNavigation(String(url ?? ''), 'push');
  });
  replaceStateSpy = vi
    .spyOn(window.history, 'replaceState')
    .mockImplementation((data, _unused, url) => {
      const internal = isNextInternalHistoryState(data);
      originalReplaceState(internal ? data : withNextInternalState(data), _unused, url);
      if (!internal) applyNavigation(String(url ?? ''), 'replace');
    });
  backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {
    applyNavigation('', 'back');
  });
  pauseSpy = vi
    .spyOn(window.HTMLMediaElement.prototype, 'pause')
    .mockImplementation(() => undefined);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width: layoutWidth,
        height: 100,
        top: 0,
        left: 0,
        right: layoutWidth,
        bottom: 100,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      unobserve() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    },
  );

  historyImpl = async () => makeHistoryResponse();
  requestsImpl = async () => makeRequestsResponse({ data: [], pending: 0, done: 0 });
  detailImpl = async (url) => {
    const match = /calls\/([^/]+)\/detail/.exec(url);
    return detailFor(match?.[1] ?? 'c1');
  };
  performanceImpl = async () => makePerformanceResponse();
  patchImpl = async () => ({ ok: true });

  mocks.get.mockImplementation((url: string, options?: RequestOptions) => {
    if (url.startsWith('calls/history')) return historyImpl(url, options);
    if (url.startsWith('calls/requests')) return requestsImpl(url, options);
    if (url.startsWith('calls/performance')) return performanceImpl(url, options);
    if (/^calls\/[^/]+\/detail/.test(url)) return detailImpl(url, options);
    return Promise.reject(new Error(`GET inattendu : ${url}`));
  });
  mocks.patch.mockImplementation((url: string, body: unknown) => patchImpl(url, body));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Page Appels V2 — espace unique', () => {
  it('affiche la page unique sans onglets locaux, avec KPI partagés et historique principal', async () => {
    renderCalls();
    await waitHistory();

    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Appels' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Historique des appels' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Période d’analyse : Tout l/ })).toBeInTheDocument();
    expect(screen.queryByText('CA estimé confirmé')).not.toBeInTheDocument();
    expect(screen.queryByText(/Filtrer les appels liés/)).not.toBeInTheDocument();

    const revenue = await screen.findByRole('article', { name: 'Indicateur CA estimé' });
    expect(revenue.textContent?.replace(/\s/g, ' ')).toContain('51 869 €');
    expect(screen.getAllByRole('article', { name: /^Indicateur / })).toHaveLength(4);
    expect(screen.getAllByText(/sur 942 appels/)).toHaveLength(1);

    const toggle = screen.getByRole('button', { name: 'Voir les statistiques' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'calls-stats-section');
    expect(perfCalls()).toHaveLength(0);
    expect(
      screen.queryByRole('heading', { name: 'Évolution des appels et réservations' }),
    ).not.toBeInTheDocument();

    const table = screen.getByRole('table');
    expect(within(table).getByText('À traiter')).toBeInTheDocument();
    expect(within(table).getByText('Réservation introuvable')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /demandes? à traiter/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Aucune demande')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Messages traités (0)' })).toBeInTheDocument();
  });

  it('déploie les statistiques à la demande, une seule requête par période, sans doubler la bande KPI', async () => {
    const user = userEvent.setup();
    renderCalls();
    await waitHistory();
    expect(perfCalls()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Voir les statistiques' }));
    expect(
      await screen.findByRole('heading', { name: 'Évolution des appels et réservations' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réduire les statistiques' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await waitFor(() => expect(perfCalls()).toHaveLength(1));
    expect(
      screen.getByText(/Comparaison avec la période précédente à durée écoulée égale/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Le dernier point correspond à la période en cours/),
    ).toBeInTheDocument();
    const conversionSection = screen.getByRole('region', {
      name: 'Taux de conversion et comparaison',
    });
    expect(within(conversionSection).getByText(/47,\d/)).toBeInTheDocument();
    expect(screen.getAllByRole('article', { name: /^Indicateur / })).toHaveLength(4);
    expect(screen.getByRole('article', { name: 'Indicateur CA estimé' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Réduire les statistiques' }));
    expect(
      screen.queryByRole('heading', { name: 'Évolution des appels et réservations' }),
    ).not.toBeInTheDocument();
    expect(perfCalls()).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Voir les statistiques' }));
    expect(
      screen.queryByRole('heading', { name: 'Évolution des appels et réservations' }),
    ).toBeInTheDocument();
    expect(perfCalls()).toHaveLength(1);
  });

  it('change de période via le menu compact et valide la période personnalisée', async () => {
    const user = userEvent.setup();
    renderCalls();
    await waitHistory();

    await user.click(screen.getByRole('button', { name: /Période d’analyse/ }));
    expect(await screen.findAllByRole('menuitem')).toHaveLength(6);
    await user.click(screen.getByRole('menuitem', { name: 'Hier' }));
    await waitFor(() => expect(mocks.params.get('periode')).toBe('yesterday'));
    await waitFor(() =>
      expect(historyCalls().at(-1)?.url).toContain('calls/history?periode=yesterday'),
    );

    await user.click(screen.getByRole('button', { name: /Période d’analyse : Hier/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Période personnalisée' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    const from = screen.getByLabelText('Du');
    const to = screen.getByLabelText('Au');
    fireEvent.change(from, { target: { value: '2026-12-12' } });
    fireEvent.change(to, { target: { value: '2026-12-10' } });
    await user.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La date de début doit précéder la date de fin.',
    );
    fireEvent.change(to, { target: { value: '2026-12-14' } });
    await user.click(screen.getByRole('button', { name: 'Appliquer' }));
    await waitFor(() => {
      expect(mocks.params.get('periode')).toBe('custom');
      expect(mocks.params.get('du')).toBe('2026-12-12');
      expect(mocks.params.get('au')).toBe('2026-12-14');
    });
  });

  it('recherche avec temporisation sans exposer le nom dans l’URL et combine les filtres', async () => {
    const user = userEvent.setup();
    renderCalls();
    await waitHistory();
    const searchbox = screen.getByRole('searchbox', {
      name: 'Rechercher un client ou un numéro',
    });
    await user.type(searchbox, 'Camille Fictif');
    await waitFor(() => expect(historyCalls().length).toBeGreaterThanOrEqual(2), {
      timeout: 1500,
    });
    const searchCall = historyCalls().at(-1);
    expect(searchCall?.url).not.toContain('Camille');
    expect(searchCall?.options?.headers?.['x-calls-query']).toBe(
      encodeURIComponent('Camille Fictif'),
    );
    expect(mocks.params.toString()).not.toContain('Camille');
    await waitHistory();
    expect(screen.getByText(/Recherche locale : les indicateurs/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Effacer la recherche' }));
    // La liste se recharge quand la temporisation vide la recherche : attendre avant d'agir sur ses
    // boutons, sinon le clic peut tomber sur un bouton déjà retiré de la page.
    await waitFor(() =>
      expect(historyCalls().at(-1)?.options?.headers?.['x-calls-query']).toBeUndefined(),
    );
    await user.selectOptions(screen.getByLabelText('Filtrer par motif'), 'CANCEL');
    await waitFor(() => expect(mocks.params.get('motif')).toBe('CANCEL'));
    expect(await screen.findByRole('button', { name: 'Réinitialiser' })).toBeInTheDocument();

    const desktopFilters = screen
      .getAllByRole('button', { name: /^Filtres/ })
      .find((button) => button.getAttribute('aria-haspopup') !== 'dialog');
    await user.click(desktopFilters as HTMLElement);
    await user.click(screen.getByLabelText('Avec réservation associée'));
    await user.click(screen.getByLabelText('Avec enregistrement disponible'));
    await waitFor(() => {
      expect(mocks.params.get('reservation')).toBe('1');
      expect(mocks.params.get('enregistrement')).toBe('1');
    });
    expect(
      screen
        .getAllByRole('button', { name: /^Filtres/ })
        .find((button) => button.getAttribute('aria-haspopup') !== 'dialog')?.textContent,
    ).toContain('(2)');

    const reset = screen.getByRole('button', { name: 'Réinitialiser' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    // eslint-disable-next-line no-console
    console.log('DBG encore dans la page', reset.isConnected);
    await user.click(screen.getByRole('button', { name: 'Réinitialiser' }));
    await waitFor(() => {
      expect(mocks.params.get('motif')).toBeNull();
      expect(mocks.params.get('reservation')).toBeNull();
      expect(mocks.params.get('enregistrement')).toBeNull();
    });
    expect((searchbox as HTMLInputElement).value).toBe('');
  });

  it('pagine côté serveur et conserve la page dans l’URL', async () => {
    const user = userEvent.setup();
    historyImpl = async (url) => {
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1');
      return makeHistoryResponse({
        page,
        limit: 25,
        totalPages: 38,
        data:
          page === 2
            ? [
                makeHistoryItem({
                  id: 'c50',
                  createdAt: '2026-12-19T12:00:00.000Z',
                  dayKey: '2026-12-19',
                  client: { id: 'cust-50', name: 'Client Page Deux', isVip: false },
                }),
              ]
            : [makeHistoryItem()],
      });
    };
    renderCalls();
    await waitHistory();
    await user.click(screen.getByRole('button', { name: /Suivant/ }));
    await waitFor(() => expect(mocks.params.get('page')).toBe('2'));
    expect(await screen.findByText(/26 à 50 sur 942 appels/)).toBeInTheDocument();
    expect(screen.getByText('Client Page Deux')).toBeInTheDocument();
    expect(historyCalls().at(-1)?.url).toContain('page=2');
    await user.click(screen.getByRole('button', { name: /Précédent/ }));
    await waitFor(() => expect(mocks.params.get('page')).toBeNull());
    expect(await screen.findByText(/1 à 25 sur 942 appels/)).toBeInTheDocument();
  });

  it('ouvre le panneau intégré desktop, consulte plusieurs appels sans le fermer, et restaure contexte, focus et URL', async () => {
    const user = userEvent.setup();
    historyImpl = async (url) => {
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1');
      return makeHistoryResponse({
        page,
        limit: 25,
        total: 942,
        totalPages: 38,
        data: [makeHistoryItem()],
      });
    };
    renderCalls('/dashboard/calls?periode=all&motif=RESERVATION');
    await waitHistory();
    await waitFor(() => expect(historyCalls().at(-1)?.url).toContain('motif=RESERVATION'));
    await user.type(
      screen.getByRole('searchbox', { name: 'Rechercher un client ou un numéro' }),
      'Camille',
    );
    await waitFor(() => expect(historyCalls().length).toBeGreaterThanOrEqual(2), {
      timeout: 1400,
    });
    await waitHistory();
    await user.click(screen.getByRole('button', { name: /Suivant/ }));
    await waitFor(() => expect(mocks.params.get('page')).toBe('2'));
    await screen.findByText(/26 à 50 sur 942 appels/);

    const openButton = await openDetailButton();
    openButton.focus();
    expect(openButton).toHaveFocus();
    await user.keyboard('{Enter}');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(within(panel).getByText('Réservation confirmée')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /Consulter la réservation/ })).toHaveAttribute(
      'href',
      '/dashboard/reservations?date=2026-12-21&reservation=resa-1',
    );
    expect(screen.getByRole('link', { name: /Voir la fiche client/ })).toHaveAttribute(
      'href',
      '/dashboard/customers/crm/cust-1',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(pushStateSpy).toHaveBeenCalledTimes(1);
    expect(backSpy).not.toHaveBeenCalled();
    expect(mocks.params.get('appel')).toBe('c1');
    expect(mocks.params.get('page')).toBe('2');
    expect(mocks.params.get('motif')).toBe('RESERVATION');
    expect(mocks.params.toString()).not.toContain('Camille');
    expect(mocks.params.toString()).not.toContain('+33');
    const firstDetail = detailCalls()[0];
    expect(firstDetail?.url).toContain('context=1');
    expect(firstDetail?.url).toContain('periode=all');
    expect(firstDetail?.url).toContain('motif=RESERVATION');
    expect(firstDetail?.options?.headers?.['x-calls-query']).toBe(encodeURIComponent('Camille'));

    // Mode compact : 4 colonnes, motif/couverts sur la 2e ligne, ligne sélectionnée.
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Client' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Heure' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Résultat' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Durée' })).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: 'Motif' })).not.toBeInTheDocument();
    const selectedRow = within(table).getByRole('row', { name: /Client Fictif/ });
    expect(selectedRow).toHaveAttribute('aria-current', 'true');
    expect(selectedRow.className).toContain('bg-accent/60');
    expect(within(selectedRow).getByText(/Réservation · 4 couverts/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Appel suivant' }));
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c2'));
    await waitFor(() =>
      expect(
        within(screen.getByRole('complementary', { name: 'Détail de l’appel' })).getByText(
          'Client Deux',
        ),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole('complementary', { name: 'Détail de l’appel' })).toBe(panel);
    expect(pushStateSpy).toHaveBeenCalledTimes(1);
    expect(replaceStateSpy).toHaveBeenCalled();
    // c2 n'appartient pas à la page 2 chargée : la page suit le voisin (page 3).
    expect(mocks.params.get('page')).toBe('3');
    expect(mocks.params.get('motif')).toBe('RESERVATION');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(mocks.params.get('appel')).toBeNull());
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(mocks.params.get('page')).toBe('2');
    expect(mocks.params.get('motif')).toBe('RESERVATION');
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );
    const restoredButtons = screen.getAllByRole('button', {
      name: /Ouvrir le détail de l’appel de/,
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(restoredButtons[0]);
    });
  });

  it('régression Next 16 : consultation successive — URL, requête /detail et panneau suivent sans entrée d’historique', async () => {
    const user = userEvent.setup();
    historyImpl = async () =>
      makeHistoryResponse({
        data: [
          makeHistoryItem({ id: 'c1' }),
          makeHistoryItem({
            id: 'c2',
            intent: 'OTHER',
            outcome: 'MESSAGE',
            resultKey: 'MESSAGE',
            client: { id: 'cust-2', name: 'Camille Fictive', isVip: true },
            reservation: null,
            message: { count: 1, hasMessage: true, pending: true, status: 'PENDING' },
          }),
        ],
      });
    renderCalls();
    await waitHistory();

    const firstRow = screen.getByRole('row', { name: /Client Fictif/ });
    await user.click(within(firstRow).getByRole('button', { name: /Ouvrir le détail/ }));
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(mocks.params.get('appel')).toBe('c1');
    expect(pushStateSpy).toHaveBeenCalledTimes(1);
    const historyLength = window.history.length;
    const detailCount = detailCalls().length;

    const secondButton = screen.getByRole('button', {
      name: /Ouvrir le détail de l’appel de Camille Fictive/,
    });
    await user.click(secondButton);
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c2'));
    await waitFor(() => expect(detailCalls().length).toBe(detailCount + 1));
    expect(detailCalls().at(-1)?.url).toContain('calls/c2/detail');
    await waitFor(() => expect(within(panel).getByText('Client Deux')).toBeInTheDocument());
    expect(within(panel).queryByText('Client Un')).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Détail de l’appel' })).toBe(panel);
    expect(pushStateSpy).toHaveBeenCalledTimes(1);
    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', expect.stringContaining('appel=c2'));
    expect(window.history.length).toBe(historyLength);
    expect(window.history.state?.__NA).toBe(true);
  });

  it('régression Next 16 : précédent/suivant met à jour l’URL et le panneau sans entrée d’historique', async () => {
    const user = userEvent.setup();
    historyImpl = async (url) => {
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1');
      return makeHistoryResponse({
        page,
        limit: 25,
        total: 942,
        totalPages: 38,
        data: [makeHistoryItem({ id: page === 2 ? 'c2' : 'c1' })],
      });
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(backSpy).not.toHaveBeenCalled();
    const historyLength = window.history.length;

    await user.click(within(panel).getByRole('button', { name: 'Appel suivant' }));
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c2'));
    expect(mocks.params.get('page')).toBe('2');
    expect(await within(panel).findByText('Client Deux')).toBeInTheDocument();
    expect(within(panel).queryByText('Client Un')).not.toBeInTheDocument();
    expect(detailCalls().at(-1)?.url).toContain('calls/c2/detail');
    expect(window.history.length).toBe(historyLength);
    await screen.findByText(/26 à 50 sur 942 appels/);

    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c1'));
    expect(mocks.params.get('page')).toBeNull();
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(window.history.length).toBe(historyLength);
  });

  it('régression Next 16 : ferme depuis une URL directe par Échap, × et Retour mobile', async () => {
    const user = userEvent.setup();
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    let panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.params.get('appel')).toBeNull();
    expect(backSpy).not.toHaveBeenCalled();

    cleanup();
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Fermer le détail de l’appel' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.params.get('appel')).toBeNull();
    expect(screen.getByRole('table')).toBeInTheDocument();

    cleanup();
    mocks.isMobile = true;
    layoutWidth = 390;
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const dialog = await screen.findByRole('dialog', { name: 'Détail de l’appel' });
    expect(await within(dialog).findByText('Client Un')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Retour à la liste' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Détail de l’appel' })).not.toBeInTheDocument(),
    );
    expect(mocks.params.get('appel')).toBeNull();
  });

  it('ouvre le détail par URL directe et le ferme par replaceState sans entrée d’historique', async () => {
    const user = userEvent.setup();
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(detailCalls()[0]?.url).toContain('context=1&periode=all');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Fermer le détail de l’appel' }));
    await waitFor(() => expect(mocks.params.get('appel')).toBeNull());
    expect(backSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );

    const openButton = await openDetailButton();
    await user.click(openButton);
    await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('navigue au clavier précédent/suivant, ignore les champs de saisie et synchronise la page du voisin', async () => {
    const user = userEvent.setup();
    historyImpl = async (url) => {
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1');
      return makeHistoryResponse({
        page,
        limit: 25,
        total: 942,
        totalPages: 38,
        data: [makeHistoryItem({ id: page === 2 ? 'c2' : 'c1' })],
      });
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    await waitHistory();

    const searchbox = screen.getByRole('searchbox', {
      name: 'Rechercher un client ou un numéro',
    });
    searchbox.focus();
    await user.keyboard('{ArrowRight}');
    expect(mocks.params.get('appel')).toBe('c1');

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );
    await user.click(await openDetailButton());
    const reopened = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(reopened).findByText('Client Un')).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c2'));
    await waitFor(() => expect(mocks.params.get('page')).toBe('2'));
    expect(historyCalls().at(-1)?.url).toContain('page=2');
    expect(await screen.findByText(/26 à 50 sur 942 appels/)).toBeInTheDocument();
    await waitFor(() => expect(within(reopened).getByText('Client Deux')).toBeInTheDocument());

    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c1'));
    await waitFor(() => expect(mocks.params.get('page')).toBeNull());
  });

  it('remplace le contenu par un squelette au changement d’appel et ignore une réponse obsolète', async () => {
    const user = userEvent.setup();
    requestsImpl = async () =>
      makeRequestsResponse({
        data: [makeRequestItem({ id: 'm1', callId: 'c2', content: 'Demande avec appel c2' })],
        pending: 1,
        done: 0,
      });
    const d1 = deferred<CallDetailResponse>();
    const d2 = deferred<CallDetailResponse>();
    detailImpl = (url) => {
      const match = /calls\/([^/]+)\/detail/.exec(url);
      const id = match?.[1] ?? 'c1';
      return id === 'c2' ? d2.promise : d1.promise;
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(panel.querySelector('.animate-pulse')).not.toBeNull();
    expect(screen.queryByText('Client Un')).not.toBeInTheDocument();

    const openCallFromRequest = await screen.findByRole('menuitem', {
      name: /Ouvrir le détail de l’appel/,
    });
    await user.click(openCallFromRequest);
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c2'));
    expect(panel.querySelector('.animate-pulse')).not.toBeNull();

    await act(async () => {
      d2.resolve(detailFor('c2'));
      await d2.promise;
    });
    expect(await within(panel).findByText('Client Deux')).toBeInTheDocument();

    await act(async () => {
      d1.resolve(detailFor('c1'));
      await d1.promise;
    });
    expect(within(panel).getByText('Client Deux')).toBeInTheDocument();
    expect(within(panel).queryByText('Client Un')).not.toBeInTheDocument();
  });

  it('affiche les demandes en attente, limite à 3 sur desktop, réduit sans réouverture automatique et développe', async () => {
    const user = userEvent.setup();
    requestsImpl = async () =>
      makeRequestsResponse({
        data: [1, 2, 3, 4, 5].map((index) =>
          makeRequestItem({
            id: `m${index}`,
            content: `Demande numéro ${index}`,
            customerName: `Client ${index}`,
          }),
        ),
        pending: 5,
        done: 0,
      });
    renderCalls();
    await waitHistory();
    const header = await screen.findByRole('button', { name: '5 demandes à traiter' });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Demande numéro 1')).toBeVisible();
    expect(screen.getByText('Demande numéro 3')).toBeVisible();
    expect(screen.queryByText('Demande numéro 4')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Afficher les demandes supplémentaires' }));
    expect(screen.getByText('Demande numéro 4')).toBeInTheDocument();
    expect(screen.getByText('Demande numéro 5')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Afficher les demandes supplémentaires' }),
    ).not.toBeInTheDocument();

    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Demande numéro 1')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'Messages traités (0)' })).toBeInTheDocument();

    // Un changement de période ne rouvre pas le bloc réduit volontairement.
    await user.click(screen.getByRole('menuitem', { name: 'Hier' }));
    await waitFor(() => expect(mocks.params.get('periode')).toBe('yesterday'));
    expect(screen.getByRole('button', { name: '5 demandes à traiter' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await user.click(screen.getByRole('button', { name: '5 demandes à traiter' }));
    expect(screen.getByRole('button', { name: '5 demandes à traiter' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByText('Demande numéro 1')).toBeVisible();
  });

  it('applique les actions des demandes : rappel tel: sans PATCH, traitement, autres conservées, annulation', async () => {
    const user = userEvent.setup();
    let phase = 0;
    requestsImpl = async () =>
      makeRequestsResponse({
        data:
          phase === 0
            ? [
                makeRequestItem({ id: 'm1', content: 'Premier message fictif' }),
                makeRequestItem({
                  id: 'm2',
                  content: 'Deuxième message fictif',
                  customerName: 'Autre Client Fictif',
                }),
              ]
            : [
                makeRequestItem({
                  id: 'm2',
                  content: 'Deuxième message fictif',
                  customerName: 'Autre Client Fictif',
                }),
              ],
        pending: phase === 0 ? 2 : 1,
        done: phase === 0 ? 0 : 1,
      });
    const gate = deferred<unknown>();
    patchImpl = async (_url, body) => {
      const status = (body as { status?: string } | undefined)?.status;
      if (status === 'DONE') {
        phase = 1;
        return gate.promise;
      }
      phase = 0;
      return { ok: true };
    };
    renderCalls();
    expect(await screen.findByText('Premier message fictif')).toBeInTheDocument();
    const firstCard = screen.getByText('Premier message fictif').closest('li') as HTMLElement;
    const phoneLink = within(firstCard).getByRole('link', { name: /Rappeler/ });
    expect(phoneLink).toHaveAttribute('href', 'tel:+33199000001');
    expect(mocks.patch).not.toHaveBeenCalled();

    const markButton = within(firstCard).getByRole('button', { name: /Marquer comme traité/ });
    fireEvent.click(markButton);
    fireEvent.click(markButton);
    expect(mocks.patch).toHaveBeenCalledTimes(1);
    expect(mocks.patch).toHaveBeenCalledWith('calls/messages/m1', { status: 'DONE' });
    expect(markButton).toBeDisabled();
    await act(async () => {
      gate.resolve({ ok: true });
      await gate.promise;
    });
    await waitFor(() =>
      expect(screen.queryByText('Premier message fictif')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Deuxième message fictif')).toBeInTheDocument();
    const feedback = await screen.findByRole('status');
    expect(feedback).toHaveTextContent('marquée comme traitée');
    const undo = within(feedback).getByRole('button', { name: 'Remettre à traiter' });
    await user.click(undo);
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('calls/messages/m1', { status: 'PENDING' }),
    );
    expect(await screen.findByText('Premier message fictif')).toBeInTheDocument();
  });

  it('conserve la demande en cas d’erreur de traitement et propose un nouvel essai', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    patchImpl = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('Erreur de traitement temporaire');
      return { ok: true };
    };
    requestsImpl = async () =>
      makeRequestsResponse({
        data: [makeRequestItem({ id: 'm1', content: 'Message à traiter fictif' })],
        pending: 1,
        done: 0,
      });
    renderCalls();
    await screen.findByText('Message à traiter fictif');
    await user.click(screen.getByRole('button', { name: /Marquer comme traité/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Erreur de traitement temporaire');
    expect(screen.getByText('Message à traiter fictif')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(mocks.patch).toHaveBeenCalledTimes(2));
  });

  it('désactive les actions en lecture seule et affiche une note dédiée', async () => {
    mocks.activeSite = { role: 'READ_ONLY' };
    requestsImpl = async () =>
      makeRequestsResponse({
        data: [makeRequestItem({ content: 'Message lecture seule' })],
        pending: 1,
        done: 0,
      });
    renderCalls();
    await screen.findByText('Message lecture seule');
    const mark = screen.getByRole('button', { name: /Marquer comme traité/ });
    expect(mark).toBeDisabled();
    expect(
      screen.getByText(/Lecture seule : le traitement des demandes est désactivé/),
    ).toBeInTheDocument();
    fireEvent.click(mark);
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('affiche les demandes supplémentaires puis pagine les demandes, indépendamment de la période', async () => {
    const user = userEvent.setup();
    requestsImpl = async (url) => {
      const params = new URL(url, 'http://localhost').searchParams;
      const page = Number(params.get('page') ?? '1');
      const base = page === 2 ? 100 : 0;
      return makeRequestsResponse({
        data: Array.from({ length: 10 }, (_, index) =>
          makeRequestItem({
            id: `m${base + index + 1}`,
            content: `Demande page ${page} numéro ${index + 1}`,
            customerName: `Client ${base + index + 1}`,
          }),
        ),
        page,
        limit: 10,
        total: 15,
        totalPages: 2,
        pending: 15,
        done: 0,
      });
    };
    renderCalls();
    await screen.findByText('Demande page 1 numéro 1');
    expect(requestsCalls()[0]?.url).toBe('calls/requests?statut=pending&page=1&limit=10');
    expect(requestsCalls().every((call) => !call.url.includes('periode'))).toBe(true);
    expect(
      screen.queryByRole('navigation', { name: 'Pagination des demandes' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Afficher les demandes supplémentaires' }));
    expect(screen.getByText('Demande page 1 numéro 10')).toBeInTheDocument();
    const requestsNav = screen.getByRole('navigation', { name: 'Pagination des demandes' });
    expect(within(requestsNav).getByText('Page 1 sur 2')).toBeInTheDocument();
    await user.click(within(requestsNav).getByRole('button', { name: /Suivant/ }));
    expect(await screen.findByText('Demande page 2 numéro 1')).toBeInTheDocument();
    expect(requestsCalls().at(-1)?.url).toBe('calls/requests?statut=pending&page=2&limit=10');
  });

  it('rend les messages traités accessibles sans appel associé, remet à traiter et ouvre l’appel lié', async () => {
    const user = userEvent.setup();
    let m9Pending = false;
    requestsImpl = async (url) => {
      const statut = new URL(url, 'http://localhost').searchParams.get('statut') ?? 'pending';
      if (statut === 'done') {
        const items = [
          makeRequestItem({
            id: 'm9',
            status: 'DONE',
            callId: null,
            callCreatedAt: null,
            content: 'Message traité sans appel',
          }),
          makeRequestItem({
            id: 'm10',
            status: 'DONE',
            callId: 'c2',
            content: 'Message traité avec appel',
          }),
        ];
        return makeRequestsResponse({
          data: items,
          pending: m9Pending ? 1 : 0,
          done: items.length,
          total: items.length,
          totalPages: 1,
        });
      }
      return makeRequestsResponse({
        data: m9Pending
          ? [makeRequestItem({ id: 'm9', content: 'Message traité sans appel' })]
          : [],
        pending: m9Pending ? 1 : 0,
        done: 2,
        total: m9Pending ? 1 : 0,
        totalPages: m9Pending ? 1 : 0,
      });
    };
    patchImpl = async () => {
      m9Pending = true;
      return { ok: true };
    };
    renderCalls();
    await waitHistory();
    const seeDone = await screen.findByRole('button', { name: 'Messages traités (2)' });
    await user.click(seeDone);
    const dialog = await screen.findByRole('dialog', { name: 'Messages traités' });
    expect(await within(dialog).findByText('Message traité sans appel')).toBeInTheDocument();
    expect(requestsCalls().some((call) => call.url.includes('statut=done'))).toBe(true);
    const withoutCall = within(dialog)
      .getByText('Message traité sans appel')
      .closest('li') as HTMLElement;
    expect(
      within(withoutCall).queryByRole('button', { name: /Ouvrir l’appel/ }),
    ).not.toBeInTheDocument();
    await user.click(within(withoutCall).getByRole('button', { name: 'Remettre à traiter' }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('calls/messages/m9', { status: 'PENDING' }),
    );

    const withCall = within(dialog)
      .getByText('Message traité avec appel')
      .closest('li') as HTMLElement;
    await user.click(within(withCall).getByRole('button', { name: /Ouvrir l’appel/ }));
    await waitFor(() => expect(mocks.params.get('appel')).toBe('c2'));
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Deux')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Messages traités' })).not.toBeInTheDocument();
  });

  it('pagine le dialogue des messages traités', async () => {
    const user = userEvent.setup();
    requestsImpl = async (url) => {
      const params = new URL(url, 'http://localhost').searchParams;
      if (params.get('statut') === 'done') {
        const page = Number(params.get('page') ?? '1');
        return makeRequestsResponse({
          data: [
            makeRequestItem({
              id: page === 2 ? 'm12' : 'm11',
              status: 'DONE',
              content: page === 2 ? 'Message traité page 2' : 'Message traité page 1',
            }),
          ],
          page,
          limit: 20,
          total: 25,
          totalPages: 2,
          pending: 0,
          done: 25,
        });
      }
      return makeRequestsResponse({ data: [], pending: 0, done: 25, total: 0, totalPages: 0 });
    };
    renderCalls();
    await waitHistory();
    await user.click(await screen.findByRole('button', { name: 'Messages traités (25)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Messages traités' });
    expect(await within(dialog).findByText('Message traité page 1')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /Suivant/ }));
    expect(await within(dialog).findByText('Message traité page 2')).toBeInTheDocument();
    expect(requestsCalls().at(-1)?.url).toBe('calls/requests?statut=done&page=2&limit=20');
  });

  it('compatibilise l’ancien lien tab=performances avec statistiques déployées et retire tab', async () => {
    renderCalls('/dashboard/calls?periode=all&tab=performances');
    expect(
      await screen.findByRole('heading', { name: 'Évolution des appels et réservations' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réduire les statistiques' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await waitFor(() => expect(mocks.params.get('tab')).toBeNull());
    expect(mocks.params.get('periode')).toBe('all');
    expect(perfCalls()).toHaveLength(1);
  });

  it('compatibilise tab=a-traiter en déployant les demandes sur mobile et retire tab', async () => {
    mocks.isMobile = true;
    layoutWidth = 390;
    requestsImpl = async () =>
      makeRequestsResponse({
        data: [makeRequestItem({ id: 'm1', content: 'Demande mobile forcée' })],
        pending: 1,
        done: 0,
      });
    renderCalls('/dashboard/calls?periode=all&tab=a-traiter');
    const header = await screen.findByRole('button', { name: '1 demande à traiter' });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Demande mobile forcée')).toBeVisible();
    await waitFor(() => expect(mocks.params.get('tab')).toBeNull());
  });

  it('compatibilise tab=a-traiter sans demande en attente en ouvrant le dialogue des messages traités', async () => {
    requestsImpl = async (url) => {
      const statut = new URL(url, 'http://localhost').searchParams.get('statut') ?? 'pending';
      if (statut === 'done') {
        return makeRequestsResponse({
          data: [
            makeRequestItem({
              id: 'm9',
              status: 'DONE',
              content: 'Message traité hérité',
            }),
          ],
          pending: 0,
          done: 1,
        });
      }
      return makeRequestsResponse({ data: [], pending: 0, done: 1, total: 0, totalPages: 0 });
    };
    renderCalls('/dashboard/calls?periode=all&tab=a-traiter');
    const dialog = await screen.findByRole('dialog', { name: 'Messages traités' });
    expect(await within(dialog).findByText('Message traité hérité')).toBeInTheDocument();
    await waitFor(() => expect(mocks.params.get('tab')).toBeNull());
  });

  it('compatibilise tab=historique sans déployer les statistiques', async () => {
    renderCalls('/dashboard/calls?periode=all&tab=historique');
    await waitHistory();
    await waitFor(() => expect(mocks.params.get('tab')).toBeNull());
    expect(perfCalls()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Voir les statistiques' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('affiche une erreur locale des statistiques sans bloquer l’historique, avec Réessayer', async () => {
    const user = userEvent.setup();
    let failPerf = true;
    performanceImpl = async () => {
      if (failPerf) throw new Error('Statistiques indisponibles');
      return makePerformanceResponse();
    };
    renderCalls();
    await waitHistory();
    await user.click(screen.getByRole('button', { name: 'Voir les statistiques' }));
    expect(await screen.findByText('Statistiques indisponibles')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    failPerf = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(
      await screen.findByRole('heading', { name: 'Évolution des appels et réservations' }),
    ).toBeInTheDocument();
  });

  it('affiche une erreur des demandes sans bloquer l’historique, avec Réessayer', async () => {
    const user = userEvent.setup();
    let failRequests = true;
    requestsImpl = async () => {
      if (failRequests) throw new Error('Demandes indisponibles');
      return makeRequestsResponse({
        data: [makeRequestItem({ content: 'Demande après reprise' })],
        pending: 1,
        done: 0,
      });
    };
    renderCalls();
    await waitHistory();
    expect(await screen.findByText('Demandes indisponibles')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    failRequests = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Demande après reprise')).toBeInTheDocument();
  });

  it('affiche une erreur de détail sans fermer la liste et permet de réessayer', async () => {
    const user = userEvent.setup();
    let failDetail = true;
    detailImpl = async (url) => {
      if (failDetail) throw new Error('Détail indisponible');
      const match = /calls\/([^/]+)\/detail/.exec(url);
      return detailFor(match?.[1] ?? 'c1');
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Détail indisponible')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    failDetail = false;
    await user.click(within(panel).getByRole('button', { name: 'Réessayer' }));
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
  });

  it('affiche le client dépliable enrichi, la réservation en consultation seule, la transcription et l’audio', async () => {
    const user = userEvent.setup();
    detailImpl = async () => {
      const base = makeDetailResponse();
      return makeDetailResponse({
        call: {
          ...base.call,
          transcript: 'Paroles fictives du client.',
          recordingStatus: 'AVAILABLE',
          recordingPlayable: true,
          recordingExpiresAt: '2099-01-01T00:00:00.000Z',
        },
        client: {
          ...base.client!,
          name: 'Client Un',
          notes: 'Préfère la terrasse.',
          specialOccasion: 'Anniversaire',
        },
        navigation: { previousId: null, nextId: 'c2' },
      });
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(within(panel).getByText('Paroles fictives du client.')).toBeInTheDocument();
    const audio = panel.querySelector('audio');
    expect(audio).not.toBeNull();
    expect(audio?.getAttribute('src')).toContain('/api/proxy/calls/c1/recording');

    // Réservation en consultation uniquement : pas de formulaire d'édition.
    expect(within(panel).getByText('Réservation confirmée')).toBeInTheDocument();
    expect(within(panel).getByText('Date')).toBeInTheDocument();
    expect(within(panel).getByText('Heure')).toBeInTheDocument();
    expect(within(panel).getByText('Couverts')).toBeInTheDocument();
    expect(within(panel).getByText('Recette estimée')).toBeInTheDocument();
    expect(
      within(panel).getByRole('link', { name: /Consulter la réservation/ }),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('textbox')).not.toBeInTheDocument();
    expect(panel.querySelector('form')).toBeNull();

    // Bloc client dépliable enrichi depuis visitSummary + préférences enregistrées.
    const clientToggle = within(panel).getByRole('button', { name: 'Informations client' });
    expect(clientToggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(panel).getByText('Préfère la terrasse.')).not.toBeVisible();
    await user.click(clientToggle);
    expect(clientToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByText('Préfère la terrasse.')).toBeVisible();
    expect(within(panel).getByText('Anniversaire')).toBeVisible();
    expect(within(panel).getByText('Visites').parentElement?.textContent).toMatch(/4/);
    expect(within(panel).getByText('Prochaine réservation')).toBeVisible();
    expect(within(panel).getByText('Dernière réservation')).toBeVisible();
    expect(within(panel).getByRole('link', { name: /Voir la fiche client/ })).toHaveAttribute(
      'href',
      '/dashboard/customers/crm/cust-1',
    );
  });

  it('traite un message depuis le détail, met à jour la vue et affiche la transcription', async () => {
    const user = userEvent.setup();
    let messageDone = false;
    detailImpl = async () => {
      const base = makeDetailResponse();
      return makeDetailResponse({
        call: {
          ...base.call,
          outcome: 'MESSAGE',
          resultKey: 'MESSAGE',
          transcript: 'Paroles fictives du client.',
          recordingStatus: 'NOT_REQUESTED',
        },
        reservation: null,
        messages: [
          {
            id: 'm1',
            status: messageDone ? 'DONE' : 'PENDING',
            customerName: 'Client Fictif',
            customerPhone: '+331****0001',
            content: 'Contenu réel du message fictif.',
            createdAt: '2026-12-20T11:00:00.000Z',
            updatedAt: '2026-12-20T11:00:00.000Z',
          },
        ],
      });
    };
    patchImpl = async () => {
      messageDone = true;
      return { ok: true };
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Contenu réel du message fictif.')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: /Marquer comme traité/ }));
    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('calls/messages/m1', { status: 'DONE' }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('complementary', { name: 'Détail de l’appel' })).getByRole(
          'button',
          { name: /Remettre à traiter/ },
        ),
      ).toBeInTheDocument(),
    );
  });

  it('affiche un enregistrement expiré sans lecteur factice', async () => {
    detailImpl = async () => {
      const base = makeDetailResponse();
      return makeDetailResponse({
        call: {
          ...base.call,
          recordingStatus: 'AVAILABLE',
          recordingPlayable: false,
          recordingExpiresAt: '2026-12-19T11:00:00.000Z',
        },
      });
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Enregistrement expiré.')).toBeInTheDocument();
    expect(panel.querySelector('audio')).toBeNull();
  });

  it('met en pause l’audio au changement d’appel et à la fermeture du panneau', async () => {
    const user = userEvent.setup();
    detailImpl = async (url) => {
      const match = /calls\/([^/]+)\/detail/.exec(url);
      const base = detailFor(match?.[1] ?? 'c1');
      return makeDetailResponse({
        ...base,
        call: {
          ...base.call,
          recordingStatus: 'AVAILABLE',
          recordingPlayable: true,
          recordingExpiresAt: '2099-01-01T00:00:00.000Z',
        },
      });
    };
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    const panel = await screen.findByRole('complementary', { name: 'Détail de l’appel' });
    expect(await within(panel).findByText('Client Un')).toBeInTheDocument();
    expect(panel.querySelector('audio')).not.toBeNull();
    expect(pauseSpy).not.toHaveBeenCalled();

    await user.click(within(panel).getByRole('button', { name: 'Appel suivant' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('complementary', { name: 'Détail de l’appel' })).getByText(
          'Client Deux',
        ),
      ).toBeInTheDocument(),
    );
    expect(pauseSpy).toHaveBeenCalled();
    const pausesAfterChange = pauseSpy.mock.calls.length;

    await user.click(
      within(screen.getByRole('complementary', { name: 'Détail de l’appel' })).getByRole('button', {
        name: 'Fermer le détail de l’appel',
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
      ).not.toBeInTheDocument(),
    );
    expect(pauseSpy.mock.calls.length).toBeGreaterThan(pausesAfterChange);
  });

  it('affiche les erreurs d’historique avec récupération et les états vides sans compteur trompeur', async () => {
    const user = userEvent.setup();
    let failHistory = true;
    historyImpl = async () => {
      if (failHistory) throw new Error('Panne API');
      return makeHistoryResponse();
    };
    renderCalls();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Panne API');
    expect(screen.queryByText(/1 à 25/)).not.toBeInTheDocument();
    expect(screen.queryByText('Aucun appel sur cette période.')).not.toBeInTheDocument();
    failHistory = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText(/1 à 25 sur 942 appels/)).toBeInTheDocument();
  });

  it('propose « Voir tous les appels » quand la période est vide et de l’historique existe', async () => {
    const user = userEvent.setup();
    historyImpl = async () =>
      makeHistoryResponse({
        data: [],
        total: 0,
        totalPages: 0,
        page: 1,
        summary: makeSummary({
          callsReceived: 0,
          linkedReservations: 0,
          confirmedReservations: 0,
          confirmedCovers: 0,
          estimatedRevenue: null,
          conversionRate: null,
        }),
        meta: {
          timeZone: 'Europe/Paris',
          todayKey: '2026-12-20',
          yesterdayKey: '2026-12-19',
          allTimeCalls: 942,
          recordingFilterAvailable: true,
        },
      });
    renderCalls('/dashboard/calls?periode=7d');
    expect(await screen.findByText('Aucun appel sur cette période.')).toBeInTheDocument();
    expect(
      (await screen.findByRole('article', { name: 'Indicateur CA estimé' })).textContent,
    ).toContain('—');
    await user.click(screen.getByRole('button', { name: 'Voir tous les appels' }));
    await waitFor(() => expect(mocks.params.get('periode')).toBe('all'));
  });

  it('signale une période personnalisée invalide sans appeler l’API', async () => {
    renderCalls('/dashboard/calls?periode=custom&du=2026-12-05&au=2026-12-01');
    expect(await screen.findByText(/Période personnalisée invalide/)).toBeInTheDocument();
    expect(historyCalls()).toHaveLength(0);
  });

  it('regroupe les filtres primaires et secondaires dans le bouton Filtres en mode compact', async () => {
    const user = userEvent.setup();
    renderCalls('/dashboard/calls?periode=all&appel=c1&motif=CANCEL&reservation=1');
    await waitHistory();
    expect(screen.queryByLabelText('Filtrer par motif')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Filtrer par résultat')).not.toBeInTheDocument();
    expect(
      screen.getByRole('searchbox', { name: 'Rechercher un client ou un numéro' }),
    ).toBeVisible();
    const filtersButton = screen.getByRole('button', { name: /^Filtres/ });
    expect(filtersButton).toHaveAttribute('aria-haspopup', 'dialog');
    expect(filtersButton.textContent).toContain('2');
    await user.click(filtersButton);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Motif')).toHaveValue('CANCEL');
    await user.selectOptions(within(dialog).getByLabelText('Motif'), 'RESERVATION');
    await waitFor(() => expect(mocks.params.get('motif')).toBe('RESERVATION'));
    await user.click(within(dialog).getByRole('button', { name: 'Afficher les résultats' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('affiche en mobile des cartes compactes, des demandes repliées déployables et un détail plein écran avec retour', async () => {
    mocks.isMobile = true;
    layoutWidth = 390;
    const user = userEvent.setup();
    requestsImpl = async () =>
      makeRequestsResponse({
        data: [makeRequestItem({ id: 'm1', content: 'Demande mobile' })],
        pending: 1,
        done: 0,
      });
    renderCalls();
    await waitHistory();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(
      screen.getByRole('searchbox', { name: 'Rechercher un client ou un numéro' }),
    ).toHaveAttribute('placeholder', 'Client ou téléphone');
    expect(historyCalls()[0]?.url).toContain('limit=20');
    expect(
      await screen.findByRole('article', { name: 'Indicateur CA estimé' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('article', { name: /^Indicateur / })).toHaveLength(4);

    const requestsHeader = await screen.findByRole('button', { name: '1 demande à traiter' });
    expect(requestsHeader).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Demande mobile')).not.toBeVisible();
    await user.click(requestsHeader);
    expect(requestsHeader).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Demande mobile')).toBeVisible();

    const openButton = await openDetailButton();
    await user.click(openButton);
    const dialog = await screen.findByRole('dialog', { name: 'Détail de l’appel' });
    expect(await within(dialog).findByText('Client Un')).toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
    ).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Retour à la liste' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Détail de l’appel' })).not.toBeInTheDocument(),
    );
    expect(screen.getByText(/1 à 25 sur 942 appels/)).toBeInTheDocument();
    expect(screen.getByText('Demande mobile')).toBeVisible();
  });

  it('regroupe recherche et filtres dans un panneau mobile adapté', async () => {
    mocks.isMobile = true;
    layoutWidth = 390;
    const user = userEvent.setup();
    renderCalls();
    await waitHistory();
    const mobileFilter = screen
      .getAllByRole('button', { name: /^Filtres/ })
      .find((button) => button.getAttribute('aria-haspopup') === 'dialog') as HTMLElement;
    await user.click(mobileFilter);
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Motif'), 'CANCEL');
    await user.click(within(dialog).getByLabelText('Avec message à traiter'));
    await waitFor(() => {
      expect(mocks.params.get('motif')).toBe('CANCEL');
      expect(mocks.params.get('message')).toBe('1');
    });
    await user.click(within(dialog).getByRole('button', { name: 'Afficher les résultats' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('passe en détail plein écran sous 1024 px de conteneur, y compris sur desktop étroit et tablette', async () => {
    const user = userEvent.setup();
    layoutWidth = 1000;
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    let dialog = await screen.findByRole('dialog', { name: 'Détail de l’appel' });
    expect(await within(dialog).findByText('Client Un')).toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: 'Détail de l’appel' }),
    ).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Retour à la liste' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Détail de l’appel' })).not.toBeInTheDocument(),
    );

    cleanup();
    layoutWidth = 820;
    renderCalls('/dashboard/calls?periode=all&appel=c1');
    dialog = await screen.findByRole('dialog', { name: 'Détail de l’appel' });
    expect(await within(dialog).findByText('Client Un')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Fermer le détail de l’appel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Détail de l’appel' })).not.toBeInTheDocument(),
    );
  });

  it('conserve le regroupement par jour et les libellés de résultat concrets', async () => {
    historyImpl = async () =>
      makeHistoryResponse({
        data: [
          makeHistoryItem({ id: 'c1' }),
          makeHistoryItem({
            id: 'c2',
            createdAt: '2026-12-19T10:00:00.000Z',
            dayKey: '2026-12-19',
            reservation: null,
            outcome: 'INFO',
            resultKey: 'INFO',
          }),
        ],
      });
    renderCalls();
    await waitHistory();
    const table = screen.getByRole('table');
    expect(within(table).getByText("Aujourd'hui")).toBeInTheDocument();
    expect(within(table).getByText('Hier')).toBeInTheDocument();
    expect(within(table).getByText('Renseignement')).toBeInTheDocument();
  });
});
