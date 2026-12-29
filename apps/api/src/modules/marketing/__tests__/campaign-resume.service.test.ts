import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../shared/db/client';
import { resumeStoppedCampaign, resumeVisual } from '../campaign-resume.service';

vi.mock('../../../shared/db/client', () => {
  const db = {
    marketingCampaign: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    campaignAudienceMember: { findMany: vi.fn(), createMany: vi.fn() },
    campaignMessage: { findMany: vi.fn() },
    restaurant: { findUnique: vi.fn() },
    marketingCampaignVisual: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
  return { db };
});

const NOW = new Date('2027-01-06T10:00:00.000Z');
const BODY = 'Jeudi midi ? {{reservationLink}}  STOP : {{unsubscribeUrl}}';
const stopped = {
  id: 'source',
  restaurantId: 'r1',
  name: 'Jeudi midi',
  objective: 'Remplir',
  channel: 'EMAIL',
  status: 'PAUSED',
  lastErrorCode: 'TARGET_SERVICE_CLOSED',
  subject: 'Une table jeudi',
  bodyTemplate: BODY,
  timezone: 'Europe/Paris',
  segmentId: null,
  eventId: null,
  targetServiceStart: new Date('2027-01-06T23:00:00.000Z'),
  targetServiceEnd: new Date('2027-01-07T15:00:00.000Z'),
};

/** 28 destinataires (11 acceptés, 1 à vérifier, 16 non envoyés) et 3 témoins sans message. */
function world(source: Record<string, unknown> = {}) {
  const member = (i: number, inclusionReason = 'SLOT') => ({
    customerId: `c${i}`,
    inclusionReason,
    snapshot: {},
    capturedAt: NOW,
  });
  const messages = Array.from({ length: 28 }, (_, i) => ({
    customerId: `c${i}`,
    status: i < 11 ? 'ACCEPTED' : i === 11 ? 'SENDING' : 'PENDING',
    errorCode: null,
    acceptedAt: i < 11 ? NOW : null,
  }));
  vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue({ ...stopped, ...source } as never);
  vi.mocked(db.campaignAudienceMember.findMany).mockResolvedValue([
    ...messages.map((_, i) => member(i)),
    ...[28, 29, 30].map((i) => member(i, 'HOLDOUT')),
  ] as never);
  vi.mocked(db.campaignMessage.findMany).mockResolvedValue(messages as never);
}

const resume = (extra: Record<string, unknown> = {}) =>
  resumeStoppedCampaign({ restaurantId: 'r1', campaignId: 'source', now: NOW, ...extra });
const created = () => vi.mocked(db.marketingCampaign.create).mock.calls[0]![0].data;
const audience = () =>
  vi.mocked(db.campaignAudienceMember.createMany).mock.calls[0]![0]!.data as Array<{
    customerId: string;
    inclusionReason: string;
    snapshot: Record<string, unknown>;
  }>;

describe('reprendre en brouillon une invitation arrêtée', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.restaurant.findUnique).mockResolvedValue({ timezone: 'Europe/Paris' } as never);
    vi.mocked(db.marketingCampaign.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(db.marketingCampaign.create).mockResolvedValue({
      id: 'draft',
      audienceVersion: 1,
    } as never);
  });

  it('reprend le texte tel quel, les seuls non envoyés et les témoins, sans rien programmer', async () => {
    world();
    await resume();
    expect(created()).toMatchObject({
      status: 'DRAFT',
      name: 'Jeudi midi (reprise)',
      bodyTemplate: BODY,
      subject: 'Une table jeudi',
      audienceCount: 16,
      targetServiceStart: stopped.targetServiceStart,
      targetServiceEnd: stopped.targetServiceEnd,
    });
    expect(created()).not.toHaveProperty('scheduledAt');
    const kept = audience();
    expect(kept.filter((m) => m.inclusionReason === 'SLOT').map((m) => m.customerId)).toEqual(
      Array.from({ length: 16 }, (_, i) => `c${i + 12}`),
    );
    expect(kept.filter((m) => m.inclusionReason === 'HOLDOUT')).toHaveLength(3);
    expect(db.marketingCampaign.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'PAUSED' }),
        data: expect.objectContaining({
          status: 'CANCELLED',
          lastErrorCode: 'TARGET_SERVICE_RESUMED',
        }),
      }),
    );
  });

  it('la photo et l’habillage suivent ; service passé, le jour de l’en-tête tombe', async () => {
    const visual = { photoDataUrl: 'data:image/jpeg;base64,AA', house: { day: 'jeudi' } };
    vi.mocked(db.marketingCampaignVisual.findUnique).mockResolvedValue(visual as never);
    world();
    await resume();
    expect(created()).toMatchObject({ visual: { create: visual } });

    vi.mocked(db.marketingCampaign.create).mockClear();
    world({ lastErrorCode: 'TARGET_SERVICE_ENDED' });
    await resume({ now: new Date('2027-01-07T15:00:00.000Z') });
    expect(created()).toMatchObject({ visual: { create: { house: { day: '' } } } });
  });

  it('titre et photo corrigés : le reste de l’habillage est repris ; photo retirée', async () => {
    const visual = {
      photoDataUrl: 'data:image/jpeg;base64,AA',
      house: { headline: 'A', day: 'x' },
    };
    vi.mocked(db.marketingCampaignVisual.findUnique).mockResolvedValue(visual as never);
    world();
    await resume({ headline: 'B', photo: null });
    expect(created()).toMatchObject({
      visual: { create: { photoDataUrl: null, house: { headline: 'B', day: 'x' } } },
    });
  });

  it('ce qui sera repris : sans jour une fois le service passé ; rien hors du restaurant', async () => {
    const visual = { photoDataUrl: null, house: { headline: 'A', day: 'jeudi' } };
    vi.mocked(db.marketingCampaignVisual.findUnique).mockResolvedValue(visual as never);
    world();
    const args = { restaurantId: 'r1', campaignId: 'source' };
    await expect(
      resumeVisual({ ...args, now: new Date('2027-01-07T15:00:00.000Z') }),
    ).resolves.toEqual({ photoDataUrl: null, house: { headline: 'A', day: '' } });

    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue(null);
    await expect(resumeVisual(args)).rejects.toThrow('CAMPAIGN_NOT_FOUND');
  });

  it('service passé : le brouillon garde ce service et l’origine de chaque destinataire', async () => {
    world({ lastErrorCode: 'TARGET_SERVICE_ENDED' });
    await resume({ now: new Date('2027-01-07T15:00:00.000Z') });
    expect(created()).toMatchObject({
      targetServiceStart: stopped.targetServiceStart,
      targetServiceEnd: stopped.targetServiceEnd,
    });
    expect(audience().every((m) => m.snapshot.resumedFromCampaignId === 'source')).toBe(true);
  });

  it('prend la correction du gérant', async () => {
    world();
    await resume({ bodyTemplate: 'Vendredi ? {{unsubscribeUrl}}', subject: 'Vendredi' });
    expect(created()).toMatchObject({
      bodyTemplate: 'Vendredi ? {{unsubscribeUrl}}',
      subject: 'Vendredi',
    });
  });

  it('refuse un message sans désinscription et ne touche à rien', async () => {
    world();
    await expect(resume({ bodyTemplate: 'Sans lien' })).rejects.toThrow('unsubscribeUrl');
    expect(db.marketingCampaign.updateMany).not.toHaveBeenCalled();
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
  });

  it.each([
    ['en pause pour une autre raison', { lastErrorCode: null }],
    ['envoyée', { status: 'SENT', lastErrorCode: null }],
    ['déjà reprise', { status: 'CANCELLED', lastErrorCode: 'TARGET_SERVICE_RESUMED' }],
  ])('refuse une campagne %s', async (_, source) => {
    world(source);
    await expect(resume()).rejects.toThrow('CAMPAIGN_NOT_RESUMABLE');
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
  });

  it('deux reprises en même temps : un seul brouillon', async () => {
    world();
    vi.mocked(db.marketingCampaign.updateMany).mockResolvedValue({ count: 0 });
    await expect(resume()).rejects.toThrow('CAMPAIGN_NOT_RESUMABLE');
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
  });

  it('plus personne à joindre : l’originale reste telle quelle', async () => {
    world();
    vi.mocked(db.campaignMessage.findMany).mockResolvedValue(
      Array.from({ length: 28 }, (_, i) => ({
        customerId: `c${i}`,
        status: 'ACCEPTED',
        errorCode: null,
        acceptedAt: NOW,
      })) as never,
    );
    await expect(resume()).rejects.toThrow('AUDIENCE_EMPTY');
    expect(db.marketingCampaign.updateMany).not.toHaveBeenCalled();
  });
});
