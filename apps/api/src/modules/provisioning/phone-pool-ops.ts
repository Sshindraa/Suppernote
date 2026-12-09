import telnyx from '../../shared/telnyx/client';
import { checkPhoneLine } from '../../shared/health/watchtower';
import { db } from '../../shared/db/client';

type PoolStatus = 'FREE' | 'ASSIGNED' | 'QUARANTINE';

interface PoolRow {
  id?: string;
  phoneNumber: string;
  telnyxPhoneNumberId: string | null;
  status: string;
  restaurantId: string | null;
  quarantineReason: string | null;
  assignedAt?: Date | null;
  createdAt?: Date;
}

interface ImportedRestaurant {
  id: string;
  phoneNumber: string;
  telnyxPhoneNumberId: string | null;
  createdAt: Date;
}

export interface PoolDb {
  telnyxNumber: {
    findMany(args: object): Promise<PoolRow[]>;
    findUnique(args: object): Promise<PoolRow | null>;
    upsert(args: object): Promise<unknown>;
    updateMany(args: object): Promise<{ count: number }>;
    create(args: object): Promise<unknown>;
  };
  restaurant: {
    findFirst(args: object): Promise<{ id: string } | null>;
    findMany(args: object): Promise<ImportedRestaurant[]>;
  };
  $transaction<T>(operation: (tx: PoolDb) => Promise<T>): Promise<T>;
  $disconnect(): Promise<void>;
}

export type PoolCommand =
  | { command: 'status'; check: boolean }
  | { command: 'add'; phoneNumbers: string[]; confirmProduction: boolean }
  | { command: 'release'; phoneNumber: string; confirmProduction: boolean }
  | { command: 'import-assigned'; confirmProduction: boolean };

interface TelnyxPhone {
  id: string;
  phone_number: string;
  status: string;
}

export interface PoolDependencies {
  db: PoolDb;
  databaseUrl?: string;
  connectionId?: string;
  findTelnyxNumber(phoneNumber: string): Promise<TelnyxPhone | null>;
  linkTelnyxNumber(phoneNumberId: string, connectionId: string): Promise<void>;
  checkLine(phoneNumberId: string): Promise<{ ok: boolean; reason?: string }>;
  write(text: string): void;
}

const PHONE_NUMBER_RE = /^\+[1-9]\d{9,14}$/;
const TELNYX_TIMEOUT_MS = 8_000;

export function parsePoolArgs(args: string[]): PoolCommand {
  const normalizedArgs = args[0] === '--' ? args.slice(1) : args;
  const [command, ...rest] = normalizedArgs;
  if (!command) throw new Error('Commande requise : status, add, release ou import-assigned.');

  if (command === 'status') {
    if (rest.some((arg) => arg !== '--check')) throw new Error('Option inconnue pour status.');
    if (rest.filter((arg) => arg === '--check').length > 1) {
      throw new Error('Option --check dupliquée.');
    }
    return { command, check: rest.includes('--check') };
  }

  const confirmProduction = rest.includes('--confirm-production');
  const values = rest.filter((arg) => arg !== '--confirm-production');
  if (values.some((arg) => arg.startsWith('--'))) throw new Error('Option inconnue.');

  if (command === 'add') {
    if (values.length === 0) throw new Error('Indiquez au moins un numéro E.164 à ajouter.');
    for (const phoneNumber of values) {
      if (!PHONE_NUMBER_RE.test(phoneNumber)) {
        throw new Error(`Numéro E.164 invalide : ${phoneNumber}`);
      }
    }
    return { command, phoneNumbers: values, confirmProduction };
  }

  if (command === 'release') {
    if (values.length !== 1 || !PHONE_NUMBER_RE.test(values[0])) {
      throw new Error('release attend exactement un numéro E.164.');
    }
    return { command, phoneNumber: values[0], confirmProduction };
  }

  if (command === 'import-assigned') {
    if (values.length !== 0) throw new Error('import-assigned n’accepte aucun argument.');
    return { command, confirmProduction };
  }

  throw new Error(`Commande inconnue : ${command}`);
}

export function assertWriteTarget(
  databaseUrl: string | undefined,
  confirmProduction: boolean,
): void {
  if (!databaseUrl?.trim())
    throw new Error('DATABASE_URL est requis pour une commande d’écriture.');

  let host: string;
  try {
    host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    throw new Error('DATABASE_URL est invalide : impossible de vérifier la cible.');
  }

  if (!['localhost', '127.0.0.1'].includes(host) && !confirmProduction) {
    throw new Error(
      `Refus d’écrire sur l’hôte ${host} : ajoutez --confirm-production pour confirmer cette cible.`,
    );
  }
}

function defaultDependencies(): PoolDependencies {
  const telnyxClient = telnyx as unknown as {
    phoneNumbers: {
      update(phoneNumberId: string, params: { connection_id: string }): Promise<unknown>;
    };
  };
  return {
    db: db as unknown as PoolDb,
    databaseUrl: process.env.DATABASE_URL,
    connectionId: process.env.TELNYX_CONNECTION_ID,
    findTelnyxNumber: async (phoneNumber) => {
      const apiKey = process.env.TELNYX_API_KEY;
      if (!apiKey) throw new Error('TELNYX_API_KEY est requis pour ajouter un numéro.');
      const base = process.env.TELNYX_API_URL ?? 'https://api.telnyx.com';
      const url = new URL('/v2/phone_numbers', base);
      url.searchParams.set('filter[phone_number]', phoneNumber);
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(TELNYX_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`La vérification Telnyx a échoué (HTTP ${response.status}).`);
      }
      const payload = (await response.json()) as { data?: TelnyxPhone[] };
      return (payload.data ?? []).find((number) => number.phone_number === phoneNumber) ?? null;
    },
    linkTelnyxNumber: async (phoneNumberId, connectionId) => {
      await telnyxClient.phoneNumbers.update(phoneNumberId, { connection_id: connectionId });
    },
    checkLine: (phoneNumberId) => checkPhoneLine(phoneNumberId, process.env.API_URL ?? ''),
    write: (text) => process.stdout.write(`${text}\n`),
  };
}

function assertFreeNumber(row: PoolRow | null, phoneNumber: string): void {
  if (row && (row.status !== 'FREE' || row.restaurantId !== null)) {
    throw new Error(`Le numéro ${phoneNumber} est déjà attribué ou en quarantaine.`);
  }
}

async function addNumber(phoneNumber: string, dependencies: PoolDependencies): Promise<void> {
  if (!dependencies.connectionId) {
    throw new Error(
      'TELNYX_CONNECTION_ID est absent : impossible de relier le numéro à l’application d’appel.',
    );
  }

  // tenant-scoping: global — vérifier le numéro E.164 unique avant de l'associer à un restaurant.
  const existingRestaurant = await dependencies.db.restaurant.findFirst({
    where: { phoneNumber },
    select: { id: true },
  });
  if (existingRestaurant) {
    throw new Error(`Le numéro ${phoneNumber} est déjà utilisé par un restaurant.`);
  }

  // tenant-scoping: global — recherche par téléphone unique dans l'inventaire Suppernote.
  const existingPoolNumber = await dependencies.db.telnyxNumber.findUnique({
    where: { phoneNumber },
    select: { status: true, restaurantId: true },
  });
  assertFreeNumber(existingPoolNumber, phoneNumber);

  const telnyxNumber = await dependencies.findTelnyxNumber(phoneNumber);
  if (!telnyxNumber || telnyxNumber.phone_number !== phoneNumber) {
    throw new Error(`Le numéro ${phoneNumber} est introuvable dans Telnyx.`);
  }
  if (telnyxNumber.status !== 'active') {
    throw new Error(`Le numéro ${phoneNumber} n’est pas actif dans Telnyx.`);
  }

  await dependencies.linkTelnyxNumber(telnyxNumber.id, dependencies.connectionId);
  await dependencies.db.$transaction(async (tx) => {
    // tenant-scoping: global — vérifier atomiquement le numéro E.164 unique avant l'upsert.
    const restaurant = await tx.restaurant.findFirst({
      where: { phoneNumber },
      select: { id: true },
    });
    if (restaurant) {
      throw new Error(`Le numéro ${phoneNumber} est déjà utilisé par un restaurant.`);
    }
    // tenant-scoping: global — unicité E.164 dans le pool interne.
    const poolNumber = await tx.telnyxNumber.findUnique({
      where: { phoneNumber },
      select: { status: true, restaurantId: true },
    });
    assertFreeNumber(poolNumber, phoneNumber);
    // tenant-scoping: global — écrit dans l'inventaire de plateforme sur la clé E.164 unique.
    await tx.telnyxNumber.upsert({
      where: { phoneNumber },
      create: {
        phoneNumber,
        telnyxPhoneNumberId: telnyxNumber.id,
        status: 'FREE',
      },
      update: { telnyxPhoneNumberId: telnyxNumber.id },
    });
  });
}

export async function executePoolCommand(
  command: PoolCommand,
  dependencies: PoolDependencies = defaultDependencies(),
): Promise<void> {
  if (command.command === 'status') {
    // tenant-scoping: global — status affiche tout l'inventaire réservé de la plateforme.
    const numbers = await dependencies.db.telnyxNumber.findMany({
      select: {
        phoneNumber: true,
        telnyxPhoneNumberId: true,
        status: true,
        restaurantId: true,
        quarantineReason: true,
      },
      orderBy: [{ status: 'asc' }, { phoneNumber: 'asc' }],
    });
    const counts: Record<PoolStatus, number> = { FREE: 0, ASSIGNED: 0, QUARANTINE: 0 };
    for (const number of numbers) {
      if (number.status in counts) counts[number.status as PoolStatus] += 1;
    }
    dependencies.write('phoneNumber | status | restaurantId | quarantineReason');
    for (const number of numbers) {
      dependencies.write(
        `${number.phoneNumber} | ${number.status} | ${number.restaurantId ?? '-'} | ${number.quarantineReason ?? '-'}`,
      );
    }
    dependencies.write(
      `Total: FREE=${counts.FREE}, ASSIGNED=${counts.ASSIGNED}, QUARANTINE=${counts.QUARANTINE}`,
    );

    if (command.check) {
      for (const number of numbers.filter((item) => item.status === 'FREE')) {
        if (!number.telnyxPhoneNumberId) {
          dependencies.write(`${number.phoneNumber} | check=error | identifiant Telnyx absent`);
          continue;
        }
        const check = await dependencies.checkLine(number.telnyxPhoneNumberId);
        dependencies.write(
          `${number.phoneNumber} | check=${check.ok ? 'ok' : 'error'}${check.reason ? ` | ${check.reason}` : ''}`,
        );
      }
    }
    return;
  }

  assertWriteTarget(dependencies.databaseUrl, command.confirmProduction);

  if (command.command === 'add') {
    for (const phoneNumber of command.phoneNumbers) {
      await addNumber(phoneNumber, dependencies);
      dependencies.write(`${phoneNumber} | ajouté au pool (FREE)`);
    }
    return;
  }

  if (command.command === 'release') {
    const result = await dependencies.db.telnyxNumber.updateMany({
      where: { phoneNumber: command.phoneNumber, status: 'QUARANTINE', restaurantId: null },
      data: { status: 'FREE', quarantineReason: null, activationAttempts: 0 },
    });
    if (result.count !== 1) {
      throw new Error('release autorise uniquement une ligne QUARANTINE sans restaurant associé.');
    }
    dependencies.write(`${command.phoneNumber} | libéré (FREE)`);
    return;
  }

  // tenant-scoping: global — backfill des lignes Telnyx historiques, toutes organisations confondues.
  const restaurants = await dependencies.db.restaurant.findMany({
    where: { telnyxPhoneNumberId: { not: null } },
    select: { id: true, phoneNumber: true, telnyxPhoneNumberId: true, createdAt: true },
  });
  let imported = 0;
  let skipped = 0;
  for (const restaurant of restaurants) {
    const telnyxPhoneNumberId = restaurant.telnyxPhoneNumberId;
    if (!telnyxPhoneNumberId || !PHONE_NUMBER_RE.test(restaurant.phoneNumber)) {
      skipped += 1;
      continue;
    }
    const outcome = await dependencies.db.$transaction(async (tx) => {
      const existing = await tx.telnyxNumber.findUnique({
        where: { phoneNumber: restaurant.phoneNumber },
        select: { status: true, restaurantId: true, telnyxPhoneNumberId: true },
      });
      if (
        existing?.status === 'ASSIGNED' &&
        existing.restaurantId === restaurant.id &&
        existing.telnyxPhoneNumberId === telnyxPhoneNumberId
      ) {
        return 'existing';
      }
      if (existing) {
        throw new Error(
          'Import interrompu : une entrée du pool entre en conflit avec le restaurant.',
        );
      }
      // tenant-scoping: global — détecter un ID Telnyx déjà utilisé dans le pool partagé.
      const existingTelnyxId = await tx.telnyxNumber.findUnique({
        where: { telnyxPhoneNumberId },
        select: { phoneNumber: true },
      });
      if (existingTelnyxId) {
        throw new Error(
          'Import interrompu : cet identifiant Telnyx est déjà présent dans le pool.',
        );
      }
      await tx.telnyxNumber.create({
        data: {
          phoneNumber: restaurant.phoneNumber,
          telnyxPhoneNumberId,
          status: 'ASSIGNED',
          restaurantId: restaurant.id,
          assignedAt: restaurant.createdAt,
        },
      });
      return 'imported';
    });
    if (outcome === 'imported') imported += 1;
    else skipped += 1;
  }
  dependencies.write(
    `Import terminé : ${imported} importé(s), ${skipped} déjà présent(s) ou ignoré(s).`,
  );
}

export async function runPhonePoolCli(args: string[]): Promise<void> {
  await executePoolCommand(parsePoolArgs(args));
}
