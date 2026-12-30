/**
 * Une seule relance par période d'absence, qu'elle soit manuelle ou automatique. Seule une présence
 * prouvée (`isCertainPresence`) ouvre une nouvelle absence : ni le temps qui passe, ni une réservation
 * jamais renseignée. Les habitudes du client se lisent, elles, sur tout son historique.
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
 * Ce message a-t-il relancé le client depuis sa dernière présence prouvée ? Un contact réalisé ou
 * peut-être réalisé compte ; un refus, un rebond ou une annulation n'est qu'une tentative. `pending` :
 * compte aussi la relance validée qui attend son départ, sauf au moment de faire partir la nôtre.
 */
export function relancedSince(
  message: RelanceMessage,
  provenVisit: Date | undefined,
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
  return !provenVisit || (sentAt ?? acceptedAt ?? updatedAt ?? createdAt) >= provenVisit;
}

/**
 * Les fiches déjà relancées pour l'absence en cours, avant de préparer une nouvelle relance. Une même
 * adresse n'est qu'une personne : ses fiches partagent relances et présences, comme au départ.
 */
export async function relaunchedCards(
  restaurantId: string,
  customerIds: string[],
  now: Date,
  {
    excludeCampaignId,
    reader = db,
  }: {
    excludeCampaignId?: string;
    reader?: Pick<Prisma.TransactionClient, 'customer' | 'reservation' | 'campaignMessage'>;
  } = {},
): Promise<Set<string>> {
  if (customerIds.length === 0) return new Set();
  const active = { restaurantId, archivedAt: null, mergedIntoId: null };
  const select = { id: true, emailNormalized: true } as const;
  const asked = await reader.customer.findMany({
    where: { ...active, id: { in: customerIds } },
    select,
  });
  const emails = asked.flatMap((card) => card.emailNormalized ?? []);
  const twins = emails.length
    ? await reader.customer.findMany({
        where: { ...active, emailNormalized: { in: emails } },
        select,
      })
    : [];
  const personOf = new Map(
    [...asked, ...twins].map((card) => [card.id, card.emailNormalized ?? card.id]),
  );
  const ids = [...personOf.keys()];
  const [messages, visits] = await Promise.all([
    reader.campaignMessage.findMany({
      where: {
        ...relanceMessagesWhere(restaurantId, excludeCampaignId),
        customerId: { in: ids },
      },
      select: RELANCE_MESSAGE_SELECT,
    }),
    loadCustomerVisitStats(restaurantId, ids, now, reader),
  ]);
  const proven = new Map<string, Date>();
  for (const [id, person] of personOf) {
    const last = visits.get(id)?.provenDates.at(-1);
    const known = proven.get(person);
    if (last && (!known || last > known)) proven.set(person, last);
  }
  const relaunched = new Set<string>();
  for (const message of messages) {
    const person = personOf.get(message.customerId);
    if (person && relancedSince(message, proven.get(person), { pending: true })) {
      relaunched.add(person);
    }
  }
  return new Set(customerIds.filter((id) => relaunched.has(personOf.get(id) ?? id)));
}
