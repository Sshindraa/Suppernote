import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import {
  processMarketingAutomationJob,
  type MarketingAutomationWorkerDependencies,
} from '../marketing-automation.worker';
import { evaluateMarketingAutomations } from '../marketing-automation.service';

vi.mock('../marketing-automation.service', () => ({
  evaluateMarketingAutomations: vi.fn(),
}));

function makeJob(): Job<{ kind: 'scan'; restaurantId?: string }> {
  return {
    id: 'automation-job-1',
    name: 'automation-scan',
    data: { kind: 'scan' },
  } as unknown as Job<{ kind: 'scan'; restaurantId?: string }>;
}

describe('marketing automation worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(evaluateMarketingAutomations).mockResolvedValue({
      automations: 3,
      campaigns: 1,
      eligible: 2,
    });
  });

  it('évalue mais n envoie rien tant que le gel fournisseur est actif', async () => {
    const campaignFindMany = vi.fn();
    const deps: MarketingAutomationWorkerDependencies = {
      db: { marketingAutomation: {}, marketingCampaign: { findMany: campaignFindMany } } as never,
      enqueueCampaign: vi.fn(),
      sendsEnabled: false,
      now: () => new Date('2026-09-13T12:00:00.000Z'),
    };

    await expect(processMarketingAutomationJob(makeJob(), deps)).resolves.toEqual({
      automations: 3,
      campaigns: 1,
      eligible: 2,
      queued: 0,
    });
    expect(campaignFindMany).not.toHaveBeenCalled();
  });

  it('réenfile les campagnes READY grâce à leur dispatch durable', async () => {
    const campaignFindMany = vi.fn().mockResolvedValue([
      { id: 'campaign-1', restaurantId: 'restaurant-1', restaurant: {} },
      { id: 'campaign-2', restaurantId: 'restaurant-1', restaurant: {} },
    ]);
    const enqueueCampaign = vi.fn().mockResolvedValue({});
    const deps: MarketingAutomationWorkerDependencies = {
      db: { marketingAutomation: {}, marketingCampaign: { findMany: campaignFindMany } } as never,
      enqueueCampaign,
      sendsEnabled: true,
      now: () => new Date('2026-09-13T12:00:00.000Z'),
    };

    await expect(processMarketingAutomationJob(makeJob(), deps)).resolves.toMatchObject({
      queued: 2,
    });
    expect(campaignFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'READY',
          automationDispatches: { some: {} },
        }),
      }),
    );
    expect(enqueueCampaign).toHaveBeenNthCalledWith(
      1,
      'send-campaign',
      { campaignId: 'campaign-1', restaurantId: 'restaurant-1' },
      { jobId: 'marketing-campaign-campaign-1' },
    );
  });

  it.each([
    ['hors essai', undefined, ['martinique']],
    ['essai du restaurant', 'r', ['martinique']],
    ['essai d’un autre', 'autre', []],
  ])('la nuit ou hors essai, laisse la campagne prête (%s)', async (_, pilot, queued) => {
    if (pilot) {
      vi.stubEnv('MARKETING_SENDS_ALL_RESTAURANTS', 'false');
      vi.stubEnv('MARKETING_PILOT_RESTAURANT_ID', pilot);
    }
    vi.stubEnv('MARKETING_RECIPIENT_ALLOWLIST', 'testeur@example.com');
    const enqueueCampaign = vi.fn().mockResolvedValue({});
    const campaign = (id: string, timezone: string, chezLui: string) => ({
      id,
      restaurantId: 'r',
      channel: 'EMAIL',
      timezone,
      restaurant: { timezone: chezLui },
    });
    const deps: MarketingAutomationWorkerDependencies = {
      db: {
        marketingAutomation: {},
        marketingCampaign: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              campaign('paris', 'Europe/Paris', 'Europe/Paris'),
              campaign('martinique', 'America/Martinique', 'America/Martinique'),
              campaign('nuit-chez-le-restaurant', 'America/Martinique', 'Europe/Paris'),
            ]),
        },
      } as never,
      enqueueCampaign,
      sendsEnabled: true,
      // 23 h 15 à Paris, 17 h 15 en Martinique.
      now: () => new Date('2026-09-13T21:15:00.000Z'),
    };

    await expect(processMarketingAutomationJob(makeJob(), deps)).resolves.toMatchObject({
      queued: queued.length,
    });
    expect(enqueueCampaign.mock.calls.map(([, data]) => data.campaignId)).toEqual(queued);
    vi.unstubAllEnvs();
  });
});
