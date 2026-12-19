import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, format } from 'date-fns';
import { toApiError } from '@/lib/api-error';
import ExperiencesPage from './page';

// La page charge ses données en plusieurs requêtes : sous charge (pré-push, CI), 1 s par défaut ne suffit pas.
configure({ asyncUtilTimeout: 5000 });

// Les boutons d’action (Créer une expérience, Modifier, Dupliquer, Archiver, Supprimer, Ajouter une
// date) restent désactivés pendant le chargement. `findByRole` trouve déjà le bouton désactivé et
// React ignore le clic : on attend qu’il soit actif.
async function clickWhenEnabled(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name }));
}

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => ({
    get: apiMocks.get,
    post: apiMocks.post,
    patch: apiMocks.patch,
    del: apiMocks.del,
  }),
}));

const experience = {
  id: 'experience-1',
  key: 'wine-tasting',
  name: 'Dégustation de vins',
  description: null,
  durationMinutes: 90,
  priceCents: 4500,
  currency: 'EUR',
  capacity: 12,
  status: 'ACTIVE',
  sessionCount: 1,
  reservationCount: 1,
};

const sessionStartsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const sessionEndsAt = new Date(sessionStartsAt.getTime() + 90 * 60 * 1000);
const session = {
  id: 'session-1',
  experienceId: 'experience-1',
  startsAt: sessionStartsAt.toISOString(),
  endsAt: sessionEndsAt.toISOString(),
  capacityOverride: null,
  status: 'OPEN',
  experience: {
    key: 'wine-tasting',
    name: 'Dégustation de vins',
    priceCents: 4500,
    currency: 'EUR',
    capacity: 12,
  },
  reservationCount: 1,
};

const reservation = {
  id: 'experience-reservation-1',
  experienceId: 'experience-1',
  sessionId: 'session-1',
  quantity: 2,
  unitPriceCents: 4500,
  totalPriceCents: 9000,
  currency: 'EUR',
  status: 'CONFIRMED',
  experience: {
    key: 'wine-tasting',
    name: 'Dégustation de vins',
    priceCents: 4500,
    currency: 'EUR',
  },
  session: { startsAt: session.startsAt, endsAt: session.endsAt },
  customerName: 'Alice Martin',
  phoneLast4: '1234',
  cancelledAt: null,
};

describe('ExperiencesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/dashboard/experiences');
    apiMocks.del.mockResolvedValue({});
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('experiences?')) return Promise.resolve({ data: [experience] });
      if (path.startsWith('experience-reservations'))
        return Promise.resolve({ data: [reservation] });
      return Promise.resolve({ data: [session] });
    });
    apiMocks.post.mockImplementation((path: string) => {
      if (path === 'experiences')
        return Promise.resolve({
          data: { ...experience, id: 'new-experience', name: 'Atelier vins', status: 'DRAFT' },
        });
      if (path.includes('/sessions') && path.endsWith('/reservations')) {
        return Promise.resolve({ data: { ...reservation, replayed: false } });
      }
      if (path.includes('/cancel'))
        return Promise.resolve({ data: { ...reservation, status: 'CANCELLED' } });
      return Promise.resolve({ data: session });
    });
    apiMocks.patch.mockResolvedValue({ data: { ...experience, status: 'DRAFT' } });
  });

  it('charge le catalogue, les sessions et les réservations', async () => {
    render(<ExperiencesPage />);

    expect(
      await screen.findByRole('heading', { name: 'Expériences à réserver' }),
    ).toBeInTheDocument();
    expect((await screen.findAllByText('Dégustation de vins')).length).toBeGreaterThan(0);
    expect(await screen.findByText(/Alice Martin/)).toBeInTheDocument();
    expect(screen.getByText('Prochaines dates')).toBeInTheDocument();
    expect(screen.getByText('Réservations confirmées')).toBeInTheDocument();
  });

  it('charge chaque donnée une seule fois à l’ouverture', async () => {
    render(<ExperiencesPage />);
    await screen.findByRole('heading', { name: 'Expériences à réserver' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Modifier' })).toBeEnabled());
    // Laisse passer un éventuel second chargement lancé après le premier rendu.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(apiMocks.get.mock.calls.map(([path]) => path).sort()).toEqual([
      'experience-reservations?experienceId=experience-1&limit=100',
      'experiences/experience-1/sessions?status=OPEN&limit=100',
      'experiences/payment-readiness',
      'experiences?limit=100',
    ]);
  });

  it('charge les dates de l’expérience choisie quand on change de sélection', async () => {
    const cocktails = {
      ...experience,
      id: 'experience-2',
      key: 'cocktail-class',
      name: 'Atelier cocktails',
      status: 'DRAFT',
      sessionCount: 0,
      reservationCount: 0,
    };
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('experiences?'))
        return Promise.resolve({ data: [experience, cocktails] });
      if (path.startsWith('experience-reservations'))
        return Promise.resolve({ data: [reservation] });
      if (path.startsWith('experiences/experience-2/sessions'))
        return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [session] });
    });
    render(<ExperiencesPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Modifier' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /Atelier cocktails/ }));

    await waitFor(() =>
      expect(apiMocks.get).toHaveBeenCalledWith(
        'experiences/experience-2/sessions?status=OPEN&limit=100',
      ),
    );
    expect(screen.getByRole('button', { name: /Atelier cocktails/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('sélectionne et charge les dates de l’expérience qu’on vient de créer', async () => {
    const created = { ...experience, id: 'new-experience', name: 'Atelier vins', status: 'DRAFT' };
    let createdOnServer = false;
    apiMocks.post.mockImplementation(async (path: string) => {
      if (path === 'experiences') {
        createdOnServer = true;
        return { data: created };
      }
      return { data: session };
    });
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('experiences?'))
        return Promise.resolve({ data: createdOnServer ? [experience, created] : [experience] });
      if (path.startsWith('experience-reservations'))
        return Promise.resolve({ data: [reservation] });
      if (path.startsWith('experiences/new-experience/sessions'))
        return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [session] });
    });
    render(<ExperiencesPage />);
    await clickWhenEnabled('Créer une expérience');
    fireEvent.change(await screen.findByLabelText('Nom'), { target: { value: 'Atelier vins' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer l’expérience' }));

    await waitFor(() =>
      expect(apiMocks.get).toHaveBeenCalledWith(
        'experiences/new-experience/sessions?status=OPEN&limit=100',
      ),
    );
    expect(screen.getByRole('button', { name: /Atelier vins/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('recharge la liste après la suppression de l’expérience sélectionnée', async () => {
    let deleted = false;
    const draft = { ...experience, status: 'DRAFT', reservationCount: 0 };
    apiMocks.del.mockImplementation(async () => {
      deleted = true;
      return {};
    });
    apiMocks.get.mockImplementation((path: string) => {
      if (path.startsWith('experiences?')) return Promise.resolve({ data: deleted ? [] : [draft] });
      return Promise.resolve({
        data: path.includes('/sessions?') && !deleted ? [session] : [],
      });
    });
    render(<ExperiencesPage />);
    fireEvent.click(await screen.findByLabelText('Autres actions'));
    await clickWhenEnabled('Supprimer l’expérience');
    fireEvent.click(screen.getByRole('button', { name: /^Supprimer$/ }));

    await waitFor(() => expect(apiMocks.del).toHaveBeenCalledWith('experiences/experience-1'));
    expect(await screen.findByText('Créez votre première expérience')).toBeInTheDocument();
    const listLoads = apiMocks.get.mock.calls.filter(([path]) => path.startsWith('experiences?'));
    expect(listLoads).toHaveLength(2);
  });

  it('convertit le prix saisi en euros en centimes pour l’API', async () => {
    render(<ExperiencesPage />);
    await screen.findByRole('heading', { name: 'Expériences à réserver' });

    await clickWhenEnabled('Créer une expérience');
    expect(screen.queryByLabelText('Clé')).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Nom'), { target: { value: 'Atelier vins' } });
    fireEvent.change(screen.getByLabelText('Prix par personne (€)'), {
      target: { value: '45.50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Créer l’expérience' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith('experiences', {
        key: expect.stringMatching(/^atelier-vins-[a-f0-9]{8}$/),
        name: 'Atelier vins',
        durationMinutes: 90,
        priceCents: 4550,
        capacity: 12,
      }),
    );
    expect(await screen.findByText(/Expérience créée. Ajoutez maintenant/)).toBeInTheDocument();
  });

  it('ouvre directement le formulaire quand le choix global demande une expérience', async () => {
    window.history.replaceState({}, '', '/dashboard/experiences?create=1');
    render(<ExperiencesPage />);
    expect(await screen.findByRole('heading', { name: 'Nouvelle expérience' })).toBeInTheDocument();
    expect(window.location.search).toBe('');
  });

  it('ouvre une session avec les dates converties en ISO', async () => {
    render(<ExperiencesPage />);
    await clickWhenEnabled('Planifier une date');
    await screen.findByRole('heading', { name: 'Expériences à réserver' });
    await clickWhenEnabled('Ajouter une date');
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter la date' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'experiences/experience-1/sessions',
        expect.objectContaining({
          startsAt: expect.stringMatching(/T/),
          endsAt: expect.stringMatching(/T/),
        }),
      ),
    );
  });

  it('annule une réservation et garde le message de capacité libérée', async () => {
    render(<ExperiencesPage />);
    await screen.findByRole('heading', { name: 'Expériences à réserver' });
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la réservation' }));

    // Annuler rembourse le client : une confirmation est demandée avant tout appel.
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Annuler cette réservation ?');
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler la réservation' }));

    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'experience-reservations/experience-reservation-1/cancel',
      ),
    );
    expect(await screen.findByText('Réservation d’expérience annulée.')).toBeInTheDocument();
  });

  it('affiche un remboursement échoué à côté des réservations, pas comme un échec de chargement', async () => {
    apiMocks.post.mockRejectedValueOnce(toApiError(409, { error: 'EXPERIENCE_REFUND_FAILED' }));
    render(<ExperiencesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la réservation' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Annuler la réservation',
      }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Le remboursement a échoué');
    expect(screen.queryByText('Impossible de charger les expériences')).toBeNull();
    expect(screen.queryByRole('button', { name: /réessayer/i })).toBeNull();
  });

  it('reconnaît un module hors formule à la nature de l’erreur, pas à son texte', async () => {
    apiMocks.get.mockRejectedValue(toApiError(403, { error: 'CAPABILITY_NOT_INCLUDED' }));
    render(<ExperiencesPage />);

    expect(
      await screen.findByText('Accès réservé aux formules Pro et Multi-restaurant'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /réessayer/i })).toBeNull();
  });

  it('modifie une offre sans changer sa clé ni son statut', async () => {
    render(<ExperiencesPage />);
    await clickWhenEnabled('Modifier');
    await waitFor(() => expect(screen.getByLabelText('Nom')).toHaveValue('Dégustation de vins'));
    expect(screen.getByLabelText('Prix par personne (€)')).toHaveValue('45,00');
    fireEvent.change(screen.getByLabelText('Prix par personne (€)'), {
      target: { value: '49,50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith('experiences/experience-1', {
        name: 'Dégustation de vins',
        durationMinutes: 90,
        priceCents: 4950,
        capacity: 12,
      }),
    );
    expect(await screen.findByText('Expérience mise à jour.')).toBeInTheDocument();
  });

  it('permet d’activer un brouillon depuis l’en-tête de sa fiche', async () => {
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data: path.startsWith('experiences?')
          ? [{ ...experience, status: 'DRAFT' }]
          : path.includes('/sessions?')
            ? [session]
            : [],
      }),
    );
    render(<ExperiencesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Activer l’expérience' }));
    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith('experiences/experience-1', { status: 'ACTIVE' }),
    );
  });

  it('demande une date avant de proposer l’activation', async () => {
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data: path.startsWith('experiences?') ? [{ ...experience, status: 'DRAFT' }] : [],
      }),
    );
    render(<ExperiencesPage />);
    const plan = await screen.findByRole('link', { name: 'Planifier la première date' });
    expect(plan.closest('li')).toHaveAttribute('aria-current', 'step');
    expect(screen.queryByRole('button', { name: 'Activer l’expérience' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Midi' })).toHaveTextContent('12:30');
    expect(screen.getByRole('group', { name: 'Soir' })).toHaveTextContent('19:30');
    expect(plan).toHaveAttribute('href', '#planifier');
    expect(screen.getByRole('grid').closest('#planifier')).not.toBeNull();
    const addSessionButton = await screen.findByRole('button', { name: 'Ajouter une date' });
    await waitFor(() => expect(addSessionButton).toBeEnabled());
    fireEvent.click(addSessionButton);
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter la date' }));
    expect(await screen.findByText('Prête à être activée')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Activer l’expérience' })).toBeEnabled();
  });

  it('confirme une suppression de brouillon avant d’appeler l’API', async () => {
    apiMocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        data: path.startsWith('experiences?')
          ? [{ ...experience, status: 'DRAFT', reservationCount: 0 }]
          : path.includes('/sessions?')
            ? [session]
            : [],
      }),
    );
    render(<ExperiencesPage />);
    fireEvent.click(await screen.findByLabelText('Autres actions'));
    await clickWhenEnabled('Supprimer l’expérience');
    expect(apiMocks.del).not.toHaveBeenCalled();
    expect(await screen.findByRole('dialog')).toHaveTextContent('Cette action est définitive');
    fireEvent.click(screen.getByRole('button', { name: /^Supprimer$/ }));
    await waitFor(() => expect(apiMocks.del).toHaveBeenCalledWith('experiences/experience-1'));
  });

  it('conserve uniquement l’archivage pour une expérience utilisée', async () => {
    render(<ExperiencesPage />);
    const menu = await screen.findByLabelText('Autres actions');
    fireEvent.click(menu);
    expect(
      screen.queryByRole('button', { name: 'Supprimer l’expérience' }),
    ).not.toBeInTheDocument();
    await clickWhenEnabled('Archiver');
    fireEvent.click(await screen.findByRole('button', { name: /^Archiver$/ }));
    await waitFor(() =>
      expect(apiMocks.patch).toHaveBeenCalledWith('experiences/experience-1', {
        status: 'ARCHIVED',
      }),
    );
  });

  it('prépare une copie sans dates et sans créer de données avant validation', async () => {
    render(<ExperiencesPage />);
    fireEvent.click(await screen.findByLabelText('Autres actions'));
    await clickWhenEnabled('Dupliquer');
    await waitFor(() =>
      expect(screen.getByLabelText('Nom')).toHaveValue('Dégustation de vins (copie)'),
    );
    expect(screen.getByLabelText('Prix par personne (€)')).toHaveValue('45,00');
    expect(apiMocks.post).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Créer l’expérience' })).toBeEnabled();
  });

  it('présente un accueil vide sans formulaire ni compteurs', async () => {
    apiMocks.get.mockResolvedValue({ data: [] });
    render(<ExperiencesPage />);
    expect(await screen.findByText('Créez votre première expérience')).toBeInTheDocument();
    expect(screen.queryByLabelText('Nom')).not.toBeInTheDocument();
    expect(screen.queryByText('Expériences actives')).not.toBeInTheDocument();
    expect(screen.queryByText('Prochaines dates')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Créer une expérience' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('explique le verrouillage quand la fondation est désactivée', async () => {
    apiMocks.get.mockRejectedValue(toApiError(503, { error: 'EXPERIENCES_DISABLED' }));
    render(<ExperiencesPage />);
    expect(await screen.findByText('Expériences bientôt disponibles')).toBeInTheDocument();
    expect(screen.getByText(/Vos données ne sont pas modifiées/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Clé')).not.toBeInTheDocument();
    expect(screen.queryByText('Expériences actives')).not.toBeInTheDocument();
  });

  it('prépare le jour et l’heure choisis sans enregistrer et calcule une fin le lendemain', async () => {
    render(<ExperiencesPage />);
    await clickWhenEnabled('Planifier une date');
    const grid = await screen.findByRole('grid');
    fireEvent.click(screen.getByRole('button', { name: 'Mois suivant' }));
    const first = addDays(new Date(), 1);
    first.setDate(1);
    first.setMonth(first.getMonth() + 1);
    const label = first.toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const day = within(grid).getByRole('button', { name: new RegExp(label) });
    expect(day).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Début'), { target: { value: '23:30' } });
    expect(screen.getByText('Fin à 01:00 (+1 j)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une date' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Début')).toHaveValue(format(first, "yyyy-MM-dd'T'23:30"));
    expect(dialog.getByLabelText('Fin')).toHaveValue(
      format(addDays(first, 1), "yyyy-MM-dd'T'01:00"),
    );
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Fin'), {
      target: { value: format(first, "yyyy-MM-dd'T'22:30") },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Ajouter la date' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('La fin doit être postérieure au début.');
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it('actualise le billet et transmet le nombre de places uniquement à la séance choisie', async () => {
    render(<ExperiencesPage />);
    await clickWhenEnabled('Planifier une date');
    const preview = await screen.findByRole('complementary', { name: 'Aperçu du créneau' });
    expect(preview).toHaveTextContent('540,00 €');
    fireEvent.click(screen.getByRole('button', { name: '12:30' }));
    expect(preview).toHaveTextContent('12:30');
    expect(preview).toHaveTextContent('14:00');
    fireEvent.click(screen.getByRole('button', { name: 'Retirer une place' }));
    expect(preview).toHaveTextContent('11 places × 45,00 €');
    expect(preview).toHaveTextContent('495,00 €');
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une date' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('Places disponibles')).toHaveValue(11);
    expect(apiMocks.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Ajouter la date' }));
    await waitFor(() =>
      expect(apiMocks.post).toHaveBeenCalledWith(
        'experiences/experience-1/sessions',
        expect.objectContaining({ capacityOverride: 11 }),
      ),
    );
    expect(apiMocks.patch).not.toHaveBeenCalled();
  });

  it('empêche une capacité invalide et propose de reprendre celle de l’offre', async () => {
    render(<ExperiencesPage />);
    await clickWhenEnabled('Planifier une date');
    const places = await screen.findByLabelText('Places disponibles');
    const add = screen.getByRole('button', { name: 'Ajouter une date' });
    fireEvent.change(places, { target: { value: '0' } });
    expect(add).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Réinitialiser' }));
    expect(places).toHaveValue(12);
    expect(add).toBeEnabled();
  });

  it('filtre les participants par date et ne compte que les places confirmées', async () => {
    const second = {
      ...session,
      id: 'second',
      startsAt: addDays(sessionStartsAt, 1).toISOString(),
      endsAt: addDays(sessionEndsAt, 1).toISOString(),
    };
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith('experiences?')) return { data: [experience] };
      if (path.includes('/sessions?'))
        return { data: [second, { ...session, reservationCount: 2, capacityOverride: 6 }] };
      if (path.startsWith('experience-reservations'))
        return {
          data: [
            reservation,
            { ...reservation, id: 'cancel', status: 'CANCELLED', customerName: 'Annulation' },
            {
              ...reservation,
              id: 'other',
              sessionId: 'second',
              customerName: 'Autre date',
              quantity: 4,
            },
          ],
        };
      return { data: { canBook: false, blocker: 'pilot_closed' } };
    });
    render(<ExperiencesPage />);
    const first = await screen.findByRole('button', { name: /2 \/ 6 places réservées/ });
    expect(screen.getByText('4 / 12 places réservées')).toBeInTheDocument();
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/Autre date/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /4 \/ 12 places réservées/ }));
    expect(screen.getByText(/Autre date/)).toBeInTheDocument();
    fireEvent.click(first);
    expect(screen.queryByText(/Autre date/)).not.toBeInTheDocument();
    expect(screen.getByText(/Alice Martin/)).toBeInTheDocument();
    expect(screen.getByText('Annulée')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Toutes les dates' }));
    expect(screen.getByText(/Autre date/)).toBeInTheDocument();
  });

  it('distingue les paiements des montants réservés et compare les taux par capacité', async () => {
    const tomorrow = addDays(new Date(), 1);
    const next = {
      ...session,
      startsAt: tomorrow.toISOString(),
      endsAt: new Date(tomorrow.getTime() + 5400000).toISOString(),
      capacityOverride: 5,
      reservationCount: 3,
    };
    const later = { ...session, id: 'later', capacityOverride: 20 };
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith('experiences?')) return { data: [experience] };
      if (path.includes('/sessions?')) return { data: [later, next] };
      if (path.startsWith('experience-reservations'))
        return {
          data: [
            { ...reservation, paymentStatus: 'PAID' },
            { ...reservation, id: 'offline', quantity: 1, totalPriceCents: 3000 },
            { ...reservation, id: 'cancel', status: 'CANCELLED', paymentStatus: 'PAID' },
            {
              ...reservation,
              id: 'later-booking',
              sessionId: 'later',
              quantity: 4,
              totalPriceCents: 18000,
            },
          ],
        };
      return { data: { canBook: true } };
    });
    render(<ExperiencesPage />);
    expect(await screen.findByRole('heading', { name: /Demain/ })).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    const metric = (name: string) => screen.getByText(name).nextElementSibling;
    expect(metric('Places restantes')).toHaveTextContent('2');
    expect(metric('Réservations confirmées')).toHaveTextContent('2');
    expect(metric('Montant réservé')).toHaveTextContent('120,00 €');
    expect(metric('Dont payé en ligne')).toHaveTextContent('90,00 €');
    const lowest = screen.getByRole('button', { name: /Taux de remplissage le plus bas/ });
    expect(lowest).toHaveTextContent('4 / 20 places réservées');
    fireEvent.click(lowest);
    expect(metric('Places restantes')).toHaveTextContent('16');
    expect(metric('Dont payé en ligne')).toHaveTextContent('0,00 €');
    fireEvent.click(screen.getByRole('button', { name: 'Toutes les dates' }));
    expect(metric('Montant réservé')).toHaveTextContent('300,00 €');
  });

  it('retrouve les dates à venir au-delà de 100 anciennes sessions et signale les listes incomplètes', async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith('experiences?')) return { data: [experience] };
      if (path.includes('&from=')) return { data: [session] };
      if (path.includes('/sessions?'))
        return { data: Array(100).fill({ ...session, startsAt: '2020-01-01T12:00:00Z' }) };
      return { data: [] };
    });
    render(<ExperiencesPage />);
    expect(await screen.findByText(/Données partielles/)).toBeInTheDocument();
    expect(screen.queryByText(/0 \/ 12 places réservées/)).not.toBeInTheDocument();
    expect(screen.queryByText('Montant réservé')).not.toBeInTheDocument();
    expect(screen.getByText(/Totaux indisponibles/)).toBeInTheDocument();
  });

  it('conserve les réservations mais retire la planification pour une expérience archivée', async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith('experiences?')) return { data: [{ ...experience, status: 'ARCHIVED' }] };
      if (path.startsWith('experience-reservations')) return { data: [reservation] };
      return { data: [] };
    });
    render(<ExperiencesPage />);
    expect(await screen.findByText(/Alice Martin/)).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter une date' })).not.toBeInTheDocument();
  });
});
