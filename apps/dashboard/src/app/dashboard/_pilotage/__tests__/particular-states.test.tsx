import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-error';
import DashboardPage from '../../page';
import {
  OWNER_ENTITLEMENTS,
  buildPilotageScenarios,
  type PilotageRouteError,
  type PilotageScenarioFixture,
} from '../__fixtures__/scenarios';
import { campaignSuggestion, makeDecisionSummary } from './decision-fixtures';

const scenarios = buildPilotageScenarios();

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  orgId: 'org_test',
  role: null as string | null,
  capabilities: null as Record<string, boolean> | null,
}));

vi.mock('@/lib/api', () => ({ useApi: () => mocks }));
vi.mock('@/lib/use-capabilities', () => ({ useCapabilities: () => mocks.capabilities }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: mocks.role ? { role: mocks.role } : null }),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type MatchedRoute = {
  key: string;
  payload: unknown;
  error?: PilotageRouteError;
};

function matchRoute(scenario: PilotageScenarioFixture, url: string): MatchedRoute {
  const candidates = [url];
  if (url.startsWith('decisions?category=ACTION_REQUIRED')) {
    candidates.push('decisions?category=ACTION_REQUIRED&limit=10');
  }
  if (url.startsWith('decisions?category=SUGGESTION')) {
    candidates.push('decisions?category=SUGGESTION&limit=3');
  }
  if (url.startsWith('dashboard/stats?')) candidates.push('dashboard/stats?period=7d');
  if (url.startsWith('dashboard/analytics?')) candidates.push('dashboard/analytics?period=7d');
  for (const key of candidates) {
    if (key in scenario.routes) {
      return { key, payload: scenario.routes[key], error: scenario.errors?.[key] };
    }
  }
  throw new Error(`Requête inattendue : ${url}`);
}

function installScenario(scenario: PilotageScenarioFixture) {
  mocks.role = scenario.role ?? null;
  mocks.capabilities = { ...OWNER_ENTITLEMENTS.capabilities };
  mocks.get.mockImplementation(async (url: string) => {
    const match = matchRoute(scenario, url);
    if (match.error) {
      const body = match.error.body;
      const code =
        typeof body.error === 'string'
          ? body.error
          : typeof body.code === 'string'
            ? body.code
            : null;
      const message = typeof body.message === 'string' ? body.message : 'Erreur';
      throw new ApiError(message, match.error.status, code);
    }
    return match.payload;
  });
}

async function renderScenario(
  id: string,
  override?: PilotageScenarioFixture,
  options: { forbiddenContext?: boolean } = {},
) {
  installScenario(override ?? scenarios[id]);
  const utils = render(<DashboardPage />);
  await waitFor(() => {
    const region = screen.queryByRole('region', { name: 'Mon restaurant aujourd’hui' });
    expect(region).not.toBeNull();
    if (options.forbiddenContext) {
      expect(region).toHaveTextContent('réservé aux responsables de l’établissement');
    } else {
      expect(region?.querySelector('[data-day-banner]')).not.toBeNull();
    }
  });
  const day = screen.getByRole('region', { name: 'Mon restaurant aujourd’hui' });
  return { ...utils, day };
}

function withSummary(id: string, summary: unknown): PilotageScenarioFixture {
  const base = scenarios[id];
  return {
    ...base,
    routes: { ...base.routes, 'decisions/summary': summary },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.post.mockResolvedValue(undefined);
  mocks.patch.mockResolvedValue(undefined);
  mocks.del.mockResolvedValue(undefined);
});

describe('Pilotage — les 7 contextes de référence', () => {
  it.each([
    [
      'avant-dejeuner',
      'prepare',
      'before_opening',
      'Avant l’ouverture',
      '13',
      'couverts réservés aujourd’hui',
    ],
    [
      'avant-diner',
      'anticipate',
      'between_services',
      'Entre deux services',
      '14',
      'couverts réservés pour le service de 19 h – 23 h',
    ],
    [
      'pendant-diner',
      'accompany',
      'in_service',
      'Service en cours',
      '14',
      'couverts encore attendus',
    ],
    [
      'brasserie-continue',
      'accompany',
      'in_service',
      'Service en cours',
      '6',
      'couverts encore attendus',
    ],
    [
      'apres-minuit',
      'accompany',
      'in_service',
      'Service en cours',
      '4',
      'couverts encore attendus',
    ],
    ['restaurant-ferme', 'understand', 'closed', 'Fermé aujourd’hui', null, 'Fermé aujourd’hui'],
    [
      'sans-horaires-fiables',
      'understand',
      'hours_unknown',
      'Horaires indisponibles',
      null,
      'Horaires indisponibles',
    ],
  ] as const)(
    '%s : %s / %s, contenu adapté, structure stable',
    async (id, posture, state, stateLabel, value, label) => {
      const { day } = await renderScenario(id);
      expect(day).toHaveAttribute('data-posture', posture);
      expect(day).toHaveAttribute('data-day-state', state);
      const banner = day.querySelector('[data-day-banner]');
      expect(banner).not.toBeNull();
      if (value === null) {
        // Le titre du chiffre porte déjà l'état (« Fermé aujourd'hui », « Horaires indisponibles ») :
        // le bandeau journalier ne le répète pas.
        expect(banner?.textContent).not.toContain(stateLabel);
      } else {
        expect(banner?.textContent).toContain(stateLabel);
      }
      expect(day.textContent).toContain(label);
      if (value) {
        expect(day.querySelector('.text-4xl')?.textContent).toBe(value);
      }
      // Structure visuelle stable : mêmes repères, mêmes quatre dimensions.
      expect(screen.getByRole('heading', { level: 1, name: 'Pilotage' })).toBeInTheDocument();
      expect(await screen.findByRole('region', { name: 'Avec Suppernote' })).toBeInTheDocument();
      expect(
        await screen.findByRole('region', { name: 'La santé de mon restaurant' }),
      ).toBeInTheDocument();
      // Aucun sélecteur de date/heure de démonstration dans le DOM de production.
      expect(
        document.querySelectorAll(
          'input[type="time"], input[type="date"], input[type="datetime-local"]',
        ),
      ).toHaveLength(0);
      cleanup();
    },
  );

  it('déjeuner en cours : posture Accompagner, service de midi en cours et dîner à venir', async () => {
    const { day } = await renderScenario('pendant-dejeuner');
    expect(day).toHaveAttribute('data-posture', 'accompany');
    expect(day).toHaveAttribute('data-day-state', 'in_service');
    const banner = day.querySelector('[data-day-banner]');
    expect(banner?.textContent).toContain('Service en cours');
    expect(day.textContent).toContain('couverts encore attendus');
    expect(day.querySelector('.text-4xl')?.textContent).toBe('14');
    // Les deux services réels de la journée sont proposés dans la synthèse (déjeuner puis dîner).
    expect(day.textContent).toContain('12 h – 14 h 30');
    expect(day.textContent).toContain('19 h – 23 h');
    cleanup();
  });

  it('après minuit : le bandeau situe le service du jour d’exploitation', async () => {
    const { day } = await renderScenario('apres-minuit');
    expect(day.textContent).toContain('Service du vendredi 18 décembre (après minuit).');
    expect(day.textContent).toContain('Prochaine arrivée à 0 h 45 · 2 couverts.');
  });
});

describe('Pilotage — états particuliers', () => {
  it('restaurant nouvellement créé : aucun faux chiffre, aucune carte félicitations, actions utiles', async () => {
    const { day } = await renderScenario('nouveau-restaurant');
    expect(day.textContent).toContain('Horaires indisponibles');
    const hoursLink = within(day).getByRole('link', { name: 'Renseigner les horaires' });
    expect(hoursLink).toHaveAttribute('href', '/dashboard/settings#settings-hours');
    expect(within(day).queryByText(/0 couvert/)).not.toBeInTheDocument();
    const activity = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('Aucun appel reçu depuis minuit.'));
    expect(activity).toHaveTextContent('Aucune activité enregistrée.');
    expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('aucune réservation : zéro factuel et formulation calme', async () => {
    const { day } = await renderScenario('aucune-reservation');
    expect(within(day).getByText('couvert réservé aujourd’hui')).toBeInTheDocument();
    expect(day.querySelector('.text-4xl')?.textContent).toBe('0');
    expect(within(day).getByText('Aucune arrivée prévue aujourd’hui.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('aucune activité : activité et santé vides factuelles', async () => {
    await renderScenario('aucune-activite');
    const activity = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('Aucun appel reçu depuis minuit.'));
    expect(activity).toHaveTextContent('Aucune activité enregistrée.');
    const health = screen.getByRole('region', { name: 'La santé de mon restaurant' });
    await waitFor(() => expect(health).toHaveTextContent('Réservations prises'));
    expect(health.textContent).toContain('0');
  });

  it('aucune décision : la zone attention est entièrement absente', async () => {
    await renderScenario('aucune-decision');
    const activity = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('7 appels reçus depuis minuit'));
    expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument();
  });

  it('une seule réservation : singulier exact et observation unique', async () => {
    const { day } = await renderScenario('une-seule-reservation');
    expect(within(day).getByText('couvert réservé aujourd’hui')).toBeInTheDocument();
    expect(day.querySelector('.text-4xl')?.textContent).toBe('1');
    expect(within(day).getByText('Première arrivée à 19 h · 1 couvert.')).toBeInTheDocument();
    expect(within(day).queryByText(/Pic prévu/)).not.toBeInTheDocument();
  });

  it('journée complète : bilan réel, prochain service demain et demandes restantes', async () => {
    const { day } = await renderScenario('journee-complete');
    expect(day.querySelector('.text-4xl')?.textContent).toBe('105');
    expect(within(day).getByText('couverts réservés aujourd’hui')).toBeInTheDocument();
    expect(
      within(day).getByText('Service de 18 h 15 – 22 h 45 terminé : 47 couverts réservés.'),
    ).toBeInTheDocument();
    expect(within(day).getByText('Prochain service demain : 11 h 45 – 14 h.')).toBeInTheDocument();
    expect(
      within(day).getByText('Demandes restantes : 4 couverts en attente de votre réponse.'),
    ).toBeInTheDocument();
  });

  it('journée exceptionnellement chargée : agrégation lisible et chiffre exact', async () => {
    const { day } = await renderScenario('tres-charge');
    expect(day.querySelector('.text-4xl')?.textContent).toBe('126');
    expect(within(day).getByText('couverts encore attendus')).toBeInTheDocument();
    expect(within(day).getByRole('button', { name: /19 h 30 · 48 couverts/ })).toBeInTheDocument();
    expect(within(day).getByRole('button', { name: /Service 12 h – 14 h 30/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('restaurant fermé / prochain service demain : état explicite', async () => {
    const { day } = await renderScenario('restaurant-ferme');
    expect(day.textContent).toContain('Fermé aujourd’hui');
    expect(within(day).getByText('Prochaine ouverture : demain à 12 h.')).toBeInTheDocument();
    expect(within(day).queryByRole('heading', { name: 'Services' })).not.toBeInTheDocument();
  });

  it('service continu : un seul service 8 h – 0 h, sans postulat midi/soir', async () => {
    const { day } = await renderScenario('brasserie-continue');
    expect(within(day).getByRole('button', { name: 'Détail du service' })).toBeInTheDocument();
    expect(within(day).queryByText(/Déjeuner|Dîner/)).not.toBeInTheDocument();
  });

  it('sans horaires fiables / horaires partiels : signaux et actions', async () => {
    const first = await renderScenario('sans-horaires-fiables');
    expect(first.day.textContent).toContain('Horaires indisponibles');
    expect(
      within(first.day).getByText(
        'Horaires d’ouverture non configurés : les services ne peuvent pas être déterminés.',
      ),
    ).toBeInTheDocument();
    expect(
      within(first.day).getByText(
        '6 couverts réservés hors des horaires inconnus (2 réservations).',
      ),
    ).toBeInTheDocument();
    cleanup();
    const second = await renderScenario('horaires-partiels');
    expect(within(second.day).getByRole('link', { name: 'Vérifier les horaires' })).toHaveAttribute(
      'href',
      '/dashboard/settings#settings-hours',
    );
    expect(
      within(second.day).getByText('Une partie des horaires d’ouverture n’a pas pu être lue.'),
    ).toBeInTheDocument();
  });

  it('demande en attente de validation humaine', async () => {
    const { day } = await renderScenario('demande-validation-humaine');
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    // Lue une seule fois sur la frise, pas répétée en commentaire.
    expect(within(day).getByRole('button', { name: /^Examiner la demande/ })).toBeInTheDocument();
    expect(within(day).queryByText(/couverts en attente de votre réponse/)).toBeNull();
    expect(
      screen.getByText(
        'Validation manuelle demandée à la création ; la réservation est toujours en attente.',
      ),
    ).toBeInTheDocument();
  });

  it('demande en attente d’empreinte : observation et détail service, aucune décision prématurée', async () => {
    const { day } = await renderScenario('demande-empreinte');
    expect(
      within(day).getByText('8 couverts en attente d’empreinte bancaire.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Ce qui mérite mon attention')).not.toBeInTheDocument();
    fireEvent.click(within(day).getByRole('button', { name: /Service 18 h 15 – 22 h 15/ }));
    expect(within(day).getByText('Empreinte bancaire')).toBeInTheDocument();
    expect(within(day).getByText('8 couverts en attente')).toBeInTheDocument();
  });

  it('empreinte validée : décision lisible avec « Voir l’impact »', async () => {
    await renderScenario('empreinte-validee');
    expect(await screen.findByText('Demande pour 8 personnes à 20 h')).toBeInTheDocument();
    expect(
      screen.getByText('Empreinte enregistrée, validation humaine attendue.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Voir l’impact/ })).toBeInTheDocument();
  });

  it('empreinte expirée ou échouée : faits dans la journée et le détail du service', async () => {
    const { day } = await renderScenario('empreinte-expiree-echouee');
    expect(
      within(day).getByText('Empreinte bancaire expirée pour 2 couverts · échouée pour 1 couvert.'),
    ).toBeInTheDocument();
    fireEvent.click(within(day).getByRole('button', { name: /Service 18 h 15 – 22 h 45/ }));
    expect(within(day).getByText('Empreinte expirée')).toBeInTheDocument();
    expect(within(day).getByText('Empreinte échouée')).toBeInTheDocument();
  });

  it('erreur de chargement des décisions : erreur explicite + Réessayer, jamais un faux vide', async () => {
    await renderScenario('erreur-decisions');
    expect(await screen.findByText('Ce qui mérite mon attention')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de vérifier les décisions.');
    expect(screen.getByRole('button', { name: /Réessayer/ })).toBeInTheDocument();
    // Les dimensions 1, 3 et 4 restent affichées.
    expect(screen.getByText('couverts encore attendus')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Avec Suppernote' })).toBeInTheDocument();
  });

  it('indicateurs indisponibles : aucun faux zéro, santé et journée honnêtes', async () => {
    const { day } = await renderScenario('indicateurs-indisponibles');
    expect(within(day).getByText('Indicateurs indisponibles')).toBeInTheDocument();
    expect(within(day).queryByText(/^0$/)).not.toBeInTheDocument();
    expect(within(day).getAllByText('—').length).toBeGreaterThan(0);
    const health = await screen.findByRole('region', { name: 'La santé de mon restaurant' });
    await waitFor(() =>
      expect(health).toHaveTextContent('Indicateurs indisponibles pour le moment'),
    );
    expect(health).not.toHaveTextContent('Réservations prises');
  });

  it('données partielles : avertissements visibles, service en cours intact', async () => {
    const { day } = await renderScenario('donnees-partielles');
    expect(
      within(day).getByText(
        'Les conditions de confirmation n’ont pas pu être lues pour certaines demandes.',
      ),
    ).toBeInTheDocument();
    expect(
      within(day).getByText(
        'Indicateurs partiels : certains services n’ont pas fourni leurs couverts.',
      ),
    ).toBeInTheDocument();
    expect(day.querySelector('.text-4xl')?.textContent).toBe('14');
  });

  it('rôle STAFF : aucune action, aucun appel décisions, aucun faux vide', async () => {
    await renderScenario('staff', undefined, { forbiddenContext: true });
    expect(
      await screen.findByText(
        'Le centre de décisions est réservé aux responsables de l’établissement.',
      ),
    ).toBeInTheDocument();
    expect(mocks.get.mock.calls.some(([url]) => url === 'decisions/summary')).toBe(false);
    expect(screen.queryByRole('button', { name: /Confirmer|Voir l’impact|Marquer/ })).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Aucune intervention')).not.toBeInTheDocument();
  });

  it('rôle READ_ONLY : aucune action, lecture seule des autres zones, aucun faux vide', async () => {
    await renderScenario('read-only', undefined, { forbiddenContext: true });
    expect(
      await screen.findByText(
        'Le centre de décisions est réservé aux responsables de l’établissement.',
      ),
    ).toBeInTheDocument();
    expect(mocks.get.mock.calls.some(([url]) => url === 'decisions/summary')).toBe(false);
    expect(
      screen.getByText('Le contexte du jour est réservé aux responsables de l’établissement.'),
    ).toBeInTheDocument();
    const activity = await screen.findByRole('region', { name: 'Avec Suppernote' });
    await waitFor(() => expect(activity).toHaveTextContent('7 appels reçus depuis minuit'));
    const health = screen.getByRole('region', { name: 'La santé de mon restaurant' });
    await waitFor(() => expect(health).toHaveTextContent('Réservations prises'));
    expect(screen.queryByRole('button', { name: /Confirmer|Voir l’impact|Marquer/ })).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('fonctionnalité non incluse dans l’abonnement : FeatureLockCard calme, sans réessai', async () => {
    await renderScenario('abonnement');
    const lock = await screen.findByRole('region', { name: 'Ce qui mérite mon attention' });
    expect(lock).toHaveTextContent('Le centre de décisions n’est pas inclus dans votre formule.');
    expect(within(lock).getByRole('link', { name: 'Voir les formules' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    expect(within(lock).queryByRole('button', { name: /Réessayer/ })).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('connexion lente : squelettes stables, aucun spinner infini, puis données', async () => {
    const scenario = scenarios['avant-dejeuner'];
    installScenario(scenario);
    const pending = new Map<string, (value: unknown) => void>();
    const routes = [
      'dashboard/service-context',
      'decisions/summary',
      'dashboard/stats?period=7d',
      'dashboard/analytics?period=7d',
      'calls/performance?periode=today',
      'dashboard/recent-activity?limit=10',
    ];
    mocks.get.mockImplementation((url: string) => {
      if (!routes.includes(url)) throw new Error(`Requête inattendue : ${url}`);
      return new Promise((resolve) => pending.set(url, resolve));
    });
    const { container } = render(<DashboardPage />);
    await waitFor(() => {
      for (const url of routes) expect(pending.has(url)).toBe(true);
    });
    expect(screen.getByText('Chargement du service du jour')).toBeInTheDocument();
    expect(screen.getByText('Chargement des décisions')).toBeInTheDocument();
    expect(container.querySelector('.animate-spin')).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(container.querySelectorAll('[aria-busy="true"]').length).toBeGreaterThanOrEqual(4);

    await act(async () => {
      for (const url of routes) {
        pending.get(url)?.(matchRoute(scenario, url).payload);
      }
    });
    expect(await screen.findByText('couverts réservés aujourd’hui')).toBeInTheDocument();
    expect(document.querySelector('.text-4xl')?.textContent).toBe('13');
  });
});

describe('Pilotage — priorisation pendant le service (opportunités atténuées)', () => {
  it('une intervention obligatoire reste pleine pendant le service ; les opportunités du panneau sont atténuées', async () => {
    await renderScenario('pendant-diner');
    expect(await screen.findByText(/^Demande pour 4 personnes à/)).toBeInTheDocument();
    const article = document.querySelector('#pilotage-primary-decision-title')?.closest('article');
    expect(article).not.toHaveAttribute('data-opportunity-attenuated');

    fireEvent.click(screen.getByRole('button', { name: 'Voir l’autre intervention' }));
    const panel = await screen.findByRole('region', { name: 'Autres interventions' });
    const suggestion = await within(panel).findByText(
      'Campagne prête : Remplir le service de mardi',
    );
    expect(suggestion.closest('[data-opportunity-attenuated]')).toHaveAttribute(
      'data-opportunity-attenuated',
      'true',
    );
    const suggestionActions = within(panel).getByRole('link', { name: 'Ouvrir les campagnes' });
    expect(suggestionActions).toBeInTheDocument();
  });

  it('hors service (Préparer), une opportunité facultative n’est pas atténuée', async () => {
    const summary = makeDecisionSummary({
      actionRequiredCount: 0,
      priorities: [campaignSuggestion()],
    });
    await renderScenario('avant-dejeuner', withSummary('avant-dejeuner', summary));
    const title = await screen.findByText('Campagne prête : Soirée test');
    const article = title.closest('article');
    expect(article).not.toHaveAttribute('data-opportunity-attenuated');
  });

  it('pendant le service, une opportunité facultative affichée en principal est atténuée', async () => {
    const summary = makeDecisionSummary({
      actionRequiredCount: 0,
      priorities: [campaignSuggestion()],
    });
    await renderScenario('pendant-diner', withSummary('pendant-diner', summary));
    const title = await screen.findByText('Campagne prête : Soirée test');
    const article = title.closest('article');
    expect(article).toHaveAttribute('data-opportunity-attenuated', 'true');
  });
});

describe('Pilotage — aucun mécanisme de démonstration dans le DOM', () => {
  it('aucun sélecteur d’heure, aucune plage codée en dur, aucun libellé de fixture', async () => {
    await renderScenario('avant-dejeuner');
    await screen.findByRole('region', { name: 'La santé de mon restaurant' });
    const body = document.body.textContent ?? '';
    expect(body).not.toMatch(/\b9 h\b|12 h 45|18 h 30|23 h 15/);
    expect(body).not.toMatch(/fixture|scénario de test|mode démo/i);
    expect(
      document.querySelectorAll(
        'input[type="time"], input[type="date"], input[type="datetime-local"]',
      ),
    ).toHaveLength(0);
    expect(
      screen.queryByRole('button', { name: /heure|horloge|démonstration|scénario|fixture/i }),
    ).toBeNull();
    expect(screen.queryByLabelText(/heure de démonstration|horloge|scénario|fixture/i)).toBeNull();
    const serviceContext = mocks.get.mock.calls
      .map(([url]) => url)
      .filter((url) => url === 'dashboard/service-context');
    expect(serviceContext).toHaveLength(1);
  });
});
