import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReservationService } from '../reservation.service';
import { db } from '../../../shared/db/client';

vi.mock('../../../shared/db/client', () => {
  const client = {
    restaurant: { findUnique: vi.fn() },
    reservation: { findMany: vi.fn() },
    reservationAuditLog: { findMany: vi.fn().mockResolvedValue([]) },
    reservationPayment: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(),
  };
  return { db: client };
});

type Row = {
  id: string;
  restaurantId: string;
  reservedAt: Date;
  startsAt: Date | null;
  state: string;
};

type Range = { gte?: Date; lte?: Date; lt?: Date } | null | undefined;

function inRange(value: Date | null, range: Range): boolean {
  if (range === null) return value === null;
  if (range === undefined) return true;
  if (!value) return false;
  if (range.gte && value < range.gte) return false;
  if (range.lte && value > range.lte) return false;
  if (range.lt && value >= range.lt) return false;
  return true;
}

type Where = { restaurantId?: string; reservedAt?: Range; startsAt?: Range; OR?: Where[] };

function matches(row: Row, where: Where): boolean {
  if (where.restaurantId && row.restaurantId !== where.restaurantId) return false;
  if ('reservedAt' in where && !inRange(row.reservedAt, where.reservedAt)) return false;
  if ('startsAt' in where && !inRange(row.startsAt, where.startsAt)) return false;
  if (where.OR && !where.OR.some((branch) => matches(row, branch))) return false;
  return true;
}

let table: Row[] = [];
let timezone = 'Europe/Paris';

function reservation(
  id: string,
  reservedAt: string,
  startsAt: string | null = reservedAt,
  restaurantId = 'rest_a',
): Row {
  return {
    id,
    restaurantId,
    reservedAt: new Date(reservedAt),
    startsAt: startsAt ? new Date(startsAt) : null,
    state: 'CONFIRMED',
  };
}

async function day(date: string, restaurantId = 'rest_a'): Promise<string[]> {
  return (await ReservationService.findDaySnapshot(restaurantId, date)).map((row) => row.id);
}

beforeEach(() => {
  vi.clearAllMocks();
  table = [];
  timezone = 'Europe/Paris';
  vi.mocked(db.$transaction).mockImplementation((async (run: (tx: typeof db) => unknown) =>
    run(db)) as never);
  vi.mocked(db.restaurant.findUnique).mockImplementation((async () => ({ timezone })) as never);
  vi.mocked(db.reservation.findMany).mockImplementation((async (args: {
    where: Where;
    take?: number;
    skip?: number;
  }) => {
    const found = table
      .filter((row) => matches(row, args.where))
      .sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime() || a.id.localeCompare(b.id));
    const skip = args.skip ?? 0;
    return found
      .slice(skip, args.take ? skip + args.take : undefined)
      .map((row) => ({ ...row, table: null, customer: null, auditLog: [] }));
  }) as never);
});

describe('Journée du carnet (findDaySnapshot)', () => {
  it('classe sur le créneau effectif : 20 h 15 avant la table déplacée à 20 h 30', async () => {
    table = [
      reservation('moved', '2026-12-22T19:00:00Z', '2026-12-22T19:30:00Z'),
      reservation('second', '2026-12-22T19:15:00Z'),
    ];
    expect(await day('2026-12-22')).toEqual(['second', 'moved']);
  });

  it('départage deux créneaux égaux par identifiant', async () => {
    table = [
      reservation('b', '2026-12-22T18:00:00Z', '2026-12-22T19:00:00Z'),
      reservation('a', '2026-12-22T19:00:00Z'),
    ];
    expect(await day('2026-12-22')).toEqual(['a', 'b']);
  });

  it('suit le créneau déplacé après minuit, dans les deux sens', async () => {
    table = [
      // Demandée le 22 à 23 h 30 (Paris), déplacée au 23 à 00 h 15.
      reservation('later', '2026-12-22T22:30:00Z', '2026-12-22T23:15:00Z'),
      // Demandée le 23 à 00 h 10, avancée au 22 à 23 h 50.
      reservation('earlier', '2026-12-22T23:10:00Z', '2026-12-22T22:50:00Z'),
    ];
    expect(await day('2026-12-22')).toEqual(['earlier']);
    expect(await day('2026-12-23')).toEqual(['later']);
  });

  it('garde une ancienne ligne sans startsAt à son heure demandée, sans la réécrire', async () => {
    table = [reservation('legacy', '2026-12-22T19:00:00Z', null)];
    const rows = await ReservationService.findDaySnapshot('rest_a', '2026-12-22');
    expect(rows.map((row) => [row.id, row.startsAt])).toEqual([['legacy', null]]);
  });

  it('prend le jour civil du restaurant, pas celui du serveur', async () => {
    timezone = 'Asia/Tokyo';
    table = [
      reservation('tokyo_22', '2026-12-21T15:00:00Z'), // 22 à 00 h 00 à Tokyo
      reservation('tokyo_23', '2026-12-22T15:00:00Z'), // 23 à 00 h 00 à Tokyo
    ];
    expect(await day('2026-12-22')).toEqual(['tokyo_22']);
  });

  it.each([
    // Passage à l'heure d'été : le 28 mars 2027 dure 23 h à Paris.
    ['2027-03-28', '2027-03-27T23:00:00Z', '2027-03-28T21:59:00Z', '2027-03-28T22:00:00Z'],
    // Retour à l'heure d'hiver : le 25 octobre 2026 dure 25 h.
    ['2026-10-25', '2026-10-24T22:00:00Z', '2026-10-25T22:59:00Z', '2026-10-25T23:00:00Z'],
  ])('borne le %s en [début, lendemain[', async (date, first, last, next) => {
    table = [reservation('first', first), reservation('last', last), reservation('next', next)];
    expect(await day(date)).toEqual(['first', 'last']);
  });

  it('rend plus de 50 lignes, sans doublon, triées sur le créneau effectif', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 17, minute)).toISOString();
    // Demandées dans un ordre, déplacées dans l'ordre inverse.
    table = Array.from({ length: 120 }, (_, index) =>
      reservation(`r${String(index).padStart(3, '0')}`, at(index), at(119 - index)),
    );
    const ids = await day('2026-12-22');
    expect(ids).toHaveLength(120);
    expect(new Set(ids).size).toBe(120);
    expect(ids[0]).toBe('r119');
    expect(ids[119]).toBe('r000');
  });

  it('ne lit que l’établissement demandé', async () => {
    table = [
      reservation('mine', '2026-12-22T19:00:00Z'),
      reservation('other', '2026-12-22T19:00:00Z', '2026-12-22T19:00:00Z', 'rest_b'),
    ];
    expect(await day('2026-12-22')).toEqual(['mine']);
  });
});
