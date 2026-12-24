import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DashboardPage from './page';
import { baseContext } from './_pilotage/__tests__/fixtures';
import {
  impactContext,
  makeDecisionSummary,
  reservationDecision,
} from './_pilotage/__tests__/decision-fixtures';
import {
  referenceDecision,
  referenceSheetContext,
  referenceSheetReservations,
} from './_pilotage/__tests__/sheet-fixtures';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  orgId: 'org_test',
}));

vi.mock('../../lib/api', () => ({ useApi: () => mocks }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ENTITLEMENTS = { capabilities: { 'reservations.manage': true } };

const STATS_7D = {
  period: '7d',
  total_calls: 140,
  call_reservations: 50,
  total_reservations: 89,
  covers: 235,
  conversion_rate: 36,
  answered_rate: 90,
  estimated_revenue: 10105,
  revenue_recovered: 0,
  by_channel: [
    { channel: 'phone', reservations: 50, covers: 130 },
    { channel: 'website', reservations: 20, covers: 50 },
    { channel: 'google', reservations: 10, covers: 25 },
    { channel: 'ai', reservations: 5, covers: 12 },
    { channel: 'team', reservations: 4, covers: 18 },
  ],
};

const ANALYTICS_7D = {
  period: '7d',
  data: [
    { label: 'mar. 15', calls: 12, reservations: 7, covers: 18, revenue: 774 },
    { label: 'mer. 16', calls: 16, reservations: 10, covers: 26, revenue: 1118 },
  ],
};

function performanceToday(overrides: { callsReceived?: number; linkedReservations?: number } = {}) {
  return {
    period: { key: 'today', timeZone: 'Europe/Paris' },
    summary: {
      callsReceived: overrides.callsReceived ?? 29,
      linkedReservations: overrides.linkedReservations ?? 13,
      confirmedReservations: 12,
      confirmedCovers: 31,
      cancelledReservations: 1,
      estimatedRevenue: 1240,
      estimatedRevenuePartial: false,
      missingEstimateCount: 0,
      conversionRate: 0.448,
      conversionRateAfterCancellation: 0.41,
    },
    comparison: {
      available: false,
      partialPeriod: true,
      callsPct: null,
      linkedReservationsPct: null,
      conversionRatePts: null,
      estimatedRevenuePct: null,
    },
    previousSummary: null,
    series: { granularity: 'hour', points: [] },
    byIntent: [],
    byResult: [],
    heatmap: { cells: [], max: 0, totalCalls: 0 },
    activity: {
      totalDurationSec: 1200,
      averageDurationSec: 80,
      transferredCalls: 1,
      messagesLeft: 2,
      afterHoursCalls: 3,
    },
    meta: {
      allTimeCalls: 942,
      timeZone: 'Europe/Paris',
      todayKey: '2026-12-21',
      yesterdayKey: '2026-12-20',
    },
  };
}

function recentActivity() {
  return {
    reservations: [
      {
        id: 'r1',
        createdAt: '2026-12-21T18:17:00.000Z',
        partySize: 8,
        channel: 'PHONE',
        source: 'voice',
        callId: 'c1',
        customerName: 'Nom Interdit',
        customerPhone: '+33600000000',
      },
    ],
    calls: [
      {
        id: 'c1',
        createdAt: '2026-12-21T18:15:00.000Z',
        outcome: 'RESERVED',
        intent: 'RESERVATION',
        durationSec: 76,
        callerPhone: '+33600000000',
      },
    ],
  };
}

function answer(
  options: {
    context?: unknown;
    summary?: unknown;
    stats?: unknown;
    analytics?: unknown;
    performance?: unknown;
    recent?: unknown;
    reservations?: unknown;
    onSummary?: (call: number) => unknown;
    onContext?: (call: number) => unknown;
    onStats?: (call: number) => unknown;
    onAnalytics?: (call: number) => unknown;
  } = {},
) {
  let summaryCalls = 0;
  let contextCalls = 0;
  let statsCalls = 0;
  let analyticsCalls = 0;
  mocks.get.mockImplementation(async (url: string) => {
    if (url === 'dashboard/service-context') {
      contextCalls += 1;
      if (options.onContext) return options.onContext(contextCalls);
      return options.context ?? baseContext();
    }
    if (url === 'decisions/summary') {
      summaryCalls += 1;
      if (options.onSummary) return options.onSummary(summaryCalls);
      return options.summary ?? makeDecisionSummary();
    }
    if (url === 'entitlements') return ENTITLEMENTS;
    if (url === 'dashboard/stats?period=7d') {
      statsCalls += 1;
      if (options.onStats) return options.onStats(statsCalls);
      return options.stats ?? STATS_7D;
    }
    if (url === 'dashboard/analytics?period=7d') {
      analyticsCalls += 1;
      if (options.onAnalytics) return options.onAnalytics(analyticsCalls);
      return options.analytics ?? ANALYTICS_7D;
    }
    if (url === 'calls/performance?periode=today') {
      return options.performance ?? performanceToday();
    }
    if (url === 'dashboard/recent-activity?limit=10') {
      return options.recent ?? recentActivity();
    }
    if (url.startsWith('v2/reservations/day?date=')) {
      return options.reservations ?? [];
    }
    throw new Error(`Requête inattendue : ${url}`);
  });
}

const examen = () => screen.queryByRole('group', { name: 'Examen de la demande' });

describe('DashboardPage — chargement initial et états', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.post.mockResolvedValue(undefined);
    mocks.patch.mockResolvedValue(undefined);
    mocks.del.mockResolvedValue(undefined);
  });

  it('annonce les couverts confirmés de demain, avec un lien vers ce jour', async () => {
    const [row] = referenceSheetReservations();
    answer({
      reservations: [
        { ...row!, state: 'CONFIRMED', partySize: 4 },
        { ...row!, id: 'annulee', state: 'CANCELLED', partySize: 9 },
      ],
    });
    render(<DashboardPage />);

    const link = await screen.findByRole('link', { name: 'Demain : 4 couverts réservés' });
    expect(link).toHaveAttribute('href', '/dashboard/reservations?date=2026-12-23');
  });

  it('affiche date et chiffre du restaurant ; les quatre dimensions partent en parallèle, sans cascade', async () => {
    const started: string[] = [];
    const pending = new Map<string, (value: unknown) => void>();
    const deferred = [
      'dashboard/service-context',
      'decisions/summary',
      'dashboard/stats?period=7d',
      'dashboard/analytics?period=7d',
      'calls/performance?periode=today',
      'dashboard/recent-activity?limit=10',
    ];
    mocks.get.mockImplementation((url: string) => {
      started.push(url);
      if (deferred.includes(url)) {
        return new Promise((resolve) => pending.set(url, resolve));
      }
      if (url === 'entitlements') return Promise.resolve(ENTITLEMENTS);
      throw new Error(`Requête inattendue : ${url}`);
    });
    render(<DashboardPage />);
    await waitFor(() => {
      for (const url of deferred) expect(started).toContain(url);
    });
    // Aucun appel n'a encore répondu : les six requêtes ont bien été lancées ensemble.
    for (const url of deferred) expect(pending.has(url)).toBe(true);

    await act(async () => {
      pending.get('dashboard/service-context')?.(baseContext());
      pending.get('decisions/summary')?.(makeDecisionSummary());
      pending.get('dashboard/stats?period=7d')?.(STATS_7D);
      pending.get('dashboard/analytics?period=7d')?.(ANALYTICS_7D);
      pending.get('calls/performance?periode=today')?.(performanceToday());
      pending.get('dashboard/recent-activity?limit=10')?.(recentActivity());
    });
    expect(await screen.findByText('mardi 22 décembre')).toBeInTheDocument();
    expect(screen.getByText('23')).toBeInTheDocument();
    expect(screen.getByText('couverts réservés aujourd’hui')).toBeInTheDocument();
    // Dimension 3 et 4 affichées avec les données réelles des endpoints.
    expect(screen.getByRole('region', { name: 'Avec Suppernote' })).toHaveTextContent(
      '29 appels reçus depuis minuit',
    );
    expect(screen.getByRole('region', { name: 'La santé de mon restaurant' })).toHaveTextContent(
      'Réservations prises',
    );
    expect(screen.getByText('89')).toBeInTheDocument();
    for (const url of deferred) {
      expect(mocks.get.mock.calls.filter(([called]) => called === url)).toHaveLength(1);
    }
    // L'ancien repère de messages (doublon du centre de décisions) n'est plus appelé.
    expect(mocks.get.mock.calls.some(([url]) => String(url).startsWith('calls/messages'))).toBe(
      false,
    );
  });

  it('isole une erreur du contexte de service du reste de la page et permet de réessayer', async () => {
    let contextCalls = 0;
    answer({
      onContext: () => {
        contextCalls += 1;
        if (contextCalls === 1) throw new Error('Contexte du jour indisponible.');
        return baseContext();
      },
      summary: makeDecisionSummary(),
    });
    render(<DashboardPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Contexte du jour indisponible.');
    // Les autres dimensions restent affichées.
    expect(screen.getByRole('region', { name: 'Avec Suppernote' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'La santé de mon restaurant' })).toBeInTheDocument();
    expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText('couverts réservés aujourd’hui')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(contextCalls).toBe(2);
  });

  it('zone décisions : « Voir l’impact » puis confirmation rafraîchit contexte et décisions sans recharger', async () => {
    let summaryCalls = 0;
    let contextCalls = 0;
    answer({
      onContext: () => {
        contextCalls += 1;
        return impactContext();
      },
      onSummary: () => {
        summaryCalls += 1;
        return summaryCalls <= 2
          ? makeDecisionSummary({
              actionRequiredCount: 1,
              priorities: [reservationDecision()],
            })
          : makeDecisionSummary({
              generatedAt: '2026-12-21T18:46:00.000Z',
              actionRequiredCount: 0,
              priorities: [],
            });
      },
    });
    render(<DashboardPage />);
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(screen.getByText('lundi 21 décembre')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Voir l’impact/ }));
    expect(examen()).toHaveTextContent('42 couverts sur le service');
    expect(mocks.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmer à 20 h' }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/reservations/res-1/confirm', {
        expected: { startsAt: reservationDecision().serviceAt, partySize: 8 },
      }),
    );
    await waitFor(() => expect(summaryCalls).toBe(3));
    await waitFor(() => expect(contextCalls).toBe(2));
    await waitFor(() =>
      expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('lundi 21 décembre')).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(examen()).not.toBeInTheDocument();
  });

  it('feuille de service : ancre, aperçu 20 h, comparaison 20 h 30, retour exact sans écriture', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    Object.defineProperty(window, 'scrollY', { value: 120, configurable: true, writable: true });
    answer({
      context: referenceSheetContext(),
      summary: makeDecisionSummary({
        actionRequiredCount: 1,
        priorities: [referenceDecision()],
      }),
      reservations: referenceSheetReservations(),
    });
    render(<DashboardPage />);

    const anchor = await screen.findByRole('button', {
      name: 'Examiner la demande de 8 personnes à 20 h',
    });
    await user.click(screen.getByRole('button', { name: '19 h · 4 couverts · 2 réservations' }));
    expect(screen.getByRole('region', { name: 'Détail du créneau de 19 h' })).toBeInTheDocument();

    await user.click(anchor);
    expect(examen()).toHaveTextContent('42 couverts sur le service, dont 14 de 20 h à 21 h');
    await user.click(screen.getByRole('button', { name: 'Comparer à 20 h 30' }));
    expect(examen()).toHaveTextContent(/À la même minute1010inchangéAu pic, sur 30 min1210−2/);
    expect(screen.queryByRole('button', { name: /^Confirmer/ })).not.toBeInTheDocument();

    const restored = async () => {
      expect(examen()).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Détail du créneau de 19 h' })).toBeInTheDocument();
      expect(scrollTo).toHaveBeenLastCalledWith(0, 120);
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: /^Examiner la demande de 8 personnes/ }),
        ),
      );
    };
    await user.click(screen.getByRole('button', { name: 'Carnet actuel' }));
    await restored();

    await user.click(screen.getByRole('button', { name: /^Examiner la demande/ }));
    await user.click(screen.getByRole('button', { name: 'Comparer à 20 h 30' }));
    await user.keyboard('{Escape}');
    await restored();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });

  it('une erreur analytics n’empêche pas les dimensions 1, 2 et 3 de s’afficher', async () => {
    answer({
      analytics: undefined,
      onAnalytics: () => {
        throw new Error('Service analytics momentanément indisponible.');
      },
      summary: makeDecisionSummary({
        actionRequiredCount: 1,
        priorities: [reservationDecision()],
      }),
    });
    render(<DashboardPage />);
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(screen.getByText('couverts réservés aujourd’hui')).toBeInTheDocument();
    const activity = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('29 appels reçus depuis minuit'));
    // La santé garde ses indicateurs (source stats) sans alerte globale.
    const health = screen.getByRole('region', { name: 'La santé de mon restaurant' });
    await waitFor(() => expect(health).toHaveTextContent('89'));
    expect(screen.queryByText('Indicateurs indisponibles pour le moment')).not.toBeInTheDocument();
  });

  it('affiche « indicateurs indisponibles » sans faux zéros quand les statistiques échouent, puis récupère', async () => {
    let statsCalls = 0;
    answer({
      onStats: () => {
        statsCalls += 1;
        if (statsCalls === 1) throw new Error('Le service est momentanément indisponible.');
        return STATS_7D;
      },
    });
    render(<DashboardPage />);
    expect(await screen.findByText('Indicateurs indisponibles pour le moment')).toBeInTheDocument();
    expect(screen.queryByText('Réservations prises')).not.toBeInTheDocument();
    // Les dimensions 1 à 3 restent affichées.
    expect(await screen.findByText('couverts réservés aujourd’hui')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Avec Suppernote' })).toHaveTextContent(
      '29 appels reçus depuis minuit',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Réservations prises')).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(statsCalls).toBe(2);
  });

  it('aucune duplication de bloc analytique : une seule région santé, un seul graphique à l’approfondissement', async () => {
    answer();
    render(<DashboardPage />);
    await screen.findByText('Réservations prises');
    expect(screen.getAllByRole('region', { name: 'La santé de mon restaurant' })).toHaveLength(1);
    expect(screen.getAllByRole('region', { name: 'Avec Suppernote' })).toHaveLength(1);
    // La section analytique provisoire (« Synthèse de la période ») n'existe plus.
    expect(screen.queryByLabelText('Synthèse de la période')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Indicateurs clés' })).not.toBeInTheDocument();
  });

  it('navigation clavier : l’ordre suit les quatre dimensions, la tabulation ne saute aucune zone et Échap restaure le focus', async () => {
    answer({
      summary: makeDecisionSummary({
        actionRequiredCount: 1,
        priorities: [reservationDecision()],
      }),
    });
    const user = userEvent.setup();
    render(<DashboardPage />);
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    await screen.findByText('Réservations prises');

    const dimensions = [
      screen.getByRole('region', { name: 'Mon restaurant aujourd’hui' }),
      screen.getByRole('region', { name: 'Ce qui mérite mon attention' }),
      screen.getByRole('region', { name: 'Avec Suppernote' }),
      screen.getByRole('region', { name: 'La santé de mon restaurant' }),
    ];
    for (let index = 0; index < dimensions.length - 1; index += 1) {
      expect(
        dimensions[index].compareDocumentPosition(dimensions[index + 1]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    // En-tête : premier arrêt « Voir les appels », deuxième « Réservations », puis la dimension 1.
    const callsLink = screen.getByRole('link', { name: 'Voir les appels' });
    callsLink.focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Réservations' }));
    await user.tab();
    expect(dimensions[0].contains(document.activeElement)).toBe(true);

    // Journal ouvert au clavier depuis son bouton : Échap referme et rend le focus exact.
    const journal = screen.getByRole('button', { name: 'Journal' });
    journal.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.activeElement).toBe(journal);
  });
});

describe('DashboardPage : restaurant de démo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_DEMO_RESTAURANT_ID = 'demo-restaurant';
    mocks.orgId = 'demo-restaurant';
  });

  it('lit le service du restaurant de démo dans l’API, sans chiffres écrits en dur', async () => {
    mocks.get.mockRejectedValue(new Error('API absente'));
    render(<DashboardPage />);
    expect(screen.getByText('Démo')).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.get.mock.calls.some(([url]) => url === 'dashboard/service-context')).toBe(true),
    );
  });
});
