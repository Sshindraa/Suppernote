import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../../messages/fr.json';
import DashboardPage from '../page';
import { baseContext } from '../_pilotage/__tests__/fixtures';

// Le tableau de bord rend le widget « Journées peu remplies », qui lit ses libellés dans next-intl.
function renderDashboard() {
  return render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <DashboardPage />
    </NextIntlClientProvider>,
  );
}

const api = vi.hoisted(() => ({
  orgId: 'real-restaurant',
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('../DashboardCharts', () => ({ default: () => null }));

const ZERO_SUMMARY = {
  generatedAt: '2026-12-21T15:30:00.000Z',
  timeZone: 'Europe/Paris',
  complete: true,
  actionRequiredCount: 0,
  priorities: [],
  sources: [],
};

function scenario({
  reservations = 0,
  covers = 0,
  revenue = 0,
  calls = 0,
  linkedReservations = 0,
  recent = {
    reservations: [] as Array<Record<string, unknown>>,
    calls: [] as Array<Record<string, unknown>>,
  },
} = {}) {
  api.get.mockImplementation(async (path: string) => {
    if (path === 'dashboard/service-context') return baseContext();
    if (path === 'decisions/summary') return ZERO_SUMMARY;
    if (path === 'entitlements') return { capabilities: { 'reservations.manage': true } };
    if (path.startsWith('dashboard/stats?')) {
      return {
        period: '7d',
        total_calls: calls,
        call_reservations: linkedReservations,
        total_reservations: reservations,
        covers,
        conversion_rate: calls > 0 ? Math.round((linkedReservations / calls) * 100) : 0,
        answered_rate: 0,
        estimated_revenue: revenue,
        revenue_recovered: 0,
        by_channel: [],
      };
    }
    if (path.startsWith('dashboard/analytics?')) return { data: [] };
    if (path === 'calls/performance?periode=today') {
      return {
        period: { key: 'today', timeZone: 'Europe/Paris' },
        summary: {
          callsReceived: calls,
          linkedReservations,
          confirmedReservations: linkedReservations,
          confirmedCovers: 0,
          cancelledReservations: 0,
          estimatedRevenue: null,
          estimatedRevenuePartial: false,
          missingEstimateCount: 0,
          conversionRate: null,
          conversionRateAfterCancellation: null,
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
          totalDurationSec: null,
          averageDurationSec: null,
          transferredCalls: 0,
          messagesLeft: 0,
          afterHoursCalls: null,
        },
        meta: {
          allTimeCalls: calls,
          timeZone: 'Europe/Paris',
          todayKey: '2026-12-21',
          yesterdayKey: '2026-12-20',
        },
      };
    }
    if (path.startsWith('dashboard/recent-activity')) return recent;
    throw new Error(`Requête inattendue : ${path}`);
  });
}

describe('Pilotage — situations de travail', () => {
  beforeEach(() => vi.clearAllMocks());

  it('une journée sans activité reste calme, sans assimiler zéro réservation à un échec', async () => {
    scenario();
    renderDashboard();
    const health = await screen.findByRole('region', { name: 'La santé de mon restaurant' });
    await waitFor(() => expect(health).toHaveTextContent('Réservations prises'));
    expect(health).toHaveTextContent('Couverts réservés');
    expect(health).toHaveTextContent('CA estimé');
    expect(health).toHaveTextContent('Comparaison avec la période précédente indisponible.');
    const activity = screen.getByRole('region', { name: 'Avec Suppernote' });
    expect(
      await within(activity).findByText('Aucun appel reçu depuis minuit.'),
    ).toBeInTheDocument();
    expect(await within(activity).findByText('Aucune activité enregistrée.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument();
    expect(
      screen.queryByText(/grâce à Suppernote|revenus sauvés|manque à gagner/i),
    ).not.toBeInTheDocument();
  });

  it('une faible activité reste descriptive et donne accès aux limites de l’estimation', async () => {
    scenario({
      reservations: 2,
      covers: 4,
      revenue: 140,
      calls: 2,
      linkedReservations: 1,
    });
    const user = userEvent.setup();
    renderDashboard();
    const health = await screen.findByRole('region', { name: 'La santé de mon restaurant' });
    await waitFor(() => expect(health).toHaveTextContent('Réservations prises'));
    expect(health).toHaveTextContent('140');
    expect(health).not.toHaveTextContent(/manque à gagner|revenus sauvés|semaine bien remplie/i);

    const activity = screen.getByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('2 appels reçus depuis minuit'));
    expect(activity).toHaveTextContent('1 réservation rattachée à un appel');

    await user.click(screen.getByRole('button', { name: 'Comprendre CA estimé' }));
    const dialog = await screen.findByRole('dialog', { name: 'CA estimé' });
    expect(within(dialog).getByText(/ne mesure ni les encaissements/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Ouvrir l’historique' })).toHaveAttribute(
      'href',
      '/dashboard/reservations',
    );
  });

  it('le journal s’ouvre depuis « Avec Suppernote » avec les faits récents, sans PII', async () => {
    scenario({
      calls: 3,
      linkedReservations: 1,
      recent: {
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
            customerEmail: 'interdit@example.fr',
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
      },
    });
    const user = userEvent.setup();
    renderDashboard();
    const activity = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('3 appels reçus depuis minuit'));
    expect(activity).toHaveTextContent('Réservation enregistrée');
    expect(activity).not.toHaveTextContent('Nom Interdit');
    expect(activity).not.toHaveTextContent('+33600000000');

    await user.click(within(activity).getByRole('button', { name: 'Journal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Journal' });
    expect(
      await within(dialog).findByText('8 personnes · par téléphone, rattachée à un appel'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Réservation enregistrée · 1 min 16 s')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('Nom Interdit');
    expect(dialog).not.toHaveTextContent('+33600000000');
    expect(dialog).not.toHaveTextContent('interdit@example.fr');
    expect(dialog).not.toHaveTextContent('Texte interdit');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.activeElement).toBe(within(activity).getByRole('button', { name: 'Journal' }));
  });
});
