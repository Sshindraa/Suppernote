import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useStudioAccess } from './studio-access';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ useApi: () => ({ get, orgId: 'resto-1' }) }));

describe('accès à la nouvelle page Marketing', () => {
  it('ne l’ouvre que sur un oui explicite du serveur', async () => {
    for (const [reply, expected] of [
      [Promise.resolve({ data: { enabled: true } }), true],
      [Promise.resolve({ data: { enabled: false } }), false],
      [Promise.resolve({ data: [] }), false],
      [Promise.reject(new Error('404')), false],
    ] as const) {
      get.mockReturnValueOnce(reply);
      const { result, unmount } = renderHook(() => useStudioAccess());
      expect(result.current).toBeUndefined();
      await waitFor(() => expect(result.current).toBe(expected));
      unmount();
    }
  });
});
