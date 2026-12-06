import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';

const mocks = vi.hoisted(() => ({
  processor: undefined as unknown,
  findCalls: vi.fn(),
  findReservations: vi.fn(),
  findRestaurant: vi.fn(),
  sendEmail: vi.fn(),
  buildReportEmail: vi.fn().mockReturnValue('rapport'),
  enabled: false,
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
  },
}));
vi.mock('../../../redis/client', () => ({ redisQueue: {} }));
vi.mock('../../../db/client', () => ({
  db: {
    call: { findMany: mocks.findCalls },
    reservation: { findMany: mocks.findReservations },
    restaurant: { findUnique: mocks.findRestaurant },
  },
}));
vi.mock('../../../email', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('../../../../modules/analytics/report.service', () => ({
  buildReportEmail: mocks.buildReportEmail,
}));
vi.mock('../helper', () => ({
  setupWorkerListeners: vi.fn(),
  jobLogger: () => ({ info: mocks.logInfo, warn: mocks.logWarn, error: mocks.logError }),
}));

import '../evening-report.worker';

function makeJob(): Job {
  return {
    id: 'nightly-report-test',
    name: 'nightly',
    data: { restaurantId: 'restaurant-test' },
  } as unknown as Job;
}

describe('evening-report.worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled = false;
  });

  it('skips queued reports without querying data or sending email when disabled', async () => {
    const processor = mocks.processor as (job: Job) => Promise<void>;

    await processor(makeJob());

    expect(mocks.logInfo).toHaveBeenCalledWith(
      'evening report skipped because email reports are disabled in this environment',
    );
    expect(mocks.findCalls).not.toHaveBeenCalled();
    expect(mocks.findReservations).not.toHaveBeenCalled();
    expect(mocks.findRestaurant).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('transmet les réservations et leurs canaux au rapport', async () => {
    mocks.enabled = true;
    const reservations = [
      { state: 'CONFIRMED', status: 'CONFIRMED', channel: 'WEB', partySize: 2 },
      { state: 'SEATED', status: 'SEATED', channel: 'API', source: 'WALK_IN', partySize: 3 },
    ];
    mocks.findCalls.mockResolvedValue([]);
    mocks.findReservations.mockResolvedValue(reservations);
    mocks.findRestaurant.mockResolvedValue({
      name: 'Restaurant',
      managerEmail: 'contact@example.org',
    });

    await (mocks.processor as (job: Job) => Promise<void>)(makeJob());

    expect(mocks.buildReportEmail).toHaveBeenCalledWith(expect.objectContaining({ reservations }));
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
  });
});
