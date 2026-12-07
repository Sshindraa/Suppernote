import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../db/client';
import {
  forwardingReminderDue,
  forwardingStepOf,
  processReengagement,
} from '../reengagement.worker';

const sendEmail = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../../../email', () => ({ sendEmail }));

const loadFloorStats = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ tableCount: 0, seatCount: 0, largestTableCapacity: 0 }),
);
vi.mock('../../../../modules/restaurants/onboarding-floor.service', () => ({ loadFloorStats }));

const resolveAccountOwnerEmail = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock('../../../../modules/restaurants/account-email.service', () => ({
  resolveAccountOwnerEmail,
}));

const claimLifecycleEmailSlot = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const hasBillingLifecycleConflict = vi.hoisted(() => vi.fn().mockResolvedValue(false));
vi.mock('../../../email/lifecycle-guard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../email/lifecycle-guard')>()),
  claimLifecycleEmailSlot,
  hasBillingLifecycleConflict,
}));

const scheduleDeferredOnboardingJob = vi.hoisted(() => vi.fn().mockResolvedValue('deferred-job'));
vi.mock('../../../../modules/restaurants/reengagement-schedule', () => ({
  scheduleDeferredOnboardingJob,
}));

// Ledger des relances : Set en mémoire, sémantique réelle du marqueur unique (restaurant, palier).
const ledger = vi.hoisted(() => {
  const sent = new Set<string>();
  const key = (restaurantId: string, step: string): string => `${restaurantId}:${step}`;
  return {
    sent,
    forwardingRelanceSent: vi.fn(async (restaurantId: string, step: string) =>
      sent.has(key(restaurantId, step)),
    ),
    claimForwardingRelance: vi.fn(
      async (args: { restaurantId: string; step: string; anchorAt: Date }) => {
        if (sent.has(key(args.restaurantId, args.step))) return false;
        sent.add(key(args.restaurantId, args.step));
        return true;
      },
    ),
    releaseForwardingRelance: vi.fn(async (args: { restaurantId: string; step: string }) => {
      sent.delete(key(args.restaurantId, args.step));
    }),
  };
});
vi.mock('../../../../modules/restaurants/forwarding-relance-ledger', () => ({
  forwardingRelanceSent: ledger.forwardingRelanceSent,
  claimForwardingRelance: ledger.claimForwardingRelance,
  releaseForwardingRelance: ledger.releaseForwardingRelance,
}));

const loggerError = vi.hoisted(() => vi.fn());
vi.mock('../../../logger/pino', () => ({
  logger: {
    error: loggerError,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() })),
  },
}));

type Task =
  | 'restaurant'
  | 'hours'
  | 'floor'
  | 'knowledge'
  | 'phone'
  | 'connect-identity'
  | 'connect-activation';

function restaurant(
  completed: Task[],
  overrides: Record<string, unknown> = {},
): Awaited<ReturnType<typeof db.restaurant.findUnique>> {
  return {
    id: 'rest-1',
    name: 'Chez Suppernote',
    managerEmail: 'gerant@example.com',
    phoneNumber: '+33451221999',
    firstCallAt: null,
    onboardingLastSeenAt: null,
    forwardingConfiguredAt: null,
    forwardingVerifiedAt: null,
    onboardingCompletedAt: null,
    onboardingActivatedAt: null,
    onboardingTasks: Object.fromEntries(completed.map((key) => [key, { status: 'completed' }])),
    ...overrides,
  } as never;
}

const ROOM: Task[] = ['restaurant', 'hours', 'floor'];
const ALL: Task[] = [...ROOM, 'knowledge', 'phone', 'connect-identity', 'connect-activation'];

describe('processReengagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    claimLifecycleEmailSlot.mockResolvedValue(true);
    hasBillingLifecycleConflict.mockResolvedValue(false);
    process.env.DASHBOARD_URL = 'https://suppernote.com';
  });

  it('relance un restaurateur dont la salle est prête et qui a un numéro', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ROOM));

    const outcome = await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42');

    expect(outcome).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.to).toBe('gerant@example.com');
    expect(sent.subject).toBe('Chez Suppernote : il vous reste deux canaux à activer');
    expect(sent.usage).toMatchObject({
      restaurantId: 'rest-1',
      sourceType: 'onboarding_reengagement',
      sourceId: 'rest-1:stalled:42',
    });
  });

  it('ne relance pas un restaurant qui attend son numéro Suppernote', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ROOM, { phoneNumber: '+000chez-sokar' }),
    );

    const outcome = await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42');

    expect(outcome).toBe('waiting-number');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sans adresse enregistrée, écrit à l’adresse de connexion du compte', async () => {
    resolveAccountOwnerEmail.mockResolvedValueOnce('compte@example.com');
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { managerEmail: '', accountId: 'acc-1', phoneNumber: '+000chez-sokar' }),
    );

    const outcome = await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42');

    expect(outcome).toBe('sent');
    expect(resolveAccountOwnerEmail).toHaveBeenCalledWith('acc-1');
    expect(sendEmail.mock.calls[0][0].to).toBe('compte@example.com');
    expect(sendEmail.mock.calls[0][0].subject).toBe(
      'Chez Suppernote : terminez la configuration de votre salle',
    );
  });

  it('préfère l’adresse enregistrée à celle de la connexion', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ROOM));

    await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42');

    expect(resolveAccountOwnerEmail).not.toHaveBeenCalled();
    expect(sendEmail.mock.calls[0][0].to).toBe('gerant@example.com');
  });

  it('ne relance pas sans aucune adresse, et ne fait pas échouer le job', async () => {
    resolveAccountOwnerEmail.mockResolvedValueOnce(null);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant([], { managerEmail: '' }));

    await expect(
      processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42'),
    ).resolves.toBe('no-email');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('ne cherche pas d’adresse quand la relance n’a pas d’objet', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ALL, { managerEmail: '' }));

    await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42');

    expect(resolveAccountOwnerEmail).not.toHaveBeenCalled();
  });

  it('ne relance pas quelqu’un revenu depuis moins de 24 h', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ROOM, { onboardingLastSeenAt: new Date(Date.now() - 60 * 60 * 1000) }),
    );

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42')).toBe(
      'recently-active',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('ne relance pas quand tout est terminé (stalled)', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ALL));

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42')).toBe(
      'already-complete',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('inactive : parcours terminé sans appel test validé, le numéro est dans l’e-mail', async () => {
    // Depuis la carte 3/3a, `inactive` n'est envoyé que si le renvoi est vérifié ; sinon la
    // relance de renvoi prend le relais (`forwarding-track-owns`).
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ALL, { forwardingVerifiedAt: new Date() }),
    );

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'inactive' }, '43')).toBe(
      'sent',
    );
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.subject).toBe('Chez Suppernote : entendez votre assistant');
    expect(sent.html).toContain('04 51 22 19 99');
  });

  it('inactive : ne relance pas si l’appel test a déjà été validé', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ALL, { firstCallAt: new Date(), forwardingVerifiedAt: new Date() }),
    );

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'inactive' }, '43')).toBe(
      'already-complete',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('inactive : un parcours resté incomplet reçoit la relance de ce qui reste', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([...ROOM, 'knowledge'], { forwardingVerifiedAt: new Date() }),
    );

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'inactive' }, '43')).toBe(
      'sent',
    );
    expect(sendEmail.mock.calls[0][0].subject).toBe(
      'Chez Suppernote : il vous reste un canal à activer',
    );
  });

  it('ignore un restaurant supprimé', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(null);

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42')).toBe(
      'restaurant-not-found',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  describe('bienvenue', () => {
    it('envoie une seule fois la bienvenue au propriétaire du compte', async () => {
      resolveAccountOwnerEmail.mockResolvedValueOnce('proprietaire@example.com');
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(
        restaurant([], {
          managerEmail: '',
          accountId: 'acc-1',
          onboardingLastSeenAt: new Date(),
        }),
      );

      const outcome = await processReengagement(
        { restaurantId: 'rest-1', type: 'welcome' },
        'welcome-rest-1',
      );

      expect(outcome).toBe('sent');
      expect(sendEmail).toHaveBeenCalledTimes(1);
      const sent = sendEmail.mock.calls[0][0];
      expect(sent.to).toBe('proprietaire@example.com');
      expect(sent.subject).toBe('Chez Suppernote : bienvenue sur Suppernote');
      expect(sent.html).toContain('Configurer mon restaurant');
      expect(sent.usage).toEqual(
        expect.objectContaining({
          restaurantId: 'rest-1',
          sourceType: 'welcome',
          sourceId: 'rest-1:welcome',
          metadata: { messageType: 'welcome' },
        }),
      );
      expect(claimLifecycleEmailSlot).toHaveBeenCalledWith(
        expect.objectContaining({ restaurantId: 'rest-1', kind: 'welcome' }),
      );
    });

    it('préfère managerEmail quand il est renseigné (restaurant de test QA)', async () => {
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(
        restaurant([], { managerEmail: 'qa@example.com', accountId: 'acc-1' }),
      );

      expect(
        await processReengagement({ restaurantId: 'rest-1', type: 'welcome' }, 'welcome-rest-1'),
      ).toBe('sent');
      expect(resolveAccountOwnerEmail).not.toHaveBeenCalled();
      expect(sendEmail.mock.calls[0][0].to).toBe('qa@example.com');
    });

    it('ne consomme pas le créneau sans destinataire', async () => {
      resolveAccountOwnerEmail.mockResolvedValueOnce(null);
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(
        restaurant([], { managerEmail: '', accountId: 'acc-1' }),
      );

      expect(
        await processReengagement({ restaurantId: 'rest-1', type: 'welcome' }, 'welcome-rest-1'),
      ).toBe('no-email');
      expect(claimLifecycleEmailSlot).not.toHaveBeenCalled();
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('reporte au lendemain 09:00 Paris quand un autre message occupe le jour', async () => {
      claimLifecycleEmailSlot.mockResolvedValueOnce(false);
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(
        restaurant([], { managerEmail: 'gerant@example.com' }),
      );
      const now = new Date('2026-12-07T10:00:00.000Z');

      const outcome = await processReengagement(
        { restaurantId: 'rest-1', type: 'welcome' },
        'welcome-rest-1',
        now,
      );

      expect(outcome).toBe('deferred-collision');
      expect(sendEmail).not.toHaveBeenCalled();
      expect(scheduleDeferredOnboardingJob).toHaveBeenCalledWith(expect.anything(), {
        restaurantId: 'rest-1',
        type: 'welcome',
        at: new Date('2026-12-08T08:00:00.000Z'),
        now,
      });
    });

    it('ne perd pas le message quand la reprogrammation échoue : erreur tracée puis relancée', async () => {
      claimLifecycleEmailSlot.mockResolvedValueOnce(false);
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(
        restaurant([], { managerEmail: 'gerant@example.com' }),
      );
      scheduleDeferredOnboardingJob.mockRejectedValueOnce(new Error('Redis down'));
      const now = new Date('2026-12-07T10:00:00.000Z');

      await expect(
        processReengagement({ restaurantId: 'rest-1', type: 'welcome' }, 'welcome-rest-1', now),
      ).rejects.toThrow('Redis down');

      expect(sendEmail).not.toHaveBeenCalled();
      expect(loggerError).toHaveBeenCalledWith(
        expect.objectContaining({ restaurantId: 'rest-1', type: 'welcome' }),
        'onboarding lifecycle e-mail deferral failed',
      );
    });
  });

  describe('anti-collision des relances', () => {
    it('reporte une relance quand un avis de fin d’essai occupe déjà le jour', async () => {
      hasBillingLifecycleConflict.mockResolvedValueOnce(true);
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ROOM));
      const now = new Date('2026-12-07T10:00:00.000Z');

      const outcome = await processReengagement(
        { restaurantId: 'rest-1', type: 'stalled' },
        '42',
        now,
      );

      expect(outcome).toBe('deferred-collision');
      expect(sendEmail).not.toHaveBeenCalled();
      expect(claimLifecycleEmailSlot).not.toHaveBeenCalled();
      expect(scheduleDeferredOnboardingJob).toHaveBeenCalledWith(expect.anything(), {
        restaurantId: 'rest-1',
        type: 'stalled',
        at: new Date('2026-12-08T08:00:00.000Z'),
        now,
      });
    });

    it('reporte une relance quand le créneau du jour est déjà pris', async () => {
      claimLifecycleEmailSlot.mockResolvedValueOnce(false);
      vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ROOM));
      const now = new Date('2026-12-07T10:00:00.000Z');

      const outcome = await processReengagement(
        { restaurantId: 'rest-1', type: 'stalled' },
        '42',
        now,
      );

      expect(outcome).toBe('deferred-collision');
      expect(sendEmail).not.toHaveBeenCalled();
      expect(scheduleDeferredOnboardingJob).toHaveBeenCalledWith(expect.anything(), {
        restaurantId: 'rest-1',
        type: 'stalled',
        at: new Date('2026-12-08T08:00:00.000Z'),
        now,
      });
    });
  });
});

const NOW = new Date('2026-12-07T10:00:00.000Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * 86_400_000);
const hoursAgo = (hours: number): Date => new Date(NOW.getTime() - hours * 3_600_000);

describe('relances du renvoi d’appel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ledger.sent.clear();
    claimLifecycleEmailSlot.mockResolvedValue(true);
    hasBillingLifecycleConflict.mockResolvedValue(false);
    resolveAccountOwnerEmail.mockResolvedValue(null);
    process.env.DASHBOARD_URL = 'https://suppernote.com';
  });

  it('ne relance jamais un renvoi vérifié, même après le palier J+3', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], {
        forwardingConfiguredAt: daysAgo(5),
        forwardingVerifiedAt: daysAgo(2),
        onboardingCompletedAt: daysAgo(4),
      }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day3' },
      'forwarding-day3-rest-1',
      NOW,
    );

    expect(outcome).toBe('skipped-verified');
    expect(sendEmail).not.toHaveBeenCalled();
    expect(claimLifecycleEmailSlot).not.toHaveBeenCalled();
  });

  it('déclaratif à J+1 passé : relance courte avec le code de renvoi et le lien', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], {
        forwardingConfiguredAt: daysAgo(1),
        onboardingCompletedAt: hoursAgo(36),
        phoneNumber: '+33612345678',
      }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day1' },
      'forwarding-day1-rest-1',
      NOW,
    );

    expect(outcome).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.html).toContain('*21*+33612345678#');
    expect(sent.html).toContain('?step=phone');
    expect(sent.usage).toEqual(
      expect.objectContaining({
        restaurantId: 'rest-1',
        sourceType: 'onboarding_forwarding_reminder',
        sourceId: 'rest-1:forwarding-day1:forwarding-day1-rest-1',
        metadata: {
          messageType: 'onboarding_forwarding_reminder',
          forwardingStep: 'day1',
        },
      }),
    );
    expect(claimLifecycleEmailSlot).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: 'rest-1', kind: 'forwarding-day1' }),
    );
  });

  it('renvoi jamais demandé à J+3 : envoie quand même, sous la garde forwarding-day3', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(4) }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day3' },
      'forwarding-day3-rest-1',
      NOW,
    );

    expect(outcome).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(claimLifecycleEmailSlot).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: 'rest-1', kind: 'forwarding-day3' }),
    );
  });

  it('J+7 : dernier palier, sous la garde forwarding-day7', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingActivatedAt: daysAgo(8) }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day7' },
      'forwarding-day7-rest-1',
      NOW,
    );

    expect(outcome).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(claimLifecycleEmailSlot).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: 'rest-1', kind: 'forwarding-day7' }),
    );
  });

  it('palier pas encore dû : aucun envoi', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: hoursAgo(12) }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day1' },
      'forwarding-day1-rest-1',
      NOW,
    );

    expect(outcome).toBe('not-due');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sans ancre d’essai : aucun envoi', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant([]));

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day1' },
      'forwarding-day1-rest-1',
      NOW,
    );

    expect(outcome).toBe('no-anchor');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('créneau du jour pris : reporte au lendemain 09:00 avec le même type', async () => {
    claimLifecycleEmailSlot.mockResolvedValueOnce(false);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(2) }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day1' },
      'forwarding-day1-rest-1',
      NOW,
    );

    expect(outcome).toBe('deferred-collision');
    expect(sendEmail).not.toHaveBeenCalled();
    expect(scheduleDeferredOnboardingJob).toHaveBeenCalledWith(expect.anything(), {
      restaurantId: 'rest-1',
      type: 'forwarding-day1',
      at: new Date('2026-12-08T08:00:00.000Z'),
      now: NOW,
      anchorAt: daysAgo(2),
    });
  });

  it('avis de fin d’essai le jour même : reporte sans consommer le créneau', async () => {
    hasBillingLifecycleConflict.mockResolvedValueOnce(true);
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(4) }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day3' },
      'forwarding-day3-rest-1',
      NOW,
    );

    expect(outcome).toBe('deferred-collision');
    expect(sendEmail).not.toHaveBeenCalled();
    expect(claimLifecycleEmailSlot).not.toHaveBeenCalled();
    expect(scheduleDeferredOnboardingJob).toHaveBeenCalledWith(expect.anything(), {
      restaurantId: 'rest-1',
      type: 'forwarding-day3',
      at: new Date('2026-12-08T08:00:00.000Z'),
      now: NOW,
      anchorAt: daysAgo(4),
    });
  });

  it('numéro Suppernote inutilisable : aucun envoi', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(2), phoneNumber: '+000chez-sokar' }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'forwarding-day1' },
      'forwarding-day1-rest-1',
      NOW,
    );

    expect(outcome).toBe('waiting-number');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('inactive : supplanté par la piste renvoi tant que le renvoi n’est pas vérifié', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ALL));

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'inactive' },
      '43',
      NOW,
    );

    expect(outcome).toBe('forwarding-track-owns');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('inactive : renvoi vérifié sans appel test, part comme avant', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ALL, { forwardingVerifiedAt: daysAgo(1) }),
    );

    const outcome = await processReengagement(
      { restaurantId: 'rest-1', type: 'inactive' },
      '43',
      NOW,
    );

    expect(outcome).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(claimLifecycleEmailSlot).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: 'rest-1', kind: 'reengagement-inactive' }),
    );
  });

  it('rejoue le même palier un autre jour : un seul envoi au total, aucun créneau consommé', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(8), phoneNumber: '+336****5678' }),
    );

    expect(
      await processReengagement(
        { restaurantId: 'rest-1', type: 'forwarding-day1' },
        'forwarding-day1-rest-1-2026-11-29',
        NOW,
      ),
    ).toBe('sent');
    expect(
      await processReengagement(
        { restaurantId: 'rest-1', type: 'forwarding-day1' },
        'forwarding-day1-rest-1-2026-11-29',
        new Date(NOW.getTime() + 86_400_000),
      ),
    ).toBe('already-sent');

    expect(sendEmail).toHaveBeenCalledTimes(1);
    // Le second run sort avant la réservation du créneau quotidien.
    expect(claimLifecycleEmailSlot).toHaveBeenCalledTimes(1);
    expect(ledger.claimForwardingRelance).toHaveBeenCalledTimes(1);
  });

  it('trois paliers distincts : un envoi chacun', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(8), phoneNumber: '+336****5678' }),
    );

    for (const type of ['forwarding-day1', 'forwarding-day3', 'forwarding-day7'] as const) {
      expect(
        await processReengagement({ restaurantId: 'rest-1', type }, `${type}-rest-1`, NOW),
      ).toBe('sent');
    }

    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(ledger.claimForwardingRelance.mock.calls.map((call) => call[0].step)).toEqual([
      'day1',
      'day3',
      'day7',
    ]);
  });

  it('envoi en échec : le marqueur est libéré et l’erreur remonte pour le retry', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([], { onboardingCompletedAt: daysAgo(8), phoneNumber: '+336****5678' }),
    );
    sendEmail.mockRejectedValueOnce(new Error('SMTP down'));

    await expect(
      processReengagement(
        { restaurantId: 'rest-1', type: 'forwarding-day1' },
        'forwarding-day1-rest-1',
        NOW,
      ),
    ).rejects.toThrow('SMTP down');

    expect(ledger.releaseForwardingRelance).toHaveBeenCalledWith({
      restaurantId: 'rest-1',
      step: 'day1',
    });
    expect(ledger.sent.has('rest-1:day1')).toBe(false);

    // Le rejeu BullMQ peut réellement envoyer : le marqueur n'est plus là.
    expect(
      await processReengagement(
        { restaurantId: 'rest-1', type: 'forwarding-day1' },
        'forwarding-day1-rest-1',
        NOW,
      ),
    ).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });
});

describe('forwardingReminderDue', () => {
  const anchorAt = new Date('2026-12-01T10:00:00.000Z');

  it('est dû à N jours pile', () => {
    expect(
      forwardingReminderDue({
        anchorAt,
        step: 'day1',
        now: new Date('2026-12-02T10:00:00.000Z'),
      }),
    ).toBe(true);
    expect(
      forwardingReminderDue({
        anchorAt,
        step: 'day3',
        now: new Date('2026-12-04T10:00:00.000Z'),
      }),
    ).toBe(true);
    expect(
      forwardingReminderDue({
        anchorAt,
        step: 'day7',
        now: new Date('2026-12-08T10:00:00.000Z'),
      }),
    ).toBe(true);
  });

  it('n’est pas dû une minute avant le palier', () => {
    expect(
      forwardingReminderDue({
        anchorAt,
        step: 'day3',
        now: new Date('2026-12-04T09:59:00.000Z'),
      }),
    ).toBe(false);
  });

  it('un job en retard reste dû', () => {
    expect(
      forwardingReminderDue({
        anchorAt,
        step: 'day1',
        now: new Date('2026-12-07T10:00:00.000Z'),
      }),
    ).toBe(true);
  });
});

describe('forwardingStepOf', () => {
  it('reconnaît les trois relances de renvoi', () => {
    expect(forwardingStepOf('forwarding-day1')).toBe('day1');
    expect(forwardingStepOf('forwarding-day3')).toBe('day3');
    expect(forwardingStepOf('forwarding-day7')).toBe('day7');
  });

  it('ignore les autres messages du cycle de vie', () => {
    expect(forwardingStepOf('welcome')).toBeNull();
    expect(forwardingStepOf('stalled')).toBeNull();
    expect(forwardingStepOf('inactive')).toBeNull();
  });
});
