import { describe, expect, it, vi } from 'vitest';
import { onboardingJobId, scheduleOnboardingJob } from '../reengagement-schedule';

function queueWith(existing: { remove: () => Promise<void> } | null) {
  return {
    getJob: vi.fn().mockResolvedValue(existing),
    add: vi.fn().mockResolvedValue({}),
  };
}

describe('onboardingJobId', () => {
  it('utilise un identifiant stable par restaurant et par type', () => {
    expect(onboardingJobId('welcome', 'rest-1')).toBe('welcome-rest-1');
    expect(onboardingJobId('stalled', 'rest-1')).toBe('reengagement-stalled-rest-1');
    expect(onboardingJobId('inactive', 'rest-1')).toBe('reengagement-inactive-rest-1');
  });
});

describe('scheduleOnboardingJob', () => {
  it('supprime le job existant avant de le recréer avec le même identifiant', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const queue = queueWith({ remove });

    await scheduleOnboardingJob(queue, {
      restaurantId: 'rest-1',
      type: 'stalled',
      delayMs: 3 * 24 * 60 * 60 * 1000,
    });

    expect(queue.getJob).toHaveBeenCalledWith('reengagement-stalled-rest-1');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(queue.add.mock.invocationCallOrder[0]);
    expect(queue.add).toHaveBeenCalledWith(
      'reengagement-stalled-rest-1',
      { restaurantId: 'rest-1', type: 'stalled' },
      { delay: 3 * 24 * 60 * 60 * 1000, jobId: 'reengagement-stalled-rest-1' },
    );
  });

  it('ajoute le job même si la lecture de l’ancien échoue', async () => {
    const queue = {
      getJob: vi.fn().mockRejectedValue(new Error('Redis down')),
      add: vi.fn().mockResolvedValue({}),
    };

    await expect(
      scheduleOnboardingJob(queue, { restaurantId: 'rest-1', type: 'welcome', delayMs: 0 }),
    ).resolves.toBeUndefined();
    expect(queue.add).toHaveBeenCalledWith(
      'welcome-rest-1',
      { restaurantId: 'rest-1', type: 'welcome' },
      { delay: 0, jobId: 'welcome-rest-1' },
    );
  });
});
