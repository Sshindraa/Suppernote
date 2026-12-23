import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../shared/db/client', () => ({
  db: {
    restaurant: { findUnique: vi.fn().mockResolvedValue({ id: 'r1', plan: 'STARTER' }) },
    reservation: {
      findMany: vi.fn().mockResolvedValue([
        { channel: 'WEB', state: 'CONFIRMED', partySize: 2, estimatedRevenue: 70 },
        { channel: 'MCP', state: 'CONFIRMED', partySize: 3, estimatedRevenue: 105 },
        { channel: 'OPENAI_RESERVE', state: 'SEATED', partySize: 4, estimatedRevenue: 0 },
        { channel: 'API', state: 'HONORED', partySize: 5, estimatedRevenue: 0 },
        { channel: 'PHONE', state: 'CONFIRMED', partySize: 6, estimatedRevenue: 0 },
        { channel: 'ADMIN', state: 'CONFIRMED', partySize: 7, estimatedRevenue: 0 },
        { channel: 'API', source: 'WALK_IN', state: 'SEATED', partySize: 8, estimatedRevenue: 0 },
        { channel: 'WEB', state: 'CONFIRMED', partySize: 9, isTest: true, estimatedRevenue: 0 },
      ]),
    },
  },
}));

describe('computeRoi', () => {
  it('estime les commissions uniquement sur les réservations en ligne', async () => {
    const { computeRoi } = await import('../roi.service');
    const roi = await computeRoi('r1', '2026-05');
    expect(roi.totalCouverts).toBe(35);
    expect(roi.totalReservations).toBe(7);
    expect(roi.theforkSavings).toBe(42);
    expect(roi.sokarMonthlyCost).toBe(199);
    expect(roi.roiMultiplier).toBe(0.2);
  });

  it('ne calcule aucune commission sans réservation en ligne', async () => {
    const { db } = await import('../../../shared/db/client');
    vi.mocked(db.reservation.findMany).mockResolvedValueOnce([
      { channel: 'PHONE', state: 'CONFIRMED', partySize: 2, estimatedRevenue: 0 },
      { channel: 'API', source: 'WALK_IN', state: 'SEATED', partySize: 3, estimatedRevenue: 0 },
    ] as never);
    const { computeRoi } = await import('../roi.service');
    expect((await computeRoi('r1', '2026-05')).theforkSavings).toBe(0);
  });
});
