import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketingCampaignStatus } from '@prisma/client';
import {
  LEGACY_REACTIVATION_BODY_TEMPLATE,
  LEGACY_REACTIVATION_SUBJECT,
  migrateLegacyReactivationCampaign,
} from '../legacy-reactivation.service';
import { selectVipReactivation } from '../vip-reactivation';
import { db } from '../../../shared/db/client';

vi.mock('../../../shared/db/client', () => {
  const db = {
    reactivationCampaign: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    customer: { findMany: vi.fn() },
    reservation: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
    marketingCampaign: {
      create: vi.fn(),
      findFirst: vi.fn(),
    },
    campaignAudienceMember: {
      findMany: vi.fn(),
      createMany: vi.fn(),
    },
    marketingEmailSlot: {
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    restaurantReplyAddress: {
      findUnique: vi.fn().mockResolvedValue({ verifiedEmail: 'contact@maison-essai.fr' }),
    },
    campaignMessage: { createMany: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async (callback: (tx: typeof db) => unknown) => callback(db));
  return { db };
});

const RESTAURANT_ID = 'restaurant-1';
const NOW = new Date('2026-09-14T10:00:00.000Z');

const vip = {
  id: 'customer-1',
  emailNormalized: 'vip@example.test',
  marketingPermissions: [{ id: 'permission' }],
  marketingSuppressions: [],
  campaignMessages: [],
};
function visit(date: Date) {
  return {
    customerId: vip.id,
    state: 'HONORED',
    status: 'CONFIRMED',
    startsAt: date,
    reservedAt: date,
  };
}
const lastVisit = visit(new Date('2026-06-01T10:00:00Z'));

function pendingLegacy() {
  return {
    id: 'legacy-1',
    status: 'PENDING',
    customerIds: ['customer-1', 'customer-1', 'customer-missing'],
    marketingCampaignId: null,
    createdAt: new Date('2026-09-01T10:00:00.000Z'),
  };
}

function readyCampaign() {
  return {
    id: 'legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05',
    restaurantId: RESTAURANT_ID,
    name: 'Réactivation VIP historique — 2026-09-01',
    objective: 'LEGACY_REACTIVATION',
    channel: 'EMAIL',
    segmentId: null,
    status: MarketingCampaignStatus.READY,
    subject: LEGACY_REACTIVATION_SUBJECT,
    bodyTemplate: LEGACY_REACTIVATION_BODY_TEMPLATE,
    scheduledAt: null,
    timezone: 'Europe/Paris',
    audienceVersion: 1,
    audienceCount: 1,
  };
}

describe('legacy reactivation migration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.reservation.findMany).mockResolvedValue([lastVisit] as never);
    vi.mocked(db.campaignAudienceMember.findMany).mockResolvedValue([
      { id: 'audience-1', customerId: 'customer-1' },
    ] as never);
    vi.mocked(db.campaignMessage.createMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.reactivationCampaign.updateMany).mockResolvedValue({ count: 1 } as never);
  });

  it('ne propose pas le même VIP le lundi suivant et attend 90 jours après son retour', async () => {
    const select = (now: Date) => selectVipReactivation({ restaurantId: RESTAURANT_ID, now });
    vi.mocked(db.customer.findMany).mockResolvedValue([vip] as never);
    expect((await select(NOW)).customers).toHaveLength(1);
    vi.mocked(db.customer.findMany).mockResolvedValue([
      { ...vip, campaignMessages: [{ createdAt: NOW, acceptedAt: NOW }] },
    ] as never);
    expect(await select(new Date('2026-09-21T10:00:00Z'))).toMatchObject({
      alreadyContacted: 1,
      customers: [],
    });
    const returned = visit(new Date('2026-09-22T10:00:00Z'));
    vi.mocked(db.reservation.findMany).mockResolvedValue([lastVisit, returned] as never);
    expect((await select(new Date('2026-09-28T10:00:00Z'))).customers).toEqual([]);
    expect((await select(new Date('2026-12-28T10:00:00Z'))).customers).toHaveLength(1);
  });

  it.each([
    { marketingPermissions: [] },
    { marketingSuppressions: [{}] },
    { emailNormalized: null },
    { campaignMessages: [{ createdAt: NOW }] },
  ])('écarte les VIP sans accord, exclus, sans e-mail ou déjà en file (%#)', async (change) => {
    vi.mocked(db.customer.findMany).mockResolvedValue([{ ...vip, ...change }] as never);
    expect(
      (await selectVipReactivation({ restaurantId: RESTAURANT_ID, now: NOW })).customers,
    ).toEqual([]);
  });

  it('retire aussi un VIP relancé après la création de la liste à valider', async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue(pendingLegacy() as never);
    vi.mocked(db.customer.findMany).mockResolvedValue([
      { ...vip, campaignMessages: [{ sentAt: NOW }] },
    ] as never);
    vi.mocked(db.marketingCampaign.create).mockImplementation(
      ({ data }) => Promise.resolve(data) as never,
    );
    const result = await migrateLegacyReactivationCampaign({
      restaurantId: RESTAURANT_ID,
      reactivationCampaignId: 'legacy-1',
      now: NOW,
    });
    expect(result.campaign.status).toBe('CANCELLED');
    expect(db.campaignMessage.createMany).not.toHaveBeenCalled();
  });

  it('crée un snapshot MarketingCampaign idempotent et filtre les clients hors tenant/archivés', async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue(pendingLegacy() as never);
    vi.mocked(db.customer.findMany).mockResolvedValue([vip] as never);
    vi.mocked(db.marketingCampaign.create).mockResolvedValue(readyCampaign() as never);

    const result = await migrateLegacyReactivationCampaign({
      restaurantId: RESTAURANT_ID,
      reactivationCampaignId: 'legacy-1',
      actor: 'user-1',
      now: NOW,
    });

    expect(result).toMatchObject({
      reactivationCampaignId: 'legacy-1',
      marketingCampaignId: 'legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05',
      sourceCustomerCount: 2,
      audienceCount: 1,
      droppedCustomerCount: 1,
      replayed: false,
    });
    expect(db.customer.findMany).toHaveBeenCalledWith({
      where: {
        restaurantId: RESTAURANT_ID,
        id: { in: ['customer-1', 'customer-missing'] },
        isVip: true,
        archivedAt: null,
        mergedIntoId: null,
      },
      select: expect.objectContaining({ id: true }),
    });
    expect(db.marketingCampaign.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id: 'legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05',
          status: MarketingCampaignStatus.READY,
          channel: 'EMAIL',
          subject: LEGACY_REACTIVATION_SUBJECT,
          bodyTemplate: LEGACY_REACTIVATION_BODY_TEMPLATE,
          audienceCount: 1,
        }),
      }),
    );
    expect(db.campaignAudienceMember.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          campaignId: 'legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05',
          customerId: 'customer-1',
          inclusionReason: 'LEGACY_REACTIVATION_SNAPSHOT',
          capturedAt: NOW,
        }),
      ],
    });
    expect(db.campaignMessage.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          campaignId: 'legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05',
          customerId: 'customer-1',
          channel: 'EMAIL',
          idempotencyKey:
            'marketing:legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05:customer-1',
        }),
      ],
      skipDuplicates: true,
    });
    expect(db.reactivationCampaign.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'legacy-1',
        restaurantId: RESTAURANT_ID,
        status: 'PENDING',
        marketingCampaignId: null,
      },
      data: {
        status: 'MIGRATED',
        marketingCampaignId: 'legacy-reactivation-c47c02d160c6362f9b79ffa971c9fd05',
      },
    });
    // Le verrou précède toute lecture, sans isolation Serializable.
    expect(vi.mocked(db.$executeRaw).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(db.reactivationCampaign.findFirst).mock.invocationCallOrder[0]!,
    );
    expect(vi.mocked(db.$transaction).mock.calls[0]?.[1]).not.toHaveProperty('isolationLevel');
  });

  it('rejoue la campagne liée sans créer de doublon', async () => {
    const linked = { ...readyCampaign(), status: MarketingCampaignStatus.SENDING };
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue({
      ...pendingLegacy(),
      marketingCampaignId: linked.id,
    } as never);
    vi.mocked(db.marketingCampaign.findFirst).mockResolvedValue(linked as never);

    const result = await migrateLegacyReactivationCampaign({
      restaurantId: RESTAURANT_ID,
      reactivationCampaignId: 'legacy-1',
      now: NOW,
    });

    expect(result.replayed).toBe(true);
    expect(result.marketingCampaignId).toBe(linked.id);
    expect(db.marketingCampaign.create).not.toHaveBeenCalled();
    expect(db.customer.findMany).not.toHaveBeenCalled();
    expect(db.reactivationCampaign.updateMany).not.toHaveBeenCalled();
  });

  it('matérialise une campagne annulée si tous les clients du snapshot sont inactifs', async () => {
    vi.mocked(db.reactivationCampaign.findFirst).mockResolvedValue(pendingLegacy() as never);
    vi.mocked(db.customer.findMany).mockResolvedValue([] as never);
    vi.mocked(db.marketingCampaign.create).mockResolvedValue({
      ...readyCampaign(),
      status: MarketingCampaignStatus.CANCELLED,
      audienceCount: 0,
    } as never);

    const result = await migrateLegacyReactivationCampaign({
      restaurantId: RESTAURANT_ID,
      reactivationCampaignId: 'legacy-1',
      now: NOW,
    });

    expect(result.campaign.status).toBe(MarketingCampaignStatus.CANCELLED);
    expect(result.audienceCount).toBe(0);
    expect(db.campaignAudienceMember.createMany).not.toHaveBeenCalled();
    expect(db.campaignMessage.createMany).not.toHaveBeenCalled();
  });
});
