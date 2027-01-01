/**
 * Les choix « Garder » du restaurateur. Un choix vaut pour un point précis (cette annonce, et ce plat
 * ou cette autre annonce) tant que l'empreinte de ses circonstances ne change pas. Le départ ne lit
 * rien de tout cela : consentement, désinscription, délai de sept jours et disponibilité du service
 * n'en dépendent jamais.
 */
import { createHash } from 'node:crypto';
import type { ConnectDesign, ConnectVersion } from '@suppernote/shared';
import { MarketingCampaignStatus as Status } from '@prisma/client';
import { db } from '../../shared/db/client';
import { HOLDOUT_INCLUSION_REASON, hashActor } from '../marketing/marketing-campaign.service';
import { PILOT_GAP_HOURS } from '../marketing-arbiter/pressure';
import { menuFindings, priceRef } from '../marketing/card-check';
import type { DecisionKind, DecisionRef } from './types';

export { priceRef };

export class DecisionOutdated extends Error {}

const mark = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export type Dated = {
  id: string;
  scheduledAt: Date | null;
  audienceMembers: Array<{ customerId: string; inclusionReason: string }>;
};

const captured = (row: Dated) =>
  row.audienceMembers
    .filter((m) => m.inclusionReason !== HOLDOUT_INCLUSION_REASON)
    .map((m) => m.customerId)
    .sort();

/**
 * Les deux dates, les clients visés par les deux annonces et le public de celle qu'on garde. On prend
 * le public enregistré, pas les éligibles du jour : une réservation de plus ne repose pas la question.
 * Seule l'empreinte est conservée, jamais les personnes.
 */
export function datesRef(earlier: Dated, later: Dated): DecisionRef {
  const first = new Set(captured(earlier));
  const own = captured(later);
  return {
    kind: 'DATES',
    subject: earlier.id,
    circumstances: mark([
      earlier.scheduledAt?.toISOString(),
      later.scheduledAt?.toISOString(),
      own.filter((id) => first.has(id)),
      own,
    ]),
  };
}

/** L'écart avec la carte que le gérant a lu, s'il est toujours là. */
async function currentCard(restaurantId: string, campaignId: string, circumstances: string) {
  const [campaign, connect] = await Promise.all([
    db.marketingCampaign.findFirst({
      where: {
        id: campaignId,
        restaurantId,
        status: {
          in: [Status.DRAFT, Status.READY, Status.SCHEDULED, Status.PAUSED],
        },
      },
      include: { visual: { select: { house: true } } },
    }),
    db.connectSite.findUnique({
      where: { restaurantId },
      select: { published: true, history: true },
    }),
  ]);
  if (!campaign || !connect) return null;
  return menuFindings(campaign, {
    published: connect.published as ConnectDesign | null,
    history: (connect.history ?? []) as unknown as ConnectVersion[],
  }).find((f) => f.decision?.circumstances === circumstances)?.decision;
}

async function currentDates(restaurantId: string, campaignId: string, other: string, now: Date) {
  const rows = await db.marketingCampaign.findMany({
    where: {
      restaurantId,
      id: { in: [campaignId, other] },
      status: { in: [Status.DRAFT, Status.READY, Status.SCHEDULED] },
      scheduledAt: { gt: now },
    },
    select: {
      id: true,
      scheduledAt: true,
      audienceMembers: { select: { customerId: true, inclusionReason: true } },
    },
  });
  const later = rows.find((row) => row.id === campaignId);
  const earlier = rows.find((row) => row.id === other);
  if (!later || !earlier) return null;
  const gap = later.scheduledAt!.getTime() - earlier.scheduledAt!.getTime();
  return gap >= 0 && gap < PILOT_GAP_HOURS * 3_600_000 ? datesRef(earlier, later) : null;
}

/** Enregistre le choix si la situation est encore celle que le gérant a lue. Rejouable sans effet. */
export async function keepDecision(args: {
  restaurantId: string;
  campaignId: string;
  decision: DecisionRef;
  actor: string | undefined;
  now?: Date;
}) {
  const { restaurantId, campaignId, decision } = args;
  const now = args.now ?? new Date();
  const current =
    decision.kind === 'PRIX'
      ? await currentCard(restaurantId, campaignId, decision.circumstances)
      : await currentDates(restaurantId, campaignId, decision.subject, now);
  if (current?.subject !== decision.subject || current.circumstances !== decision.circumstances) {
    throw new DecisionOutdated();
  }
  const key = { campaignId, kind: decision.kind, subject: decision.subject };
  const value = {
    circumstances: decision.circumstances,
    decidedByHash: hashActor(args.actor),
    decidedAt: now,
  };
  // La campagne elle-même n'est pas écrite : son `updatedAt` sert à d'autres contrôles.
  await db.marketingStudioDecision.upsert({
    where: { campaignId_kind_subject: key },
    create: { ...key, ...value },
    update: value,
  });
}

export async function undoDecision(args: {
  restaurantId: string;
  campaignId: string;
  kind: DecisionKind;
  subject: string;
}) {
  const { restaurantId, campaignId, kind, subject } = args;
  await db.marketingStudioDecision.deleteMany({
    where: { campaignId, kind, subject, campaign: { restaurantId } },
  });
}
