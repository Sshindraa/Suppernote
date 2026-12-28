import { describe, expect, it, vi } from 'vitest';
import {
  parseServiceBookRestaurantAllowlist,
  runDueServiceBookCaptures,
} from '../service-book-memory.capture';
import { runServiceBookMemoryJob } from '../service-book-memory.runner';
import { FakeServiceBookPrisma, restaurantFixture } from './fixtures';

// Formats réels : UUID (`@default(uuid())`) ou organisation Clerk (`auth.routes.ts`, `id: orgId`).
const HOUSE_A = '0b9a2c1e-4f6d-4a8b-9c3e-1d2f3a4b5c6d';
const HOUSE_B = 'org_2pZrTa91BcDeFgHiJkLmNoPqRsT';
const HOUSE_CLOSED = '7c1d9e42-8a35-4b61-a0f7-5e9b2c8d4f10';
// Jeudi 24 décembre 2026 16:00 à Paris : J−1 du service du vendredi 25.
const DUE = new Date('2026-12-24T15:00:00.000Z');
const NOT_DUE = new Date('2026-12-24T12:00:00.000Z');

function world() {
  const fake = new FakeServiceBookPrisma({
    restaurants: [
      restaurantFixture({ id: HOUSE_A }),
      restaurantFixture({ id: HOUSE_B }),
      restaurantFixture({ id: HOUSE_CLOSED, siteStatus: 'ARCHIVED' }),
    ],
    reservations: [],
  });
  const restaurantReads = vi.spyOn(fake.restaurant, 'findMany');
  return { fake, restaurantReads };
}

const UNUSABLE: Array<[string, string | undefined]> = [
  ['absente', undefined],
  ['vide', ''],
  ['espaces seuls', '   '],
  ['séparateurs seuls', ' , ,, '],
  ['joker', '*'],
  ['joker parmi des identifiants', `${HOUSE_A},*`],
  ['mot « all »', 'all'],
  ['mauvais séparateur', `${HOUSE_A};${HOUSE_B}`],
  ['guillemets', `"${HOUSE_A}"`],
  ['identifiant tronqué', HOUSE_A.slice(0, 20)],
  ['un seul invalide parmi des valides', `${HOUSE_A},rest-a`],
];

describe('liste blanche de la collecte : fermée par défaut', () => {
  it.each(UNUSABLE)('liste %s : aucune lecture, même flag actif', async (_label, raw) => {
    const { fake, restaurantReads } = world();
    const result = await runServiceBookMemoryJob({
      prisma: fake as never,
      enabled: true,
      withdrawnRestaurantIdsRaw: '',
      restaurantIdsRaw: raw,
      clock: () => DUE,
    });
    expect(restaurantReads).not.toHaveBeenCalled();
    expect(fake.reservationReadCount).toBe(0);
    expect(fake.snapshots).toHaveLength(0);
    expect(result).toEqual({ skipped: true, reason: 'UNUSABLE_ALLOWLIST' });
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['[]', []],
    ['joker', ['*']],
    ['chaîne au lieu d’une liste', HOUSE_A],
    ['entrée non textuelle', [HOUSE_A, 42]],
  ])('appel direct avec %s : refusé avant toute lecture', async (_label, restaurantIds) => {
    const { fake, restaurantReads } = world();
    await expect(
      runDueServiceBookCaptures({
        prisma: fake as never,
        restaurantIds: restaurantIds as string[],
        clock: () => DUE,
      }),
    ).rejects.toThrow('SERVICE_BOOK_ALLOWLIST_UNUSABLE');
    expect(restaurantReads).not.toHaveBeenCalled();
    expect(fake.snapshots).toHaveLength(0);
  });

  it('flag éteint : rien ne s’exécute, même avec une liste valide', async () => {
    const { fake, restaurantReads } = world();
    const result = await runServiceBookMemoryJob({
      prisma: fake as never,
      enabled: false,
      restaurantIdsRaw: HOUSE_A,
      clock: () => DUE,
    });
    expect(result).toEqual({ skipped: true, reason: 'DISABLED' });
    expect(restaurantReads).not.toHaveBeenCalled();
    expect(fake.reservationReadCount).toBe(0);
  });

  it('liste valide : dédupliquée, limitée aux établissements actifs indiqués', async () => {
    const raw = ` ${HOUSE_A} ,, ${HOUSE_A}, ${HOUSE_CLOSED} `;
    expect(parseServiceBookRestaurantAllowlist(raw)).toEqual([HOUSE_A, HOUSE_CLOSED]);
    const { fake } = world();
    const result = await runServiceBookMemoryJob({
      prisma: fake as never,
      enabled: true,
      withdrawnRestaurantIdsRaw: '',
      restaurantIdsRaw: raw,
      clock: () => DUE,
    });
    expect(result).toMatchObject({ skipped: false, restaurants: 1, captured: 1 });
    expect(fake.snapshots.map((row) => row.restaurantId)).toEqual([HOUSE_A]);
  });

  it('accepte les deux formats réels d’identifiant', () => {
    expect(parseServiceBookRestaurantAllowlist(`${HOUSE_A},${HOUSE_B}`)).toEqual([
      HOUSE_A,
      HOUSE_B,
    ]);
  });

  it('distingue « aucun service arrivé à échéance » et « aucun établissement actif trouvé »', async () => {
    const run = (restaurantIdsRaw: string, now: Date) =>
      runServiceBookMemoryJob({
        prisma: world().fake as never,
        enabled: true,
        withdrawnRestaurantIdsRaw: '',
        restaurantIdsRaw,
        clock: () => now,
      });
    expect(await run(HOUSE_A, NOT_DUE)).toMatchObject({ skipped: false, idle: 'NO_SERVICE_DUE' });
    expect(await run(HOUSE_CLOSED, DUE)).toMatchObject({ idle: 'NO_ACTIVE_RESTAURANT' });
    expect(await run(HOUSE_A, DUE)).toMatchObject({ captured: 1, idle: null });
  });
});
