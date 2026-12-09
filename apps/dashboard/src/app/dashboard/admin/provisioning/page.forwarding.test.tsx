import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AdminProvisioningPage from './page';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => mocks }));

type ForwardingStatus = 'non_demande' | 'declare' | 'verifie';

function status(
  forwardingStatus: ForwardingStatus,
  forwardingVerifiedAt: string | null = null,
  othersReady = false,
) {
  return {
    restaurantId: 'resto',
    restaurantName: 'Chez Émile',
    city: 'Lyon',
    phoneNumber: '+33973034388',
    hasAssignedPhone: true,
    provisioningStatus: othersReady ? 'TEST_CALL_COMPLETED' : 'PHONE_ASSIGNED',
    telnyxPhoneNumberId: null,
    forwardingConfiguredAt: forwardingStatus === 'non_demande' ? null : '2026-12-01T09:00:00.000Z',
    forwardingStatus,
    forwardingVerifiedAt,
    testCallValidatedAt: othersReady ? '2026-12-01T11:00:00.000Z' : null,
    firstCallAt: null,
    floorCompletedAt: null,
    testCallControlId: null,
    forwardingCode: '*21*+33973034388#',
    steps: {
      assignment: { completed: true, phoneNumber: '', voiceAppLink: null },
      webhook: { completed: othersReady, webhookUrl: '' },
      forwarding: {
        completed: forwardingStatus !== 'non_demande',
        configuredAt: null,
        ussdCode: null,
      },
      testCall: { completed: othersReady, validatedAt: null },
    },
  };
}

function serve(restaurant: ReturnType<typeof status>) {
  mocks.get.mockImplementation(async (path: string) =>
    path === 'admin/provisioning/available-numbers'
      ? { ok: true, numbers: [] }
      : path === 'admin/provisioning/expired-calls'
        ? { ok: true, restaurants: [] }
        : { ok: true, count: 1, restaurants: [restaurant] },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('page Provisioning : statut du renvoi', () => {
  it('affiche une déclaration « Déclaré (à vérifier) », jamais « Activé »', async () => {
    serve(status('declare'));
    render(<AdminProvisioningPage />);

    expect(await screen.findByText('Déclaré (à vérifier)')).toBeVisible();
    expect(screen.queryByText('Activé')).not.toBeInTheDocument();
    expect(screen.queryByText('Vérifié par appel')).not.toBeInTheDocument();
  });

  it('n’affiche « Vérifié par appel » qu’avec une vérification constatée', async () => {
    serve(status('verifie', '2026-12-01T10:00:00.000Z'));
    render(<AdminProvisioningPage />);

    expect(await screen.findByText('Vérifié par appel')).toBeVisible();
    expect(screen.getByText(/Constaté le/)).toBeVisible();
  });

  it('affiche « À communiquer » tant que rien n’a été déclaré', async () => {
    serve(status('non_demande'));
    render(<AdminProvisioningPage />);

    expect(await screen.findByText('À communiquer')).toBeVisible();
  });
});

describe('page Provisioning : critère de renvoi dans la checklist de finalisation', () => {
  const NOTE = /Renvoi d.appel déclaré \(à vérifier\) : aucun appel ne l.a encore constaté/;

  it('ne présente jamais un renvoi seulement déclaré comme confirmé', async () => {
    serve(status('declare'));
    render(<AdminProvisioningPage />);

    // Le renvoi déclaré n'est pas listé comme un manque (l'API finalise sur la déclaration)…
    const requirements = await screen.findByText(/Finalisation disponible après/);
    expect(requirements.textContent).toContain('webhook vérifié');
    expect(requirements.textContent).not.toMatch(/renvoi/);
    // …et rien à l'écran ne le présente comme confirmé : l'état réel est dit tel quel.
    expect(screen.queryByText(/renvoi opérateur confirmé/)).not.toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeVisible();
  });

  it('laisse la finalisation possible quand tout le reste est prêt, sans taire la vérification', async () => {
    serve(status('declare', null, true));
    render(<AdminProvisioningPage />);

    // La déclaration suffit à `completeProvisioning` : le bouton reste actionnable…
    expect(await screen.findByRole('button', { name: /Finaliser le pilote/ })).toBeEnabled();
    expect(screen.queryByText(/Finalisation disponible après/)).not.toBeInTheDocument();
    // …mais la vérification manquante reste affichée.
    expect(screen.getByText(NOTE)).toBeVisible();
    expect(screen.queryByText(/renvoi opérateur confirmé/)).not.toBeInTheDocument();
  });

  it('ne signale rien à vérifier une fois la vérification constatée', async () => {
    serve(status('verifie', '2026-12-01T10:00:00.000Z'));
    render(<AdminProvisioningPage />);

    expect(await screen.findByText('Vérifié par appel')).toBeVisible();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(/renvoi opérateur confirmé/)).not.toBeInTheDocument();
  });

  it('réclame une déclaration quand rien n’a été déclaré', async () => {
    serve(status('non_demande'));
    render(<AdminProvisioningPage />);

    const requirements = await screen.findByText(/Finalisation disponible après/);
    expect(requirements.textContent).toContain('renvoi d’appel déclaré');
    expect(requirements.textContent).not.toMatch(/renvoi[^,]*confirmé/);
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });
});
