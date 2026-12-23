/**
 * Confirmation depuis Pilotage, observée au niveau HTTP (le vrai `useApi`, `fetch` doublé).
 * « ancienne » : serveur restauré, sans route dédiée (404) mais dont le PATCH confirmerait sans
 * rien comparer. Aucun PATCH ne doit partir, quel que soit le résumé ou le serveur.
 */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionFocus } from '../DecisionFocus';
import { ServiceTimeline } from '../ServiceTimeline';
import type { Decision, TimelineSimulation } from '../decisions';
import { findServiceSheetRequest } from '../service-sheet';
import { makeDecisionList, makeDecisionSummary, reservationDecision } from './decision-fixtures';
import {
  referenceDecision,
  referenceSheetContext,
  referenceSheetReservations,
} from './sheet-fixtures';

vi.mock('@/lib/use-capabilities', () => ({
  useCapabilities: () => ({ 'reservations.manage': true }),
}));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSite: { role: 'OWNER' },
    activeSiteId: 'site_test',
    status: 'ready',
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const UNAVAILABLE = 'Confirmation indisponible. Actualisez le carnet avant de réessayer.';
const UNKNOWN =
  'Nous ne savons pas si la confirmation est passée. Vérifiez le carnet avant de réessayer.';

const context = referenceSheetContext();
const reservations = { status: 'ready' as const, rows: referenceSheetReservations() };

type Reply = { status: number; body?: unknown } | 'réponse perdue';
type Write = { method: string; path: string; body: unknown };
type Server = {
  /** Réponse de la route dédiée, à l'instant de l'écriture. */
  confirm: () => Reply;
  priorities: Decision[];
  others: Decision[];
};

let server: Server;
let writes: Write[];
let reads: number;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fakeFetch(url: string, init?: RequestInit) {
  const path = url.replace('/api/proxy', '');
  const method = init?.method ?? 'GET';
  if (method === 'GET') {
    if (path === '/decisions/summary') {
      reads += 1;
      return json(
        200,
        makeDecisionSummary({
          generatedAt: new Date(Date.parse(context.generatedAt) + reads * 1000).toISOString(),
          actionRequiredCount: server.priorities.length + server.others.length,
          priorities: server.priorities,
        }),
      );
    }
    if (path.startsWith('/decisions?category=ACTION_REQUIRED')) {
      return json(200, makeDecisionList([...server.priorities, ...server.others]));
    }
    return json(200, makeDecisionList([]));
  }
  writes.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (method !== 'POST') throw new Error(`Écriture interdite : ${method} ${path}`);
  const reply = server.confirm();
  if (reply === 'réponse perdue') throw new TypeError('Failed to fetch');
  return json(reply.status, reply.body ?? {});
}

const ok = (): Reply => ({ status: 200, body: {} });
const missing =
  (status = 404) =>
  (): Reply => ({
    status,
    body: { message: 'Route POST not found', error: 'Not Found', statusCode: status },
  });
const confirmation = (id = 'res-1', decision = referenceDecision()): Write => ({
  method: 'POST',
  path: `/reservations/${id}/confirm`,
  body: { expected: { startsAt: decision.serviceAt, partySize: 8 } },
});
const second = reservationDecision({
  id: 'reservations:manual_validation:res-2',
  serviceAt: referenceDecision().serviceAt,
  source: { type: 'reservation', id: 'res-2' },
  actions: [
    {
      type: 'api',
      label: 'Confirmer la réservation',
      method: 'PATCH',
      path: '/reservations/res-2',
      body: { status: 'CONFIRMED' },
      requiresConfirmation: true,
    },
  ],
});

function Harness() {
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
        request={findServiceSheetRequest(referenceDecision(), context)}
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

/** Frise : ouvre la demande et rend le bouton de confirmation. */
async function fromTimeline() {
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: /Voir l’impact/ }));
  return screen.getByRole('button', { name: 'Confirmer à 20 h' });
}

/** Liste : ouvre les autres interventions puis la boîte de dialogue de la seconde demande. */
async function fromList() {
  server.others = [second];
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: /Voir l’autre intervention/ }));
  const panel = await screen.findByRole('region', { name: 'Autres interventions' });
  fireEvent.click(await within(panel).findByRole('button', { name: 'Confirmer à 20 h' }));
  return within(await screen.findByRole('dialog')).getByRole('button', {
    name: 'Confirmer à 20 h',
  });
}

const click = async (button: HTMLElement) => {
  await act(async () => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
};

describe.each([
  ['la frise', fromTimeline, 'res-1'],
  ['la liste', fromList, 'res-2'],
])('confirmation depuis %s, au niveau HTTP', (_, open, id) => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    writes = [];
    reads = 0;
    server = { confirm: ok, priorities: [referenceDecision()], others: [] };
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    expect(writes.filter((write) => write.method !== 'POST')).toEqual([]);
  });

  it('API récente : un seul POST dédié avec les faits lus, malgré un double clic', async () => {
    await click(await open());
    await waitFor(() => expect(writes).toEqual([confirmation(id)]));
  });

  it.each([404, 405])(
    'API restaurée (%i) : rien d’autre n’est tenté, et il faut relire avant de réessayer',
    async (status) => {
      server.confirm = missing(status);
      await click(await open());
      expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
      expect(writes).toEqual([confirmation(id)]);
      const before = reads;
      const refresh = screen.getByRole('button', { name: 'Actualiser le carnet' });
      for (const button of screen.queryAllByRole('button', { name: /^Confirmer|Voir l’impact/ })) {
        expect(button).toBeDisabled();
      }
      await act(async () => {
        fireEvent.click(refresh);
      });
      await waitFor(() => expect(screen.queryByText(UNAVAILABLE)).not.toBeInTheDocument());
      expect(reads).toBeGreaterThan(before);
      expect(writes).toEqual([confirmation(id)]);
    },
  );

  it('retour arrière entre la lecture et l’écriture : même protection', async () => {
    const button = await open();
    server.confirm = missing();
    await click(button);
    expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
    expect(writes).toEqual([confirmation(id)]);
  });

  it.each([
    ['réponse perdue après succès', () => 'réponse perdue' as const],
    ['proxy sans réponse (502)', () => ({ status: 502, body: { error: 'Injoignable.' } })],
  ])('%s : résultat inconnu, aucune relance', async (_, confirm) => {
    server.confirm = confirm;
    await click(await open());
    expect(await screen.findByText(UNKNOWN)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualiser le carnet' })).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(writes).toEqual([confirmation(id)]);
  });

  it('409 : message précis, aucune relance', async () => {
    server.confirm = () => ({
      status: 409,
      body: { code: 'RESERVATION_ALREADY_PROCESSED', error: 'x' },
    });
    await click(await open());
    expect(
      await screen.findByText('Cette demande a déjà été traitée. Rien n’a été confirmé.'),
    ).toBeInTheDocument();
    expect(writes).toEqual([confirmation(id)]);
  });

  it('action de confirmation non reconnue : aucune écriture', async () => {
    const odd = (decision: Decision): Decision => ({
      ...decision,
      source: { type: 'reservation', id: 'autre' },
    });
    if (id === 'res-1') {
      server.priorities = [odd(referenceDecision())];
      render(<Harness />);
      fireEvent.click(await screen.findByRole('button', { name: 'Confirmer la réservation' }));
    } else {
      server.others = [odd(second)];
      render(<Harness />);
      fireEvent.click(await screen.findByRole('button', { name: /Voir l’autre intervention/ }));
      const panel = await screen.findByRole('region', { name: 'Autres interventions' });
      fireEvent.click(
        await within(panel).findByRole('button', { name: 'Confirmer la réservation' }),
      );
    }
    await click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: /Confirmer/,
      }),
    );
    expect(
      await screen.findByText('Impossible de vérifier la demande. Rien n’a été confirmé.'),
    ).toBeInTheDocument();
    expect(writes).toEqual([]);
  });
});
