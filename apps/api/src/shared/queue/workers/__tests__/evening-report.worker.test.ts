import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type {
  NotificationClaimStore,
  NotificationSendResult,
} from '../../notification-idempotency';
import type { EveningReportDependencies } from '../evening-report.worker';

const mocks = vi.hoisted(() => ({
  processor: undefined as unknown,
  findCalls: vi.fn(),
  findReservations: vi.fn(),
  findRestaurant: vi.fn(),
  sendEmail: vi.fn(),
  getBillingStatus: vi.fn(),
  enabled: true,
  commercialEnabled: true,
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('bullmq', () => ({
  Worker: class {
    constructor(_queueName: string, processor: unknown) {
      mocks.processor = processor;
    }
  },
}));
vi.mock('../../../../env', () => ({
  env: {
    get EVENING_REPORTS_ENABLED() {
      return mocks.enabled;
    },
    get EVENING_REPORT_COMMERCIAL_ENABLED() {
      return mocks.commercialEnabled;
    },
    DASHBOARD_URL: 'https://dashboard.suppernote.com',
  },
}));
vi.mock('../../../redis/client', () => ({
  redisQueue: {
    set: vi.fn().mockResolvedValue('OK'),
    get: vi.fn().mockResolvedValue(null),
    del: vi.fn().mockResolvedValue(1),
  },
}));
vi.mock('../../../db/client', () => ({
  db: {
    call: { findMany: mocks.findCalls },
    reservation: { findMany: mocks.findReservations },
    restaurant: { findUnique: mocks.findRestaurant },
  },
}));
vi.mock('../../../email', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('../../../../modules/billing/billing.service', () => ({
  getBillingStatus: mocks.getBillingStatus,
}));
vi.mock('../helper', () => ({
  setupWorkerListeners: vi.fn(),
  jobLogger: () => ({ info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError }),
}));

import { buildNotificationClaimKey } from '../../notification-idempotency';
import { processEveningReportJob, resolveEveningReportJobData } from '../evening-report.worker';
import { env } from '../../../../env';

function makeClaimStore() {
  const values = new Map<string, string>();
  const store: NotificationClaimStore & {
    values: Map<string, string>;
    set: ReturnType<typeof vi.fn>;
  } = {
    values,
    set: vi.fn(async (key, value, _expirationMode, _expirationSeconds, existenceMode) => {
      if (existenceMode === 'NX' && values.has(key)) return null;
      values.set(key, value);
      return 'OK';
    }),
    get: vi.fn(async (key) => values.get(key) ?? null),
    del: vi.fn(async (key) => (values.delete(key) ? 1 : 0)),
  };
  return store;
}

function makeDependencies(
  options: {
    calls?: Array<{ outcome: string | null }>;
    reservations?: Array<Record<string, unknown>>;
    restaurant?: Record<string, unknown> | null;
    now?: Date;
    reportsEnabled?: boolean;
    commercialEnabled?: boolean;
    billingStatus?: { subscriptionStatus: string | null; currentPeriodEnd?: string | null };
  } = {},
) {
  const calls = options.calls ?? [];
  const reservations = options.reservations ?? [];
  const restaurant = options.restaurant ?? {
    id: 'restaurant-1',
    name: 'Chez Suppernote',
    managerEmail: 'contact@example.org',
    siteStatus: 'ACTIVE',
  };
  const db = {
    call: { findMany: vi.fn().mockResolvedValue(calls) },
    reservation: { findMany: vi.fn().mockResolvedValue(reservations) },
    restaurant: { findUnique: vi.fn().mockResolvedValue(restaurant) },
  };
  const claimStore = makeClaimStore();
  const logger = { info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError };
  const dependencies: EveningReportDependencies = {
    db: db as unknown as EveningReportDependencies['db'],
    sendEmail: mocks.sendEmail,
    redisQueue: claimStore,
    env: {
      EVENING_REPORTS_ENABLED: options.reportsEnabled ?? true,
      EVENING_REPORT_COMMERCIAL_ENABLED: options.commercialEnabled ?? true,
      DASHBOARD_URL: 'https://dashboard.suppernote.com',
    } as EveningReportDependencies['env'],
    now: () => new Date(options.now ?? '2026-07-02T12:00:00.000Z'),
    log: logger as EveningReportDependencies['log'],
  };
  mocks.getBillingStatus.mockResolvedValue(
    options.billingStatus ?? { subscriptionStatus: 'trialing', currentPeriodEnd: null },
  );
  return { dependencies, db, claimStore };
}

function makeJob(data: Record<string, unknown> = { restaurantId: 'restaurant-1' }): Job {
  return { id: 'nightly-report-test', name: 'nightly', data, opts: {} } as unknown as Job;
}

function visibleText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ');
}

describe('evening-report.worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled = true;
    mocks.commercialEnabled = true;
    mocks.sendEmail.mockResolvedValue(undefined);
    mocks.getBillingStatus.mockResolvedValue({
      subscriptionStatus: 'trialing',
      currentPeriodEnd: null,
    });
    mocks.findCalls.mockResolvedValue([]);
    mocks.findReservations.mockResolvedValue([]);
    mocks.findRestaurant.mockResolvedValue({
      id: 'restaurant-1',
      name: 'Chez Suppernote',
      managerEmail: 'contact@example.org',
      siteStatus: 'ACTIVE',
    });
  });

  it('keeps the existing kill switch ahead of both report modes', async () => {
    mocks.enabled = false;
    mocks.commercialEnabled = true;

    await (mocks.processor as (job: Job) => Promise<void>)(makeJob());

    expect(mocks.logInfo).toHaveBeenCalledWith(
      'evening report skipped because email reports are disabled in this environment',
    );
    expect(mocks.findCalls).not.toHaveBeenCalled();
    expect(mocks.findReservations).not.toHaveBeenCalled();
    expect(mocks.findRestaurant).not.toHaveBeenCalled();
    expect(mocks.getBillingStatus).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('envoie le rapport 12/7 avec le jour Paris, le vrai état des réservations et le sujet exact', async () => {
    const countedReservations = [
      {
        state: 'CONFIRMED',
        status: 'CONFIRMED',
        partySize: 2,
        confirmedRevenue: 120,
        estimatedRevenue: 80,
      },
      {
        state: 'SEATED',
        status: 'SEATED',
        partySize: 3,
        confirmedRevenue: null,
        estimatedRevenue: 60,
      },
      {
        state: 'HONORED',
        status: 'HONORED',
        partySize: 2,
        confirmedRevenue: null,
        estimatedRevenue: 40,
      },
      {
        state: 'CONFIRMED',
        status: 'CONFIRMED',
        partySize: 4,
        confirmedRevenue: 80,
        estimatedRevenue: 70,
      },
      {
        state: 'SEATED',
        status: 'SEATED',
        partySize: 1,
        confirmedRevenue: null,
        estimatedRevenue: 20,
      },
      {
        state: 'HONORED',
        status: 'HONORED',
        partySize: 3,
        confirmedRevenue: null,
        estimatedRevenue: 30,
      },
      {
        state: 'CONFIRMED',
        status: 'CONFIRMED',
        partySize: 6,
        confirmedRevenue: null,
        estimatedRevenue: 50,
      },
      {
        state: 'CANCELLED',
        status: 'CONFIRMED',
        partySize: 9,
        confirmedRevenue: 200,
        estimatedRevenue: 200,
      },
      {
        state: 'PENDING',
        status: 'CONFIRMED',
        partySize: 8,
        confirmedRevenue: 300,
        estimatedRevenue: 300,
      },
    ];
    const { dependencies, db, claimStore } = makeDependencies({
      calls: [
        ...Array.from({ length: 11 }, () => ({ outcome: 'RESERVED' })),
        { outcome: 'NO_ACTION' },
        { outcome: null },
      ],
      reservations: countedReservations,
      restaurant: {
        id: 'restaurant-1',
        name: '  Chez   Suppernote  ',
        managerEmail: ' contact@example.org ',
        siteStatus: 'ACTIVE',
      },
      now: new Date('2026-07-01T22:30:00.000Z'),
    });

    await processEveningReportJob({ restaurantId: 'restaurant-1' }, dependencies);
    await processEveningReportJob({ restaurantId: 'restaurant-1' }, dependencies);

    const email = mocks.sendEmail.mock.calls[0]?.[0];
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(
      mocks.logInfo.mock.calls.filter((call) => call[1] === 'evening report prepared'),
    ).toHaveLength(1);
    expect(email.subject).toBe(
      "Chez Suppernote : 12 appels décrochés aujourd'hui, 7 tables réservées",
    );
    expect(email.html).toContain("<h2>12 appels décrochés aujourd'hui, 7 tables réservées</h2>");
    expect(email.html).toContain('<strong>Appels décrochés</strong>');
    expect(email.html).toContain('<strong>Réservations confirmées</strong>');
    expect(email.html).toContain('<strong>Annulations</strong>');
    expect(email.html).toContain('<strong>CA estimé</strong>');
    expect(email.html).toContain('<strong>Couverts</strong>');
    expect(email.html).toContain('400,00');
    expect(email.html).toContain('21');
    expect(email.html).not.toContain('TheFork');
    expect(email.to).toBe('contact@example.org');
    expect(email.usage).toMatchObject({
      restaurantId: 'restaurant-1',
      sourceType: 'evening_report',
      sourceId: 'restaurant-1:2026-07-02',
    });
    expect(db.call.findMany).toHaveBeenCalledWith({
      where: {
        restaurantId: 'restaurant-1',
        createdAt: {
          gte: new Date('2026-07-01T22:00:00.000Z'),
          lte: new Date('2026-07-02T21:59:59.999Z'),
        },
      },
      select: { outcome: true },
    });
    expect(db.reservation.findMany).toHaveBeenCalledWith({
      where: {
        restaurantId: 'restaurant-1',
        createdAt: {
          gte: new Date('2026-07-01T22:00:00.000Z'),
          lte: new Date('2026-07-02T21:59:59.999Z'),
        },
      },
      select: {
        state: true,
        partySize: true,
        confirmedRevenue: true,
        estimatedRevenue: true,
      },
    });
    expect(mocks.getBillingStatus).toHaveBeenCalledWith({ restaurantId: 'restaurant-1' });
    expect(mocks.logInfo).toHaveBeenCalledWith(
      {
        restaurantId: 'restaurant-1',
        dayKey: '2026-07-02',
        answeredCalls: 12,
        reserved: 7,
        subject: email.subject,
      },
      'evening report prepared',
    );
    expect(mocks.logInfo.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sendEmail.mock.invocationCallOrder[0],
    );
    expect(mocks.logInfo).toHaveBeenCalledWith(
      { restaurantId: 'restaurant-1', dayKey: '2026-07-02', totalCalls: 12, reserved: 7 },
      'evening report sent',
    );
    expect(claimStore.set.mock.calls[0]?.[3]).toBe(7 * 24 * 60 * 60);
  });

  it('emploie les singuliers et omet zéro réservation dans le sujet', async () => {
    const { dependencies } = makeDependencies({
      calls: [{ outcome: 'ANSWERED' }],
      reservations: [],
    });

    await processEveningReportJob(
      { restaurantId: 'restaurant-1', dayKey: '2026-07-02' },
      dependencies,
    );

    expect(mocks.sendEmail.mock.calls[0]?.[0].subject).toBe(
      "Chez Suppernote : 1 appel décroché aujourd'hui",
    );
    expect(mocks.sendEmail.mock.calls[0]?.[0].html).toContain(
      "<h2>1 appel décroché aujourd'hui</h2>",
    );
    expect(mocks.sendEmail.mock.calls[0]?.[0].subject).not.toContain('0 table');
  });

  it('envoie une seule journée vide par restaurant, puis reprend le rapport dès qu’il y a un appel', async () => {
    const { dependencies, db, claimStore } = makeDependencies({
      calls: [{ outcome: null }],
      reservations: [{ state: 'CONFIRMED', partySize: 2 }],
    });
    const firstJob = { restaurantId: 'restaurant-1', dayKey: '2026-07-02' };

    await processEveningReportJob(firstJob, dependencies);
    const emptyEmail = mocks.sendEmail.mock.calls[0]?.[0];
    await processEveningReportJob(firstJob, dependencies);
    await processEveningReportJob(
      { restaurantId: 'restaurant-1', dayKey: '2026-07-03' },
      dependencies,
    );

    expect(emptyEmail.subject).toBe("Chez Suppernote : aucun appel reçu aujourd'hui");
    expect(emptyEmail.html).toContain("Le renvoi d'appel n'est probablement pas encore actif");
    expect(emptyEmail.html).toContain('href="https://dashboard.suppernote.com/dashboard/settings"');
    expect(emptyEmail.html).toContain('répondez à cet e-mail');
    expect(visibleText(emptyEmail.html)).not.toMatch(/\d/);
    expect(emptyEmail.usage.sourceId).toBe('restaurant-1:2026-07-02');
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.logInfo).not.toHaveBeenCalledWith(expect.anything(), 'evening report prepared');
    expect(claimStore.set.mock.calls.every((call) => call[3] === 365 * 24 * 60 * 60)).toBe(true);
    expect(
      claimStore.values.has(buildNotificationClaimKey('evening-report-empty', 'restaurant-1')),
    ).toBe(true);

    db.call.findMany.mockResolvedValue([{ outcome: 'ANSWERED' }]);
    await processEveningReportJob(
      { restaurantId: 'restaurant-1', dayKey: '2026-07-04' },
      dependencies,
    );

    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.sendEmail.mock.calls[1]?.[0].subject).toBe(
      "Chez Suppernote : 1 appel décroché aujourd'hui, 1 table réservée",
    );
  });

  it('conserve le claim journée vide pendant 365 jours après un résultat inconnu', async () => {
    const { dependencies, claimStore } = makeDependencies();
    const unknownResult: NotificationSendResult = {
      outcome: 'unknown',
      provider: 'resend',
      channel: 'email',
    };
    mocks.sendEmail.mockResolvedValueOnce(unknownResult);
    const job = { restaurantId: 'restaurant-1', dayKey: '2026-07-02' };

    await processEveningReportJob(job, dependencies);
    await processEveningReportJob(job, dependencies);

    const claimKey = buildNotificationClaimKey('evening-report-empty', 'restaurant-1');
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(JSON.parse(claimStore.values.get(claimKey) ?? '{}').status).toBe('unknown');
    expect(claimStore.set.mock.calls.every((call) => call[3] === 365 * 24 * 60 * 60)).toBe(true);
  });

  it('conserve le jour Paris de l’occurrence planifiée pour un job retardé', () => {
    const data = { restaurantId: 'restaurant-1' };
    const scheduledAt = Date.parse('2026-07-01T21:00:00.000Z');

    expect(resolveEveningReportJobData(data, scheduledAt, true)).toEqual({
      ...data,
      dayKey: '2026-07-01',
    });
    expect(
      resolveEveningReportJobData({ ...data, dayKey: '2026-07-03' }, scheduledAt, true),
    ).toEqual({ ...data, dayKey: '2026-07-03' });
    expect(resolveEveningReportJobData(data, scheduledAt, false)).toEqual(data);
  });

  it('utilise le jour de l’occurrence BullMQ si le worker traite le job après minuit Paris', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-02T06:00:00.000Z'));
    mocks.findCalls.mockResolvedValue([{ outcome: 'ANSWERED' }]);
    const job = makeJob();
    job.opts.prevMillis = Date.parse('2026-07-01T21:00:00.000Z');

    try {
      await (mocks.processor as (job: Job) => Promise<void>)(job);
    } finally {
      vi.useRealTimers();
    }

    const email = mocks.sendEmail.mock.calls[0]?.[0];
    expect(email.subject).toBe("Chez Suppernote : 1 appel décroché aujourd'hui");
    expect(email.usage.sourceId).toBe('restaurant-1:2026-07-01');
    expect(mocks.findCalls).toHaveBeenCalledWith({
      where: {
        restaurantId: 'restaurant-1',
        createdAt: {
          gte: new Date('2026-06-30T22:00:00.000Z'),
          lte: new Date('2026-07-01T21:59:59.999Z'),
        },
      },
      select: { outcome: true },
    });
  });

  it('envoie pendant un essai dont l’échéance est strictement future', async () => {
    const { dependencies } = makeDependencies({
      calls: [{ outcome: 'ANSWERED' }],
      billingStatus: {
        subscriptionStatus: 'trialing',
        currentPeriodEnd: '2026-07-02T12:00:00.001Z',
      },
    });

    await processEveningReportJob(
      { restaurantId: 'restaurant-1', dayKey: '2026-07-02' },
      dependencies,
    );

    expect(mocks.sendEmail).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'abonnement annulé',
      { subscriptionStatus: 'canceled', currentPeriodEnd: null },
      'ACTIVE',
      'contact@example.org',
    ],
    [
      'sans abonnement',
      { subscriptionStatus: null, currentPeriodEnd: null },
      'ACTIVE',
      'contact@example.org',
    ],
    [
      'essai expiré',
      { subscriptionStatus: 'trialing', currentPeriodEnd: '2026-07-02T11:59:59.999Z' },
      'ACTIVE',
      'contact@example.org',
    ],
    [
      'essai expirant maintenant',
      { subscriptionStatus: 'trialing', currentPeriodEnd: '2026-07-02T12:00:00.000Z' },
      'ACTIVE',
      'contact@example.org',
    ],
    [
      'restaurant archivé',
      { subscriptionStatus: 'trialing', currentPeriodEnd: null },
      'ARCHIVED',
      'contact@example.org',
    ],
    [
      'adresse invalide',
      { subscriptionStatus: 'trialing', currentPeriodEnd: null },
      'ACTIVE',
      'pas-une-adresse',
    ],
    [
      'domaine invalide',
      { subscriptionStatus: 'trialing', currentPeriodEnd: null },
      'ACTIVE',
      'foo@bar..com',
    ],
  ])(
    'ne contacte pas un restaurant non éligible (%s)',
    async (_label, billingStatus, siteStatus, managerEmail) => {
      const { dependencies } = makeDependencies({
        calls: [{ outcome: 'ANSWERED' }],
        restaurant: {
          id: 'restaurant-1',
          name: 'Chez Suppernote',
          managerEmail,
          siteStatus,
        },
        billingStatus,
      });

      await processEveningReportJob(
        { restaurantId: 'restaurant-1', dayKey: '2026-07-02' },
        dependencies,
      );

      expect(mocks.sendEmail).not.toHaveBeenCalled();
      expect(mocks.logInfo).toHaveBeenCalledWith(
        { restaurantId: 'restaurant-1' },
        'evening report skipped (not trialing)',
      );
    },
  );

  it('ne filtre pas l’essai et garde le sujet historique quand le flag commercial est off', async () => {
    const { dependencies, db, claimStore } = makeDependencies({
      calls: [{ outcome: null }, { outcome: 'ANSWERED' }],
      reservations: [
        {
          channel: 'WEB',
          source: 'WEBSITE',
          state: 'CONFIRMED',
          status: 'CONFIRMED',
          partySize: 2,
          estimatedRevenue: 70,
        },
      ],
      commercialEnabled: false,
      billingStatus: { subscriptionStatus: 'canceled', currentPeriodEnd: null },
    });

    await processEveningReportJob(
      { restaurantId: 'restaurant-1', dayKey: '2026-07-02' },
      dependencies,
    );

    const email = mocks.sendEmail.mock.calls[0]?.[0];
    const legacyLabel = new Date('2026-07-02T00:00:00.000Z').toLocaleDateString('fr-FR');
    expect(email.subject).toBe(`📊 Résumé Suppernote — ${legacyLabel}`);
    expect(email.html).toContain('Appels reçus');
    expect(email.html).toContain(
      "Estimation : commissions qu'une plateforme aurait prises sur vos réservations en ligne",
    );
    expect(email.html).toMatch(/6,00\s?€/);
    expect(mocks.getBillingStatus).not.toHaveBeenCalled();
    expect(db.call.findMany).toHaveBeenCalledOnce();
    expect(claimStore.set).not.toHaveBeenCalled();
  });

  it('ne renvoie pas un résultat inconnu et conserve le claim pour le rejeu', async () => {
    const { dependencies, claimStore } = makeDependencies({
      calls: [{ outcome: 'ANSWERED' }],
    });
    const unknownResult: NotificationSendResult = {
      outcome: 'unknown',
      provider: 'resend',
      channel: 'email',
    };
    mocks.sendEmail.mockResolvedValueOnce(unknownResult);
    const job = { restaurantId: 'restaurant-1', dayKey: '2026-07-02' };

    await processEveningReportJob(job, dependencies);
    await processEveningReportJob(job, dependencies);

    const claimKey = buildNotificationClaimKey('evening-report', 'restaurant-1:2026-07-02');
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(JSON.parse(claimStore.values.get(claimKey) ?? '{}').status).toBe('unknown');
    expect(mocks.logInfo).not.toHaveBeenCalledWith(expect.anything(), 'evening report sent');
  });

  it('libère un échec certain pour permettre une nouvelle tentative', async () => {
    const { dependencies, claimStore } = makeDependencies({
      calls: [{ outcome: 'ANSWERED' }],
    });
    const refusedResult: NotificationSendResult = {
      outcome: 'failure_certain',
      provider: 'resend',
      channel: 'email',
    };
    mocks.sendEmail.mockResolvedValueOnce(refusedResult).mockResolvedValueOnce(undefined);
    const job = { restaurantId: 'restaurant-1', dayKey: '2026-07-02' };
    const claimKey = buildNotificationClaimKey('evening-report', 'restaurant-1:2026-07-02');

    await expect(processEveningReportJob(job, dependencies)).rejects.toThrow();
    expect(claimStore.values.has(claimKey)).toBe(false);
    await processEveningReportJob(job, dependencies);

    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(JSON.parse(claimStore.values.get(claimKey) ?? '{}').status).toBe('success');
  });
});
