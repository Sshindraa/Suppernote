import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../db/client';
import { processReengagement } from '../reengagement.worker';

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

  it('sans numéro, relance sur la seule page en ligne', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ROOM, { phoneNumber: '+000chez-sokar' }),
    );

    const outcome = await processReengagement({ restaurantId: 'rest-1', type: 'stalled' }, '42');

    expect(outcome).toBe('sent');
    expect(sendEmail.mock.calls[0][0].html).not.toContain('+000');
  });

  it('ne relance pas un restaurant qui n’attend plus que son numéro', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant([...ROOM, 'connect-identity', 'connect-activation'], {
        phoneNumber: '+000chez-sokar',
      }),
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
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant(ALL));

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'inactive' }, '43')).toBe(
      'sent',
    );
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.subject).toBe('Chez Suppernote : entendez votre assistant');
    expect(sent.html).toContain('04 51 22 19 99');
  });

  it('inactive : ne relance pas si l’appel test a déjà été validé', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(
      restaurant(ALL, { firstCallAt: new Date() }),
    );

    expect(await processReengagement({ restaurantId: 'rest-1', type: 'inactive' }, '43')).toBe(
      'already-complete',
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('inactive : un parcours resté incomplet reçoit la relance de ce qui reste', async () => {
    vi.mocked(db.restaurant.findUnique).mockResolvedValue(restaurant([...ROOM, 'knowledge']));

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
