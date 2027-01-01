/**
 * Reprise après une panne : une invitation visant un service ne part plus une fois ce service passé.
 * Horloge figée, fausse base en mémoire, faux fournisseur. Le moteur de disponibilité est le vrai.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import {
  closeAbandonedCampaign,
  processMarketingCampaignJob,
  type MarketingCampaignWorkerDependencies,
} from '../marketing-campaign.worker';
import { CapacityAwareAvailabilityService } from '../../floor-plan/availability-capacity-aware.service';
import {
  listMarketingCampaigns,
  readRemainingDailyEmailBudget,
} from '../marketing-campaign.service';

/** L'échéance d'un dîner tardif se vérifie seule : la nuit, l'envoi est de toute façon retenu. */
const hours = vi.hoisted(() => ({ ignored: false }));
vi.mock('../marketing-campaign.service', async (original) => {
  const actual = await original<typeof import('../marketing-campaign.service')>();
  return {
    ...actual,
    withinSendHours: (...args: Parameters<typeof actual.withinSendHours>) =>
      hours.ignored || actual.withinSendHours(...args),
  };
});

vi.mock('../recipient-eligibility', async (original) => ({
  ...(await original<typeof import('../recipient-eligibility')>()),
  // La relecture au départ est couverte sur PostgreSQL (marketing-send-eligibility).
  checkRecipientEligibility: vi.fn(async () => ({ refused: new Map(), sameAddress: new Map() })),
  solicitedSinceCheck: vi.fn(async () => false),
}));
vi.mock('bullmq', () => {
  class Queue {
    add = vi.fn().mockResolvedValue({});
  }
  class Worker {
    on = vi.fn();
    close = vi.fn();
  }
  class DelayedError extends Error {
    name = 'DelayedError';
  }
  class UnrecoverableError extends Error {
    name = 'UnrecoverableError';
  }
  return { Queue, Worker, DelayedError, UnrecoverableError };
});

const shared = vi.hoisted(() => ({ db: {} as Record<string, unknown> }));
vi.mock('../../../shared/db/client', () => ({ db: shared.db }));

// Janvier : Paris = UTC+1. Invitation programmée mercredi 10 h pour le déjeuner de jeudi.
const WED_10H = '2027-01-06T09:00:00.000Z';
const LUNCH = { start: '2027-01-06T23:00:00.000Z', end: '2027-01-07T15:00:00.000Z' };
const THU_AFTER_LUNCH = '2027-01-07T15:05:00.000Z';

type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (key === 'OR') return (expected as Row[]).some((w) => matches(row, w));
    if (key === 'AND') return (expected as Row[]).every((w) => matches(row, w));
    if (key === 'campaign') return matches(row.campaignRow as Row, expected as Row);
    if (key === 'automationDispatches' || key === 'legacyReactivation') return false;
    const actual = row[key] ?? null;
    if (expected === null || typeof expected !== 'object' || expected instanceof Date) {
      return actual === expected;
    }
    const op = expected as {
      in?: unknown[];
      not?: unknown;
      notIn?: unknown[];
      lt?: Date;
      gte?: Date;
    };
    if (op.in && !op.in.includes(actual)) return false;
    if ('not' in op && actual === op.not) return false;
    if (op.notIn && (actual === null || op.notIn.includes(actual))) return false;
    if (op.lt && !(actual instanceof Date && actual < op.lt)) return false;
    if (op.gte && !(actual instanceof Date && actual >= op.gte)) return false;
    return true;
  });
}

function apply(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    const inc = value as { increment?: number; decrement?: number } | null;
    if (inc && typeof inc === 'object' && (inc.increment || inc.decrement)) {
      row[key] = (row[key] as number) + (inc.increment ?? 0) - (inc.decrement ?? 0);
    } else row[key] = value;
  }
  row.updatedAt = new Date();
}

type World = {
  status?: string;
  scheduledAt?: string | null;
  target?: { start: string; end: string } | null;
  tables?: number[];
  minLead?: number;
  timezone?: string;
  body?: string;
  accepted?: number;
  inFlight?: number;
  pending?: number;
  audienceCount?: number;
  lastErrorCode?: string | null;
  openingHours?: Record<string, unknown>;
  closures?: Array<{ startDate: string; endDate: string }>;
  /** Couverts déjà réservés : une ligne occupe la table t0 pendant 30 minutes. */
  booked?: string[];
  serviceMinutes?: number;
};

function world(options: World = {}) {
  const {
    status = 'SENDING',
    scheduledAt = WED_10H,
    target = LUNCH,
    tables = [4, 4, 4],
    minLead = 30,
    timezone = 'Europe/Paris',
    body = 'Bonjour {{customer.firstName}} {{reservationLink}} {{unsubscribeUrl}}',
    accepted = 0,
    inFlight = 0,
    pending = 28,
    lastErrorCode = null,
  } = options;
  const total = accepted + inFlight + pending;
  const before = new Date(WED_10H);

  const restaurant = {
    id: 'restaurant-1',
    name: 'La Cantine',
    slug: 'la-cantine',
    siteStatus: 'ACTIVE',
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    agenticOptIn: true,
    managerEmail: 'gerant@cantine.test',
    formattedAddress: null,
    timezone,
    openingHours: options.openingHours ?? {
      thu: { open: '12:00', close: '14:30', lastBooking: '13:30' },
    },
    closures: options.closures ?? [],
    exposureSettings: {
      minLeadTimeMinutes: minLead,
      connectPublished: true,
      capacitySpecials: options.serviceMinutes
        ? { serviceDurationMinutes: options.serviceMinutes }
        : null,
    },
  };
  const campaign: Row = {
    id: 'campaign-1',
    restaurantId: 'restaurant-1',
    channel: 'EMAIL',
    status,
    subject: 'Le déjeuner de jeudi',
    bodyTemplate: body,
    scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
    targetServiceStart: target ? new Date(target.start) : null,
    targetServiceEnd: target ? new Date(target.end) : null,
    audienceCount: options.audienceCount ?? total,
    acceptedCount: accepted,
    failedCount: 0,
    lastErrorCode,
    completedAt: null,
  };
  const messages: Row[] = Array.from({ length: total }, (_, i) => ({
    id: `m${String(i).padStart(2, '0')}`,
    campaignId: 'campaign-1',
    customerId: `c${i}`,
    channel: 'EMAIL',
    status: i < accepted ? 'ACCEPTED' : i < accepted + inFlight ? 'SENDING' : 'PENDING',
    errorCode: null,
    acceptedAt: i < accepted ? before : null,
    updatedAt: before,
    campaignRow: campaign,
    customer: {
      id: `c${i}`,
      name: `Client ${i}`,
      phone: `+3360000${i}`,
      emailNormalized: `c${i}@x.test`,
    },
  }));
  const slots = { used: 0 };

  const db: Record<string, unknown> = {
    marketingConversion: { groupBy: vi.fn(async () => []) },
    marketingCampaign: {
      findMany: vi.fn(async () => [{ ...campaign }]),
      findFirst: vi.fn(async ({ where }: { where: Row }) =>
        matches(campaign, where) ? { ...campaign, restaurant } : null,
      ),
      update: vi.fn(async ({ data }: { data: Row }) => apply(campaign, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        if (!matches(campaign, where)) return { count: 0 };
        apply(campaign, data);
        return { count: 1 };
      }),
    },
    marketingEmailSlot: {
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    restaurantReplyAddress: {
      findUnique: vi.fn().mockResolvedValue({ verifiedEmail: 'contact@maison-essai.fr' }),
    },
    campaignMessage: {
      findMany: vi.fn(async ({ where, take }: { where: Row; take?: number }) =>
        messages.filter((m) => matches(m, where)).slice(0, take ?? messages.length),
      ),
      count: vi.fn(
        async ({ where }: { where: Row }) => messages.filter((m) => matches(m, where)).length,
      ),
      createMany: vi.fn(),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const found = messages.filter((m) => matches(m, where));
        found.forEach((m) => apply(m, data));
        return { count: found.length };
      }),
    },
    campaignAudienceMember: { findMany: vi.fn().mockResolvedValue([]) },
    marketingPermission: { findUnique: vi.fn().mockResolvedValue({ status: 'OPTED_IN' }) },
    marketingSuppression: { findFirst: vi.fn().mockResolvedValue(null) },
    marketingOptOut: { findMany: vi.fn().mockResolvedValue([]) },
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'ok' }) },
    customerConsent: { findFirst: vi.fn().mockResolvedValue(null) },
    marketingFrequencyWindow: {
      updateMany: vi.fn(async ({ data }: { data: { sendCount: { increment?: number } } }) => {
        slots.used += data.sendCount.increment ? 1 : -1;
        return { count: 1 };
      }),
      create: vi.fn(),
    },
    restaurant: { findUnique: vi.fn().mockResolvedValue(restaurant) },
    table: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          tables.map((capacity, i) => ({ id: `t${i}`, sectionId: null, capacity, minCapacity: 1 })),
        ),
    },
    reservation: {
      findMany: vi.fn().mockResolvedValue(
        (options.booked ?? []).map((iso, i) => ({
          id: `r${i}`,
          partySize: 4,
          tableId: 't0',
          startsAt: new Date(iso),
          endsAt: new Date(Date.parse(iso) + (options.serviceMinutes ?? 90) * 60_000),
          reservedAt: new Date(iso),
          createdAt: new Date(WED_10H),
        })),
      ),
    },
    agenticHold: { findMany: vi.fn().mockResolvedValue([]) },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(db)),
  };
  Object.assign(shared.db, db);

  const sendEmail = vi.fn(async () => ({
    outcome: 'success',
    provider: 'resend',
    channel: 'email',
    providerMessageId: `p-${sendEmail.mock.calls.length}`,
  }));
  const deps = {
    db,
    sendEmail,
    sendSms: vi.fn(),
    sendWhatsApp: vi.fn(),
    createUnsubscribeToken: vi.fn().mockResolvedValue('token'),
    createAttributionLink: vi.fn().mockResolvedValue({ token: 'link' }),
    sendsEnabled: true,
    marketingEmailFrom: 'bonjour@news.suppernote.test',
    now: () => new Date(),
  } as unknown as MarketingCampaignWorkerDependencies;

  const moveToDelayed = vi.fn();
  const job = {
    id: 'marketing-campaign-campaign-1',
    name: 'send-campaign',
    data: { campaignId: 'campaign-1', restaurantId: 'restaurant-1' },
    moveToDelayed,
  } as unknown as Job<{ campaignId: string; restaurantId: string }>;

  const count = (s: string) => messages.filter((m) => m.status === s).length;
  const run = () => processMarketingCampaignJob(job, deps, 'lock-token');
  return {
    campaign,
    restaurant,
    messages,
    sendEmail,
    deps,
    job,
    moveToDelayed,
    run,
    count,
    slots,
    db,
  };
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(WED_10H);
  process.env.API_URL = 'https://api.suppernote.test';
  vi.stubEnv('MARKETING_OPTOUT_HASH_SECRET', 'k'.repeat(40));
});
afterEach(() => {
  hours.ignored = false;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('La Cantine : reprise après la fin du déjeuner (28 destinataires)', () => {
  const outage = { accepted: 11, inFlight: 1, pending: 16 };

  it.each([
    ['avec plan de salle', [4, 4, 4]],
    ['sans plan de salle', [] as number[]],
  ])(
    '%s : aucun appel fournisseur, statuts conservés, motif « service terminé »',
    async (_, tables) => {
      const w = world({ ...outage, tables });
      at(THU_AFTER_LUNCH);
      await w.run();
      expect(w.sendEmail).not.toHaveBeenCalled();
      expect(w.campaign.status).toBe('PAUSED');
      expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_ENDED');
      expect(w.count('ACCEPTED')).toBe(11);
      expect(w.count('PENDING')).toBe(16);
      expect(w.count('FAILED')).toBe(1);
      expect(w.messages[11].errorCode).toBe('STALE_CLAIM_MANUAL_REVIEW');
      expect(w.campaign.acceptedCount).toBe(11);
      expect(w.slots.used).toBe(0);
    },
  );

  it('une deuxième tâche sur la campagne arrêtée ne fait rien et ne lève pas d’erreur', async () => {
    const w = world({ ...outage });
    at(THU_AFTER_LUNCH);
    await w.run();
    await expect(w.run()).resolves.toEqual({ processed: 0, accepted: 0, failed: 0 });
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_ENDED');
  });
});

describe('heure de lancement et échéance', () => {
  it('une tâche prématurée est repoussée à l’heure prévue, sans consommer le travail', async () => {
    const w = world({ status: 'SCHEDULED' });
    at('2027-01-05T09:00:00.000Z');
    await expect(w.run()).rejects.toMatchObject({ name: 'DelayedError' });
    expect(w.moveToDelayed).toHaveBeenCalledWith(Date.parse(WED_10H), 'lock-token');
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.status).toBe('SCHEDULED');

    at(WED_10H);
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
    expect(w.campaign.status).toBe('SENT');
  });

  it('un retard avant la fin du service envoie toujours', async () => {
    const w = world({ status: 'SCHEDULED' });
    at('2027-01-06T17:00:00.000Z');
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
    expect(w.campaign.status).toBe('SENT');
  });

  it.each([
    ['une milliseconde avant la fin', -1, 28],
    ['à la fin exacte', 0, 0],
  ])('%s', async (_, offset, calls) => {
    // Sans plan ni horaires du jour, seule la fin du service visé s'applique.
    const w = world({ tables: [], openingHours: {}, body: 'Appelez-nous {{unsubscribeUrl}}' });
    vi.setSystemTime(new Date(Date.parse(LUNCH.end) + offset));
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
  });

  it.each([
    ['avant la fin, passé minuit', '2027-01-08T00:30:00.000Z', 28],
    ['une milliseconde avant la fin, le lendemain', '2027-01-08T00:59:59.999Z', 28],
    ['à la fin', '2027-01-08T01:00:00.000Z', 0],
  ])('fenêtre explicite traversant minuit : %s', async (_, now, calls) => {
    const w = world({
      target: { start: '2027-01-07T18:00:00.000Z', end: '2027-01-08T01:00:00.000Z' },
      // Sans horaires : seule la borne enregistrée s'applique. Le vrai dîner est rejoué plus bas.
      openingHours: {},
      tables: [],
      body: 'Appelez-nous {{unsubscribeUrl}}',
    });
    at(now);
    hours.ignored = true;
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
  });

  it('une campagne générale n’a pas d’échéance, même des semaines plus tard', async () => {
    const w = world({ target: null });
    at('2027-02-20T09:00:00.000Z');
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });

  it.each([
    ['America/Martinique', '2027-01-07T16:30:00.000Z', 28], // 12 h 30 sur place
    ['America/Martinique', '2027-01-07T20:00:00.000Z', 0], // 16 h sur place
    ['Indian/Reunion', '2027-01-07T12:00:00.000Z', 0], // 16 h sur place
  ])('le service finit à l’heure du restaurant (%s, %s)', async (timezone, now, calls) => {
    const w = world({ timezone, body: 'Bonjour {{unsubscribeUrl}}', tables: [] });
    at(now);
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
  });
});

describe('réservation en ligne et disponibilité avant la fin', () => {
  it.each([
    ['avec plan de salle', [4, 4]],
    ['sans plan de salle', [] as number[]],
  ])('délai de réservation dépassé pour tous les créneaux, %s', async (_, tables) => {
    // Délai de 24 h : mercredi 14 h, plus aucun créneau de jeudi midi n'est réservable en ligne.
    const w = world({ tables, minLead: 24 * 60 });
    at('2027-01-06T13:00:00.000Z');
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_BOOKING_CLOSED');
  });

  it('sans lien de réservation, le délai en ligne ne s’applique pas', async () => {
    const w = world({ tables: [], minLead: 24 * 60, body: 'Appelez-nous {{unsubscribeUrl}}' });
    at('2027-01-06T13:00:00.000Z');
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });

  it('dernière heure de réservation passée : arrêt, sans dire « complet »', async () => {
    const w = world({ body: 'Appelez-nous {{unsubscribeUrl}}', tables: [4, 4] });
    at('2027-01-07T12:45:00.000Z'); // jeudi 13 h 45
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_BOOKING_CLOSED');
  });

  it('protection existante : un service complet reste « complet »', async () => {
    const w = world({ tables: [1] });
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_FULL');
  });

  it('protection existante : une lecture de disponibilité en panne n’envoie rien', async () => {
    const w = world();
    vi.mocked((w.db.table as { findMany: () => Promise<unknown> }).findMany).mockRejectedValue(
      new Error('db down'),
    );
    await expect(w.run()).rejects.toThrow('db down');
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.count('PENDING')).toBe(28);
  });
});

describe('traitement long et concurrence', () => {
  it('l’échéance tombe au milieu d’un lot : les suivants restent en attente, sans créneau consommé', async () => {
    const w = world({ tables: [], openingHours: {}, body: 'Appelez-nous {{unsubscribeUrl}}' });
    vi.setSystemTime(new Date(Date.parse(LUNCH.end) - 5_000));
    w.sendEmail.mockImplementation(async () => {
      vi.setSystemTime(new Date(Date.now() + 1_000));
      return {
        outcome: 'success',
        provider: 'resend',
        channel: 'email',
        providerMessageId: `${Date.now()}`,
      };
    });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(5);
    expect(w.count('ACCEPTED')).toBe(5);
    expect(w.count('PENDING')).toBe(23);
    expect(w.slots.used).toBe(5);
    expect(w.campaign.status).toBe('PAUSED');
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_ENDED');
  });

  it('deux traitements en même temps : aucun doublon', async () => {
    const w = world({ accepted: 11, pending: 17 });
    // Le second peut voir un message encore en cours : il se reporte au lieu de finir.
    const runs = await Promise.allSettled([w.run(), w.run()]);
    expect(
      runs.filter((run) => run.status === 'rejected' && run.reason.name !== 'DelayedError'),
    ).toEqual([]);
    const recipients = w.sendEmail.mock.calls.map((c) => (c as unknown as [{ to: string }])[0].to);
    expect(recipients).toHaveLength(17);
    expect(new Set(recipients).size).toBe(17);
    expect(w.campaign.acceptedCount).toBe(28);
  });

  it('une annulation pendant le dernier envoi n’est pas écrasée par la fin de lot', async () => {
    const w = world({ accepted: 27, pending: 1 });
    w.sendEmail.mockImplementation(async () => {
      w.campaign.status = 'CANCELLED';
      return { outcome: 'success', provider: 'resend', channel: 'email', providerMessageId: 'p' };
    });
    await w.run();
    expect(w.campaign.status).toBe('CANCELLED');
  });

  it('une programmation refusée faute de budget ne repart pas à la tentative suivante', async () => {
    const w = world({ status: 'SCHEDULED', audienceCount: 1_000_000 });
    await expect(w.run()).rejects.toThrow('MARKETING_DAILY_BUDGET_EXCEEDED');
    expect(w.campaign.status).toBe('READY');
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.status).toBe('READY');
  });
});

describe('ce qui reste lisible après l’arrêt', () => {
  it('la liste donne les comptes : 11 acceptés, 1 à vérifier, 16 non envoyés', async () => {
    const w = world({ accepted: 11, inFlight: 1, pending: 16 });
    at(THU_AFTER_LUNCH);
    await w.run();
    const [listed] = await listMarketingCampaigns({ restaurantId: 'restaurant-1' });
    expect(listed).toMatchObject({ sendOutcome: { accepted: 11, toVerify: 1, notSent: 16 } });
  });

  it('un refus certain du fournisseur compte comme non envoyé, pas comme à vérifier', async () => {
    const w = world({ accepted: 11, inFlight: 1, pending: 16 });
    w.messages[11]!.status = 'FAILED';
    w.messages[11]!.errorCode = 'PROVIDER_REFUSED';
    at(THU_AFTER_LUNCH);
    await w.run();
    const [listed] = await listMarketingCampaigns({ restaurantId: 'restaurant-1' });
    expect(listed).toMatchObject({ sendOutcome: { accepted: 11, toVerify: 0, notSent: 17 } });
  });

  it('les messages qui ne partiront jamais ne bloquent plus le budget du jour', async () => {
    const w = world({ pending: 28 });
    at(THU_AFTER_LUNCH);
    const before = await readRemainingDailyEmailBudget(new Date());
    await w.run();
    expect(await readRemainingDailyEmailBudget(new Date())).toBe(before + 28);
  });

  it('retenue faute de table, elle ne bloque plus le budget non plus', async () => {
    const w = world({
      pending: 28,
      tables: [4],
      serviceMinutes: 600,
      booked: ['2027-01-07T11:00:00.000Z'],
    });
    const before = await readRemainingDailyEmailBudget(new Date());
    await w.run();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_FULL');
    expect(await readRemainingDailyEmailBudget(new Date())).toBe(before + 28);
  });
});

const THURSDAY_CLOSED = [{ startDate: '2027-01-07', endDate: '2027-01-07' }];
const PLANS = [
  ['avec plan de salle', [4, 4]],
  ['sans plan de salle', [] as number[]],
] as const;

describe('fermeture ajoutée après la programmation', () => {
  it.each(PLANS)(
    '%s : rien ne part, motif « fermé », pas de reprise après réouverture',
    async (_, tables) => {
      const w = world({ status: 'SCHEDULED', tables: [...tables] });
      w.restaurant.closures = THURSDAY_CLOSED; // mercredi : jeudi fermé exceptionnellement
      at(WED_10H);
      await w.run();
      expect(w.sendEmail).not.toHaveBeenCalled();
      expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_CLOSED');
      w.restaurant.closures = []; // jeudi rouvert
      await w.run();
      expect(w.sendEmail).not.toHaveBeenCalled();
      expect(w.campaign.status).toBe('PAUSED');
    },
  );

  it.each([
    [
      'fermeture exceptionnelle sans horaires saisis',
      { openingHours: {}, closures: THURSDAY_CLOSED },
      0,
      'TARGET_SERVICE_CLOSED',
    ],
    [
      'jour sans ouverture dans les horaires',
      { openingHours: { fri: { open: '12:00', close: '14:30' } } },
      0,
      'TARGET_SERVICE_CLOSED',
    ],
    [
      'service du soir seul, invitation du midi',
      { openingHours: { thu: { open: '19:00', close: '23:00' } } },
      0,
      'TARGET_SERVICE_CLOSED',
    ],
    [
      'période sans aucun créneau réservable',
      { openingHours: { thu: { open: '12:00', close: '12:15' } } },
      0,
      'TARGET_SERVICE_BOOKING_CLOSED',
    ],
    ['horaires absents : rien n’est prouvé, contrat inchangé', { openingHours: {} }, 28, null],
  ])('sans plan : %s', async (_, options, calls, code) => {
    const w = world({
      status: 'SCHEDULED',
      tables: [],
      body: 'Appelez-nous {{unsubscribeUrl}}',
      ...options,
    });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
    expect(w.campaign.lastErrorCode).toBe(code);
  });

  it('avec plan et sans horaires : retenu comme avant, sans dire « complet »', async () => {
    const w = world({ status: 'SCHEDULED', openingHours: {} });
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_FULL');
  });

  it('une fermeture saisie pendant l’envoi est prise en compte au lot suivant', async () => {
    const w = world({ pending: 150, tables: [], body: 'Appelez-nous {{unsubscribeUrl}}' });
    w.sendEmail.mockImplementation(async () => {
      w.restaurant.closures = THURSDAY_CLOSED;
      return {
        outcome: 'success',
        provider: 'resend',
        channel: 'email',
        providerMessageId: `${w.sendEmail.mock.calls.length}`,
      };
    });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(25);
    expect(w.count('PENDING')).toBe(125);
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_CLOSED');
  });
});

describe('mêmes règles que la réservation en ligne', () => {
  it('le lien avec espaces garde aussi son suivi d’attribution', async () => {
    const w = world({ tables: [4], body: 'Réservez : {{ reservationLink }} {{unsubscribeUrl}}' });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
    expect(w.deps.createAttributionLink).toHaveBeenCalledTimes(28);
  });

  // Jeudi 13 h 30 (12 h 30 UTC) est le dernier créneau ; délai de 2 h.
  it.each([
    ['à la borne exacte du délai', '2027-01-07T10:30:00.000Z', 28],
    ['une milliseconde après', '2027-01-07T10:30:00.001Z', 0],
  ])('%s', async (_, now, calls) => {
    const w = world({ tables: [4], minLead: 120 });
    at(now);
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
  });

  it('un lien écrit avec des espaces est composé comme un lien : le délai s’applique', async () => {
    const w = world({
      tables: [],
      minLead: 24 * 60,
      body: 'Réservez : {{ reservationLink }} {{unsubscribeUrl}}',
    });
    at('2027-01-06T13:00:00.000Z');
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_BOOKING_CLOSED');
  });

  it('les seuls créneaux libres sont trop proches : rien n’est réservable, rien ne part', async () => {
    // 13 h et 13 h 30 occupés ; à 10 h 31 UTC, 12 h et 12 h 30 sont à moins de 2 h.
    const w = world({
      tables: [4],
      minLead: 120,
      serviceMinutes: 30,
      booked: ['2027-01-07T12:00:00.000Z', '2027-01-07T12:30:00.000Z'],
    });
    at('2027-01-07T09:31:00.000Z');
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_FULL');
  });

  it('un premier créneau pris et un plus tard libre : l’invitation au dîner part', async () => {
    const w = world({
      target: { start: '2027-01-07T15:00:00.000Z', end: '2027-01-07T23:00:00.000Z' },
      openingHours: { thu: { open: '19:00', close: '23:00' } },
      tables: [4],
      booked: ['2027-01-07T18:00:00.000Z'],
    });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });
});

describe('dîner du jeudi 19 h au vendredi 1 h, dernière arrivée 0 h 30 (Martinique, UTC−4)', () => {
  const dinner = {
    timezone: 'America/Martinique',
    openingHours: { thu: { open: '19:00', close: '01:00', lastBooking: '00:30' } },
    target: { start: '2027-01-07T23:00:00.000Z', end: '2027-01-08T05:00:00.000Z' },
    body: 'Appelez-nous {{unsubscribeUrl}}',
  };
  beforeEach(() => {
    hours.ignored = true;
  });

  it('avec les heures d’envoi, l’invitation de 23 h 45 est retenue, reprise possible', async () => {
    hours.ignored = false;
    const w = world({ ...dinner, tables: [] });
    at('2027-01-08T03:45:00.000Z');
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign).toMatchObject({ status: 'PAUSED', lastErrorCode: 'CAMPAIGN_OUTSIDE_HOURS' });
    expect(w.count('PENDING')).toBe(28);
  });

  it.each(PLANS)('%s : envoie à 23 h 45, le dernier créneau est à 0 h 30', async (_, tables) => {
    const w = world({ ...dinner, tables: [...tables] });
    at('2027-01-08T03:45:00.000Z');
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });

  it.each([
    ['0 h 29', '2027-01-08T04:29:00.000Z', 28, null],
    ['0 h 30', '2027-01-08T04:30:00.000Z', 0, 'TARGET_SERVICE_BOOKING_CLOSED'],
  ])('sans lien, à %s', async (_, now, calls, code) => {
    const w = world({ ...dinner, tables: [] });
    at(now);
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
    expect(w.campaign.lastErrorCode).toBe(code);
  });

  it.each([
    ['0 h 00, borne exacte', '2027-01-08T04:00:00.000Z', 28],
    ['0 h 01', '2027-01-08T04:01:00.000Z', 0],
  ])('avec lien (délai 30 min), à %s', async (_, now, calls) => {
    const w = world({
      ...dinner,
      tables: [4],
      body: 'Réservez {{reservationLink}} {{unsubscribeUrl}}',
    });
    at(now);
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(calls);
  });

  it('une fermeture du jeudi ferme aussi la fin de soirée ; celle du vendredi non', async () => {
    const thursday = world({ ...dinner, tables: [], closures: THURSDAY_CLOSED });
    await thursday.run();
    expect(thursday.sendEmail).not.toHaveBeenCalled();
    expect(thursday.campaign.lastErrorCode).toBe('TARGET_SERVICE_CLOSED');
    const friday = world({
      ...dinner,
      tables: [],
      closures: [{ startDate: '2027-01-08', endDate: '2027-01-08' }],
    });
    at('2027-01-08T03:45:00.000Z');
    await friday.run();
    expect(friday.sendEmail).toHaveBeenCalledTimes(28);
  });
});

describe('panne de lecture jusqu’à la dernière tentative', () => {
  const broken = () => {
    const w = world({ status: 'SCHEDULED' });
    vi.mocked((w.db.table as { findMany: () => Promise<unknown> }).findMany).mockRejectedValue(
      new Error('db down'),
    );
    return w;
  };
  /** Ce que BullMQ transmet à l’écouteur `failed` : `finishedOn` seulement à l’échec définitif. */
  const failed = (w: ReturnType<typeof world>, finishedOn?: number) =>
    closeAbandonedCampaign({ ...w.job, finishedOn } as never, w.deps.db);

  it('tant que la file réessaiera, rien n’est envoyé ni figé', async () => {
    const w = broken();
    await expect(w.run()).rejects.toThrow('db down');
    await failed(w);
    expect(w.campaign.status).toBe('SENDING');
    expect(w.sendEmail).not.toHaveBeenCalled();
  });

  it('à la dernière, la campagne ne reste pas « Envoi en cours »', async () => {
    const w = broken();
    await expect(w.run()).rejects.toThrow('db down');
    await failed(w, Date.now());
    expect(w.campaign.status).toBe('PAUSED');
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_SEND_INTERRUPTED');
    expect(w.count('PENDING')).toBe(28);
    await w.run(); // tâche rejouée depuis la file d’échecs
    expect(w.sendEmail).not.toHaveBeenCalled();
  });

  it('une annulation faite entre-temps reste une annulation', async () => {
    const w = broken();
    await expect(w.run()).rejects.toThrow('db down');
    w.campaign.status = 'CANCELLED';
    await failed(w, Date.now());
    expect(w.campaign.status).toBe('CANCELLED');
  });

  it('une campagne générale est suspendue elle aussi, et peut être reprise', async () => {
    const w = broken();
    w.campaign.targetServiceStart = null;
    w.campaign.status = 'SENDING';
    await failed(w, Date.now());
    expect(w.campaign.status).toBe('PAUSED');
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_SEND_INTERRUPTED');
  });
});

describe('limites vérifiées, inchangées', () => {
  it('ancienne fenêtre du soir : elle finit à minuit, 0 h 00 et 0 h 30 n’y comptent pas', async () => {
    const w = world({
      openingHours: { thu: { open: '19:00', close: '01:00', lastBooking: '00:30' } },
      target: { start: '2027-01-07T15:00:00.000Z', end: '2027-01-07T23:00:00.000Z' },
      tables: [],
      body: 'Appelez-nous {{unsubscribeUrl}}',
    });
    at('2027-01-07T22:30:00.000Z'); // 23 h 30 à Paris : 0 h 30 reste proposé sur la page, vendredi
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_BOOKING_CLOSED');
  });

  it('la fin de soirée du jeudi n’ouvre pas le midi d’un vendredi fermé', async () => {
    const w = world({
      openingHours: {
        thu: { open: '19:00', close: '01:00', lastBooking: '00:30' },
        fri: { open: '12:00', close: '14:30' },
      },
      closures: [{ startDate: '2027-01-08', endDate: '2027-01-08' }],
      target: { start: '2027-01-07T23:00:00.000Z', end: '2027-01-08T15:00:00.000Z' },
      tables: [],
    });
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_CLOSED');
  });
});

describe('page de réservation fermée après la programmation', () => {
  it.each([
    [
      'dépubliée',
      (w: ReturnType<typeof world>) => (w.restaurant.exposureSettings.connectPublished = false),
    ],
    ['suspendue', (w: ReturnType<typeof world>) => (w.restaurant.siteStatus = 'SUSPENDED')],
  ])('%s : le lien ne mène à rien, rien ne part', async (_, fermer) => {
    const w = world();
    fermer(w);
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_BOOKING_CLOSED');
  });

  it('sans lien dans le message, l’invitation part', async () => {
    const w = world({ body: 'Appelez-nous {{unsubscribeUrl}}' });
    w.restaurant.exposureSettings.connectPublished = false;
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });
});

describe('sans plan de salle', () => {
  it('avec lien : la page publique ne propose aucun créneau, rien ne part', async () => {
    const w = world({ tables: [] });
    const page = await new CapacityAwareAvailabilityService(w.db as never).getAvailability({
      restaurantId: 'r1',
      date: '2027-01-07',
      partySize: 2,
      minLeadTimeMinutes: 30,
    });
    expect(page.slots.length).toBeGreaterThan(0);
    expect(page.slots.some((slot) => slot.available)).toBe(false);
    await w.run();
    expect(w.sendEmail).not.toHaveBeenCalled();
    expect(w.campaign.lastErrorCode).toBe('TARGET_SERVICE_NO_FLOOR_PLAN');
  });

  it('sans lien : la capacité reste inconnue et l’invitation part', async () => {
    const w = world({ tables: [], body: 'Appelez-nous {{unsubscribeUrl}}' });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });

  it('une campagne générale avec lien garde son fonctionnement', async () => {
    const w = world({ tables: [], target: null });
    await w.run();
    expect(w.sendEmail).toHaveBeenCalledTimes(28);
  });
});
