/** Salle : une table installée avant l'heure reste « occupée » et ne se libère qu'au créneau. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi } from '@/test/fake-api';
import type { FloorPlan, PlanningReservation } from '@/types/api';
import { FloorPlanCanvas, TABLE_LAYOUT } from './FloorPlanCanvas';

vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({
    activeSiteId: 'site_a',
    activeSite: { id: 'site_a', timezone: 'Europe/Paris' },
    status: 'ready',
  }),
}));
vi.mock('@/lib/use-service-copilot-access', () => ({
  useServiceCopilotAccess: () => ({ allowed: false }),
}));
vi.mock('@/lib/useMediaQuery', () => ({ useIsMobile: () => false, useMediaQuery: () => false }));

const plan: FloorPlan = {
  id: 'plan',
  name: 'Plan test',
  isDefault: true,
  isActive: true,
  width: 700,
  height: 420,
  sections: [],
  walls: [],
  tables: [
    {
      id: 't4',
      name: 'T4',
      capacity: 4,
      minCapacity: 1,
      isActive: true,
      positionX: 64,
      positionY: 64,
      width: TABLE_LAYOUT.minimumDimension,
      height: TABLE_LAYOUT.minimumDimension,
      rotation: 0,
      shape: 'round',
    },
  ],
};
const seated: PlanningReservation = {
  id: 'r1',
  tableId: 't4',
  tableName: 'T4',
  sectionName: null,
  startsAt: '2027-01-15T19:30:00.000Z',
  endsAt: '2027-01-15T21:00:00.000Z',
  partySize: 2,
  customerName: 'Alice',
  state: 'SEATED',
  seatedAt: '2027-01-15T19:10:00.000Z',
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2027-01-15T19:12:00.000Z'));
  const api = createFakeApi(
    (path) => {
      if (path.includes('/floor-plan/reservations')) return { status: 200, body: [seated] };
      if (path.includes('/waiting-list')) return { status: 200, body: [] };
      if (path.includes('/service-copilot')) return { status: 200, body: { recoveries: [] } };
      return { status: 200, body: plan };
    },
    () => ({ status: 200, body: {} }),
  );
  vi.stubGlobal('fetch', api.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const release = () => screen.queryAllByRole('button', { name: /Libérer/ });

describe('Salle : libération à partir du créneau', () => {
  it('avant 20 h 30 : la table reste occupée, sans commande ; à 20 h 30 elle apparaît', async () => {
    render(<FloorPlanCanvas orgId="site_a" mode="service" />);
    fireEvent.click(await screen.findByRole('button', { name: /Alice · 2 · 20:30/ }));
    expect((await screen.findAllByText('Fin possible à 20 h 30')).length).toBeGreaterThan(0);
    expect(release()).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(18 * 60_000);
    });
    expect(release().length).toBeGreaterThan(0);
    expect(screen.queryByText('Fin possible à 20 h 30')).toBeNull();
  });
});
