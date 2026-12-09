import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/logger/pino', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../../shared/db/client', () => ({ db: {} }));

import { logger } from '../../../shared/logger/pino';
import {
  matchDelayReservation,
  recordReportedDelay,
  type DelayCandidate,
} from '../stream/delay-report';
import type { CallSession } from '../stream/types';

const TZ = 'Europe/Paris';
// 20:00 à Paris en décembre = 19:00 UTC.
const AT_20H = new Date('2026-12-09T19:00:00Z');

const candidate = (over: Partial<DelayCandidate> = {}): DelayCandidate => ({
  id: 'r1',
  startsAt: AT_20H,
  customerName: 'Martin',
  customerPhone: '+33612345678',
  ...over,
});

const input = (over: Partial<Parameters<typeof matchDelayReservation>[1]> = {}) => ({
  callerPhone: '',
  customerName: '',
  time: '',
  timeZone: TZ,
  ...over,
});

describe('matchDelayReservation', () => {
  it('le nom ou l’heure donnés contredisent la réservation du numéro → nom et heure', () => {
    const friend = candidate({
      id: 'r2',
      customerName: 'Dupont',
      customerPhone: '+33700000000',
      startsAt: new Date('2026-12-09T20:00:00Z'),
    });
    const caller = input({ callerPhone: '+33612345678', customerName: 'Dupont', time: '21:00' });
    expect(matchDelayReservation([candidate(), friend], caller)).toEqual({
      reservationId: 'r2',
      strategy: 'name_and_time',
      startsAt: friend.startsAt,
    });
    // Nom seul qui contredit : pas de bascule sur le numéro, l'heure manque.
    expect(
      matchDelayReservation(
        [candidate(), friend],
        input({ callerPhone: '+33612345678', customerName: 'Dupont' }),
      ),
    ).toEqual({ reservationId: null, reason: 'missing_identity' });
  });

  it('nom partiel ou heure conforme : la réservation du numéro reste retenue', () => {
    expect(
      matchDelayReservation(
        [candidate({ customerName: 'Jean Martin' })],
        input({ callerPhone: '+33612345678', customerName: 'martin', time: '20:00' }),
      ),
    ).toEqual({ reservationId: 'r1', strategy: 'caller_phone', startsAt: AT_20H });
  });

  it('numéro unique → réservation trouvée par le numéro', () => {
    expect(
      matchDelayReservation([candidate(), candidate({ id: 'r2', customerPhone: '+33700000000' })], {
        ...input(),
        callerPhone: '06 12 34 56 78',
      }),
    ).toEqual({ reservationId: 'r1', strategy: 'caller_phone', startsAt: AT_20H });
  });

  it('numéro sur deux réservations, sans nom ni heure → ambigu', () => {
    expect(
      matchDelayReservation(
        [candidate(), candidate({ id: 'r2' })],
        input({ callerPhone: '+33612345678' }),
      ),
    ).toEqual({ reservationId: null, reason: 'ambiguous' });
  });

  it('numéro sur deux réservations, départagé par le nom et l’heure', () => {
    const late = new Date('2026-12-09T20:30:00Z');
    expect(
      matchDelayReservation(
        [candidate(), candidate({ id: 'r2', startsAt: late })],
        input({ callerPhone: '+33612345678', customerName: 'martin', time: '21:30' }),
      ),
    ).toEqual({ reservationId: 'r2', strategy: 'name_and_time', startsAt: late });
  });

  it.each(['', 'anonymous', 'demo-navigateur', '+'])(
    'numéro inexploitable (%s) : passage au nom et à l’heure, sans exception',
    (callerPhone) => {
      expect(
        matchDelayReservation(
          [candidate()],
          input({ callerPhone, customerName: 'MARTÍN ', time: '20:00' }),
        ),
      ).toEqual({ reservationId: 'r1', strategy: 'name_and_time', startsAt: AT_20H });
    },
  );

  it('nom seul : jamais suffisant', () => {
    expect(matchDelayReservation([candidate()], input({ customerName: 'Martin' }))).toEqual({
      reservationId: null,
      reason: 'missing_identity',
    });
  });

  it('heure différente → introuvable', () => {
    expect(
      matchDelayReservation([candidate()], input({ customerName: 'Martin', time: '21:00' })),
    ).toEqual({ reservationId: null, reason: 'not_found' });
  });

  it('homonymes à la même heure → ambigu', () => {
    expect(
      matchDelayReservation(
        [candidate({ customerPhone: null }), candidate({ id: 'r2', customerPhone: null })],
        input({ customerName: 'Martin', time: '20:00' }),
      ),
    ).toEqual({ reservationId: null, reason: 'ambiguous' });
  });

  it('candidats incomplets ignorés', () => {
    expect(
      matchDelayReservation(
        [candidate({ customerName: null, customerPhone: null })],
        input({ callerPhone: '+33612345678', customerName: 'Martin', time: '20:00' }),
      ),
    ).toEqual({ reservationId: null, reason: 'not_found' });
  });
});

function makeSession(over: Partial<CallSession> = {}): CallSession {
  return {
    callControlId: 'call-1',
    callLegId: 'leg-1',
    restaurantId: 'rest-1',
    from: '+33612345678',
    timezone: TZ,
    managerPhone: null,
    ...over,
  } as unknown as CallSession;
}

function makePrisma(rows: DelayCandidate[]) {
  return {
    reservation: { findMany: vi.fn().mockResolvedValue(rows) },
    reservationAuditLog: { create: vi.fn().mockResolvedValue({}) },
  };
}

const NOW = () => new Date('2026-12-09T18:30:00Z');

describe('recordReportedDelay', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fuseau du restaurant : cherche les réservations du jour local, de maintenant − 2 h à minuit', async () => {
    const prisma = makePrisma([]);
    await recordReportedDelay(
      makeSession(),
      { delayMinutes: 20, customerName: '', time: '' },
      { prisma: prisma as never, now: () => new Date('2026-12-09T23:30:00Z') },
    );
    const where = prisma.reservation.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      restaurantId: 'rest-1',
      state: { in: ['PENDING', 'CONFIRMED'] },
    });
    // 00:30 le 10/12 à Paris : la journée locale va jusqu'au 10/12 23:59:59.999 (22:59:59.999Z).
    expect(where.startsAt.gte.toISOString()).toBe('2026-12-09T21:30:00.000Z');
    expect(where.startsAt.lte.toISOString()).toBe('2026-12-10T22:59:59.999Z');
  });

  it('succès par le numéro : audit écrit, le résultat donne l’heure de la réservation', async () => {
    const prisma = makePrisma([candidate()]);
    const out = await recordReportedDelay(
      makeSession(),
      { delayMinutes: 20, customerName: '', time: '' },
      { prisma: prisma as never, now: NOW },
    );
    expect(out.recorded).toBe(true);
    expect(out.fact).toContain('RETARD ENREGISTRÉ');
    expect(out.fact).toContain('20:00');
    expect(prisma.reservationAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        event: 'reservation_delay_reported',
        reservationId: 'r1',
        actor: 'voice:caller',
        correlationId: 'leg-1',
        metadata: { delayMinutes: 20, source: 'voice' },
      }),
    });
  });

  it('succès par le nom et l’heure : aucune donnée de réservation dans le résultat', async () => {
    const prisma = makePrisma([candidate({ customerPhone: null })]);
    const out = await recordReportedDelay(
      makeSession({ from: 'anonymous' }),
      { delayMinutes: 15, customerName: 'Martin', time: '20:00' },
      { prisma: prisma as never, now: NOW },
    );
    expect(out.recorded).toBe(true);
    expect(out.fact).not.toContain('20:00');
    expect(out.fact).not.toContain('Martin');
  });

  it('non identifiée : demander ce qui manque, puis proposer le message ou le gérant', async () => {
    const session = makeSession({ from: 'anonymous' });
    const prisma = makePrisma([candidate()]);
    const first = await recordReportedDelay(
      session,
      { delayMinutes: 20, customerName: '', time: '' },
      { prisma: prisma as never, now: NOW },
    );
    expect(first.recorded).toBe(false);
    expect(first.fact).toContain('RETARD NON ENREGISTRÉ');
    expect(first.fact).toMatch(/nom et l.heure/);
    const second = await recordReportedDelay(
      session,
      { delayMinutes: 20, customerName: '', time: '' },
      { prisma: prisma as never, now: NOW },
    );
    expect(second.recorded).toBe(false);
    expect(second.fact).toContain('message');
    expect(second.fact).not.toMatch(/Demande le nom/);
    expect(prisma.reservationAuditLog.create).not.toHaveBeenCalled();
  });

  it('démo : rien n’est écrit', async () => {
    const prisma = makePrisma([candidate()]);
    const out = await recordReportedDelay(
      makeSession({ demo: true, from: 'demo-navigateur' }),
      { delayMinutes: 20, customerName: 'Martin', time: '20:00' },
      { prisma: prisma as never, now: NOW },
    );
    expect(out.recorded).toBe(false);
    expect(prisma.reservation.findMany).not.toHaveBeenCalled();
    expect(prisma.reservationAuditLog.create).not.toHaveBeenCalled();
  });

  it('échec d’écriture : jamais « prévenue », proposer le message ou le gérant', async () => {
    const prisma = makePrisma([candidate()]);
    prisma.reservationAuditLog.create.mockRejectedValue(new Error('db down'));
    const out = await recordReportedDelay(
      makeSession({ managerPhone: '+33100000000' }),
      { delayMinutes: 20, customerName: '', time: '' },
      { prisma: prisma as never, now: NOW },
    );
    expect(out.recorded).toBe(false);
    expect(out.fact).toContain('RETARD NON ENREGISTRÉ');
    expect(out.fact).not.toMatch(/prévenu/i);
    expect(out.fact).toContain('gérant');
  });

  it('logs sans nom ni numéro', async () => {
    const prisma = makePrisma([candidate()]);
    await recordReportedDelay(
      makeSession(),
      { delayMinutes: 20, customerName: 'Martin', time: '20:00' },
      { prisma: prisma as never, now: NOW },
    );
    const payloads = JSON.stringify(vi.mocked(logger.info).mock.calls);
    expect(payloads).not.toContain('Martin');
    expect(payloads).not.toContain('612345678');
    expect(vi.mocked(logger.info).mock.calls[0][0]).toEqual({
      callId: 'call-1',
      reservationId: 'r1',
      strategy: 'caller_phone',
    });
  });
});
