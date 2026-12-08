import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AdminProvisioningPage from './page';
import { formatWaitingTime, restaurantsAwaitingNumber } from './PendingNumbersSection';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => mocks }));

const HOUR = 3_600_000;
const ago = (milliseconds: number) => new Date(Date.now() - milliseconds).toISOString();

type Overrides = Partial<{
  restaurantId: string;
  restaurantName: string;
  city: string | null;
  phoneNumber: string;
  hasAssignedPhone: boolean;
  floorCompletedAt: string | null;
  provisioningStatus: string;
  lineStatus: { state: 'assigned' | 'pending'; reason: string | null } | null;
}>;

function status(overrides: Overrides) {
  const assigned = overrides.hasAssignedPhone ?? false;
  return {
    restaurantId: 'resto',
    restaurantName: 'Restaurant',
    city: null,
    phoneNumber: assigned ? '+33451221528' : '+000resto',
    hasAssignedPhone: assigned,
    provisioningStatus: assigned ? 'PHONE_ASSIGNED' : 'PENDING',
    telnyxPhoneNumberId: null,
    forwardingConfiguredAt: null,
    testCallValidatedAt: null,
    firstCallAt: null,
    floorCompletedAt: null,
    testCallControlId: null,
    forwardingCode: null,
    steps: {
      assignment: { completed: assigned, phoneNumber: '', voiceAppLink: null as string | null },
      webhook: { completed: false, webhookUrl: '' },
      forwarding: { completed: false, configuredAt: null, ussdCode: null },
      testCall: { completed: false, validatedAt: null },
    },
    ...overrides,
  };
}

type PoolPayload = {
  counts: { free: number; assigned: number; quarantine: number };
  numbers: {
    phoneNumber: string;
    status: string;
    restaurantId: string | null;
    quarantineReason: string | null;
  }[];
};

/** Pool sain par défaut : les tests qui ne parlent pas du pool ne doivent pas voir de badge. */
const HEALTHY_POOL: PoolPayload = {
  counts: { free: 10, assigned: 4, quarantine: 0 },
  numbers: [],
};

function serve(restaurants: ReturnType<typeof status>[], pool: PoolPayload = HEALTHY_POOL) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === 'admin/provisioning/available-numbers') return { ok: true, numbers: [] };
    if (path === 'admin/provisioning/expired-calls') return { ok: true, restaurants: [] };
    if (path === 'admin/provisioning/number-pool') return { ok: true, ...pool };
    return { ok: true, count: restaurants.length, restaurants };
  });
}

const section = () => screen.getByRole('region', { name: /En attente de numéro/ });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('page Provisioning : En attente de numéro', () => {
  it('affiche un restaurant en attente avec sa ville, sa durée et le nombre dans le titre', async () => {
    serve([
      status({
        restaurantId: 'a',
        restaurantName: 'Chez Émile',
        city: 'Lyon',
        floorCompletedAt: ago(3 * HOUR + 1000),
      }),
    ]);
    render(<AdminProvisioningPage />);

    expect(await screen.findByRole('heading', { name: 'En attente de numéro (1)' })).toBeVisible();
    const row = within(section()).getByRole('listitem');
    expect(row).toHaveTextContent('Chez Émile');
    expect(row).toHaveTextContent('Lyon');
    expect(row).toHaveTextContent('Attend depuis 3 h');
  });

  it('n’affiche ni un restaurant avec numéro ni un restaurant à la salle incomplète', async () => {
    serve([
      status({
        restaurantId: 'a',
        restaurantName: 'Avec numéro',
        hasAssignedPhone: true,
        floorCompletedAt: ago(5 * HOUR),
      }),
      status({ restaurantId: 'b', restaurantName: 'Salle incomplète', floorCompletedAt: null }),
      status({ restaurantId: 'c', restaurantName: 'En attente', floorCompletedAt: ago(HOUR) }),
    ]);
    render(<AdminProvisioningPage />);

    expect(await screen.findByRole('heading', { name: 'En attente de numéro (1)' })).toBeVisible();
    const items = within(section()).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('En attente');
    expect(within(section()).queryByText(/Avec numéro/)).not.toBeInTheDocument();
    expect(within(section()).queryByText(/Salle incomplète/)).not.toBeInTheDocument();
  });

  it('trie le plus ancien en premier', async () => {
    serve([
      status({ restaurantId: 'a', restaurantName: 'Récent', floorCompletedAt: ago(HOUR) }),
      status({ restaurantId: 'b', restaurantName: 'Ancien', floorCompletedAt: ago(50 * HOUR) }),
      status({ restaurantId: 'c', restaurantName: 'Moyen', floorCompletedAt: ago(10 * HOUR) }),
    ]);
    render(<AdminProvisioningPage />);

    await screen.findByRole('heading', { name: 'En attente de numéro (3)' });
    const names = within(section())
      .getAllByRole('listitem')
      .map((item) => item.textContent?.replace(/Attend.*/, '').replace(/Attribuer.*/, ''));
    expect(names).toEqual(['Ancien', 'Moyen', 'Récent']);
    expect(within(section()).getAllByRole('listitem')[0]).toHaveTextContent(
      'Attend depuis 2 jours',
    );
  });

  it('affiche un état vide court quand personne n’attend', async () => {
    serve([
      status({
        restaurantId: 'a',
        restaurantName: 'Avec numéro',
        hasAssignedPhone: true,
        floorCompletedAt: ago(HOUR),
      }),
    ]);
    render(<AdminProvisioningPage />);

    expect(await screen.findByText('Aucun restaurant en attente de numéro')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'En attente de numéro (0)' })).toBeVisible();
    expect(within(section()).queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('le bouton ouvre ce restaurant dans le panneau d’attribution', async () => {
    serve([
      status({ restaurantId: 'a', restaurantName: 'Premier de la liste', floorCompletedAt: null }),
      status({ restaurantId: 'b', restaurantName: 'Chez Émile', floorCompletedAt: ago(2 * HOUR) }),
    ]);
    render(<AdminProvisioningPage />);

    await screen.findByRole('heading', { name: 'En attente de numéro (1)' });
    const cockpit = () => document.getElementById('provisioning-cockpit') as HTMLElement;
    // Le premier restaurant de la liste est sélectionné par défaut.
    expect(within(cockpit()).getByRole('heading', { name: 'Premier de la liste' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Attribuer un numéro à Chez Émile' }));

    await waitFor(() =>
      expect(within(cockpit()).getByRole('heading', { name: 'Chez Émile' })).toBeVisible(),
    );
    expect(within(cockpit()).queryByText('Premier de la liste')).not.toBeInTheDocument();
    // Choisir un restaurant ne recharge pas la liste : 4 appels au chargement
    // (restaurants, numéros disponibles, restaurants expirés après grâce, pool de numéros).
    expect(mocks.get).toHaveBeenCalledTimes(4);
    expect(screen.queryByText('Chargement des restaurants en attente…')).not.toBeInTheDocument();
  });

  it('montre le chargement puis, en cas de panne, une erreur avec un nouvel essai', async () => {
    let release: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => (release = resolve));
    mocks.get.mockImplementation(async (path: string) => {
      if (path === 'admin/provisioning/number-pool') return { ok: true, ...HEALTHY_POOL };
      if (path === 'admin/provisioning/available-numbers') return { ok: true, numbers: [] };
      if (path === 'admin/provisioning/expired-calls') return { ok: true, restaurants: [] };
      return pending;
    });
    render(<AdminProvisioningPage />);

    expect(screen.getByText('Chargement des restaurants en attente…')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'En attente de numéro' })).toBeVisible();

    release(null);
    mocks.get.mockReset();
    mocks.get.mockRejectedValue(new Error('indisponible'));
    fireEvent.click(await screen.findByRole('button', { name: 'Actualiser' }));
    expect(
      await within(section()).findByText(
        'Impossible de charger les restaurants en attente de numéro.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Aucun restaurant en attente/)).not.toBeInTheDocument();

    serve([
      status({ restaurantId: 'a', restaurantName: 'Chez Émile', floorCompletedAt: ago(HOUR) }),
    ]);
    fireEvent.click(within(section()).getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'En attente de numéro (1)' })).toBeVisible();
  });
});

describe('restaurantsAwaitingNumber et formatWaitingTime', () => {
  it('garde les salles terminées sans numéro, du plus ancien au plus récent', () => {
    const base = { city: null, hasAssignedPhone: false };
    const list = [
      { ...base, restaurantId: '1', restaurantName: 'B', floorCompletedAt: '2026-10-12T10:00:00Z' },
      { ...base, restaurantId: '2', restaurantName: 'A', floorCompletedAt: '2026-10-11T10:00:00Z' },
      { ...base, restaurantId: '3', restaurantName: 'C', floorCompletedAt: null },
      {
        ...base,
        restaurantId: '4',
        restaurantName: 'D',
        hasAssignedPhone: true,
        floorCompletedAt: '2026-10-10T10:00:00Z',
      },
    ];
    expect(restaurantsAwaitingNumber(list).map((r) => r.restaurantName)).toEqual(['A', 'B']);
  });

  it('écrit la durée en langage simple', () => {
    expect(formatWaitingTime(0)).toBe('moins d’une minute');
    expect(formatWaitingTime(-5000)).toBe('moins d’une minute');
    expect(formatWaitingTime(12 * 60_000)).toBe('12 min');
    expect(formatWaitingTime(3 * HOUR)).toBe('3 h');
    expect(formatWaitingTime(24 * HOUR)).toBe('1 jour');
    expect(formatWaitingTime(50 * HOUR)).toBe('2 jours');
  });
});

describe('page Provisioning : lien avec l’application voix et inventaire Telnyx', () => {
  type Link = 'linked' | 'failed' | 'skipped_no_connection_id' | 'skipped_manual_number' | null;

  function assignedWithLink(voiceAppLink: Link) {
    const base = status({ restaurantId: 'a', hasAssignedPhone: true });
    return {
      ...base,
      steps: { ...base.steps, assignment: { completed: true, phoneNumber: '', voiceAppLink } },
    };
  }

  function serveWith(
    restaurants: ReturnType<typeof status>[],
    numbers: { source: 'telnyx' | 'dev-fallback' | 'unavailable'; items?: unknown[] },
  ) {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === 'admin/provisioning/available-numbers')
        return { ok: true, numbers: numbers.items ?? [], source: numbers.source };
      if (path === 'admin/provisioning/expired-calls') return { ok: true, restaurants: [] };
      if (path === 'admin/provisioning/number-pool') return { ok: true, ...HEALTHY_POOL };
      return { ok: true, count: restaurants.length, restaurants };
    });
  }

  it('avertit quand le numéro attribué n’est pas relié à l’application voix', async () => {
    serveWith([assignedWithLink('skipped_no_connection_id')], { source: 'telnyx' });
    render(<AdminProvisioningPage />);

    const alert = await screen.findByText(/TELNYX_CONNECTION_ID n’est pas défini/);
    expect(alert).toBeVisible();
    expect(alert).toHaveTextContent('Reliez-le dans le portail Telnyx');
  });

  it('avertit aussi d’un refus de Telnyx et d’un numéro saisi à la main', async () => {
    serveWith([assignedWithLink('failed')], { source: 'telnyx' });
    const { unmount } = render(<AdminProvisioningPage />);
    expect(await screen.findByText(/Telnyx a refusé de relier ce numéro/)).toBeVisible();
    unmount();

    serveWith([assignedWithLink('skipped_manual_number')], { source: 'telnyx' });
    render(<AdminProvisioningPage />);
    expect(await screen.findByText(/Numéro saisi à la main/)).toBeVisible();
  });

  it('un lien jamais vérifié (ancien numéro) est signalé plutôt que présumé bon', async () => {
    serveWith([assignedWithLink(null)], { source: 'telnyx' });
    render(<AdminProvisioningPage />);

    expect(await screen.findByText(/n’a jamais été vérifié/)).toBeVisible();
  });

  it('n’avertit pas quand le numéro est bien relié', async () => {
    serveWith([assignedWithLink('linked')], { source: 'telnyx' });
    render(<AdminProvisioningPage />);

    await screen.findByText('Attribué');
    expect(screen.queryByText(/Reliez-le dans le portail Telnyx/)).not.toBeInTheDocument();
    expect(screen.queryByText(/n’a jamais été vérifié/)).not.toBeInTheDocument();
  });

  it('prévient quand l’inventaire Telnyx est indisponible, sans proposer de numéros', async () => {
    serveWith([status({ restaurantId: 'a' })], { source: 'unavailable' });
    render(<AdminProvisioningPage />);

    expect(await screen.findByText(/L’inventaire Telnyx est indisponible/)).toBeVisible();
    expect(screen.queryByText(/Inventaire Telnyx disponible/)).not.toBeInTheDocument();
  });

  it('dit que le compte Telnyx est vide plutôt que d’afficher une liste vide muette', async () => {
    serveWith([status({ restaurantId: 'a' })], { source: 'telnyx', items: [] });
    render(<AdminProvisioningPage />);

    expect(await screen.findByText(/Le compte Telnyx ne contient aucun numéro/)).toBeVisible();
  });

  it('n’envoie pas l’identifiant Telnyx d’un autre numéro que celui saisi à la main', async () => {
    serveWith([status({ restaurantId: 'a' })], {
      source: 'telnyx',
      items: [{ id: 'tx-1', phoneNumber: '+33111111111', assignedToRestaurantId: null }],
    });
    mocks.post.mockResolvedValue({
      ok: true,
      message: 'Numéro attribué.',
      status: status({ restaurantId: 'a', hasAssignedPhone: true }),
    });
    render(<AdminProvisioningPage />);

    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'tx-1' } });
    // L'opérateur remplace le numéro choisi par un autre, tapé à la main.
    fireEvent.change(screen.getByPlaceholderText('+33451221528'), {
      target: { value: '+33222222222' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Attribuer le numéro/ }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('admin/provisioning/a/assign-phone', {
        phoneNumber: '+33222222222',
        telnyxPhoneNumberId: undefined,
      }),
    );
  });

  it('envoie l’identifiant Telnyx quand le numéro choisi dans l’inventaire est conservé', async () => {
    serveWith([status({ restaurantId: 'a' })], {
      source: 'telnyx',
      items: [{ id: 'tx-1', phoneNumber: '+33111111111', assignedToRestaurantId: null }],
    });
    mocks.post.mockResolvedValue({
      ok: true,
      message: 'ok',
      status: status({ restaurantId: 'a', hasAssignedPhone: true }),
    });
    render(<AdminProvisioningPage />);

    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'tx-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Attribuer le numéro/ }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('admin/provisioning/a/assign-phone', {
        phoneNumber: '+33111111111',
        telnyxPhoneNumberId: 'tx-1',
      }),
    );
  });
});

describe('page Provisioning : inventaire du pool de numéros', () => {
  const poolSection = () => screen.getByRole('region', { name: 'Pool de numéros' });

  it('affiche les compteurs du pool et le badge d’alerte dès deux numéros libres', async () => {
    serve([status({ restaurantId: 'a', hasAssignedPhone: true })], {
      counts: { free: 2, assigned: 3, quarantine: 1 },
      numbers: [],
    });
    render(<AdminProvisioningPage />);

    const pool = await screen.findByRole('region', { name: 'Pool de numéros' });
    expect(within(pool).getByText('Libres')).toBeVisible();
    expect(within(pool).getByText('2')).toBeVisible();
    expect(within(pool).getByText('Attribués')).toBeVisible();
    expect(within(pool).getByText('3')).toBeVisible();
    expect(within(pool).getByText('En quarantaine')).toBeVisible();
    expect(within(pool).getByText('1')).toBeVisible();
    expect(
      within(pool).getByText('Réapprovisionnez le pool avant la prochaine inscription'),
    ).toBeVisible();
  });

  it('n’alerte pas quand le pool est suffisant', async () => {
    serve([status({ restaurantId: 'a', hasAssignedPhone: true })], {
      counts: { free: 10, assigned: 4, quarantine: 0 },
      numbers: [],
    });
    render(<AdminProvisioningPage />);

    const pool = await screen.findByRole('region', { name: 'Pool de numéros' });
    expect(await within(pool).findByText('10')).toBeVisible();
    expect(within(pool).queryByText(/Réapprovisionnez le pool/)).not.toBeInTheDocument();
  });

  it('dit explicitement qu’aucun numéro n’est en réserve quand le pool est vide', async () => {
    serve([status({ restaurantId: 'a' })], {
      counts: { free: 0, assigned: 0, quarantine: 0 },
      numbers: [],
    });
    render(<AdminProvisioningPage />);

    const pool = await screen.findByRole('region', { name: 'Pool de numéros' });
    expect(
      await within(pool).findByText(
        'Aucun numéro en réserve : chaque nouvelle inscription sera créée sans ligne.',
      ),
    ).toBeVisible();
    expect(within(pool).getAllByText('0')).toHaveLength(3);
    expect(within(pool).getByText(/Réapprovisionnez le pool/)).toBeVisible();
  });

  it('liste les numéros en format national avec leur statut, leur restaurant et leur raison', async () => {
    serve(
      [
        status({
          restaurantId: 'a',
          restaurantName: 'Chez Émile',
          hasAssignedPhone: true,
        }),
      ],
      {
        counts: { free: 1, assigned: 1, quarantine: 1 },
        numbers: [
          {
            phoneNumber: '+33912345601',
            status: 'FREE',
            restaurantId: null,
            quarantineReason: null,
          },
          {
            phoneNumber: '+33912345602',
            status: 'ASSIGNED',
            restaurantId: 'a',
            quarantineReason: null,
          },
          {
            phoneNumber: '+33912345603',
            status: 'QUARANTINE',
            restaurantId: null,
            quarantineReason: 'Numéro résilié chez Telnyx',
          },
        ],
      },
    );
    render(<AdminProvisioningPage />);

    const pool = await screen.findByRole('region', { name: 'Pool de numéros' });
    fireEvent.click(await within(pool).findByRole('button', { name: 'Voir les numéros' }));

    const rows = within(pool).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('09 12 34 56 01');
    expect(rows[1]).toHaveTextContent('Libre');
    expect(rows[2]).toHaveTextContent('09 12 34 56 02');
    expect(rows[2]).toHaveTextContent('Attribué');
    expect(rows[2]).toHaveTextContent('Chez Émile');
    expect(rows[3]).toHaveTextContent('En quarantaine');
    expect(rows[3]).toHaveTextContent('Numéro résilié chez Telnyx');
  });

  it('une panne du pool affiche une erreur et un nouvel essai sans casser la liste des restaurants', async () => {
    let failPool = true;
    mocks.get.mockImplementation(async (path: string) => {
      if (path === 'admin/provisioning/number-pool') {
        if (failPool) throw new Error('Service indisponible');
        return { ok: true, counts: { free: 8, assigned: 1, quarantine: 0 }, numbers: [] };
      }
      if (path === 'admin/provisioning/available-numbers') return { ok: true, numbers: [] };
      if (path === 'admin/provisioning/expired-calls') return { ok: true, restaurants: [] };
      return {
        ok: true,
        count: 1,
        restaurants: [status({ restaurantId: 'a', restaurantName: 'Chez Émile' })],
      };
    });
    render(<AdminProvisioningPage />);

    const pool = await screen.findByRole('region', { name: 'Pool de numéros' });
    expect(await within(pool).findByRole('alert')).toHaveTextContent(
      'Impossible de charger le pool de numéros. Service indisponible',
    );
    // La liste des restaurants reste utilisable malgré la panne du pool.
    expect(await screen.findByRole('button', { name: /Chez Émile/ })).toBeVisible();

    failPool = false;
    fireEvent.click(within(pool).getByRole('button', { name: 'Réessayer' }));
    expect(await within(pool).findByText('8')).toBeVisible();
    expect(within(pool).queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('page Provisioning : raison d’une ligne en attente', () => {
  function pending(restaurantId: string, restaurantName: string, reason: string) {
    return status({
      restaurantId,
      restaurantName,
      phoneNumber: '+0000000000',
      provisioningStatus: 'LINE_PENDING',
      lineStatus: { state: 'pending', reason },
    });
  }

  it('affiche « Ligne en attente » et le sous-libellé exact de chaque raison', async () => {
    serve([
      pending('a', 'Chez Émile', 'POOL_EMPTY'),
      pending('b', 'Chez Léa', 'LINE_NOT_READY'),
      pending('c', 'Chez Nino', 'LINE_CHECK_UNAVAILABLE'),
      status({ restaurantId: 'd', restaurantName: 'Chez Paul', hasAssignedPhone: true }),
    ]);
    render(<AdminProvisioningPage />);

    const emile = await screen.findByRole('button', { name: /Chez Émile/ });
    expect(emile).toHaveTextContent('Ligne en attente');
    expect(emile).toHaveTextContent('Aucun numéro libre');

    const lea = screen.getByRole('button', { name: /Chez Léa/ });
    expect(lea).toHaveTextContent('Ligne en attente');
    expect(lea).toHaveTextContent('Numéro à vérifier dans Telnyx');

    const nino = screen.getByRole('button', { name: /Chez Nino/ });
    expect(nino).toHaveTextContent('Ligne en attente');
    expect(nino).toHaveTextContent(
      'Vérification Telnyx indisponible, nouvelle tentative automatique',
    );

    // Un restaurant déjà servi par un numéro ne porte jamais le libellé d’attente.
    expect(screen.getByRole('button', { name: /Chez Paul/ })).not.toHaveTextContent(
      'Ligne en attente',
    );
    // Le libellé générique ne masque plus l’attente de ligne.
    expect(emile).not.toHaveTextContent('En cours');
  });

  it('aucun texte ne promet un numéro ni un délai', async () => {
    serve([pending('a', 'Chez Émile', 'POOL_EMPTY')]);
    render(<AdminProvisioningPage />);

    await screen.findByRole('button', { name: /Chez Émile/ });
    const page = document.body.textContent ?? '';
    expect(page).not.toMatch(/bientôt|prochainement|sous \d+ (heure|jour)|dans \d+ (heure|jour)/i);
  });
});
