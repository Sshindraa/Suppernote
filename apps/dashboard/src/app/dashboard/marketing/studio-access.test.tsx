import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useStudioAccess } from './studio-access';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ useApi: () => ({ get, orgId: 'resto-1' }) }));

describe('accès à la nouvelle page Marketing', () => {
  it('ne l’ouvre que sur un oui explicite du serveur', async () => {
    // Réponses créées à la demande : un rejet préparé d'avance n'aurait encore personne pour le lire.
    for (const [reply, expected] of [
      [async () => ({ data: { enabled: true } }), true],
      [async () => ({ data: { enabled: false } }), false],
      [async () => ({ data: [] }), false],
      [async () => Promise.reject(new Error('404')), false],
    ] as const) {
      get.mockImplementationOnce(reply);
      const { result, unmount } = renderHook(() => useStudioAccess());
      expect(result.current).toBeUndefined();
      await waitFor(() => expect(result.current).toBe(expected));
      unmount();
    }
  });
});
