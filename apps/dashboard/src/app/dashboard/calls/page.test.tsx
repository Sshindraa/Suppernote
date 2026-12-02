import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CallsPage from './page';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  orgId: 'org_test',
  siteId: undefined as string | undefined,
}));

vi.mock('@/lib/api', () => ({
  useApi: () => mocks,
}));

const media = vi.hoisted(() => ({ compact: false }));

vi.mock('@/lib/useMediaQuery', () => ({
  useMediaQuery: () => media.compact,
  useIsMobile: () => media.compact,
}));

function makeCall(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `call-${index}`,
    callSid: `sid-${index}`,
    callerPhone: '+33612345678',
    durationSec: 60,
    transcript: `Bonjour, je voudrais réserver une table pour ${index} personnes ce soir.`,
    intent: 'RESERVATION',
    outcome: 'RESERVED',
    carrier: 'telnyx',
    recordingStatus: 'NOT_REQUESTED',
    recordingStartedAt: null,
    recordingEndedAt: null,
    recordingExpiresAt: null,
    createdAt: '2026-10-16T18:30:00.000Z',
    ...overrides,
  };
}

// File de réponses pour `calls?…` seulement : le bloc messages a son propre appel, hors de la file.
function queueCalls(...responses: Array<Error | Record<string, unknown>>) {
  const queue = [...responses];
  mocks.get.mockImplementation(async (url: string) => {
    if (url.startsWith('calls/messages')) return { data: [], pending: 0 };
    const next = queue.shift() ?? { data: [], total: 0 };
    if (next instanceof Error) throw next;
    return next;
  });
}

describe('CallsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    media.compact = false;
    // Les messages ont leur propre appel : vide par défaut, les files « Once » restent aux appels.
    mocks.get.mockImplementation(async (url: string) =>
      url.startsWith('calls/messages') ? { data: [], pending: 0 } : { data: [], total: 0 },
    );
  });

  describe('messages laissés à Léa', () => {
    const message = {
      id: 'm1',
      customerName: 'Camille',
      customerPhone: '+33611223344',
      content: 'Pouvez-vous me rappeler pour un groupe de 12 ?',
      status: 'PENDING',
      createdAt: '2026-10-16T18:30:00.000Z',
    };

    it('affiche le message avec un numéro cliquable et le marque traité', async () => {
      mocks.get.mockImplementation(async (url: string) =>
        url.startsWith('calls/messages') ? { data: [message], pending: 1 } : { data: [], total: 0 },
      );
      mocks.patch.mockResolvedValue({ id: 'm1', status: 'DONE' });

      render(<CallsPage />);

      expect(await screen.findByText(message.content)).toBeInTheDocument();
      expect(screen.getByText('1 à traiter')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /06 11 22 33 44|\+33 ?6/ })).toHaveAttribute(
        'href',
        'tel:+33611223344',
      );

      fireEvent.click(screen.getByRole('button', { name: 'Marquer traité' }));

      await waitFor(() => expect(screen.getByText('0 à traiter')).toBeInTheDocument());
      expect(mocks.patch).toHaveBeenCalledWith('calls/messages/m1', { status: 'DONE' });
      // Un message traité quitte la liste à traiter et passe dans le repli fermé par défaut.
      expect(screen.getByText('Aucun message à traiter.')).toBeInTheDocument();
      const fold = screen.getByText('Messages traités (1)').closest('details');
      expect(fold).not.toHaveAttribute('open');
      expect(fold).toContainElement(screen.getByText(message.content));
      expect(screen.getByText(message.content)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remettre à traiter' })).toBeInTheDocument();
    });

    it('range un message déjà traité dans le repli et permet de le remettre à traiter', async () => {
      mocks.get.mockImplementation(async (url: string) =>
        url.startsWith('calls/messages')
          ? { data: [{ ...message, status: 'DONE' }], pending: 0 }
          : { data: [], total: 0 },
      );
      mocks.patch.mockResolvedValue({ id: 'm1', status: 'PENDING' });

      render(<CallsPage />);

      fireEvent.click(await screen.findByRole('button', { name: 'Remettre à traiter' }));

      await waitFor(() => expect(screen.getByText('1 à traiter')).toBeInTheDocument());
      expect(mocks.patch).toHaveBeenCalledWith('calls/messages/m1', { status: 'PENDING' });
      expect(screen.queryByText(/Messages traités/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Marquer traité' })).toBeInTheDocument();
    });

    it('affiche un état vide', async () => {
      render(<CallsPage />);
      expect(await screen.findByText('Aucun message laissé à l’assistante.')).toBeInTheDocument();
    });

    it('affiche une erreur avec un nouvel essai, sans masquer les appels', async () => {
      mocks.get.mockImplementation(async (url: string) => {
        if (url.startsWith('calls/messages')) throw new Error('Panne messages');
        return { data: [makeCall(1)], total: 1 };
      });
      render(<CallsPage />);
      expect(await screen.findByText('Panne messages')).toBeInTheDocument();
      expect(await screen.findByText('1 appel')).toBeInTheDocument();
    });
  });

  it('propose un nouvel essai sans afficher une liste vide après une panne API', async () => {
    queueCalls(new Error('Impossible de joindre le serveur API'), { data: [], total: 0 });

    render(<CallsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de joindre le serveur API');
    expect(screen.queryByText('Aucun appel.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));

    await waitFor(() => {
      expect(screen.getByText('Aucun appel.')).toBeInTheDocument();
    });
    expect(
      mocks.get.mock.calls.filter(([url]) => !String(url).startsWith('calls/messages')),
    ).toHaveLength(2);
  });

  it("n'affiche pas « 0 appel » au-dessus du message d'erreur", async () => {
    mocks.get.mockRejectedValueOnce(new Error('Panne'));
    render(<CallsPage />);
    await screen.findByRole('alert');
    expect(screen.queryByText(/\d+ appels?$/)).not.toBeInTheDocument();
  });

  it('charge les appels suivants quand le total dépasse la page affichée, sans doublon', async () => {
    queueCalls(
      { data: [makeCall(1), makeCall(2)], total: 3 },
      { data: [makeCall(2), makeCall(3)], total: 3 },
    );

    render(<CallsPage />);

    expect(await screen.findByText('3 appels')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /afficher plus d'appels \(2 sur 3\)/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/Bonjour, je voudrais réserver/)).toHaveLength(3);
    });
    expect(mocks.get).toHaveBeenLastCalledWith('calls?restaurantId=org_test&limit=100&offset=2');
    expect(screen.queryByRole('button', { name: /afficher plus/i })).not.toBeInTheDocument();
  });

  it('ouvre la transcription complète au clic', async () => {
    const long = `${'Bonjour. '.repeat(20)}Fin de l'appel.`;
    mocks.get.mockResolvedValueOnce({ data: [makeCall(1, { transcript: long })], total: 1 });

    render(<CallsPage />);

    fireEvent.click(await screen.findByText('+33 6 12 34 56 78'));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent("Fin de l'appel.");
    expect(dialog).toHaveTextContent('Appel');
  });

  it("n'affiche plus l'opérateur télécom, et dit « Transcription » en français", async () => {
    mocks.get.mockResolvedValueOnce({ data: [makeCall(1)], total: 1 });
    render(<CallsPage />);
    await screen.findByText('1 appel');
    expect(screen.queryByText('telnyx')).not.toBeInTheDocument();
    expect(screen.queryByText('Opérateur')).not.toBeInTheDocument();
    expect(screen.queryByText('Transcript')).not.toBeInTheDocument();
    expect(screen.getByText('Transcription')).toBeInTheDocument();
  });

  it('passe en cartes sous 1024 px, iPad compris', async () => {
    media.compact = true;
    mocks.get.mockResolvedValueOnce({ data: [makeCall(1)], total: 1 });
    render(<CallsPage />);
    await screen.findByText('1 appel');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('+33 6 12 34 56 78'));
    expect(await screen.findByRole('dialog', { name: 'Appel' })).toBeInTheDocument();
  });
});
