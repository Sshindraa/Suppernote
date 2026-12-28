import { describe, expect, it } from 'vitest';
import { addDaysToDateKey } from '../../../shared/timezone/restaurant-day';
import { purgeServiceBookSnapshots } from '../service-book-memory.purge';
import { runServiceBookMemoryJob, runServiceBookPurgeJob } from '../service-book-memory.runner';
import { FakeServiceBookPrisma, restaurantFixture, snapshotFixture } from './fixtures';

const MAISON = 'org_maison';
const TEMOIN = 'org_temoin';
const SERVICE = '2026-08-21';
const releve = (restaurantId: string, operatingDate: string) =>
  snapshotFixture({ restaurantId, operatingDate, serviceId: 'svc', deadline: 'J_MINUS_2' });
const monde = (timezone = 'Europe/Paris') =>
  new FakeServiceBookPrisma({
    restaurants: [
      restaurantFixture({ id: MAISON, timezone }),
      restaurantFixture({ id: TEMOIN }),
      restaurantFixture({ id: 'org_vide' }),
    ],
    snapshots: [releve(MAISON, SERVICE), releve(TEMOIN, '2026-12-25')],
  });
const purger = (fake: FakeServiceBookPrisma, now: Date, retraits = '') =>
  purgeServiceBookSnapshots({ prisma: fake as never, now, withdrawnRestaurantIdsRaw: retraits });
const reste = (fake: FakeServiceBookPrisma) => fake.snapshots.map((row) => row.restaurantId);

describe('purge des relevés', () => {
  it.each([
    [125, false],
    [126, false],
    [127, true],
  ])('%i jours après le service : effacé = %s', async (jours, efface) => {
    const fake = monde();
    // Midi UTC : le même jour à Paris.
    const now = new Date(`${addDaysToDateKey(SERVICE, jours)}T12:00:00.000Z`);
    expect((await purger(fake, now)).restaurants).toEqual(
      efface ? [{ restaurantId: MAISON, reason: 'EXPIRED', concerned: 1, kept: 0 }] : [],
    );
    expect(reste(fake)).toEqual(efface ? [TEMOIN] : [MAISON, TEMOIN]);
    expect((await purger(fake, now)).restaurants).toEqual([]);
  });

  it('compte les jours à l’heure de l’établissement', async () => {
    // 23 h 30 UTC au 126e jour : déjà le 127e à Paris, encore le 126e à La Martinique.
    const now = new Date(`${addDaysToDateKey(SERVICE, 126)}T23:30:00.000Z`);
    const paris = monde();
    const martinique = monde('America/Martinique');
    await purger(paris, now);
    await purger(martinique, now);
    expect(reste(paris)).toEqual([TEMOIN]);
    expect(reste(martinique)).toEqual([MAISON, TEMOIN]);
  });

  it('un retrait efface tout, quel que soit l’âge, et rien chez les autres', async () => {
    const fake = monde();
    const now = new Date(`${SERVICE}T12:00:00.000Z`);
    expect((await purger(fake, now, MAISON)).restaurants).toEqual([
      { restaurantId: MAISON, reason: 'WITHDRAWN', concerned: 1, kept: 0 },
    ]);
    expect(reste(fake)).toEqual([TEMOIN]);
  });

  it.each([',', '*', `${MAISON},rest-a`])(
    'retraits illisibles « %s » : rien n’est effacé ni relevé',
    async (retraits) => {
      const fake = monde();
      await expect(purger(fake, new Date('2028-01-01'), retraits)).rejects.toThrow(
        'SERVICE_BOOK_WITHDRAWN_LIST_UNUSABLE',
      );
      expect(fake.snapshots).toHaveLength(2);
      expect(
        await runServiceBookMemoryJob({
          prisma: fake as never,
          enabled: true,
          restaurantIdsRaw: TEMOIN,
          withdrawnRestaurantIdsRaw: retraits,
        }),
      ).toEqual({ skipped: true, reason: 'UNUSABLE_ALLOWLIST' });
    },
  );

  it('un retrait l’emporte sur la liste d’autorisation', async () => {
    const fake = monde();
    fake.snapshots = [];
    // Jeudi 24 décembre 2026, 16 h à Paris : J−1 du vendredi.
    const relever = (withdrawnRestaurantIdsRaw: string) =>
      runServiceBookMemoryJob({
        prisma: fake as never,
        enabled: true,
        restaurantIdsRaw: `${MAISON},${TEMOIN}`,
        withdrawnRestaurantIdsRaw,
        clock: () => new Date('2026-12-24T15:00:00.000Z'),
      });
    await relever(MAISON);
    expect(reste(fake)).toEqual([TEMOIN]);
    expect(await relever(`${MAISON},${TEMOIN}`)).toMatchObject({ skipped: true });
  });

  it.each([
    ['passage à l’heure d’hiver', '2026-10-25'],
    ['passage à l’heure d’été', '2027-03-28'],
  ])('%s : la limite suit le jour local, pas 24 heures', async (_, jour) => {
    const fake = monde();
    fake.snapshots = [releve(MAISON, addDaysToDateKey(jour, -127))];
    // La veille à 23 h 59 (Paris) le relevé a 126 jours ; à 00 h 00 il en a 127.
    const minuit = new Date(`${addDaysToDateKey(jour, -1)}T21:59:00.000Z`);
    const decalage = jour === '2027-03-28' ? 60 * 60_000 : 0;
    const avant = new Date(minuit.getTime() + decalage);
    expect((await purger(fake, avant)).restaurants).toEqual([]);
    expect((await purger(fake, new Date(avant.getTime() + 60_000))).restaurants).toHaveLength(1);
  });

  it('simule sans effacer, avec les mêmes volumes que la suppression', async () => {
    const fake = monde();
    const now = new Date('2028-01-01T12:00:00.000Z');
    const job = (mode: 'off' | 'simulate' | 'delete') =>
      runServiceBookPurgeJob({
        prisma: fake as never,
        mode,
        withdrawnRestaurantIdsRaw: '',
        clock: () => now,
      });
    expect(await job('off')).toEqual({ skipped: true, reason: 'DISABLED' });
    const prevu = await job('simulate');
    expect(fake.snapshots).toHaveLength(2);
    expect(await job('delete')).toEqual({ ...prevu, mode: 'delete' });
    expect(fake.snapshots).toHaveLength(0);
  });

  it('un établissement en échec n’arrête pas les autres, la reprise le termine', async () => {
    const fake = monde();
    const effacer = fake.serviceBookSnapshot.deleteMany;
    fake.serviceBookSnapshot.deleteMany = async (args) => {
      if (args.where?.restaurantId === MAISON) throw new Error('coupure');
      return effacer(args);
    };
    const job = () =>
      runServiceBookPurgeJob({
        prisma: fake as never,
        mode: 'delete',
        withdrawnRestaurantIdsRaw: '',
        clock: () => new Date('2028-01-01T12:00:00.000Z'),
      });
    await expect(job()).rejects.toThrow('SERVICE_BOOK_PURGE_INCOMPLETE');
    expect(reste(fake)).toEqual([MAISON]);
    fake.serviceBookSnapshot.deleteMany = effacer;
    expect(await job()).toMatchObject({ restaurants: [{ restaurantId: MAISON }], failed: [] });
    expect(reste(fake)).toEqual([]);
  });

  it('liste des retraits absente : ni purge ni collecte, on ignore qui est retiré', async () => {
    const fake = monde();
    await expect(runServiceBookPurgeJob({ prisma: fake as never, mode: 'delete' })).rejects.toThrow(
      'SERVICE_BOOK_WITHDRAWN_LIST_UNUSABLE',
    );
    expect(fake.snapshots).toHaveLength(2);
    expect(
      await runServiceBookMemoryJob({
        prisma: fake as never,
        enabled: true,
        restaurantIdsRaw: TEMOIN,
      }),
    ).toEqual({ skipped: true, reason: 'UNUSABLE_ALLOWLIST' });
  });
});
