/**
 * Une seule relance par période d'absence, qu'elle soit manuelle ou automatique. L'absence commence à
 * la dernière visite établie : le temps qui passe ne la referme pas, seule une nouvelle visite le fait.
 */
import { MarketingCampaignStatus, type Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import { loadCustomerVisitStats } from '../customers/customer-lifecycle';
import { messageOutcome } from './marketing-campaign.service';

/** Les groupes d'absents proposés par Suppernote : leur écrire, c'est les relancer. */
export const RELANCE_SEGMENTS = ['dormant_90d', 'cancelled_without_return'];
const RELANCE_OBJECTIVES = ['LEGACY_REACTIVATION', 'AUTOMATION_DORMANT'];
/** Validées et pas encore parties. Un brouillon ou une campagne annulée ne promet rien. */
const APPROVED: string[] = [
  MarketingCampaignStatus.READY,
  MarketingCampaignStatus.SCHEDULED,
  MarketingCampaignStatus.SENDING,
  MarketingCampaignStatus.PAUSED,
];

/** Les messages de relance d'un établissement, tous parcours et tous canaux confondus. */
export function relanceMessagesWhere(
  restaurantId: string,
  excludeCampaignId?: string,
): Prisma.CampaignMessageWhereInput {
  return {
    ...(excludeCampaignId && { campaignId: { not: excludeCampaignId } }),
    campaign: { restaurantId },
    OR: [
      { campaign: { objective: { in: RELANCE_OBJECTIVES } } },
      { campaign: { segment: { systemKey: { in: RELANCE_SEGMENTS } } } },
      { audienceMember: { snapshot: { path: ['selectionGoal'], equals: 'return' } } },
      ...RELANCE_SEGMENTS.map((key) => ({
        audienceMember: { snapshot: { path: ['segmentKey'], equals: key } },
      })),
    ],
  };
}

export const RELANCE_MESSAGE_SELECT = {
  customerId: true,
  status: true,
  errorCode: true,
  acceptedAt: true,
  sentAt: true,
  createdAt: true,
  updatedAt: true,
  campaign: { select: { status: true } },
} satisfies Prisma.CampaignMessageSelect;

type RelanceMessage = Prisma.CampaignMessageGetPayload<{ select: typeof RELANCE_MESSAGE_SELECT }>;

/**
 * Ce message a-t-il relancé le client depuis sa dernière visite ? Un contact réalisé ou peut-être
 * réalisé compte ; un refus, un rebond ou une annulation n'est qu'une tentative. `pending` : compte
 * aussi la relance validée qui attend son départ, sauf au moment de faire partir la nôtre.
 */
export function relancedSince(
  message: RelanceMessage,
  lastVisit: Date | undefined,
  { pending }: { pending: boolean },
): boolean {
  const { status, acceptedAt, sentAt, createdAt, updatedAt } = message;
  const contacted =
    status === 'PENDING'
      ? pending && APPROVED.includes(message.campaign.status)
      : status !== 'BOUNCED' &&
        !(status === 'FAILED' && acceptedAt) &&
        (Boolean(sentAt) || messageOutcome(message) !== 'notSent');
  if (!contacted) return false;
  return !lastVisit || (sentAt ?? acceptedAt ?? updatedAt ?? createdAt) >= lastVisit;
}

/** Les clients déjà relancés pour leur absence en cours, avant de préparer une nouvelle relance. */
export async function alreadyRelaunched(
  restaurantId: string,
  customerIds: string[],
  now: Date,
): Promise<Set<string>> {
  if (customerIds.length === 0) return new Set();
  const [messages, visits] = await Promise.all([
    db.campaignMessage.findMany({
      where: { ...relanceMessagesWhere(restaurantId), customerId: { in: customerIds } },
      select: RELANCE_MESSAGE_SELECT,
    }),
    loadCustomerVisitStats(restaurantId, customerIds, now),
  ]);
  return new Set(
    messages
      .filter((message) =>
        relancedSince(message, visits.get(message.customerId)?.countedDates.at(-1), {
          pending: true,
        }),
      )
      .map((message) => message.customerId),
  );
}
