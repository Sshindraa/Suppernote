import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { reserveLine } from '../phone-pool.service';
import {
  executePoolCommand,
  parsePoolArgs,
  type PoolDb,
  type PoolDependencies,
} from '../phone-pool-ops';

const url = process.env.PHONE_POOL_TEST_DATABASE_URL;
let prisma: PrismaClient;
const restaurantIds: string[] = [];
const phoneNumbers: string[] = [];
const phoneNumberPrefix = randomInt(1_000, 9_999) * 10_000;
let phoneNumberSequence = 0;

// This suite must only use its dedicated local PostgreSQL database.
if (url) {
  const target = new URL(url);
  if (
    !['127.0.0.1', 'localhost'].includes(target.hostname) ||
    target.pathname !== '/sokar_phone_pool'
  ) {
    throw new Error('Phone pool integration tests require the dedicated local database');
  }
}

function fakeE164(): string {
  const phoneNumber = `+339${phoneNumberPrefix + phoneNumberSequence++}`;
  phoneNumbers.push(phoneNumber);
  return phoneNumber;
}

async function createRestaurant(): Promise<string> {
  const restaurant = await prisma.restaurant.create({
    data: {
      name: 'Phone pool integration',
      managerPhone: '',
      managerEmail: '',
      phoneNumber: `+000phonepool-${randomUUID()}`,
      openingHours: {},
      provisioningStatus: 'PENDING',
    },
    select: { id: true },
  });
  restaurantIds.push(restaurant.id);
  return restaurant.id;
}

async function createFreeNumber(): Promise<string> {
  const phoneNumber = fakeE164();
  await prisma.telnyxNumber.create({
    data: {
      phoneNumber,
      telnyxPhoneNumberId: `tnx-test-${randomUUID()}`,
      status: 'FREE',
    },
  });
  return phoneNumber;
}

describe.skipIf(!url)('phone pool — real PostgreSQL transactions', () => {
  beforeAll(async () => {
    const actual = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
    prisma = new actual.PrismaClient({ datasources: { db: { url: url! } } });
    await prisma.$connect();
  });

  afterEach(async () => {
    if (phoneNumbers.length > 0) {
      await prisma.telnyxNumber.deleteMany({ where: { phoneNumber: { in: phoneNumbers } } });
      phoneNumbers.length = 0;
    }
    if (restaurantIds.length > 0) {
      await prisma.telnyxNumber.deleteMany({ where: { restaurantId: { in: restaurantIds } } });
      await prisma.restaurant.deleteMany({ where: { id: { in: restaurantIds } } });
      restaurantIds.length = 0;
    }
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('réserve 20 lignes distinctes lors de 20 transactions concurrentes', async () => {
    const restaurants = await Promise.all(Array.from({ length: 20 }, createRestaurant));
    const lines = await Promise.all(Array.from({ length: 20 }, createFreeNumber));

    const results = await Promise.all(
      restaurants.map((restaurantId) => prisma.$transaction((tx) => reserveLine(tx, restaurantId))),
    );
    const assigned = results.flatMap((result) => (result.line ? [result.line.phoneNumber] : []));

    expect(new Set(assigned).size).toBe(20);
    expect(new Set(lines).size).toBe(20);
    expect(
      await prisma.telnyxNumber.count({ where: { phoneNumber: { in: lines }, status: 'FREE' } }),
    ).toBe(0);
    expect(
      await prisma.telnyxNumber.count({
        where: { phoneNumber: { in: lines }, status: 'ASSIGNED' },
      }),
    ).toBe(20);
  });

  it('ne réserve qu’une ligne sur deux restaurants concurrents avec un pool à une ligne', async () => {
    const restaurants = await Promise.all([createRestaurant(), createRestaurant()]);
    const phoneNumber = await createFreeNumber();

    const results = await Promise.all(
      restaurants.map((restaurantId) => prisma.$transaction((tx) => reserveLine(tx, restaurantId))),
    );
    expect(results.filter((result) => result.line !== null)).toHaveLength(1);
    expect(results.filter((result) => result.reason === 'POOL_EMPTY')).toHaveLength(1);
    expect(await prisma.telnyxNumber.count({ where: { phoneNumber, status: 'ASSIGNED' } })).toBe(1);
  });

  it('répéter la réservation pour le même restaurant retourne sa ligne sans en consommer une autre', async () => {
    const restaurantId = await createRestaurant();
    const lines = [await createFreeNumber(), await createFreeNumber()];

    const first = await prisma.$transaction((tx) => reserveLine(tx, restaurantId));
    const replay = await prisma.$transaction((tx) => reserveLine(tx, restaurantId));

    expect(first.line?.phoneNumber).toBe(replay.line?.phoneNumber);
    expect(replay.skipped).toBe(true);
    expect(
      await prisma.telnyxNumber.count({ where: { phoneNumber: { in: lines }, status: 'FREE' } }),
    ).toBe(1);
  });

  it('sérialise deux réservations concurrentes pour le même restaurant', async () => {
    const restaurantId = await createRestaurant();
    const lines = [await createFreeNumber(), await createFreeNumber()];

    const results = await Promise.all([
      prisma.$transaction((tx) => reserveLine(tx, restaurantId)),
      prisma.$transaction((tx) => reserveLine(tx, restaurantId)),
    ]);
    const assigned = results.flatMap((result) => (result.line ? [result.line.phoneNumber] : []));

    expect(assigned).toHaveLength(2);
    expect(new Set(assigned).size).toBe(1);
    expect(
      await prisma.telnyxNumber.count({ where: { phoneNumber: { in: lines }, status: 'FREE' } }),
    ).toBe(1);
  });

  it('pool vide garde le restaurant créé en attente sans numéro provisoire prédit', async () => {
    const restaurantId = await createRestaurant();

    const result = await prisma.$transaction((tx) => reserveLine(tx, restaurantId));
    const restaurant = await prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { phoneNumber: true, provisioningStatus: true, onboardingTasks: true },
    });

    expect(result).toMatchObject({ line: null, reason: 'POOL_EMPTY' });
    expect(restaurant).toMatchObject({
      phoneNumber: expect.stringMatching(/^\+000phonepool-/),
      provisioningStatus: 'LINE_PENDING',
    });
    expect(restaurant?.onboardingTasks).toMatchObject({
      phone: { metadata: { lineStatus: { state: 'pending', reason: 'POOL_EMPTY' } } },
    });
  });

  it('exécute status puis add sur Postgres local avec Telnyx simulé', async () => {
    const phoneNumber = fakeE164();
    const telnyxPhoneNumberId = `tnx-cli-test-${randomUUID()}`;
    const output: string[] = [];
    const linkTelnyxNumber = vi.fn(async () => undefined);
    const dependencies: PoolDependencies = {
      db: prisma as unknown as PoolDb,
      databaseUrl: url,
      connectionId: 'connection-test',
      findTelnyxNumber: vi.fn(async (requestedPhoneNumber) => ({
        id: telnyxPhoneNumberId,
        phone_number: requestedPhoneNumber,
        status: 'active',
      })),
      linkTelnyxNumber,
      checkLine: vi.fn(async () => ({ ok: true })),
      write: (line) => output.push(line),
    };

    await executePoolCommand(parsePoolArgs(['status']), dependencies);
    expect(output).toContain('Total: FREE=0, ASSIGNED=0, QUARANTINE=0');

    await executePoolCommand(parsePoolArgs(['add', phoneNumber]), dependencies);

    const stored = await prisma.telnyxNumber.findUnique({ where: { phoneNumber } });
    expect(stored).toMatchObject({
      phoneNumber,
      telnyxPhoneNumberId,
      status: 'FREE',
      restaurantId: null,
    });
    expect(linkTelnyxNumber).toHaveBeenCalledWith(telnyxPhoneNumberId, 'connection-test');
  });

  it('applique les contraintes uniques phoneNumber et restaurantId en Postgres', async () => {
    const restaurantId = await createRestaurant();
    const phoneNumber = await createFreeNumber();
    const restaurantAssignedNumber = fakeE164();
    await prisma.telnyxNumber.create({
      data: {
        phoneNumber: restaurantAssignedNumber,
        telnyxPhoneNumberId: `tnx-test-${randomUUID()}`,
        status: 'ASSIGNED',
        restaurantId,
      },
    });

    await expect(
      prisma.telnyxNumber.create({
        data: {
          phoneNumber,
          telnyxPhoneNumberId: `tnx-test-${randomUUID()}`,
          status: 'FREE',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await expect(
      prisma.telnyxNumber.create({
        data: {
          phoneNumber: fakeE164(),
          telnyxPhoneNumberId: `tnx-test-${randomUUID()}`,
          status: 'ASSIGNED',
          restaurantId,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
