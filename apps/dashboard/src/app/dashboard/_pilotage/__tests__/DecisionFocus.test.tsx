import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-error';
import { DecisionFocus } from '../DecisionFocus';
import type { DecisionSummary } from '../decisions';
import { impactContext } from './decision-fixtures';
import {
  OWNER_ACTOR,
  RESERVATION_ID,
  campaignSuggestion,
  makeDecisionList,
  makeDecisionSummary,
  messageDecision,
  reputationDecision,
  reservationDecision,
} from './decision-fixtures';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  capabilities: {
    'reservations.manage': true,
    'reputation.feedback': true,
    'marketing.campaigns': true,
    'floorPlan.copilot': true,
  } as Record<string, boolean> | null,
  role: 'OWNER' as string | null,
  toastSuccess: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({
    get: mocks.get,
    post: mocks.post,
    patch: mocks.patch,
    del: mocks.del,
    orgId: 'org_test',
  }),
}));
vi.mock('@/lib/use-capabilities', () => ({ useCapabilities: () => mocks.capabilities }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: mocks.role ? { role: mocks.role } : null }),
}));
vi.mock('sonner', () => ({
  toast: { success: (...args: unknown[]) => mocks.toastSuccess(...args), error: vi.fn() },
}));

type ApiRoutes = {
  summary: DecisionSummary | (() => Promise<unknown>);
  required?: ReturnType<typeof makeDecisionList> | (() => Promise<unknown>);
  suggestions?: ReturnType<typeof makeDecisionList>;
};

/** Corps d'une confirmation : les faits de la demande telle qu'elle a été lue. */
const asRead = () => ({
  expected: { startsAt: reservationDecision().serviceAt, partySize: 8 },
});

function mockApi(routes: ApiRoutes) {
  mocks.get.mockImplementation(async (url: string) => {
    if (url === 'decisions/summary') {
      return typeof routes.summary === 'function' ? routes.summary() : routes.summary;
    }
    if (url.startsWith('decisions?category=ACTION_REQUIRED')) {
      if (!routes.required) return makeDecisionList([]);
      return typeof routes.required === 'function' ? routes.required() : routes.required;
    }
    if (url.startsWith('decisions?category=SUGGESTION')) {
      return routes.suggestions ?? makeDecisionList([]);
    }
    throw new Error(`URL inattendue : ${url}`);
  });
}

function renderFocus(serviceContext: ReturnType<typeof impactContext> | null = impactContext()) {
  const onServiceContextRefresh = vi.fn();
  const onSimulationChange = vi.fn();
  const sheetSlot = document.body.appendChild(document.createElement('div'));
  const utils = render(
    <DecisionFocus
      serviceContext={serviceContext}
      onServiceContextRefresh={onServiceContextRefresh}
      onSimulationChange={onSimulationChange}
      compareSlotIndex={null}
      onCompareSlotChange={() => {}}
      sheetSlot={sheetSlot}
    />,
  );
  return { ...utils, onServiceContextRefresh, onSimulationChange };
}

const examen = () => screen.queryByRole('group', { name: 'Examen de la demande' });

function summaryWith(...priorities: ReturnType<typeof reservationDecision>[]): DecisionSummary {
  return makeDecisionSummary({
    actionRequiredCount: priorities.length,
    priorities,
  });
}

describe('DecisionFocus — états et permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.capabilities = { ...OWNER_ACTOR.capabilities } as Record<string, boolean>;
    mocks.role = 'OWNER';
    mocks.post.mockResolvedValue(undefined);
    mocks.post.mockResolvedValue(undefined);
    mocks.del.mockResolvedValue(undefined);
  });

  it('chargement : squelette réservé, sans chiffre ni action inventés', () => {
    mocks.get.mockImplementation(() => new Promise(() => {}));
    renderFocus();
    const region = screen.getByLabelText('Ce qui mérite mon attention');
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Chargement des décisions')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('0 décision avec synthèse complète : la zone est entièrement supprimée', async () => {
    mockApi({ summary: makeDecisionSummary() });
    renderFocus();
    await waitFor(() =>
      expect(screen.queryByText('Chargement des décisions')).not.toBeInTheDocument(),
    );
    expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('erreur : état explicite « Impossible de vérifier les décisions » + Réessayer', async () => {
    let calls = 0;
    mockApi({
      summary: async () => {
        calls += 1;
        if (calls === 1) throw new Error('Panne du moteur.');
        return summaryWith(messageDecision());
      },
    });
    renderFocus();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de vérifier les décisions. Panne du moteur.');
    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText('Demande laissée par téléphone')).toBeInTheDocument();
    expect(calls).toBe(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('complete:false et 0 compteur : état explicite, jamais un faux vide', async () => {
    mockApi({
      summary: makeDecisionSummary({
        complete: false,
        sources: [
          {
            key: 'calls',
            availability: 'unavailable',
            actionRequiredCount: null,
            reason: 'source_error',
            partial: false,
          },
        ],
      }),
    });
    renderFocus();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Impossible de vérifier les décisions : certaines sources n’ont pas répondu.',
    );
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
    expect(screen.getByText('Ce qui mérite mon attention')).toBeInTheDocument();
  });

  it('partiel avec décision : signal explicite non trompeur et décision visible', async () => {
    mockApi({
      summary: makeDecisionSummary({
        complete: false,
        actionRequiredCount: 1,
        priorities: [reservationDecision()],
        sources: [
          {
            key: 'reservations',
            availability: 'available',
            actionRequiredCount: 1,
            reason: null,
            partial: false,
          },
          {
            key: 'calls',
            availability: 'unavailable',
            actionRequiredCount: null,
            reason: 'source_error',
            partial: false,
          },
        ],
      }),
    });
    renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(
      screen.getByText(/Vérification partielle : certaines sources n’ont pas répondu/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });

  it('READ_ONLY et STAFF : aucune action, aucun appel décisions, pas de faux vide', () => {
    for (const role of ['READ_ONLY', 'STAFF']) {
      mocks.role = role;
      const { unmount } = renderFocus();
      expect(
        screen.getByText('Le centre de décisions est réservé aux responsables de l’établissement.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(mocks.get).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('403 API : état calme sans action ni faux vide', async () => {
    mockApi({
      summary: async () => {
        throw new ApiError(
          'Le centre de décisions est réservé aux responsables de l’établissement.',
          403,
          'DECISIONS_FORBIDDEN',
        );
      },
    });
    renderFocus();
    expect(
      await screen.findByText(
        'Le centre de décisions est réservé aux responsables de l’établissement.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('capabilities non confirmées : la décision reste lisible mais aucune action n’est offerte', async () => {
    mocks.capabilities = null;
    mockApi({ summary: summaryWith(reservationDecision()) });
    renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Voir l’impact/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ouvrir la réservation' })).not.toBeInTheDocument();
  });

  it('affiche la priorité réelle, le compteur discret des autres et distingue obligatoire/facultatif', async () => {
    mockApi({
      summary: summaryWith(reservationDecision(), messageDecision()),
      required: makeDecisionList([reservationDecision(), messageDecision()]),
      suggestions: makeDecisionList([campaignSuggestion()]),
    });
    renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(screen.getAllByText('Action requise').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Voir l’autre intervention' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ouvrir la réservation' })).toHaveAttribute(
      'href',
      `/dashboard/reservations?reservation=${RESERVATION_ID}&date=2026-12-21`,
    );
  });
});

describe('DecisionFocus — simulation « Voir l’impact »', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.capabilities = { ...OWNER_ACTOR.capabilities } as Record<string, boolean>;
    mocks.role = 'OWNER';
    mocks.post.mockResolvedValue(undefined);
    mocks.post.mockResolvedValue(undefined);
    mocks.del.mockResolvedValue(undefined);
  });

  it('34 → 42 couverts, +8 en simulation, nouveau pic, Retour exact, zéro écriture', async () => {
    mockApi({ summary: summaryWith(reservationDecision()) });
    const { onSimulationChange } = renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Voir l’impact/ }));
    expect(examen()).toHaveTextContent('42 couverts sur le service');
    expect(screen.getByRole('button', { name: 'Confirmer à 20 h' })).toBeInTheDocument();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(onSimulationChange).toHaveBeenLastCalledWith({
      serviceId: 'svc:2026-12-21:1',
      slotIndex: 4,
      covers: 8,
      originalSlotIndex: 4,
      selectableSlotIndexes: [5, 6],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Carnet actuel' }));
    expect(screen.getByRole('button', { name: /Voir l’impact/ })).toBeInTheDocument();
    expect(examen()).not.toBeInTheDocument();
    expect(onSimulationChange).toHaveBeenLastCalledWith(null);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /Voir l’impact/ })),
    );
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
  });

  it('confirmation : anti double-action, appel métier unique, disparition et suivante présentée', async () => {
    let resolvePatch: (value: unknown) => void = () => {};
    mocks.post.mockReturnValue(
      new Promise((resolve) => {
        resolvePatch = resolve;
      }),
    );
    let summaryCalls = 0;
    mockApi({
      summary: async () => {
        summaryCalls += 1;
        // Lecture initiale, puis relecture juste avant l'écriture.
        return summaryCalls <= 2
          ? makeDecisionSummary({
              generatedAt: '2026-12-21T18:45:00.000Z',
              actionRequiredCount: 2,
              priorities: [reservationDecision(), messageDecision()],
            })
          : makeDecisionSummary({
              generatedAt: '2026-12-21T18:46:00.000Z',
              actionRequiredCount: 1,
              priorities: [messageDecision()],
            });
      },
    });
    const { onServiceContextRefresh, onSimulationChange } = renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Voir l’impact/ }));
    const confirm = screen.getByRole('button', { name: 'Confirmer à 20 h' });
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(mocks.post).toHaveBeenCalledWith(`/reservations/${RESERVATION_ID}/confirm`, asRead());
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(confirm).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Carnet actuel' })).toBeDisabled();
    fireEvent.click(confirm);
    expect(mocks.post).toHaveBeenCalledTimes(1);

    resolvePatch(undefined);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Réservation confirmée.'));
    expect(await screen.findByText('Demande laissée par téléphone')).toBeInTheDocument();
    expect(screen.queryByText('Demande pour 8 personnes à 20 h')).not.toBeInTheDocument();
    expect(onServiceContextRefresh).toHaveBeenCalledTimes(1);
    expect(onSimulationChange).toHaveBeenLastCalledWith(null);
    expect(summaryCalls).toBe(3);
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.activeElement?.textContent ?? '').toContain('Demande laissée par téléphone'),
    );
  });

  it('échec P0 (409 GUARANTEE_PENDING) : message métier affiché, décision conservée, aucune disparition', async () => {
    mockApi({ summary: summaryWith(reservationDecision()) });
    mocks.post.mockRejectedValue(
      new ApiError(
        'Empreinte bancaire attendue : la réservation pourra être confirmée une fois l’empreinte enregistrée.',
        409,
        'GUARANTEE_PENDING',
      ),
    );
    const { onServiceContextRefresh } = renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Voir l’impact/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer à 20 h' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Empreinte bancaire attendue : la réservation pourra être confirmée une fois l’empreinte enregistrée.',
    );
    expect(screen.getByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(examen()).toHaveTextContent('42 couverts sur le service');
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(onServiceContextRefresh).not.toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Carnet actuel' }));
    expect(screen.getByRole('button', { name: /Voir l’impact/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hors simulation (contexte de service absent) : confirmation via le dialogue du parcours existant', async () => {
    mockApi({ summary: summaryWith(reservationDecision()) });
    renderFocus(null);
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Voir l’impact/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer à 20 h' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Confirmer à 20 h ?')).toBeInTheDocument();
    expect(mocks.post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer à 20 h' }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(`/reservations/${RESERVATION_ID}/confirm`, asRead()),
    );
  });

  it('dialogue ouvert pendant que la demande change : les faits lus sont envoyés', async () => {
    let call = 0;
    const read = reservationDecision();
    mockApi({
      summary: async () => {
        call += 1;
        return summaryWith(
          call === 1 ? read : reservationDecision({ context: { ...read.context, partySize: 6 } }),
        );
      },
    });
    renderFocus(null);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmer à 20 h' }));
    const dialog = await screen.findByRole('dialog');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByText('Demande pour 6 personnes à 20 h')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer à 20 h' }));
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith(`/reservations/${RESERVATION_ID}/confirm`, asRead()),
    );
  });
});

describe('DecisionFocus — autres interventions et résolution directe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.capabilities = { ...OWNER_ACTOR.capabilities } as Record<string, boolean>;
    mocks.role = 'OWNER';
    mocks.post.mockResolvedValue(undefined);
    mocks.patch.mockResolvedValue(undefined);
    mocks.del.mockResolvedValue(undefined);
  });

  it('panneau : chargement à la demande (obligatoires + opportunités), Échap referme et rend le focus', async () => {
    mockApi({
      summary: summaryWith(reservationDecision(), messageDecision(), reputationDecision()),
      required: makeDecisionList([reservationDecision(), messageDecision(), reputationDecision()]),
      suggestions: makeDecisionList([campaignSuggestion()]),
    });
    renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Voir les 2 autres interventions' });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(mocks.get).toHaveBeenCalledWith(
        'decisions?category=ACTION_REQUIRED&limit=10',
        expect.anything(),
      );
      expect(mocks.get).toHaveBeenCalledWith(
        'decisions?category=SUGGESTION&limit=3',
        expect.anything(),
      );
    });
    const panel = screen.getByRole('region', { name: 'Autres interventions' });
    expect(await within(panel).findByText('Demande laissée par téléphone')).toBeInTheDocument();
    expect(within(panel).getByText('Avis 1/5 à traiter')).toBeInTheDocument();
    expect(within(panel).getByText('Opportunités facultatives')).toBeInTheDocument();
    expect(within(panel).getByText('Campagne prête : Soirée test')).toBeInTheDocument();
    expect(within(panel).getAllByText('Action requise').length).toBe(2);
    expect(within(panel).getByText('Opportunité facultative')).toBeInTheDocument();

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Autres interventions' })).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(toggle);
  });

  it('panneau : « Afficher plus » demande la page suivante avec le curseur du moteur', async () => {
    let requiredCalls = 0;
    mockApi({
      summary: summaryWith(reservationDecision(), messageDecision()),
      required: async () => {
        requiredCalls += 1;
        if (requiredCalls === 1) {
          return makeDecisionList([reservationDecision(), messageDecision()], {
            total: 3,
            pageInfo: { limit: 10, hasMore: true, nextCursor: 'cur-1' },
          });
        }
        return makeDecisionList([reputationDecision()], {
          total: 3,
          pageInfo: { limit: 10, hasMore: false, nextCursor: null },
        });
      },
    });
    renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voir l’autre intervention' }));
    expect(await screen.findByText('Demande laissée par téléphone')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Afficher plus' }));
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith(
        'decisions?category=ACTION_REQUIRED&limit=10&cursor=cur-1',
      ),
    );
    expect(await screen.findByText('Avis 1/5 à traiter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Afficher plus' })).not.toBeInTheDocument();
  });

  it('résolution directe d’un message dans le panneau : PATCH, disparition, panneau et focus conservés', async () => {
    let resolvePatch: (value: unknown) => void = () => {};
    mocks.patch.mockReturnValue(
      new Promise((resolve) => {
        resolvePatch = resolve;
      }),
    );
    let summaryCalls = 0;
    let requiredCalls = 0;
    mockApi({
      summary: async () => {
        summaryCalls += 1;
        return summaryCalls === 1
          ? makeDecisionSummary({
              generatedAt: '2026-12-21T18:45:00.000Z',
              actionRequiredCount: 3,
              priorities: [reservationDecision(), messageDecision(), reputationDecision()],
            })
          : makeDecisionSummary({
              generatedAt: '2026-12-21T18:46:00.000Z',
              actionRequiredCount: 2,
              priorities: [reservationDecision(), reputationDecision()],
            });
      },
      required: async () => {
        requiredCalls += 1;
        return requiredCalls === 1
          ? makeDecisionList([reservationDecision(), messageDecision(), reputationDecision()])
          : makeDecisionList([reservationDecision(), reputationDecision()]);
      },
    });
    const { onServiceContextRefresh } = renderFocus();
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voir les 2 autres interventions' }));
    const panel = await screen.findByRole('region', { name: 'Autres interventions' });
    const row = (await within(panel).findByText('Demande laissée par téléphone')).closest('li')!;
    const action = within(row).getByRole('button', { name: 'Marquer comme traitée' });
    fireEvent.click(action);
    expect(mocks.patch).toHaveBeenCalledWith('/calls/messages/msg-1', { status: 'DONE' });
    expect(mocks.patch).toHaveBeenCalledTimes(1);
    expect(action).toBeDisabled();
    fireEvent.click(action);
    expect(mocks.patch).toHaveBeenCalledTimes(1);

    resolvePatch(undefined);
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('Message marqué comme traité.'),
    );
    await waitFor(() =>
      expect(within(panel).queryByText('Demande laissée par téléphone')).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('region', { name: 'Autres interventions' })).toBeInTheDocument();
    expect(within(panel).getByText('Avis 1/5 à traiter')).toBeInTheDocument();
    expect(summaryCalls).toBe(2);
    expect(onServiceContextRefresh).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(panel));
  });

  it('échec d’une action directe : message clair, la décision reste affichée', async () => {
    mocks.patch.mockRejectedValue(new Error('Le message n’a pas pu être mis à jour.'));
    mockApi({ summary: summaryWith(messageDecision()) });
    renderFocus();
    expect(await screen.findByText('Demande laissée par téléphone')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer comme traitée' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Le message n’a pas pu être mis à jour.');
    expect(screen.getByText('Demande laissée par téléphone')).toBeInTheDocument();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });
});
