import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDayReservations } from '../use-day-reservations';

const api = vi.hoisted(() => ({
  get: vi.fn(async (path: string) => [{ id: path.slice(-10) }]),
}));
vi.mock('@/lib/api', () => ({ useApi: () => ({ get: api.get, orgId: 'org_test' }) }));

describe('useDayReservations', () => {
  it('lit aussi le lendemain quand un service passe minuit, sinon le seul jour', async () => {
    const view = renderHook(
      ({ includeNextDay }) => useDayReservations({ date: '2026-12-31', includeNextDay }),
      { initialProps: { includeNextDay: true } },
    );
    await waitFor(() =>
      expect(view.result.current.rows).toEqual([{ id: '2026-12-31' }, { id: '2027-01-01' }]),
    );
    view.rerender({ includeNextDay: false });
    await waitFor(() => expect(view.result.current.rows).toEqual([{ id: '2026-12-31' }]));
  });
});
