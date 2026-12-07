/**
 * Rattrapage des relances de renvoi d'appel (J+1 / J+3 / J+7) pour les essais démarrés avant la
 * livraison de la carte 3/3a. Sans lui, seuls les restaurants qui touchent encore leur parcours
 * d'onboarding (PATCH `/restaurant/onboarding`) voient leurs trois jobs réarmés.
 *
 * Usage :
 *   pnpm --filter @suppernote/api exec tsx scripts/forwarding-relances/backfill.ts
 *   pnpm --filter @suppernote/api exec tsx scripts/forwarding-relances/backfill.ts --apply
 *
 * Dry-run par défaut : aucun job n'est créé. La sortie ne contient que des `restaurantId`, des
 * paliers et des délais — jamais un numéro de téléphone ni une adresse e-mail.
 *
 * ⚠️ `--apply` EN PRODUCTION EST INTERDIT SANS GO EXPLICITE DE HAMZA : il enfile de vrais e-mails.
 * En production, le script refuse `--apply` sans `FORWARDING_RELANCE_BACKFILL_CONFIRM=1`, qui ne
 * doit être posé qu'après ce GO. Sur staging et en local, `--apply` reste utilisable.
 *
 * Sélection : ancre d'essai non nulle (`onboardingCompletedAt ?? onboardingActivatedAt`), renvoi
 * jamais vérifié (`forwardingVerifiedAt` nul), site non archivé. Un palier déjà dépassé est enfilé
 * avec un délai nul ; le worker revérifie statut, échéance et garde anti-collision à l'exécution.
 * Réexécutable sans doublon : les paliers déjà partis (`forwarding_relance_sends`) sont sautés et
 * comptés en `skipped`, et `scheduleOnboardingJob` réarme les autres au même `jobId`.
 */

import { PrismaClient } from '@prisma/client';
import type { Queue } from 'bullmq';
import {
  FORWARDING_REMINDERS,
  type ForwardingReminderJobType,
} from '../../src/modules/restaurants/forwarding-reminders.js';
import type { ForwardingRelanceStep } from '../../src/modules/restaurants/forwarding-relance-ledger.js';
import { planForwardingRelances } from './plan.js';

interface Args {
  apply: boolean;
  batchSize: number;
}

const DEFAULT_BATCH_SIZE = 200;
const MS_DAY = 86_400_000;

const log = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

function parseArgs(): Args {
  const raw = process.argv.slice(2);
  if (raw.includes('--help') || raw.includes('-h')) {
    log('Usage: tsx backfill.ts [--dry-run | --apply] [--batch-size <n>]');
    process.exit(0);
  }
  const result: Args = { apply: false, batchSize: DEFAULT_BATCH_SIZE };
  for (let index = 0; index < raw.length; index++) {
    const arg = raw[index];
    if (arg === '--apply') result.apply = true;
    else if (arg === '--dry-run') continue;
    else if (arg === '--batch-size') {
      const value = raw[++index];
      const batchSize = Number(value);
      if (!value || value.startsWith('-') || !Number.isInteger(batchSize) || batchSize <= 0) {
        console.error('--batch-size requires a positive integer.');
        process.exit(1);
      }
      result.batchSize = batchSize;
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return result;
}

function formatDelay(delayMs: number): string {
  if (delayMs === 0) return 'en retard, envoi immédiat';
  return `dans ${Math.ceil(delayMs / MS_DAY)} j`;
}

function isForwardingStep(value: string): value is ForwardingRelanceStep {
  return value === 'day1' || value === 'day3' || value === 'day7';
}

const args = parseArgs();

if (args.apply && process.env.NODE_ENV === 'production') {
  if (process.env.FORWARDING_RELANCE_BACKFILL_CONFIRM !== '1') {
    console.error(
      '--apply est interdit en production sans GO explicite de Hamza (FORWARDING_RELANCE_BACKFILL_CONFIRM=1).',
    );
    process.exit(1);
  }
}

const prisma = new PrismaClient();

async function main(): Promise<Queue | null> {
  const now = new Date();
  const counts: Record<ForwardingReminderJobType, number> = {
    'forwarding-day1': 0,
    'forwarding-day3': 0,
    'forwarding-day7': 0,
  };
  // La file n'est chargée qu'en mode `--apply` : le dry-run ne charge ni BullMQ ni Redis.
  let queue: Queue | null = null;
  let schedule:
    | typeof import('../../src/modules/restaurants/reengagement-schedule.js').scheduleOnboardingJob
    | null = null;
  if (args.apply) {
    const scheduleModule = await import('../../src/modules/restaurants/reengagement-schedule.js');
    schedule = scheduleModule.scheduleOnboardingJob;
    queue = (await import('../../src/shared/queue/queues.js')).queues.onboarding;
  }

  let scanned = 0;
  let skipped = 0;
  let cursor: string | undefined;
  for (;;) {
    const restaurants = await prisma.restaurant.findMany({
      where: {
        forwardingVerifiedAt: null,
        siteStatus: { not: 'ARCHIVED' },
        OR: [{ onboardingCompletedAt: { not: null } }, { onboardingActivatedAt: { not: null } }],
      },
      orderBy: { id: 'asc' },
      take: args.batchSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        onboardingCompletedAt: true,
        onboardingActivatedAt: true,
      },
    });
    if (restaurants.length === 0) break;

    // Une seule lecture du ledger par lot : les paliers déjà partis ne doivent jamais être réarmés,
    // même si l'ancre d'essai a bougé depuis (PATCH d'onboarding).
    const sentRows = await prisma.forwardingRelanceSend.findMany({
      where: {
        restaurantId: { in: restaurants.map((restaurant) => restaurant.id) },
        step: { in: ['day1', 'day3', 'day7'] },
      },
      select: { restaurantId: true, step: true },
    });
    const sentByRestaurant = new Map<string, ForwardingRelanceStep[]>();
    for (const row of sentRows) {
      if (!isForwardingStep(row.step)) continue;
      const steps = sentByRestaurant.get(row.restaurantId) ?? [];
      steps.push(row.step);
      sentByRestaurant.set(row.restaurantId, steps);
    }

    for (const restaurant of restaurants) {
      scanned++;
      const anchorAt = restaurant.onboardingCompletedAt ?? restaurant.onboardingActivatedAt;
      if (!anchorAt) continue;

      const plan = planForwardingRelances({
        anchorAt,
        now,
        alreadySent: sentByRestaurant.get(restaurant.id) ?? [],
      });
      const paliers: string[] = [];
      for (const item of plan) {
        counts[item.type]++;
        paliers.push(`${item.type} (${formatDelay(item.delayMs)})`);
        if (queue && schedule) {
          await schedule(queue, {
            restaurantId: restaurant.id,
            type: item.type,
            delayMs: item.delayMs,
            anchorAt,
          });
        }
      }
      const restaurantSkipped = FORWARDING_REMINDERS.length - plan.length;
      skipped += restaurantSkipped;
      const details = paliers.length > 0 ? paliers.join(', ') : 'aucun palier à armer';
      log(
        `[${args.apply ? 'apply' : 'dry-run'}] ${restaurant.id} : ${details} skipped=${restaurantSkipped}`,
      );
    }

    cursor = restaurants[restaurants.length - 1].id;
    if (restaurants.length < args.batchSize) break;
  }

  log(
    `[DONE] mode=${args.apply ? 'apply' : 'dry-run'} restaurants=${scanned} skipped=${skipped} ` +
      `day1=${counts['forwarding-day1']} day3=${counts['forwarding-day3']} day7=${counts['forwarding-day7']} ` +
      `jobs=${args.apply ? counts['forwarding-day1'] + counts['forwarding-day3'] + counts['forwarding-day7'] : 0}`,
  );
  return queue;
}

main()
  .then(async (queue) => {
    await prisma.$disconnect();
    if (queue) {
      // Les connexions BullMQ gardent la boucle d'événements ouverte : on ferme la file puis on sort.
      await queue.close();
      process.exit(0);
    }
  })
  .catch(async (error) => {
    console.error('[FAILED]', error instanceof Error ? error.message : String(error));
    await prisma.$disconnect();
    process.exit(1);
  });
