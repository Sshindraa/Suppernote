/**
 * Confirmation depuis Salle, observée au niveau HTTP (vrai `useApi`, `fetch` doublé) : une seule
 * route d'écriture, les faits affichés, et rien d'autre (ni placement ni libération) sur un échec.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi, type FakeReply } from '@/test/fake-api';
import type { FloorPlan, PlanningReservation } from '@/types/api';
import { FloorPlanCanvas, TABLE_LAYOUT } from './FloorPlanCanvas';

const site = vi.hoisted(() => ({ role: undefined as string | undefined, status: 'ready' }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: 'site_a',
    activeSite: {
      id: 'site_a',
      role: site.role,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    status: site.status,
  }),
}));
vi.mock('@/lib/use-service-copilot-access', () => ({
  useServiceCopilotAccess: () => ({ allowed: false }),
}));
vi.mock('@/lib/useMediaQuery', () => ({
  useIsMobile: () => false,
  useMediaQuery: () => false,
}));

const table = (name: string, capacity: number, positionX: number) => ({
  id: name.toLowerCase(),
  name,
  capacity,
  minCapacity: 1,
  isActive: true,
  positionX,
  positionY: 64,
  width: TABLE_LAYOUT.minimumDimension,
  height: TABLE_LAYOUT.minimumDimension,
  rotation: 0,
  shape: 'round' as const,
});
const plan: FloorPlan = {
  id: 'plan',
  name: 'Plan test',
  isDefault: true,
  isActive: true,
  width: 700,
  height: 420,
  sections: [],
  tables: [table('T4', 4, 64), table('T6', 6, 320)],
  walls: [],
};

// Retardée : l'heure du créneau, pas une heure estimée, est celle affichée et envoyée.
const STARTS_AT = new Date(Date.now() + 3 * 3_600_000).toISOString();
const person = (id: string, customerName: string): PlanningReservation => ({
  id,
  tableId: null,
  tableName: null,
  sectionName: null,
  startsAt: STARTS_AT,
  endsAt: new Date(Date.parse(STARTS_AT) + 5_400_000).toISOString(),
  partySize: 4,
  customerName,
  state: 'PENDING',
  seatedAt: null,
});

let rows: PlanningReservation[];
let confirm: (id: string) => FakeReply | Promise<FakeReply>;
let suggest: () => FakeReply;
let api: ReturnType<typeof createFakeApi>;

const ok = (id = 'r1'): FakeReply => {
  rows = rows.map((row) => (row.id === id ? { ...row, state: 'CONFIRMED' } : row));
  return { status: 200, body: {} };
};
const resize = (partySize: number) => {
  rows = rows.map((row) => (row.id === 'r1' ? { ...row, partySize } : row));
};
const tables = (): FakeReply => ({
  status: 200,
  body: {
    suggestions: plan
      .tables!.filter((item) => item.capacity >= rows[0]!.partySize)
      .map((item) => ({ tableId: item.id, name: item.name, capacity: item.capacity, score: 1 })),
  },
});

beforeEach(() => {
  Object.assign(site, { role: undefined, status: 'ready' });
  rows = [person('r1', 'Sarah B.')];
  confirm = ok;
  suggest = tables;
  api = createFakeApi(
    (path) => {
      if (path.includes('/suggest-table')) return suggest();
      if (path.includes('/floor-plan/reservations')) return { status: 200, body: rows };
      if (path.includes('/waiting-list')) return { status: 200, body: [] };
      if (path.includes('/service-copilot')) return { status: 200, body: { recoveries: [] } };
      return { status: 200, body: plan };
    },
    ({ path }) => confirm(path.split('/')[1]!),
  );
  vi.stubGlobal('fetch', api.fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Ni PATCH, ni libération, ni affectation : seules des confirmations sont parties.
  expect(api.writes.filter((write) => !/^reservations\/\w+\/confirm$/.test(write.path))).toEqual(
    [],
  );
  expect(api.writes.filter((write) => write.method !== 'POST')).toEqual([]);
});

const expected = (partySize = 4, id = 'r1') => ({
  method: 'POST',
  path: `reservations/${id}/confirm`,
  body: { expected: { startsAt: STARTS_AT, partySize } },
});
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
// Le panneau est rendu en colonne et en tiroir : on agit sur le premier exemplaire.
const button = async (name: string | RegExp) =>
  (await screen.findAllByRole('button', { name }))[0]!;
const buttons = (name: string | RegExp) => screen.queryAllByRole('button', { name });
const texts = (text: string | RegExp) => screen.queryAllByText(text);
const shown = async (text: string | RegExp) =>
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
const confirmButton = () => button('Confirmer la réservation');
const reread = () => button('Actualiser la demande');
const suggestionReads = () => api.reads.filter((path) => path.includes('/suggest-table')).length;

async function openList(name = 'Sarah B.') {
  await click(await button(/réservations à placer/));
  await click(await button(new RegExp(`Choisir une table pour ${name}`)));
}
/** Table de quatre présélectionnée depuis le plan, avant confirmation. */
async function openFromT4() {
  await click(await button('T4 · 4 places'));
  await click(await button('Choisir'));
}
const poll = async () => {
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};

describe('Salle : confirmation protégée', () => {
  it('envoie l’heure et la taille affichées, une seule fois, puis propose les tables', async () => {
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await shown(`${format(new Date(STARTS_AT), 'HH:mm')} · 4 couverts`);
    const target = await confirmButton();
    await act(async () => {
      fireEvent.click(target);
      fireEvent.click(target);
    });
    expect(api.writes).toEqual([expected()]);
    expect(await button(/T4 · 4 places.*Recommandée/)).toBeTruthy();
  });

  it('table de quatre présélectionnée, groupe passé à six : refus, relecture, table compatible', async () => {
    confirm = () => {
      resize(6);
      return { status: 409, body: { error: 'x', code: 'RESERVATION_CHANGED' } };
    };
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openFromT4();
    await shown('Table choisie');
    await click(await confirmButton());
    await shown(/Cette demande a changé/);
    await shown(/· 6 couverts/);
    expect(texts('Table choisie')).toEqual([]);
    expect(buttons('Confirmer la réservation')).toEqual([]);
    expect(api.writes).toEqual([expected()]);

    await click(await reread());
    await shown(/· 6 couverts/);
    expect(texts('Table choisie')).toEqual([]);
    expect(api.writes).toEqual([expected()]);

    confirm = ok;
    await click(await confirmButton());
    expect(api.writes).toEqual([expected(), expected(6)]);
    expect(await button(/T6 · 6 places/)).toBeTruthy();
    expect(buttons(/T4 · 4 places.*(Recommandée|Compatible)/)).toEqual([]);
    expect(texts('Table choisie')).toEqual([]);
  });

  it('taille changée par une relecture avant le clic : aucune écriture sans nouveau geste', async () => {
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openFromT4();
    await confirmButton();
    resize(6);
    await poll();
    await shown(/Cette demande a changé/);
    expect(buttons('Confirmer la réservation')).toEqual([]);
    expect(texts('Table choisie')).toEqual([]);
    await click(await reread());
    expect(api.writes).toEqual([]);
    await click(await confirmButton());
    expect(api.writes).toEqual([expected(6)]);
  });

  it('confirmée mais suggestions en échec : on le dit et on ne recharge que les tables', async () => {
    suggest = () => ({ status: 500, body: {} });
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await click(await confirmButton());
    await shown('Confirmée');
    const retry = await button('Recharger les tables');
    const before = suggestionReads();
    suggest = tables;
    await click(retry);
    expect(suggestionReads()).toBe(before + 1);
    expect(await button(/T4 · 4 places.*Recommandée/)).toBeTruthy();
    expect(api.writes).toEqual([expected()]);
  });

  it.each([404, 405])(
    '%i (ancienne API) : aucun repli, une actualisation ne confirme rien',
    async (status) => {
      confirm = () => ({ status, body: { error: 'Not Found' } });
      render(<FloorPlanCanvas orgId="site_a" mode="service" />);
      await openList();
      await click(await confirmButton());
      await shown('Confirmation indisponible. Actualisez le carnet avant de réessayer.');
      await shown('À confirmer');
      await click(await reread());
      expect(await confirmButton()).toBeEnabled();
      expect(api.writes).toEqual([expected()]);
    },
  );

  it('réponse perdue après succès : pas de table proposée avant relecture, pas de second envoi', async () => {
    confirm = () => {
      ok();
      return 'réponse perdue';
    };
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await click(await confirmButton());
    await shown(/Nous ne savons pas si la confirmation/);
    await click(await reread());
    await shown('Confirmée');
    expect(await button(/T4 · 4 places.*Recommandée/)).toBeTruthy();
    expect(api.writes).toEqual([expected()]);
  });

  it('empreinte attendue puis bouton bloqué après relecture', async () => {
    confirm = () => {
      rows = rows.map((row) => ({
        ...row,
        confirmationRequirements: {
          requiresManualValidation: false,
          requiresCardGuarantee: true,
          guaranteeState: 'AWAITING' as const,
        },
      }));
      return {
        status: 409,
        body: { error: 'Empreinte bancaire attendue.', code: 'GUARANTEE_PENDING' },
      };
    };
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await click(await confirmButton());
    await shown(/Empreinte bancaire attendue/);
    await click(await reread());
    expect(await button('Empreinte attendue')).toBeDisabled();
    expect(api.writes).toEqual([expected()]);
  });

  it('refus de droit : message, aucune relance', async () => {
    confirm = () => ({
      status: 403,
      body: { error: 'Cette action est réservée aux responsables.' },
    });
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await click(await confirmButton());
    await shown('Cette action est réservée aux responsables.');
    expect(api.writes).toEqual([expected()]);
  });

  it.each([
    ['refus', { status: 409, body: { code: 'RESERVATION_CHANGED' } } as FakeReply],
    ['succès', { status: 200, body: {} } as FakeReply],
  ])('réponse tardive de A (%s) : le panneau de B ne change pas', async (_label, reply) => {
    rows = [person('r1', 'Sarah B.'), person('r2', 'Karim L.')];
    let answer: (value: FakeReply) => void = () => {};
    confirm = () => new Promise<FakeReply>((resolve) => (answer = resolve));
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await click(await confirmButton());
    await click(await button('Retour à la liste des réservations'));
    await click(await button(/Choisir une table pour Karim L\./));
    await act(async () => answer(reply));
    expect(await confirmButton()).toBeEnabled();
    expect(texts(/Cette demande a changé/)).toEqual([]);
    expect(suggestionReads()).toBe(0);
    await waitFor(() => expect(api.writes).toEqual([expected()]));
  });
});

describe('Salle : droits', () => {
  it('lecture seule : la demande reste lisible, sans commande ni table suggérée', async () => {
    site.role = 'READ_ONLY';
    rows = [{ ...person('r1', 'Sarah B.'), state: 'CONFIRMED' }, person('r2', 'Léo M.')];
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await click(await button(/réservations à placer/));
    await click(await button(/Voir la demande de Léo M/));
    await shown(/Lecture seule/);
    await shown(/4 couverts/);
    expect(buttons('Confirmer la réservation')).toEqual([]);
    expect(buttons(/Confirmer l’attribution|Choisir$|Tout libérer|Sans réservation/)).toEqual([]);
    await click(await button('Retour à la liste des réservations'));
    await click(await button(/Voir la demande de Sarah B/));
    expect(suggestionReads()).toBe(0);
    await click(await button('T4 · 4 places'));
    expect(buttons(/Installer|Suggérer des tables|Choisir$/)).toEqual([]);
    expect(api.writes).toEqual([]);
  });

  it('droits en cours de chargement : aucune commande, sans annoncer la lecture seule', async () => {
    site.status = 'loading';
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await click(await button(/réservations à placer/));
    await click(await button(/Voir la demande de Sarah B/));
    expect(buttons('Confirmer la réservation')).toEqual([]);
    expect(texts(/Lecture seule/)).toEqual([]);
  });

  it('équipe de service : garde la confirmation', async () => {
    site.role = 'STAFF';
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await openList();
    await click(await confirmButton());
    expect(api.writes).toEqual([expected()]);
  });
});
