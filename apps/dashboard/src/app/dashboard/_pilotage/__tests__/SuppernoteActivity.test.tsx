import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SuppernoteActivity } from '../SuppernoteActivity';
import { ApiError } from '@/lib/api-error';

const mocks = vi.hoisted(() => ({ get: vi.fn(), orgId: 'org_test' as string | undefined }));

vi.mock('@/lib/api', () => ({ useApi: () => mocks }));

function performanceToday(overrides: Record<string, unknown> = {}) {
  return {
    period: {
      key: 'today',
      from: '2026-12-20T23:00:00.000Z',
      to: '2026-12-21T23:00:00.000Z',
      timeZone: 'Europe/Paris',
      dayCount: 1,
      todayKey: '2026-12-21',
    },
    summary: {
      callsReceived: 29,
      linkedReservations: 13,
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
    ...overrides,
  };
}

function recentActivity(overrides: Record<string, unknown> = {}) {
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
        customerEmail: 'interdit@example.fr',
      },
      {
        id: 'r2',
        createdAt: '2026-12-21T10:05:00.000Z',
        partySize: 2,
        channel: 'WEB',
        source: 'google',
        callId: null,
        customerName: 'Autre Nom Interdit',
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
        transcript: 'Texte interdit',
      },
    ],
    ...overrides,
  };
}

function setup(
  options: {
    performance?: () => Promise<unknown>;
    recent?: () => Promise<unknown>;
  } = {},
) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path.startsWith('calls/performance')) {
      return options.performance ? options.performance() : performanceToday();
    }
    if (path.startsWith('dashboard/recent-activity')) {
      return options.recent ? options.recent() : recentActivity();
    }
    throw new Error(`Requête inattendue : ${path}`);
  });
}

describe('SuppernoteActivity — dimension « Avec Suppernote »', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orgId = 'org_test';
  });

  it('affiche les faits du jour et la dernière activité, sans PII', async () => {
    setup();
    render(<SuppernoteActivity />);
    const region = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(region).toHaveTextContent('29 appels reçus depuis minuit'));
    expect(region).toHaveTextContent(
      '13 réservations rattachées à un appel sur les appels du jour',
    );
    expect(region).toHaveTextContent('2 messages laissés enregistrés par l’assistant vocal');
    expect(region).toHaveTextContent('Dernière activité');
    expect(region).toHaveTextContent('lun. 21 déc. · 19:17');
    expect(region).toHaveTextContent('Réservation enregistrée');
    expect(region).toHaveTextContent('8 personnes · par téléphone, rattachée à un appel');
    expect(region).not.toHaveTextContent('Nom Interdit');
    expect(region).not.toHaveTextContent('+33600000000');
    expect(region).not.toHaveTextContent('interdit@example.fr');
    expect(region.textContent).not.toMatch(/grâce|obtenu|récupér|économis|revenu/i);
    // Deux appels indépendants, un seul chacun au montage.
    expect(mocks.get.mock.calls.map(([path]) => path)).toEqual([
      'calls/performance?periode=today',
      'dashboard/recent-activity?limit=10',
    ]);
  });

  it('reste calme quand aucun appel n’a été reçu depuis minuit', async () => {
    setup({
      performance: async () =>
        performanceToday({
          summary: {
            callsReceived: 0,
            linkedReservations: 0,
            confirmedReservations: 0,
            confirmedCovers: 0,
            conversionRate: null,
          },
          activity: {
            totalDurationSec: null,
            averageDurationSec: null,
            transferredCalls: 0,
            messagesLeft: 0,
            afterHoursCalls: null,
          },
        }),
    });
    render(<SuppernoteActivity />);
    const region = await screen.findByRole('region', { name: 'Avec Suppernote' });
    expect(await within(region).findByText('Aucun appel reçu depuis minuit.')).toBeInTheDocument();
    expect(region).not.toHaveTextContent('29 appels');
    expect(region).not.toHaveTextContent('0 appel');
    // L’activité récente reste réelle et affichée.
    expect(await within(region).findByText('Réservation enregistrée')).toBeInTheDocument();
  });

  it('isole une erreur de la synthèse du jour et permet de réessayer', async () => {
    let calls = 0;
    setup({
      performance: async () => {
        calls += 1;
        if (calls === 1) throw new Error('Le service est momentanément indisponible.');
        return performanceToday();
      },
    });
    render(<SuppernoteActivity />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Le service est momentanément indisponible.');
    // La dernière activité n’est pas affectée par la panne de la synthèse.
    expect(await screen.findByText('Réservation enregistrée')).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText(/29/)).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('isole une erreur de l’activité récente sans masquer les faits du jour', async () => {
    let calls = 0;
    setup({
      recent: async () => {
        calls += 1;
        if (calls === 1) throw new Error('Impossible de charger l’activité récente.');
        return recentActivity();
      },
    });
    render(<SuppernoteActivity />);
    const region = await screen.findByRole('region', { name: 'Avec Suppernote' });
    expect(await within(region).findByText('29')).toBeInTheDocument();
    const alert = await within(region).findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de charger l’activité récente.');
    fireEvent.click(within(alert).getByRole('button', { name: /Réessayer/ }));
    expect(await within(region).findByText('Réservation enregistrée')).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('ouvre le journal en panneau, sans PII, et le referme avec Échap en rendant le focus', async () => {
    const user = userEvent.setup();
    setup();
    render(<SuppernoteActivity />);
    await screen.findByText('Réservation enregistrée');
    const trigger = screen.getByRole('button', { name: 'Journal' });
    trigger.focus();
    await user.click(trigger);

    const dialog = await screen.findByRole('dialog', { name: 'Journal' });
    expect(dialog).toHaveTextContent(
      'Réservations et appels les plus récents, sans coordonnées clients.',
    );
    expect(
      (await within(dialog).findAllByText('Réservation enregistrée')).length,
    ).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText('Appel reçu')).toBeInTheDocument();
    expect(within(dialog).getByText('Réservation enregistrée · 1 min 16 s')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('Nom Interdit');
    expect(dialog).not.toHaveTextContent('+33600000000');
    expect(dialog).not.toHaveTextContent('interdit@example.fr');
    expect(dialog).not.toHaveTextContent('Texte interdit');

    // L’ouverture rafraîchit le journal sans recharger la page.
    await waitFor(() =>
      expect(
        mocks.get.mock.calls.filter(([path]) => path.startsWith('dashboard/recent-activity')),
      ).toHaveLength(2),
    );

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('rafraîchit le journal à la demande sans le fermer', async () => {
    let recentCalls = 0;
    setup({
      recent: async () => {
        recentCalls += 1;
        if (recentCalls === 1) return recentActivity();
        return recentActivity({
          calls: [
            {
              id: 'c9',
              createdAt: '2026-12-21T20:30:00.000Z',
              outcome: 'MESSAGE',
              intent: 'OTHER',
              durationSec: 40,
            },
          ],
        });
      },
    });
    const user = userEvent.setup();
    render(<SuppernoteActivity />);
    await screen.findByText('Réservation enregistrée');
    await user.click(screen.getByRole('button', { name: 'Journal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Journal' });
    await waitFor(() => expect(recentCalls).toBe(2));
    await user.click(within(dialog).getByRole('button', { name: 'Actualiser' }));
    await waitFor(() => expect(recentCalls).toBe(3));
    expect(await within(dialog).findByText(/Message laissé/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Journal' })).toBeInTheDocument();
  });

  it('affiche un état vide factuel dans la dernière activité et le journal', async () => {
    setup({ recent: async () => ({ reservations: [], calls: [] }) });
    const user = userEvent.setup();
    render(<SuppernoteActivity />);
    expect(await screen.findByText('Aucune activité enregistrée.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Journal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Journal' });
    expect(await within(dialog).findByText('Aucune activité enregistrée.')).toBeInTheDocument();
  });

  it('affiche une erreur locale et Réessayer dans le journal quand la source est en panne', async () => {
    let recentCalls = 0;
    setup({
      recent: async () => {
        recentCalls += 1;
        if (recentCalls <= 2) throw new Error('Impossible de charger l’activité récente.');
        return recentActivity();
      },
    });
    const user = userEvent.setup();
    render(<SuppernoteActivity />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Impossible de charger l’activité récente.',
    );
    await user.click(screen.getByRole('button', { name: 'Journal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Journal' });
    const alert = await within(dialog).findByRole('alert');
    await user.click(within(alert).getByRole('button', { name: /Réessayer/ }));
    expect(
      (await within(dialog).findAllByText('Réservation enregistrée')).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('affiche l’état interdit calmement pour un rôle sans accès', async () => {
    setup({
      performance: async () => {
        throw new ApiError('Vous n’avez pas accès à cette fonction avec votre rôle.', 403, null);
      },
      recent: async () => {
        throw new ApiError('Vous n’avez pas accès à cette fonction avec votre rôle.', 403, null);
      },
    });
    render(<SuppernoteActivity />);
    const region = await screen.findByRole('region', { name: 'Avec Suppernote' });
    const forbiddenMessages = await within(region).findAllByText(
      'L’activité récente est réservée aux responsables de l’établissement.',
    );
    expect(forbiddenMessages).toHaveLength(2);
    expect(within(region).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('montre un squelette de chargement puis les données', async () => {
    let resolvePerformance: (value: unknown) => void = () => undefined;
    let resolveRecent: (value: unknown) => void = () => undefined;
    setup({
      performance: () => new Promise((resolve) => (resolvePerformance = resolve)),
      recent: () => new Promise((resolve) => (resolveRecent = resolve)),
    });
    render(<SuppernoteActivity />);
    expect(screen.getByLabelText('Chargement de l’activité Suppernote')).toBeInTheDocument();
    expect(screen.getByLabelText('Chargement de l’activité récente')).toBeInTheDocument();
    resolvePerformance(performanceToday());
    resolveRecent(recentActivity());
    expect(await screen.findByText('29')).toBeInTheDocument();
  });
});
