import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionFocus } from '../DecisionFocus';
import { ServiceTimeline } from '../ServiceTimeline';
import {
  buildImpactSimulation,
  confirmableAction,
  type DecisionSummary,
  type TimelineSimulation,
} from '../decisions';
import { findServiceSheetRequest } from '../service-sheet';
import { makeDecisionSummary } from './decision-fixtures';
import { iso } from './fixtures';
import {
  SHEET_FRIDAY,
  referenceDecision,
  referenceSheetContext,
  referenceSheetReservations,
} from './sheet-fixtures';

import { ApiError } from '@/lib/api-error';
import { REQUEST_CHANGED, REQUEST_GONE } from '../decisions';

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
    patch: mocks.post,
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

function summaryWith(...priorities: ReturnType<typeof referenceDecision>[]): DecisionSummary {
  return makeDecisionSummary({
    actionRequiredCount: priorities.length,
    priorities,
  });
}

function mockSummary(...summaries: Array<DecisionSummary | (() => Promise<unknown>)>) {
  let call = 0;
  mocks.get.mockImplementation(async (url: string) => {
    if (url === 'decisions/summary') {
      const value = summaries[Math.min(call, summaries.length - 1)];
      call += 1;
      return typeof value === 'function' ? value() : value;
    }
    throw new Error(`URL inattendue : ${url}`);
  });
}

const EXAMINE = /^Examiner la demande de 8 personnes à/;
const CHANGED = REQUEST_CHANGED;
const asRead = (decision = referenceDecision()) => ({
  expected: { startsAt: decision.serviceAt, partySize: 8 },
});

const REFERENCE_CONTEXT = referenceSheetContext();
const REFERENCE_DECISION = referenceDecision();
const rows = referenceSheetReservations();
const reservations = { status: 'ready' as const, rows };

/** Frise et décision reliées comme dans la page : un seul lieu d'examen, sous les heures. */
function Harness({
  context = REFERENCE_CONTEXT,
  decision = REFERENCE_DECISION,
}: {
  context?: ReturnType<typeof referenceSheetContext>;
  decision?: ReturnType<typeof referenceDecision>;
}) {
  const [compare, setCompare] = useState<number | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [simulation, setSimulation] = useState<TimelineSimulation | null>(null);
  const [openRequest, setOpenRequest] = useState<{ decisionId: string; token: number } | null>(
    null,
  );
  return (
    <>
      <ServiceTimeline
        context={context}
        reservations={reservations}
        request={findServiceSheetRequest(decision, context)}
        simulation={simulation}
        onActivateRequest={(decisionId) => setOpenRequest({ decisionId, token: 1 })}
        onCompare={setCompare}
        sheetRef={setSlot}
      />
      <DecisionFocus
        serviceContext={context}
        reservations={reservations}
        compareSlotIndex={compare}
        onCompareSlotChange={setCompare}
        onSimulationChange={setSimulation}
        onServiceContextRefresh={vi.fn()}
        openSimulationRequest={openRequest}
        onOpenSimulationRequestHandled={() => setOpenRequest(null)}
        sheetSlot={slot}
      />
    </>
  );
}

const sheet = () => screen.queryByRole('group', { name: 'Examen de la demande' });
const cells = (name: string) =>
  within(screen.getByRole('row', { name: new RegExp(`^${name}`) }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

async function openSheet() {
  await screen.findByRole('button', { name: /Voir l’impact/ });
  fireEvent.click(screen.getByRole('button', { name: EXAMINE }));
  expect(sheet()).toBeInTheDocument();
}
const tryHour = (hour: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Comparer à ${hour}` }));
const confirmButton = () => screen.queryByRole('button', { name: /^Confirmer/ });

describe('Feuille de service — décider sans se tromper d’heure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn();
    mocks.capabilities = { 'reservations.manage': true };
    mocks.role = 'OWNER';
    mocks.post.mockResolvedValue(undefined);
    mockSummary(summaryWith(referenceDecision()));
  });

  it('recette : 20 h donne 10 et 12, 20 h 30 garde 10 à la même minute et baisse le pic à 10', async () => {
    render(<Harness />);
    await openSheet();
    expect(cells('À la même minute')).toEqual(['10', '']);
    expect(cells('Au pic, sur 30 min')).toEqual(['12', '']);
    expect(sheet()).toHaveTextContent('42 couverts sur le service, dont 14 de 20 h à 21 h');

    tryHour('20 h 30');
    expect(cells('À la même minute')).toEqual(['10', '10inchangé']);
    expect(cells('Au pic, sur 30 min')).toEqual(['12', '10−2']);
    expect(sheet()).toHaveTextContent('42 couverts sur le service, dont 14 de 20 h à 21 h');
    expect(sheet()).toHaveTextContent('pas les tables libres');
  });

  it('régression : aucune confirmation depuis une autre heure, et le retour seul ne confirme rien', async () => {
    render(<Harness />);
    await openSheet();
    expect(confirmButton()).toHaveTextContent('Confirmer à 20 h');
    const stale = confirmButton()!;
    tryHour('20 h 30');
    expect(confirmButton()).not.toBeInTheDocument();
    fireEvent.click(stale);
    const back = screen.getByRole('button', { name: 'Revenir à 20 h' });
    back.focus();
    fireEvent.click(back);
    expect(confirmButton()).toHaveTextContent('Confirmer à 20 h');
    // Le focus rejoint l'heure demandée, jamais « Confirmer » : Entrée ne valide rien par accident.
    expect(document.activeElement).toHaveAccessibleName('Heure demandée, créneau de 20 h');
    expect(mocks.post).not.toHaveBeenCalled();

    fireEvent.click(confirmButton()!);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post).toHaveBeenCalledWith('/reservations/res-1/confirm', asRead());
  });

  it('régression : le gestionnaire refuse aussi, sans dépendre du bouton', () => {
    const context = referenceSheetContext();
    const decision = referenceDecision();
    const state = { status: 'ready' as const, rows };
    const options = { canAct: true, nowMs: Date.parse(context.generatedAt) };
    const requested = buildImpactSimulation(decision, context, { reservations: state });
    const tried = buildImpactSimulation(decision, context, {
      reservations: state,
      compareSlotIndex: 3,
    });
    expect(confirmableAction(decision, requested, options)).not.toBeNull();
    expect(confirmableAction(decision, tried, options)).toBeNull();
    expect(confirmableAction(decision, null, options)).toBeNull();
    expect(confirmableAction(decision, requested, { ...options, canAct: false })).toBeNull();
    expect(
      confirmableAction(decision, requested, {
        ...options,
        nowMs: Date.parse(decision.serviceAt!),
      }),
    ).toBeNull();
    // Un créneau devenu invalide ne retombe jamais en silence sur l'heure demandée.
    expect(
      buildImpactSimulation(decision, context, { reservations: state, compareSlotIndex: 99 }),
    ).toBeNull();
  });

  it('annonce la minute exacte : « Confirmer à 20 h 05 »', async () => {
    const decision = referenceDecision({ serviceAt: iso(`${SHEET_FRIDAY}T20:05`) });
    mockSummary(summaryWith(decision));
    render(<Harness decision={decision} />);
    await openSheet();
    expect(confirmButton()).toHaveTextContent('Confirmer à 20 h 05');
    tryHour('20 h 30');
    expect(screen.getByRole('button', { name: 'Revenir à 20 h 05' })).toBeInTheDocument();
  });

  it('Carnet actuel et Échap rendent le contexte, le focus et la position, sans écriture', async () => {
    render(<Harness />);
    await openSheet();
    tryHour('20 h 30');
    fireEvent.click(screen.getByRole('button', { name: 'Carnet actuel' }));
    expect(sheet()).not.toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: EXAMINE })),
    );

    fireEvent.click(screen.getByRole('button', { name: /Voir l’impact/ }));
    expect(confirmButton()).toHaveTextContent('Confirmer à 20 h');
    tryHour('21 h');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(sheet()).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Voir l’impact/ }));
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('ouverte depuis l’attention : même examen, une seule commande de confirmation', async () => {
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: /Voir l’impact/ }));
    expect(screen.getAllByRole('group', { name: 'Examen de la demande' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Confirmer/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Voir l’impact/ })).not.toBeInTheDocument();
  });

  it('le carnet change : les chiffres sont recalculés et c’est dit', async () => {
    const { rerender } = render(<Harness />);
    await openSheet();
    rerender(<Harness context={referenceSheetContext({ windows: [4, 6, 6, 2, 8, 6, 2, 2] })} />);
    expect(
      await screen.findByText('Le carnet vient de changer, les chiffres sont à jour.'),
    ).toBeInTheDocument();
    expect(sheet()).toHaveTextContent('44 couverts sur le service');
  });

  it.each([
    ['traitée ailleurs', summaryWith(), REQUEST_GONE],
    [
      'déplacée',
      summaryWith(referenceDecision({ serviceAt: iso(`${SHEET_FRIDAY}T21:00`) })),
      REQUEST_CHANGED,
    ],
    [
      'agrandie',
      summaryWith(
        referenceDecision({ context: { ...referenceDecision().context, partySize: 10 } }),
      ),
      REQUEST_CHANGED,
    ],
  ])(
    'demande %s pendant une actualisation : examen fermé, rien de confirmable',
    async (_, next, message) => {
      mockSummary(summaryWith(referenceDecision()), next);
      render(<Harness />);
      await openSheet();
      tryHour('20 h 30');
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(sheet()).not.toBeInTheDocument();
      expect(confirmButton()).not.toBeInTheDocument();
      expect(mocks.post).not.toHaveBeenCalled();
    },
  );

  it('demande déplacée juste avant l’appui : la relecture empêche l’écriture', async () => {
    mockSummary(
      summaryWith(referenceDecision()),
      summaryWith(referenceDecision({ serviceAt: iso(`${SHEET_FRIDAY}T21:00`) })),
    );
    render(<Harness />);
    await openSheet();
    fireEvent.click(confirmButton()!);
    expect(await screen.findByText(CHANGED)).toBeInTheDocument();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it.each([
    ['RESERVATION_CHANGED', REQUEST_CHANGED],
    ['RESERVATION_ALREADY_PROCESSED', 'Cette demande a déjà été traitée. Rien n’a été confirmé.'],
    ['RESERVATION_TIME_PASSED', 'L’heure demandée est passée. Rien n’a été confirmé.'],
  ])(
    'refus du serveur %s : examen fermé, aucune relance, nouvelle lecture exigée',
    async (code, message) => {
      mocks.post.mockRejectedValue(new ApiError('refus', 409, code));
      // La relecture qui suit le refus reste en vol : rien ne doit redevenir confirmable.
      let release!: (value: unknown) => void;
      const later = new Promise((resolve) => (release = resolve));
      mockSummary(summaryWith(referenceDecision()), summaryWith(referenceDecision()), () => later);
      render(<Harness />);
      await openSheet();
      fireEvent.click(confirmButton()!);
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(sheet()).not.toBeInTheDocument();
      expect(mocks.post).toHaveBeenCalledTimes(1);

      fireEvent.click(await screen.findByRole('button', { name: EXAMINE }));
      expect(confirmButton()).not.toBeInTheDocument();
      expect(sheet()).toHaveTextContent('relisez la demande avant de confirmer');

      const moved = referenceDecision({
        context: { ...referenceDecision().context, partySize: 6 },
      });
      await act(async () => {
        release({ ...summaryWith(moved), generatedAt: iso(`${SHEET_FRIDAY}T19:46`) });
      });
      expect(mocks.post).toHaveBeenCalledTimes(1);
    },
  );

  it('relecture impossible : erreur sur place, aucune écriture', async () => {
    mockSummary(summaryWith(referenceDecision()), () => Promise.reject(new Error('Réseau coupé.')));
    render(<Harness />);
    await openSheet();
    fireEvent.click(confirmButton()!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Réseau coupé.');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(sheet()).toBeInTheDocument();
  });

  it('pendant l’envoi : un seul appel, ni Échap ni autre heure', async () => {
    mocks.post.mockReturnValue(new Promise(() => {}));
    render(<Harness />);
    await openSheet();
    const confirm = confirmButton()!;
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: /^Comparer à/ })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(sheet()).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('sans droit de gestion : comparaison possible, confirmation absente et expliquée', async () => {
    mocks.capabilities = { 'reservations.manage': false };
    render(<Harness />);
    await screen.findByText(/8 personnes à 20 h$/);
    fireEvent.click(screen.getByRole('button', { name: EXAMINE }));
    expect(sheet()).toHaveTextContent('Votre accès ne permet pas de confirmer cette demande.');
    expect(confirmButton()).not.toBeInTheDocument();
    tryHour('20 h 30');
    expect(cells('Au pic, sur 30 min')).toEqual(['12', '10−2']);
  });

  it('heure déjà passée : la demande reste lisible mais n’est plus confirmable', async () => {
    render(<Harness context={referenceSheetContext({ generatedAt: `${SHEET_FRIDAY}T20:15` })} />);
    await openSheet();
    expect(confirmButton()).not.toBeInTheDocument();
    expect(sheet()).toHaveTextContent('20 h est passé');
  });
});
