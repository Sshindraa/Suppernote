import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HealthSection } from '../HealthSection';
import { formatAggregateEUR } from '../health';
import { makePerformanceResponse, makeSummary } from '../../calls/__tests__/fixtures';
import type { CallsPerformanceResponse } from '../../calls/types';
import { ApiError } from '@/lib/api-error';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  orgId: 'org_test' as string | undefined,
  routerPush: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ useApi: () => mocks }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.routerPush }) }));
vi.mock('next/dynamic', async () => {
  const React = await import('react');
  return {
    default: (loader: () => Promise<{ default: React.ComponentType<Record<string, unknown>> }>) => {
      const Lazy = React.lazy(loader);
      return function DynamicMock(props: Record<string, unknown>) {
        return (
          <React.Suspense fallback={null}>
            <Lazy {...props} />
          </React.Suspense>
        );
      };
    },
  };
});
vi.mock('../../DashboardCharts', () => ({
  default: ({ analytics }: { analytics: Array<{ label: string }> }) => (
    <div data-testid="dashboard-charts" data-points={analytics.length} />
  ),
}));
vi.mock('../../EmptySlotsWidget', () => ({
  default: () => <div data-testid="empty-slots-widget" />,
}));
vi.mock('../../NoShowWidget', () => ({
  default: () => <div data-testid="no-show-widget" />,
}));

const POINTS_7D = [
  { label: 'mar. 15', calls: 12, reservations: 7, covers: 18, revenue: 774 },
  { label: 'mer. 16', calls: 16, reservations: 10, covers: 26, revenue: 1118 },
  { label: 'jeu. 17', calls: 14, reservations: 9, covers: 22, revenue: 946 },
  { label: 'ven. 18', calls: 21, reservations: 13, covers: 34, revenue: 1462 },
  { label: 'sam. 19', calls: 28, reservations: 18, covers: 49, revenue: 2107 },
  { label: 'dim. 20', calls: 31, reservations: 21, covers: 57, revenue: 2451 },
  { label: 'lun. 21', calls: 18, reservations: 11, covers: 29, revenue: 1247 },
];

function statsPayload(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

function analyticsPayload(points: unknown[] = POINTS_7D, period = '7d') {
  return { period, data: points };
}

function performancePayload(
  period: 'today' | '7d' | '30d' = '7d',
  overrides: Partial<CallsPerformanceResponse> = {},
): CallsPerformanceResponse {
  return makePerformanceResponse({
    period: {
      key: period,
      from: '2026-12-14T23:00:00.000Z',
      to: '2026-12-21T23:00:00.000Z',
      timeZone: 'Europe/Paris',
      dayCount: period === 'today' ? 1 : period === '7d' ? 7 : 30,
      todayKey: '2026-12-21',
    },
    summary: makeSummary({
      callsReceived: 29,
      linkedReservations: 13,
      confirmedReservations: 12,
      confirmedCovers: 31,
      conversionRate: 0.448,
    }),
    ...overrides,
  });
}

type Handlers = {
  stats?: (period: string) => Promise<unknown>;
  analytics?: (period: string) => Promise<unknown>;
  performance?: (period: string) => Promise<unknown>;
};

function setup(handlers: Handlers = {}) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path.startsWith('dashboard/stats?period=')) {
      const period = path.split('period=')[1];
      return handlers.stats ? handlers.stats(period) : statsPayload({ period });
    }
    if (path.startsWith('dashboard/analytics?period=')) {
      const period = path.split('period=')[1];
      return handlers.analytics ? handlers.analytics(period) : analyticsPayload(POINTS_7D, period);
    }
    if (path.startsWith('calls/performance?periode=')) {
      const period = path.split('periode=')[1] as 'today' | '7d' | '30d';
      return handlers.performance ? handlers.performance(period) : performancePayload(period);
    }
    throw new Error(`Requête inattendue : ${path}`);
  });
}

function callsTo(prefix: string) {
  return mocks.get.mock.calls.filter(([path]) => String(path).startsWith(prefix));
}

/** Les montants et pourcentages contiennent des espaces insécables : on compare le texte exact du span. */
function spanWithText(text: string) {
  return (_content: string, element: Element | null) =>
    element?.tagName === 'SPAN' && element.textContent === text;
}

describe('HealthSection — dimension « La santé de mon restaurant »', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orgId = 'org_test';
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
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 100,
      top: 0,
      left: 0,
      right: 800,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('affiche les trois indicateurs, la période par défaut et une comparaison neutralisée', async () => {
    setup();
    render(<HealthSection />);
    expect(await screen.findByText('Réservations prises')).toBeInTheDocument();
    expect(screen.getByText('Couverts réservés')).toBeInTheDocument();
    expect(screen.getByText('CA estimé')).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(screen.getByText('235')).toBeInTheDocument();
    const revenue = screen.getByText(spanWithText(formatAggregateEUR(10105)));
    expect(revenue.textContent).toMatch(/\u00A0€$/);
    expect(revenue.className).toContain('tabular-nums');
    expect(screen.getByText('Activité · 7 derniers jours')).toBeInTheDocument();
    expect(
      screen.getByText('Comparaison avec la période précédente indisponible.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '7 jours' })).toHaveAttribute('aria-pressed', 'true');
    // Les deux endpoints de la période par défaut partent une seule fois, en parallèle.
    expect(callsTo('dashboard/stats?period=7d')).toHaveLength(1);
    expect(callsTo('dashboard/analytics?period=7d')).toHaveLength(1);
    // L’approfondissement n’est pas chargé tant qu’il n’est pas ouvert.
    expect(callsTo('calls/performance')).toHaveLength(0);
  });

  it('porte les définitions du dictionnaire dans les infobulles', async () => {
    setup();
    const user = userEvent.setup();
    render(<HealthSection />);
    await screen.findByText('Réservations prises');
    await user.click(screen.getByRole('button', { name: 'Comprendre Réservations prises' }));
    const dialog = await screen.findByRole('dialog', { name: 'Réservations prises' });
    expect(dialog).toHaveTextContent('créées');
    expect(dialog).toHaveTextContent('prévues pendant la période');
    expect(within(dialog).getByRole('link', { name: 'Ouvrir l’historique' })).toHaveAttribute(
      'href',
      '/dashboard/reservations',
    );
  });

  it('affiche des variations correctes quand la période précédente existe', async () => {
    setup();
    render(
      <HealthSection
        previousTotals={{
          calls: 120,
          reservations: 80,
          covers: 220,
          revenue: 9000,
          callReservations: 40,
        }}
      />,
    );
    expect(await screen.findByText(spanWithText('+11,3\u00A0%'))).toBeInTheDocument();
    expect(screen.getByText(spanWithText('+6,8\u00A0%'))).toBeInTheDocument();
    expect(screen.getByText(spanWithText('+12,3\u00A0%'))).toBeInTheDocument();
    expect(
      screen.queryByText('Comparaison avec la période précédente indisponible.'),
    ).not.toBeInTheDocument();
  });

  it('neutralise chaque variation dont la base précédente est zéro', async () => {
    setup();
    render(
      <HealthSection
        previousTotals={{ calls: 0, reservations: 0, covers: 0, revenue: 0, callReservations: 0 }}
      />,
    );
    await screen.findByText('Réservations prises');
    expect(
      screen.getByText('Comparaison avec la période précédente indisponible.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Comparaison indisponible')).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('neutralise seulement les lignes à base zéro quand d’autres variations sont calculables', async () => {
    setup();
    render(
      <HealthSection
        previousTotals={{ calls: 10, reservations: 80, covers: 0, revenue: 0, callReservations: 5 }}
      />,
    );
    expect(await screen.findByText(spanWithText('+11,3\u00A0%'))).toBeInTheDocument();
    expect(screen.getAllByText('Comparaison indisponible')).toHaveLength(2);
    expect(screen.queryByText(spanWithText('+6,8\u00A0%'))).not.toBeInTheDocument();
  });

  it('change de période : un appel par période, données conservées pendant le chargement, retour sans refetch', async () => {
    let resolveStats30: (value: unknown) => void = () => undefined;
    let resolveAnalytics30: (value: unknown) => void = () => undefined;
    setup({
      stats: (period) => {
        if (period === '30d') {
          return new Promise((resolve) => {
            resolveStats30 = resolve;
          });
        }
        return Promise.resolve(statsPayload({ period }));
      },
      analytics: (period) => {
        if (period === '30d') {
          return new Promise((resolve) => {
            resolveAnalytics30 = resolve;
          });
        }
        return Promise.resolve(analyticsPayload(POINTS_7D, period));
      },
    });
    render(<HealthSection />);
    expect(await screen.findByText('89')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '30 jours' }));
    expect(screen.getByRole('button', { name: '30 jours' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Les données précédentes restent affichées pendant le chargement de la nouvelle période.
    expect(screen.getByText('Mise à jour…')).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(callsTo('dashboard/stats?period=30d')).toHaveLength(1);
    expect(callsTo('dashboard/analytics?period=30d')).toHaveLength(1);

    await act(async () => {
      resolveStats30(
        statsPayload({
          period: '30d',
          total_reservations: 200,
          covers: 520,
          estimated_revenue: 25000,
        }),
      );
      resolveAnalytics30(
        analyticsPayload(
          [{ label: '21/12', calls: 30, reservations: 20, covers: 50, revenue: 2500 }],
          '30d',
        ),
      );
    });
    expect(await screen.findByText('200')).toBeInTheDocument();
    expect(screen.getByText('Activité · 30 derniers jours')).toBeInTheDocument();
    expect(screen.queryByText('Mise à jour…')).not.toBeInTheDocument();

    // Retour sur 7 jours : données en cache, aucun nouvel appel.
    fireEvent.click(screen.getByRole('button', { name: '7 jours' }));
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(callsTo('dashboard/stats?period=7d')).toHaveLength(1);
    expect(callsTo('dashboard/analytics?period=7d')).toHaveLength(1);
  });

  it('isole une erreur analytics : les indicateurs restent affichés, erreur locale et Réessayer', async () => {
    let analyticsCalls = 0;
    setup({
      analytics: async (period) => {
        analyticsCalls += 1;
        if (analyticsCalls === 1) throw new Error('Service analytics momentanément indisponible.');
        return analyticsPayload(POINTS_7D, period);
      },
    });
    const user = userEvent.setup();
    render(<HealthSection />);
    expect(await screen.findByText('89')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Approfondir' }));
    const alert = await screen.findByRole('alert', {}, { timeout: 15000 });
    expect(alert).toHaveTextContent('Service analytics momentanément indisponible.');
    // Les indicateurs de niveau 1 ne sont pas affectés.
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-charts')).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: /Réessayer/ }));
    expect(
      await screen.findByTestId('dashboard-charts', {}, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(callsTo('dashboard/analytics?period=7d')).toHaveLength(2);
    expect(callsTo('dashboard/stats?period=7d')).toHaveLength(2);
  }, 15000);

  it('affiche « indicateurs indisponibles » sans faux zéros quand les statistiques échouent, puis récupère', async () => {
    let statsCalls = 0;
    setup({
      stats: async (period) => {
        statsCalls += 1;
        if (statsCalls === 1) throw new Error('Le service est momentanément indisponible.');
        return statsPayload({ period });
      },
    });
    render(<HealthSection />);
    expect(await screen.findByText('Indicateurs indisponibles pour le moment')).toBeInTheDocument();
    expect(screen.getByText('Le service est momentanément indisponible.')).toBeInTheDocument();
    expect(screen.queryByText('Réservations prises')).not.toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByText('Activité · 7 derniers jours')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Réservations prises')).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(statsCalls).toBe(2);
  });

  it('traite une réponse stats mal formée comme indisponible (jamais des zéros)', async () => {
    setup({ stats: async () => ({}) });
    render(<HealthSection />);
    expect(await screen.findByText('Indicateurs indisponibles pour le moment')).toBeInTheDocument();
    expect(screen.queryByText('Réservations prises')).not.toBeInTheDocument();
  });

  it('affiche un état calme et retire l’approfondissement quand la période est interdite (403)', async () => {
    setup({
      stats: async () => {
        throw new ApiError('Vous n’avez pas accès à cette fonction avec votre rôle.', 403, null);
      },
      analytics: async () => {
        throw new ApiError('Vous n’avez pas accès à cette fonction avec votre rôle.', 403, null);
      },
    });
    render(<HealthSection />);
    expect(
      await screen.findByText(
        'Les statistiques de la période sont réservées aux responsables de l’établissement.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approfondir' })).not.toBeInTheDocument();
  });

  it('approfondit à la demande : aria-expanded, contenu complet réutilisé, cache par période', async () => {
    setup();
    const user = userEvent.setup();
    render(<HealthSection />);
    await screen.findByText('Réservations prises');
    const toggle = screen.getByRole('button', { name: 'Approfondir' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'pilotage-health-deep');
    expect(callsTo('calls/performance')).toHaveLength(0);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('pilotage-health-deep')).not.toHaveAttribute('hidden');
    expect(await screen.findByTestId('dashboard-charts', {}, { timeout: 15000 })).toHaveAttribute(
      'data-points',
      '7',
    );
    expect(screen.getByRole('heading', { name: 'Réservations par canal' })).toBeInTheDocument();
    expect(await screen.findByTestId('empty-slots-widget')).toBeInTheDocument();
    expect(screen.getByTestId('no-show-widget')).toBeInTheDocument();
    expect(screen.getByText('Absences sur 90 jours')).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Appels et conversion' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Taux de conversion' }, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Réservations téléphone/)).toBeInTheDocument();
    expect(callsTo('calls/performance?periode=7d')).toHaveLength(1);

    // Réduire masque sans démonter les données ; rouvrir ne refait aucun appel.
    await user.click(screen.getByRole('button', { name: 'Réduire' }));
    expect(screen.getByRole('button', { name: 'Approfondir' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(document.getElementById('pilotage-health-deep')).toHaveAttribute('hidden');
    await user.click(screen.getByRole('button', { name: 'Approfondir' }));
    expect(callsTo('calls/performance?periode=7d')).toHaveLength(1);

    // Changement de période pendant l’approfondissement : 1 appel pour la nouvelle période.
    await user.click(screen.getByRole('button', { name: '30 jours' }));
    await waitFor(() => expect(callsTo('calls/performance?periode=30d')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: '7 jours' }));
    await waitFor(() => expect(callsTo('dashboard/stats?period=7d')).toHaveLength(1));
    expect(callsTo('calls/performance?periode=7d')).toHaveLength(1);
    expect(callsTo('calls/performance?periode=30d')).toHaveLength(1);
  }, 15000);

  it('n’appelle pas l’approfondissement tant qu’il est fermé, même après un changement de période', async () => {
    setup();
    render(<HealthSection />);
    await screen.findByText('Réservations prises');
    fireEvent.click(screen.getByRole('button', { name: '30 jours' }));
    await waitFor(() => expect(callsTo('dashboard/stats?period=30d')).toHaveLength(1));
    expect(callsTo('calls/performance')).toHaveLength(0);
  });

  it('conserve un état vide factuel dans l’approfondissement quand la période ne compte aucune activité', async () => {
    setup({
      stats: async () =>
        statsPayload({
          total_calls: 0,
          call_reservations: 0,
          total_reservations: 0,
          covers: 0,
          estimated_revenue: 0,
        }),
      analytics: async () =>
        analyticsPayload([{ label: 'lun. 21', calls: 0, reservations: 0, covers: 0, revenue: 0 }]),
      performance: async () =>
        performancePayload('7d', {
          summary: makeSummary({
            callsReceived: 0,
            linkedReservations: 0,
            confirmedReservations: 0,
            confirmedCovers: 0,
            estimatedRevenue: null,
            conversionRate: null,
          }),
        }),
    });
    const user = userEvent.setup();
    render(<HealthSection />);
    expect(await screen.findByText('Réservations prises')).toBeInTheDocument();
    expect(
      screen.getByText('Comparaison avec la période précédente indisponible.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approfondir' }));
    expect(
      await screen.findByText('Aucune activité enregistrée sur cette période.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Aucun appel sur cette période.')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-charts')).not.toBeInTheDocument();
  });

  it('isole une évolution hors formule : indicateurs et appels restent affichés, carte calme à l’approfondissement', async () => {
    setup({
      analytics: async () => {
        throw new ApiError(
          'L’évolution sur la période n’est pas incluse dans votre formule.',
          403,
          'CAPABILITY_NOT_INCLUDED',
        );
      },
    });
    const user = userEvent.setup();
    render(<HealthSection />);
    expect(await screen.findByText('Réservations prises')).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Approfondir' }));
    const lock = await screen.findByRole('region', { name: 'Évolution sur la période' });
    expect(lock).toHaveTextContent(
      'L’évolution sur la période n’est pas incluse dans votre formule.',
    );
    expect(within(lock).getByRole('link', { name: 'Voir les formules' })).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-charts')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Les indicateurs de niveau 1 et les appels (section réutilisée) restent accessibles.
    expect(screen.getByText('Réservations prises')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Appels et conversion' })).toBeInTheDocument();
  }, 15000);

  it('isole une évolution interdite par le rôle : message calme dans l’approfondissement, indicateurs intacts', async () => {
    setup({
      analytics: async () => {
        throw new ApiError('Vous n’avez pas accès à cette fonction avec votre rôle.', 403, null);
      },
    });
    const user = userEvent.setup();
    render(<HealthSection />);
    expect(await screen.findByText('Réservations prises')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Approfondir' }));
    expect(
      await screen.findByText(
        'L’évolution sur la période est réservée aux responsables de l’établissement.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-charts')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Appels et conversion' })).toBeInTheDocument();
  }, 15000);

  it('fonctionnalité hors formule : FeatureLockCard calme, sans réessai', async () => {
    setup({
      stats: async () => {
        throw new ApiError(
          'Les statistiques ne sont pas incluses dans votre formule.',
          403,
          'CAPABILITY_NOT_INCLUDED',
        );
      },
    });
    render(<HealthSection />);
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'La santé de mon restaurant' })).toHaveTextContent(
        'Les statistiques ne sont pas incluses dans votre formule.',
      ),
    );
    const lock = screen.getByRole('region', { name: 'La santé de mon restaurant' });
    expect(within(lock).getByRole('link', { name: 'Voir les formules' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    expect(within(lock).queryByRole('button', { name: /Réessayer/ })).toBeNull();
  });
});
