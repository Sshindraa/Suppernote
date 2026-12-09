import { describe, expect, it, vi } from 'vitest';
import { reportedDelaysFor } from '../reported-delay';

function clientWith(logs: unknown[]) {
  return { reservationAuditLog: { findMany: vi.fn().mockResolvedValue(logs) } };
}

const at = (iso: string) => new Date(iso);
const delayLog = (reservationId: string, createdAt: string, delayMinutes: unknown) => ({
  reservationId,
  event: 'reservation_delay_reported',
  createdAt: at(createdAt),
  metadata: { delayMinutes, source: 'voice' },
});

describe('reportedDelaysFor', () => {
  it('appel avant l’heure : arrivée = heure de réservation + durée', async () => {
    const client = clientWith([delayLog('r1', '2026-12-09T18:50:00Z', 20)]);
    const out = await reportedDelaysFor(client, [
      { id: 'r1', state: 'CONFIRMED', startsAt: at('2026-12-09T19:00:00Z') },
    ]);
    expect(out.get('r1')).toEqual({
      minutes: 20,
      reportedAt: '2026-12-09T18:50:00.000Z',
      expectedAt: '2026-12-09T19:20:00.000Z',
    });
  });

  it('appel après l’heure : arrivée = heure de l’appel + durée', async () => {
    const client = clientWith([delayLog('r1', '2026-12-09T19:15:00Z', 20)]);
    const out = await reportedDelaysFor(client, [
      { id: 'r1', state: 'CONFIRMED', startsAt: at('2026-12-09T19:00:00Z') },
    ]);
    expect(out.get('r1')?.expectedAt).toBe('2026-12-09T19:35:00.000Z');
  });

  it('dernier signalement retenu', async () => {
    // findMany renvoie les logs du plus récent au plus ancien.
    const client = clientWith([
      delayLog('r1', '2026-12-09T18:55:00Z', 25),
      delayLog('r1', '2026-12-09T18:40:00Z', 10),
    ]);
    const out = await reportedDelaysFor(client, [
      { id: 'r1', state: 'PENDING', startsAt: at('2026-12-09T19:00:00Z') },
    ]);
    expect(out.get('r1')?.minutes).toBe(25);
  });

  it('états exclus : installée, honorée, annulée, non venue, échouée, expirée', async () => {
    const states = ['SEATED', 'HONORED', 'CANCELLED', 'NO_SHOW', 'FAILED', 'EXPIRED'];
    const client = clientWith(states.map((s) => delayLog(s, '2026-12-09T18:50:00Z', 20)));
    const out = await reportedDelaysFor(
      client,
      states.map((state) => ({ id: state, state, startsAt: at('2026-12-09T19:00:00Z') })),
    );
    expect(out.size).toBe(0);
    expect(client.reservationAuditLog.findMany).not.toHaveBeenCalled();
  });

  it('metadata invalide ou autre événement ignorés', async () => {
    const client = clientWith([
      delayLog('r1', '2026-12-09T18:58:00Z', 'vingt'),
      delayLog('r1', '2026-12-09T18:57:00Z', 12.5),
      { ...delayLog('r1', '2026-12-09T18:56:00Z', 30), event: 'reservation_seated' },
      {
        reservationId: 'r1',
        event: 'reservation_delay_reported',
        createdAt: at('2026-12-09T18:55:00Z'),
        metadata: null,
      },
      delayLog('r1', '2026-12-09T18:50:00Z', 15),
    ]);
    const out = await reportedDelaysFor(client, [
      { id: 'r1', state: 'CONFIRMED', startsAt: at('2026-12-09T19:00:00Z') },
    ]);
    expect(out.get('r1')?.minutes).toBe(15);
  });

  it('interroge seulement les réservations en attente ou confirmées', async () => {
    const client = clientWith([]);
    await reportedDelaysFor(client, [
      { id: 'a', state: 'CONFIRMED', startsAt: at('2026-12-09T19:00:00Z') },
      { id: 'b', state: 'SEATED', startsAt: at('2026-12-09T19:00:00Z') },
      { id: 'c', state: 'PENDING', startsAt: null },
    ]);
    const where = client.reservationAuditLog.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      reservationId: { in: ['a', 'c'] },
      event: 'reservation_delay_reported',
    });
  });

  it('sans réservation, aucune requête', async () => {
    const client = clientWith([]);
    expect((await reportedDelaysFor(client, [])).size).toBe(0);
    expect(client.reservationAuditLog.findMany).not.toHaveBeenCalled();
  });
});
