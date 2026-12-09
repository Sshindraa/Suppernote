import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api-error';
import { toNationalDisplay } from '../phone-format';
import { forwardingDiagnosticLabel, type ForwardingDiagnostic } from './ForwardingVerifyCard';
import { LineStep } from './LineStep';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  orgId: 'resto-1',
}));

vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('../onboarding-provider', () => ({
  useOnboarding: () => ({ setRestaurantDraft: vi.fn() }),
}));

/** Diagnostic tel qu’il arrive du réseau : la cause reste une chaîne, l’API peut en ajouter. */
type Diagnostic = {
  cause: string;
  message: string;
  action: string;
  managerCallSuggested: boolean;
};

type Verification = {
  attemptsUsed24h: number;
  maxAttemptsPerDay: number;
  inProgress: boolean;
  lastAttemptAt: string | null;
  diagnostic: Diagnostic | null;
  managerCall: {
    suggested: boolean;
    inProgress: boolean;
    expiresAt: string | null;
    lastRequestedAt: string | null;
  };
};

type LinePayload = {
  suppernotePhone: string | null;
  publicPhone: string | null;
  lineType: 'mobile' | 'fixe_box' | null;
  forwardingCancelCode: string;
  forwardingStatus: 'non_demande' | 'declare' | 'verifie';
  forwardingConfiguredAt: string | null;
  forwardingVerifiedAt: string | null;
  verification?: Verification;
};

function verification(overrides: Partial<Verification> = {}): Verification {
  return {
    attemptsUsed24h: 0,
    maxAttemptsPerDay: 3,
    inProgress: false,
    lastAttemptAt: null,
    diagnostic: null,
    managerCall: {
      suggested: false,
      inProgress: false,
      expiresAt: null,
      lastRequestedAt: null,
    },
    ...overrides,
  };
}

const LINE: LinePayload = {
  suppernotePhone: '+33973034388',
  publicPhone: '+33612345678',
  lineType: 'mobile',
  forwardingCancelCode: '##21#',
  forwardingStatus: 'non_demande',
  forwardingConfiguredAt: null,
  forwardingVerifiedAt: null,
  verification: verification(),
};

const writeText = vi.fn().mockResolvedValue(undefined);

function serve(overrides: Partial<LinePayload> = {}) {
  api.get.mockResolvedValue({ ...LINE, ...overrides });
}

const renderStep = (onContinue = vi.fn()) => {
  render(<LineStep onContinue={onContinue} />);
  return onContinue;
};

beforeEach(() => {
  vi.clearAllMocks();
  api.patch.mockResolvedValue({});
  api.post.mockResolvedValue({ ...LINE, forwardingStatus: 'declare' });
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
});

describe('LineStep', () => {
  it('affiche les quatre opérateurs avec le même code GSM et les deux avertissements', async () => {
    serve();
    renderStep();

    for (const operator of ['Orange', 'SFR', 'Bouygues', 'Free']) {
      const block = await screen.findByLabelText(`Instructions ${operator}`);
      expect(block).toHaveTextContent('**21*+33973034388#');
      expect(block).toHaveTextContent(`espace client ${operator}`);
    }
    expect(
      screen.getByText(/Un renvoi conditionnel \(occupé ou sans réponse\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Une déclaration n’est pas une preuve/)).toBeInTheDocument();
  });

  it('copie le code exact dans le presse-papiers', async () => {
    serve();
    renderStep();

    fireEvent.click(await screen.findByRole('button', { name: 'Copier le code' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('**21*+33973034388#'));
  });

  it('« Plus tard » ne poste rien et continue vers les canaux', async () => {
    serve();
    const onContinue = renderStep();

    fireEvent.click(await screen.findByRole('button', { name: 'Plus tard' }));

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('une déclaration passe à « En attente de vérification », jamais à « vérifiée »', async () => {
    serve();
    renderStep();

    fireEvent.click(await screen.findByRole('button', { name: /J’ai activé le renvoi/ }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('restaurant/line/forwarding'));
    expect(
      await screen.findByText('En attente de vérification — nous devons constater un appel'),
    ).toBeVisible();
    expect(screen.queryByText(/Votre ligne est vérifiée/)).not.toBeInTheDocument();
  });

  it('affiche « vérifiée par un appel » quand l’API a constaté l’appel', async () => {
    serve({
      forwardingStatus: 'verifie',
      forwardingVerifiedAt: '2026-12-01T10:00:00.000Z',
    });
    renderStep();

    expect(await screen.findByText('Votre ligne est vérifiée par un appel')).toBeVisible();
  });

  it('affiche l’écran « en préparation » sans numéro Suppernote attribué', async () => {
    // Une inscription LINE_PENDING : l’API ne renvoie aucun suppernotePhone.
    serve({ suppernotePhone: null });
    renderStep();

    expect(await screen.findByText('Votre numéro Suppernote est en préparation')).toBeVisible();
    expect(screen.queryByLabelText('Instructions Orange')).not.toBeInTheDocument();
    // Aucun numéro promis, aucun placeholder, aucun délai annoncé.
    expect(document.body.textContent).not.toMatch(/\+000/);
    expect(document.body.textContent).not.toMatch(/bientôt|prochainement|dans \d+ (heure|jour)/i);
  });

  it('affiche l’erreur API avec un bouton pour réessayer', async () => {
    api.get.mockRejectedValueOnce(new Error('Réseau indisponible'));
    renderStep();

    expect(await screen.findByText('Réseau indisponible')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });
});

/**
 * Les quatre diagnostics de l’API renvoi, avec son texte exact : le dashboard ne réécrit rien.
 * `cause` est vérifié à la compilation contre la liste fermée du composant.
 */
const DIAGNOSTICS = [
  {
    cause: 'call_not_forwarded',
    label: 'Renvoi non actif',
    message:
      "L'appel est parti mais n'est jamais revenu sur votre ligne Suppernote : le renvoi n'est pas actif, ou il est conditionnel (seulement si occupé ou sans réponse).",
    action:
      'Activez le renvoi inconditionnel vers votre numéro Suppernote, puis relancez la vérification.',
  },
  {
    cause: 'wrong_destination',
    label: 'Mauvais numéro Suppernote',
    message: "L'appel de vérification est arrivé sur la ligne Suppernote d'un autre établissement.",
    action:
      'Vérifiez que le renvoi pointe bien vers votre numéro Suppernote, puis relancez la vérification.',
  },
  {
    cause: 'line_unreachable',
    label: 'Ligne injoignable',
    message:
      "Nous n'arrivons pas à joindre votre ligne : elle est occupée, en dérangement, ou un standard refuse l'appel.",
    action: 'Vérifiez que le numéro public est correct et que la ligne sonne, puis réessayez.',
  },
  {
    cause: 'invalid_number',
    label: 'Numéro invalide',
    message:
      "Le numéro public enregistré n'est pas attribué : l'opérateur ne connaît pas ce numéro.",
    action: 'Corrigez le numéro public dans la fiche établissement, puis relancez la vérification.',
  },
] as const satisfies ReadonlyArray<{
  cause: ForwardingDiagnostic['cause'];
  label: string;
  message: string;
  action: string;
}>;

const DIAGNOSTIC: Diagnostic = { ...DIAGNOSTICS[0], managerCallSuggested: false };

describe.each(DIAGNOSTICS)(
  'Vérifier ma ligne — diagnostic $cause',
  ({ cause, label, message, action }) => {
    it(`affiche « ${label} », le message et l’action de l’API, jamais le code technique`, async () => {
      serve({
        forwardingStatus: 'declare',
        verification: verification({
          attemptsUsed24h: 1,
          diagnostic: { cause, message, action, managerCallSuggested: false },
        }),
      });
      renderStep();

      const region = await screen.findByRole('region', { name: 'Vérifier ma ligne' });
      const result = within(region).getByLabelText('Résultat de la vérification');
      expect(within(result).getByText(label)).toBeVisible();
      expect(within(result).getByText(message)).toBeVisible();
      expect(within(result).getByText(action)).toBeVisible();
      expect(result.querySelector('code')).toBeNull();
      expect(result).not.toHaveTextContent(cause);
      expect(region).not.toHaveTextContent(cause);
      expect(within(result).getByRole('button', { name: /Réessayer/ })).toBeEnabled();
    });
  },
);

describe('Vérifier ma ligne', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('donne un libellé humain distinct aux quatre causes et un libellé neutre au reste', () => {
    const labels = [
      'call_not_forwarded',
      'wrong_destination',
      'line_unreachable',
      'invalid_number',
    ].map(forwardingDiagnosticLabel);
    expect(labels).toEqual([
      'Renvoi non actif',
      'Mauvais numéro Suppernote',
      'Ligne injoignable',
      'Numéro invalide',
    ]);
    expect(new Set(labels).size).toBe(4);
    expect(forwardingDiagnosticLabel('cause_inconnue_d_une_api_plus_recente')).toBe(
      'Vérification non aboutie',
    );
  });

  it('affiche le bouton, les essais automatiques restants et aucun statut vert', async () => {
    serve({ verification: verification({ attemptsUsed24h: 1 }) });
    renderStep();

    const region = await screen.findByRole('region', { name: 'Vérifier ma ligne' });
    expect(within(region).getByRole('button', { name: /Vérifier ma ligne/ })).toBeEnabled();
    expect(within(region).getByText('2 essais automatiques restants sur 3.')).toBeVisible();
    expect(document.querySelector('[data-status-level="done"]')).toBeNull();
    expect(region).not.toHaveTextContent(/ligne prête/i);
  });

  it('passe en attente au clic, désactive le bouton et n’affiche pas « vérifiée »', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));
    serve();
    api.post.mockResolvedValue({
      status: 'call_placed',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Vérifier ma ligne/ }));
    await act(async () => {});

    expect(screen.getByText(/Appel en cours/)).toBeVisible();
    expect(screen.getByRole('region', { name: 'Vérifier ma ligne' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getByRole('button', { name: /Vérification en cours/ })).toBeDisabled();
    expect(screen.queryByText('Votre ligne est vérifiée par un appel')).not.toBeInTheDocument();
    expect(document.querySelector('[data-status-level="done"]')).toBeNull();
    expect(screen.getByRole('region', { name: 'Vérifier ma ligne' })).not.toHaveTextContent(
      /configuré|ligne prête/i,
    );
  });

  it('bascule le bandeau en vérifié sans rechargement quand le retour arrive', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));
    serve();
    api.post.mockResolvedValue({
      status: 'call_placed',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Vérifier ma ligne/ }));
    await act(async () => {});
    expect(screen.getByText(/Appel en cours/)).toBeVisible();
    api.get.mockResolvedValue({
      ...LINE,
      forwardingStatus: 'verifie',
      forwardingVerifiedAt: '2026-12-07T18:00:30.000Z',
      verification: verification(),
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(screen.getByText('Votre ligne est vérifiée par un appel')).toBeVisible();
    expect(screen.getByText(/Constatée le/)).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Vérifier ma ligne' })).not.toBeInTheDocument();
  });

  it('affiche le diagnostic de l’API, son libellé lisible et le secours après un échec', async () => {
    serve({
      forwardingStatus: 'declare',
      verification: verification({ attemptsUsed24h: 1, diagnostic: DIAGNOSTIC }),
    });
    renderStep();

    const region = await screen.findByRole('region', { name: 'Vérifier ma ligne' });
    expect(within(region).getByText(DIAGNOSTIC.message)).toBeVisible();
    expect(within(region).getByText(DIAGNOSTIC.action)).toBeVisible();
    expect(within(region).getByText('Renvoi non actif')).toBeVisible();
    expect(region.querySelector('code')).toBeNull();
    expect(region).not.toHaveTextContent('call_not_forwarded');
    expect(within(region).getByRole('button', { name: /Réessayer/ })).toBeEnabled();
    expect(within(region).getByText('2 essais automatiques restants sur 3.')).toBeVisible();
    expect(screen.getByLabelText('Appelez votre numéro depuis votre mobile')).toBeVisible();
    expect(screen.getByText(/Depuis le mobile du gérant/)).toBeVisible();
    expect(region).not.toHaveTextContent(/votre ligne est vérifiée/i);
    expect(region).not.toHaveTextContent(/ligne prête/i);
  });

  it('garde un libellé neutre quand une cause inconnue arrive d’une API plus récente', async () => {
    serve({
      forwardingStatus: 'declare',
      verification: verification({
        diagnostic: {
          cause: 'call_answered_elsewhere',
          message: 'Un diagnostic écrit par une version plus récente de l’API.',
          action: 'Suivez l’action renvoyée par l’API.',
          managerCallSuggested: false,
        },
      }),
    });
    renderStep();

    const region = await screen.findByRole('region', { name: 'Vérifier ma ligne' });
    const result = within(region).getByLabelText('Résultat de la vérification');
    expect(within(result).getByText('Vérification non aboutie')).toBeVisible();
    expect(
      within(result).getByText('Un diagnostic écrit par une version plus récente de l’API.'),
    ).toBeVisible();
    expect(within(result).getByText('Suivez l’action renvoyée par l’API.')).toBeVisible();
    expect(result).not.toHaveTextContent('call_answered_elsewhere');
  });

  it('« Réessayer » relance une vérification depuis le diagnostic', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));
    serve({
      forwardingStatus: 'declare',
      verification: verification({ attemptsUsed24h: 1, diagnostic: DIAGNOSTIC }),
    });
    api.post.mockResolvedValue({
      status: 'call_placed',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
    await act(async () => {});

    expect(api.post).toHaveBeenCalledWith('restaurant/line/verify');
    expect(screen.getByText(/Appel en cours/)).toBeVisible();
    expect(screen.queryByLabelText('Résultat de la vérification')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Vérifier ma ligne' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('lit le diagnostic au premier retour conclu et arrête le polling', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));
    serve();
    api.post.mockResolvedValue({
      status: 'call_placed',
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Vérifier ma ligne/ }));
    await act(async () => {});
    expect(screen.getByText(/Appel en cours/)).toBeVisible();
    api.get.mockResolvedValue({
      ...LINE,
      forwardingStatus: 'declare',
      verification: verification({ attemptsUsed24h: 1, diagnostic: DIAGNOSTIC }),
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(screen.getByText(DIAGNOSTIC.message)).toBeVisible();
    const calls = api.get.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.get).toHaveBeenCalledTimes(calls);
  });

  it('le secours affiche le numéro public et un compte à rebours', async () => {
    serve({
      forwardingStatus: 'declare',
      verification: verification({
        attemptsUsed24h: 2,
        diagnostic: { ...DIAGNOSTIC, managerCallSuggested: true },
        managerCall: {
          suggested: true,
          inProgress: false,
          expiresAt: null,
          lastRequestedAt: null,
        },
      }),
    });
    api.post.mockResolvedValue({
      status: 'manager_call_requested',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    renderStep();

    fireEvent.click(await screen.findByRole('button', { name: /J’appelle maintenant/ }));

    expect(await screen.findByText('Temps restant : 05:00')).toBeVisible();
    const region = screen.getByRole('region', { name: 'Vérifier ma ligne' });
    expect(within(region).getByText(toNationalDisplay(LINE.publicPhone ?? ''))).toBeVisible();
    expect(api.post).toHaveBeenCalledWith('restaurant/line/verify/manager-call');
  });

  it('affiche le prochain essai possible quand le plafond est atteint', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 7, 18, 0, 0));
    serve();
    api.post.mockRejectedValue(
      new ApiError(
        'Trop de tentatives',
        429,
        'FORWARDING_VERIFICATION_LIMIT_REACHED',
        new Date(2026, 11, 8, 14, 5, 0).toISOString(),
      ),
    );
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Vérifier ma ligne/ }));
    await act(async () => {});

    expect(screen.getByText(/Nouvel essai possible demain à 14 h 05/)).toBeVisible();
    expect(screen.getByLabelText('Appelez votre numéro depuis votre mobile')).toBeVisible();
  });

  it('arrête le polling à l’expiration, sans boucle infinie', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));
    serve();
    api.post.mockResolvedValue({
      status: 'call_placed',
      expiresAt: new Date(Date.now()).toISOString(),
    });
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Vérifier ma ligne/ }));
    await act(async () => {});
    expect(screen.getByText(/Appel en cours/)).toBeVisible();
    api.get.mockClear();

    for (let index = 0; index < 4; index += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
      });
    }
    const calls = api.get.mock.calls.length;
    expect(calls).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(api.get).toHaveBeenCalledTimes(calls);
    expect(screen.getByText(/La vérification s’est arrêtée sans retour/)).toBeVisible();
  });

  it('affiche « Aucun appel reçu » quand le secours expire sans appel', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T18:00:00.000Z'));
    const suggested = verification({
      attemptsUsed24h: 2,
      diagnostic: { ...DIAGNOSTIC, managerCallSuggested: true },
      managerCall: {
        suggested: true,
        inProgress: false,
        expiresAt: null,
        lastRequestedAt: null,
      },
    });
    serve({ forwardingStatus: 'declare', verification: suggested });
    api.post.mockResolvedValue({
      status: 'manager_call_requested',
      expiresAt: new Date(Date.now()).toISOString(),
    });
    renderStep();

    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /J’appelle maintenant/ }));
    await act(async () => {});
    expect(screen.getByText('Temps restant : 00:00')).toBeVisible();
    api.get.mockResolvedValue({
      ...LINE,
      forwardingStatus: 'declare',
      verification: verification({
        attemptsUsed24h: 3,
        diagnostic: { ...DIAGNOSTIC, managerCallSuggested: true },
        managerCall: {
          suggested: true,
          inProgress: false,
          expiresAt: null,
          lastRequestedAt: null,
        },
      }),
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(screen.getByText(/Aucun appel reçu/)).toBeVisible();
    expect(
      screen.getByText(/Vérifiez que vous appelez bien depuis le mobile du gérant/),
    ).toBeVisible();
  });

  it('renvoie vers le champ numéro quand l’API exige le numéro public', async () => {
    serve({ publicPhone: null });
    api.post.mockRejectedValue(new ApiError('Numéro requis', 409, 'PUBLIC_PHONE_REQUIRED'));
    renderStep();

    fireEvent.click(await screen.findByRole('button', { name: /Vérifier ma ligne/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Renseignez d’abord le numéro de votre restaurant.');
    await waitFor(() => expect(document.getElementById('line-public-phone')).toHaveFocus());
  });

  it('désactive le bouton quand les essais automatiques sont épuisés', async () => {
    serve({ verification: verification({ attemptsUsed24h: 3 }) });
    renderStep();

    expect(await screen.findByRole('button', { name: /Vérifier ma ligne/ })).toBeDisabled();
    expect(screen.getByText(/Plus d’essai automatique disponible/)).toBeVisible();
  });
});
