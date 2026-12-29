/** Salle en service : client suivant, « Annuler » après une libération, messages d'erreur. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json } from '@/test/fake-api';
import type { FloorPlan, PlanningReservation } from '@/types/api';
import { FloorPlanCanvas, TABLE_LAYOUT } from './FloorPlanCanvas';

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
);
vi.mock('sonner', () => ({ toast }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: 'site_a',
    activeSite: { id: 'site_a', timezone: 'Europe/Paris' },
    status: 'ready',
  }),
}));
vi.mock('@/lib/use-service-copilot-access', () => ({
  useServiceCopilotAccess: () => ({ allowed: false }),
}));
vi.mock('@/lib/useMediaQuery', () => ({ useIsMobile: () => false, useMediaQuery: () => false }));

const plan: FloorPlan = {
  id: 'plan',
  name: 'Plan test',
  isDefault: true,
  isActive: true,
  width: 700,
  height: 420,
  sections: [],
  walls: [],
  tables: [
    {
      id: 't4',
      name: 'T4',
      capacity: 4,
      minCapacity: 1,
      isActive: true,
      positionX: 64,
      positionY: 64,
      width: TABLE_LAYOUT.minimumDimension,
      height: TABLE_LAYOUT.minimumDimension,
      rotation: 0,
      shape: 'round',
    },
  ],
};
const booking = (over: Partial<PlanningReservation>): PlanningReservation => ({
  id: 'r1',
  tableId: 't4',
  tableName: 'T4',
  sectionName: null,
  startsAt: '2027-01-15T17:30:00.000Z',
  endsAt: '2027-01-15T19:00:00.000Z',
  partySize: 2,
  customerName: 'Alice Martin',
  state: 'SEATED',
  seatedAt: '2027-01-15T17:30:00.000Z',
  ...over,
});
const alice = booking({});
const paul = booking({
  id: 'r2',
  customerName: 'Paul Girard',
  state: 'CONFIRMED',
  seatedAt: null,
  startsAt: '2027-01-15T20:00:00.000Z',
  endsAt: '2027-01-15T21:30:00.000Z',
});

let reservations: PlanningReservation[];
let writes: string[];
let offline: boolean;
let refusal: string | null;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2027-01-15T19:45:00.000Z'));
  sessionStorage.clear();
  reservations = [alice, paul];
  writes = [];
  offline = false;
  refusal = null;
  toast.mockClear();
  toast.error.mockClear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/proxy/', '');
    if (offline) throw new TypeError('Failed to fetch');
    if (init?.method && init.method !== 'GET') {
      writes.push(`${path} ${String(init.body)}`);
      return refusal ? json(409, { error: refusal }) : json(200, {});
    }
    if (path.includes('/floor-plan/reservations')) return json(200, reservations);
    if (path.includes('/waiting-list')) return json(200, []);
    if (path.includes('/service-copilot')) return json(200, { recoveries: [] });
    return json(200, plan);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const openTable = async (name: RegExp) => {
  render(<FloorPlanCanvas orgId="site_a" mode="service" />);
  fireEvent.click(await screen.findByRole('button', { name }));
};
const press = async (name: string) =>
  fireEvent.click((await screen.findAllByRole('button', { name }))[0]);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const undo = () => act(async () => toast.mock.calls.at(-1)![1].action.onClick());
const statePatch = (id: string, state: string) =>
  `restaurants/site_a/floor-plan/reservations/${id}/state {"state":"${state}"}`;

describe('Salle : table qui déborde', () => {
  it('nomme le client suivant, puis libère et l’installe en un geste', async () => {
    await openTable(/Alice/);
    expect((await screen.findAllByText('Paul Girard · 2 pers. · 21:00')).length).toBeGreaterThan(0);
    await press('Libérer et installer Paul');
    expect(writes).toEqual([]);
    // Pendant « Annuler », Paul est déjà montré à table : rien à installer une seconde fois.
    fireEvent.click(screen.getByRole('button', { name: /Paul/ }));
    expect(screen.queryByRole('button', { name: 'Installer à table' })).toBeNull();
    await wait(5_000);
    expect(writes).toEqual([statePatch('r1', 'HONORED'), statePatch('r2', 'SEATED')]);
  });

  it('« Annuler » ne libère ni n’installe personne', async () => {
    await openTable(/Alice/);
    await press('Libérer et installer Paul');
    await undo();
    await wait(6_000);
    expect(writes).toEqual([]);
  });

  it('client attendu bien plus tard : nommé, sans « Libérer et installer »', async () => {
    reservations = [
      alice,
      { ...paul, startsAt: '2027-01-15T21:30:00.000Z', endsAt: '2027-01-15T23:00:00.000Z' },
    ];
    await openTable(/Alice/);
    expect((await screen.findAllByText('Paul Girard · 2 pers. · 22:30')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Libérer et installer Paul' })).toBeNull();
  });

  it('propose une autre table au client suivant', async () => {
    await openTable(/Alice/);
    await press('Changer la table de Paul');
    expect(await screen.findByText('Attribuer une table')).toBeTruthy();
    expect(screen.getByText('Paul Girard · 2 couverts')).toBeTruthy();
  });
});

describe('Salle : « Libérer la table »', () => {
  it('attend la fin d’« Annuler » avant d’envoyer', async () => {
    await openTable(/Alice/);
    await press('Libérer la table');
    expect(writes).toEqual([]);
    await wait(5_000);
    expect(writes).toEqual([statePatch('r1', 'HONORED')]);
  });

  it('placer un client pendant « Annuler » envoie d’abord la libération', async () => {
    reservations = [alice];
    await openTable(/Alice/);
    await press('Libérer la table');
    fireEvent.click(screen.getByRole('button', { name: /^T4/ }));
    await press('Sans résa');
    await press('Placer le client');
    await wait(100);
    expect(writes.map((w) => w.split(' ')[0])).toEqual([
      'restaurants/site_a/floor-plan/reservations/r1/state',
      'restaurants/site_a/floor-plan/walk-ins',
    ]);
  });

  it('« Annuler » garde la table occupée, et la fiche se rouvre au premier toucher', async () => {
    await openTable(/Alice/);
    await press('Libérer la table');
    await undo();
    await wait(6_000);
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Alice/ }));
    expect(
      (await screen.findAllByRole('button', { name: 'Libérer la table' })).length,
    ).toBeGreaterThan(0);
  });
});

describe('Salle : messages', () => {
  it('réseau coupé : le plan reste signalé comme pas à jour jusqu’au retour', async () => {
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await screen.findByRole('button', { name: /Alice/ });
    offline = true;
    await wait(10_000);
    const stale =
      /Connexion impossible\. Vérifiez votre réseau, puis réessayez\. La salle affichée date de 20:45 et n’est peut-être plus à jour\./;
    expect(await screen.findByText(stale)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fermer le message' })).toBeNull();
    offline = false;
    await wait(10_000);
    expect(screen.queryByText(stale)).toBeNull();
  });

  it('un refus du serveur s’affiche tel quel et se ferme', async () => {
    reservations = [{ ...paul, startsAt: '2027-01-15T19:30:00.000Z' }];
    refusal = 'Cette table est encore occupée. Libérez-la d’abord.';
    await openTable(/Paul/);
    await press('Installer à table');
    expect(await screen.findByText(refusal)).toBeTruthy();
    await press('Fermer le message');
    expect(screen.queryByText(refusal)).toBeNull();
  });
});

describe('Salle : client absent', () => {
  const late = { ...paul, startsAt: '2027-01-15T19:30:00.000Z' };
  const noShow =
    'reservations/r2/no-show {"expected":{"state":"CONFIRMED","startsAt":"2027-01-15T19:30:00.000Z"}}';

  it('note l’absence après la fenêtre « Annuler »', async () => {
    reservations = [late];
    await openTable(/Paul/);
    await press('Absent');
    expect(writes).toEqual([]);
    await wait(5_000);
    expect(writes).toEqual([noShow]);
  });

  it('« Annuler » n’écrit rien', async () => {
    reservations = [late];
    await openTable(/Paul/);
    await press('Absent');
    await undo();
    await wait(6_000);
    expect(writes).toEqual([]);
  });

  it('demande non confirmée : pas de bouton', async () => {
    reservations = [{ ...late, state: 'PENDING' }];
    await openTable(/Paul/);
    await screen.findAllByRole('button', { name: 'Installer à table' });
    expect(screen.queryByRole('button', { name: 'Absent' })).toBeNull();
  });
});

describe('Salle : « Sans résa »', () => {
  it('un autre jour : ni dépassement, ni filtre « Sans résa » resté actif', async () => {
    reservations = [alice];
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await screen.findByRole('button', { name: /Alice/ });
    await press('Sans réservation, 4 personnes');
    await press('Jour suivant');
    await screen.findByText('À venir');
    expect(document.body.textContent).not.toMatch(/Dépasse|Aucune table libre pour/);
  });

  it('suggère la table et installe le groupe en un geste', async () => {
    reservations = [];
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await screen.findByRole('button', { name: /^T4/ });
    await press('Sans réservation, 4 personnes');
    await press('Installer 4 personnes à T4');
    await wait(100);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain('floor-plan/walk-ins {"tableId":"t4","partySize":4,');
  });

  it('une table occupée estompée garde son heure de fin', async () => {
    reservations = [alice];
    // Grande table rectangulaire : la carte écrit alors son statut.
    Object.assign(plan.tables![0], { shape: 'rect', width: 200, height: 128 });
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await screen.findByRole('button', { name: /Alice/ });
    await press('Sans réservation, 4 personnes');
    const floor = document.body.textContent ?? '';
    // Heure de fin passée : la carte le dit, au lieu d'annoncer l'arrivée.
    expect(floor).toMatch(/Dépasse de \d+ min/);
    expect(floor).not.toMatch(/Dans \d+ min/);
  });
});

describe('Salle : « Sans résa », réponse perdue et second appareil', () => {
  // Ce que l'autre appareil enregistre : rien ne le distingue de notre propre envoi.
  const twin = booking({
    id: 'autre-appareil',
    partySize: 4,
    customerName: 'Sans réservation',
    startsAt: '2027-01-15T19:45:00.000Z',
    endsAt: '2027-01-15T21:45:00.000Z',
    seatedAt: '2027-01-15T19:45:00.000Z',
  });
  const lost = () => {
    throw new TypeError('Failed to fetch');
  };
  let answers: Array<() => Response>;
  let deleted: string[];
  /** Réponses de « Vérifier », et adresses lues. */
  let lookups: Array<() => Response>;
  let asked: string[];
  const keys = () => writes.map((w) => /"idempotencyKey":"([^"]+)"/.exec(w)?.[1]);

  beforeEach(() => {
    reservations = [];
    answers = [];
    deleted = [];
    lookups = [];
    asked = [];
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        deleted.push(url);
        return json(200, {});
      }
      if (url.includes('/walk-ins/by-key/')) {
        asked.push(url);
        return lookups.shift()!();
      }
      if (init?.method !== 'POST' || !url.includes('/walk-ins')) return base(url, init);
      writes.push(String(init.body));
      return answers.shift()!();
    });
  });

  const install = async () => {
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    await screen.findByRole('button', { name: /^T4/ });
    await press('Sans réservation, 4 personnes');
    await press('Installer 4 personnes à T4');
    await wait(100);
  };
  const expectUnverified = () => {
    expect(screen.getByRole('alert').textContent).toContain('T4 : installation à vérifier.');
    expect(screen.queryByRole('button', { name: /^Installer .* à T4$/ })).toBeNull();
    // Ni « T4 : 4 installés », ni « Annuler » : rien ne prouve que ce groupe est le nôtre.
    expect(toast).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  };

  it('l’autre appareil réussit pendant la coupure : jamais pris pour le nôtre', async () => {
    answers = [
      () => {
        reservations = [twin];
        return lost();
      },
    ];
    await install();
    expectUnverified();
  });

  it('l’autre appareil réussit avant le nouvel essai, qui est refusé', async () => {
    answers = [
      lost,
      () => {
        reservations = [twin];
        return json(409, { error: 'Cette table est encore occupée. Libérez-la d’abord.' });
      },
    ];
    await install();
    expect(screen.getByRole('alert').textContent).toContain('Pas de réponse du serveur');
    await press('Installer 4 personnes à T4');
    await wait(100);
    expectUnverified();
  });

  it('l’installation apparaît plus tard, au rafraîchissement suivant', async () => {
    answers = [lost];
    await install();
    reservations = [twin];
    await wait(10_000);
    expectUnverified();
  });

  it('nouvel essai accepté : même clé, et « Annuler » vise l’identifiant du serveur', async () => {
    answers = [lost, () => json(201, { id: 'le-notre' })];
    await install();
    await press('Installer 4 personnes à T4');
    await wait(100);
    expect(keys()[0]).toBeTruthy();
    expect(keys()[1]).toBe(keys()[0]);
    await undo();
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toContain('/walk-ins/le-notre');
  });

  describe('panneau fermé après une réponse perdue', () => {
    const t7 = { ...plan.tables![0], id: 't7', name: 'T7', positionX: 320 };
    beforeEach(() => void plan.tables!.push(t7));
    afterEach(() => void plan.tables!.pop());
    const notFound = () => json(200, { status: 'not_found' });
    const reopen = async () => {
      await press('Fermer la suggestion');
      await press('Sans réservation, 4 personnes');
      await press('Installer 4 personnes à T7');
      await wait(100);
    };
    // La table T4 est prise entre-temps : la nouvelle tentative vise forcément une autre table.
    const loseAtT4 = async () => {
      answers = [
        () => {
          reservations = [twin];
          return lost();
        },
        () => json(201, { id: 'second' }),
      ];
      lookups = [notFound];
      await install();
      await reopen();
    };

    it('même groupe : la clé suit, l’envoi tardif ne peut plus l’installer deux fois', async () => {
      await loseAtT4();
      expect(writes).toHaveLength(1);
      await press('Oui, le même groupe');
      await wait(100);
      expect(keys()[1]).toBe(keys()[0]);
    });

    it('autre groupe : nouvelle clé, rien n’est bloqué', async () => {
      await loseAtT4();
      await press('Non, un autre groupe');
      await wait(100);
      expect(keys()).toHaveLength(2);
      expect(keys()[1]).not.toBe(keys()[0]);
    });

    it('envoi arrivé entre-temps : annoncé, rien n’est envoyé', async () => {
      answers = [
        () => {
          reservations = [twin];
          return lost();
        },
      ];
      lookups = [() => json(200, { status: 'seated', id: 'x', tableId: 't4', tableName: 'T4' })];
      await install();
      await reopen();
      expect(writes).toHaveLength(1);
      expect(toast).toHaveBeenCalledWith('Les 4 personnes sans réponse sont installées à T4.');
    });
  });

  describe('« Vérifier » : lecture seule', () => {
    const found = (body: object) => () => json(200, body);
    const loseThenVerify = async (lookup: () => Response, taken = true) => {
      answers = [
        () => {
          if (taken) reservations = [twin];
          return lost();
        },
      ];
      lookups = [lookup];
      await install();
      await press('Vérifier');
      await wait(100);
      // Quelle que soit la réponse : un seul envoi de création, celui d'origine, et rien d'autre.
      expect(writes).toHaveLength(1);
      expect(asked[0]).toContain(`/walk-ins/by-key/${keys()[0]}`);
      expect(deleted).toEqual([]);
    };
    const panel = () => screen.getByRole('region', { name: 'Placer 4 personnes sans réservation' });
    const gone = () => {
      expect(screen.queryByRole('button', { name: 'Vérifier' })).toBeNull();
      expect(screen.queryByRole('region', { name: /^Placer 4/ })).toBeNull();
    };

    it('retrouvée : le dit, et « Annuler » vise l’identifiant du serveur', async () => {
      const at = (tableId: string) => ({ status: 'seated', id: 'le-notre', tableId });
      await loseThenVerify(found({ ...at('t4'), tableName: 'T4' }));
      gone();
      await undo();
      expect(deleted[0]).toContain('/walk-ins/le-notre');
    });

    it('déplacée : dit à quelle table, sans « Annuler »', async () => {
      await loseThenVerify(
        found({ status: 'seated', id: 'le-notre', tableId: 't7', tableName: 'T7' }),
      );
      expect(vi.mocked(toast).mock.calls).toEqual([['Ce groupe est installé, à la table T7.']]);
      gone();
    });

    it('terminée ou annulée : le dit', async () => {
      await loseThenVerify(found({ status: 'ended' }));
      expect(vi.mocked(toast).mock.calls[0][0]).toMatch(/annulée ou terminée/);
      gone();
    });

    it('jamais arrivée, table redevenue libre : rien n’est créé sans un geste explicite', async () => {
      await loseThenVerify(found({ status: 'not_found' }), false);
      await wait(20_000);
      expect(writes).toHaveLength(1);
      expect(panel().textContent).toContain('Aucune installation enregistrée');
      expect(screen.queryByRole('button', { name: 'Vérifier' })).toBeNull();
      expect(toast).not.toHaveBeenCalled();

      answers = [() => json(201, { id: 'le-notre' })];
      await press('Installer 4 personnes à T4');
      await wait(100);
      // Même clé : si le premier envoi arrivait quand même, il ne créerait pas un second groupe.
      expect(keys()[1]).toBe(keys()[0]);
    });

    it('jamais arrivée, table prise par un autre : le dit, sans rien envoyer', async () => {
      await loseThenVerify(found({ status: 'not_found' }));
      expect(screen.getByRole('alert').textContent).toContain('T4 n’est plus disponible.');
      expect(panel().textContent).toContain('Votre groupe n’y est pas enregistré');
    });

    it.each([
      ['serveur indisponible', () => json(503, {})],
      ['serveur qui n’a pas encore la route', () => json(404, {})],
    ])('%s : le doute reste, rien n’est conclu', async (_, lookup) => {
      await loseThenVerify(lookup);
      expect(panel().textContent).toContain('T4 : installation à vérifier.');
      expect(panel().textContent).toContain('Vérification impossible');
      expect(screen.getByRole('button', { name: 'Vérifier' })).toBeTruthy();
      expect(toast).not.toHaveBeenCalled();
    });
  });

  it('depuis la fiche de la table : même prudence, le groupe garde sa taille', async () => {
    answers = [
      () => {
        reservations = [{ ...twin, partySize: 2 }];
        return lost();
      },
    ];
    await openTable(/^T4/);
    await press('Sans résa');
    await press('Placer le client');
    await wait(100);
    expectUnverified();
    expect(
      screen.getByRole('region', { name: 'Placer 2 personnes sans réservation' }),
    ).toBeTruthy();
  });

  describe('un groupe, une clé, quelle que soit la table', () => {
    const t4 = plan.tables![0];
    const t7 = { ...t4, id: 't7', name: 'T7', positionX: 320 };
    beforeEach(() => void plan.tables!.push(t7));
    afterEach(() => void plan.tables!.pop());

    // Le premier envoi se perd, puis un collègue paraît prendre T4 : on choisit T7.
    const loseThenPickT7 = async () => {
      await install();
      reservations = [twin];
      await wait(10_000);
      await press('T7');
    };

    it('changer de table renvoie la même clé, même après un refus certain', async () => {
      answers = [
        lost,
        () => json(409, { error: 'Cette table est encore occupée.', code: 'TABLE_OCCUPIED' }),
        () => json(201, { id: 'le-notre' }),
      ];
      await loseThenPickT7();
      await press('Installer 4 personnes à T7');
      await wait(100);
      // T7 refusée : T4 se libère, on y revient.
      reservations = [];
      await wait(10_000);
      await press('T4');
      await press('Installer 4 personnes à T4');
      await wait(100);
      expect(new Set(keys()).size).toBe(1);
      expect(keys()).toHaveLength(3);
    });

    it('le premier envoi était arrivé entre-temps : le dit, ferme, rien de plus', async () => {
      const message = 'Ce groupe est déjà installé, à la table T4.';
      answers = [lost, () => json(409, { error: message, code: 'WALK_IN_MOVED' })];
      await loseThenPickT7();
      await press('Installer 4 personnes à T7');
      await wait(100);
      expect(keys()[1]).toBe(keys()[0]);
      expect(toast.mock.calls).toEqual([[message]]);
      expect(screen.queryByRole('region', { name: /^Placer 4/ })).toBeNull();
    });

    it('un autre groupe de même taille et nom a sa propre clé', async () => {
      answers = [
        () => {
          reservations = [{ ...twin, id: 'un' }];
          return json(201, { id: 'un' });
        },
        () => json(201, { id: 'deux' }),
      ];
      await install();
      await press('Sans réservation, 4 personnes');
      await press('Installer 4 personnes à T7');
      await wait(100);
      expect(keys()[1]).not.toBe(keys()[0]);
    });

    it('« Annuler » disparaît dès qu’un collègue déplace le groupe', async () => {
      const ours = { ...twin, id: 'le-notre' };
      answers = [
        () => {
          reservations = [ours];
          return json(201, { id: 'le-notre' });
        },
      ];
      await install();
      await wait(10_000);
      expect(toast.dismiss).not.toHaveBeenCalledWith('le-notre');
      reservations = [{ ...ours, tableId: 't7', tableName: 'T7' }];
      await wait(35_000);
      expect(toast.dismiss).toHaveBeenCalledWith('le-notre');
    });
  });
});
