import { describe, expect, it, vi } from 'vitest';
import {
  deferredOnboardingJobId,
  onboardingJobId,
  scheduleDeferredOnboardingJob,
  scheduleOnboardingJob,
} from '../reengagement-schedule';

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
    expect(onboardingJobId('forwarding-day1', 'rest-1')).toBe(
      'reengagement-forwarding-day1-rest-1',
    );
    expect(onboardingJobId('forwarding-day7', 'rest-1')).toBe(
      'reengagement-forwarding-day7-rest-1',
    );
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

describe('jobId des relances de renvoi', () => {
  const anchor = new Date('2026-12-01T10:00:00.000Z'); // 11:00 Europe/Paris
  const otherAnchor = new Date('2026-12-02T23:30:00.000Z'); // 00:30 Europe/Paris le 3

  it('deux paliers ont deux identifiants distincts', () => {
    expect(onboardingJobId('forwarding-day1', 'rest-1', anchor)).not.toBe(
      onboardingJobId('forwarding-day3', 'rest-1', anchor),
    );
  });

  it('deux ancres d’essai donnent deux identifiants distincts', () => {
    expect(onboardingJobId('forwarding-day1', 'rest-1', anchor)).toBe(
      'reengagement-forwarding-day1-rest-1-2026-12-01',
    );
    expect(onboardingJobId('forwarding-day1', 'rest-1', otherAnchor)).toBe(
      'reengagement-forwarding-day1-rest-1-2026-12-03',
    );
  });

  it('un type non-forwarding garde son identifiant historique, même avec une ancre', () => {
    expect(onboardingJobId('stalled', 'rest-1', anchor)).toBe('reengagement-stalled-rest-1');
    expect(onboardingJobId('welcome', 'rest-1', anchor)).toBe('welcome-rest-1');
  });

  it('sans ancre connue, un type forwarding garde l’identifiant sans suffixe', () => {
    expect(onboardingJobId('forwarding-day1', 'rest-1')).toBe(
      'reengagement-forwarding-day1-rest-1',
    );
    expect(onboardingJobId('forwarding-day1', 'rest-1', null)).toBe(
      'reengagement-forwarding-day1-rest-1',
    );
  });

  it('le report d’une relance porte le jour de l’ancre et celui du report', () => {
    expect(
      deferredOnboardingJobId(
        'forwarding-day1',
        'rest-1',
        new Date('2026-12-08T08:00:00.000Z'),
        anchor,
      ),
    ).toBe('reengagement-forwarding-day1-rest-1-2026-12-01-deferred-2026-12-08');
  });
});

describe('report au lendemain', () => {
  it('donne au report un identifiant distinct, stable par jour cible', () => {
    const at = new Date('2026-12-08T08:00:00.000Z'); // 09:00 Europe/Paris
    expect(deferredOnboardingJobId('welcome', 'rest-1', at)).toBe(
      'welcome-rest-1-deferred-2026-12-08',
    );
    expect(deferredOnboardingJobId('stalled', 'rest-1', at)).toBe(
      'reengagement-stalled-rest-1-deferred-2026-12-08',
    );
    expect(deferredOnboardingJobId('welcome', 'rest-1', at)).not.toBe(
      onboardingJobId('welcome', 'rest-1'),
    );
  });

  it('ajoute le report sans supprimer le job courant (aucun getJob)', async () => {
    const queue = { add: vi.fn().mockResolvedValue({}) };
    const at = new Date('2026-12-08T08:00:00.000Z');

    const jobId = await scheduleDeferredOnboardingJob(queue, {
      restaurantId: 'rest-1',
      type: 'welcome',
      at,
      now: new Date('2026-12-07T10:00:00.000Z'),
    });

    expect(jobId).toBe('welcome-rest-1-deferred-2026-12-08');
    expect(queue.add).toHaveBeenCalledWith(
      'welcome-rest-1-deferred-2026-12-08',
      { restaurantId: 'rest-1', type: 'welcome' },
      { delay: 22 * 60 * 60 * 1000, jobId: 'welcome-rest-1-deferred-2026-12-08' },
    );
  });
});
