import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AdminProvisioningPage from './page';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => mocks }));

type ForwardingStatus = 'non_demande' | 'declare' | 'verifie';

function status(forwardingStatus: ForwardingStatus, forwardingVerifiedAt: string | null = null) {
  return {
    restaurantId: 'resto',
    restaurantName: 'Chez Émile',
    city: 'Lyon',
    phoneNumber: '+33973034388',
    hasAssignedPhone: true,
    provisioningStatus: 'PHONE_ASSIGNED',
    telnyxPhoneNumberId: null,
    forwardingConfiguredAt: forwardingStatus === 'non_demande' ? null : '2026-12-01T09:00:00.000Z',
    forwardingStatus,
    forwardingVerifiedAt,
    testCallValidatedAt: null,
    firstCallAt: null,
    floorCompletedAt: null,
    testCallControlId: null,
    forwardingCode: '*21*+33973034388#',
    steps: {
      assignment: { completed: true, phoneNumber: '', voiceAppLink: null },
      webhook: { completed: false, webhookUrl: '' },
      forwarding: {
        completed: forwardingStatus !== 'non_demande',
        configuredAt: null,
        ussdCode: null,
      },
      testCall: { completed: false, validatedAt: null },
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
