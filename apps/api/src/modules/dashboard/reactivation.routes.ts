import { z } from 'zod';
import { MarketingCampaignStatus } from '@prisma/client';
import { loadCustomerVisitStats } from '../customers/customer-lifecycle';
import { FastifyInstance } from 'fastify';
import { db } from '../../shared/db/client';
import { queues } from '../../shared/queue/queues';
import { requireOrg } from '../../plugins/clerk';
import { requireCapability } from '../entitlements/entitlement.guard';
import { selectVipReactivation } from '../marketing/vip-reactivation';
import {
  CAMPAIGN_OUTSIDE_HOURS,
  renderMarketingTemplate,
  withinSendHours,
} from '../marketing/marketing-campaign.service';
import { marketingSendsOpen } from '../marketing/marketing-pilot';
import {
  LEGACY_REACTIVATION_BODY_TEMPLATE,
  LEGACY_REACTIVATION_SUBJECT,
  LEGACY_REACTIVATION_EDITABLE_BODY,
  migrateLegacyReactivationCampaign,
  reactivationBodyTemplate,
} from '../marketing/legacy-reactivation.service';
import { bookingOnline } from '../marketing/house/house.service';
import { BOOKING_LINK_OFFLINE } from '../marketing/marketing-campaign.service';

const requireReactivation = [requireOrg(), requireCapability('reactivation.manage')];

function canManageReactivation(role?: string) {
  return role === 'OWNER' || role === 'MANAGER';
}

async function requireReactivationWriteRole(
  request: { siteRole?: string },
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (canManageReactivation(request.siteRole)) return;
  return reply.status(403).send({
    error: 'REACTIVATION_WRITE_ROLE_REQUIRED',
    message: 'La validation et le rejet d’une réactivation sont réservés aux responsables.',
  });
}

const requireReactivationWrite = [
  requireOrg(),
  requireCapability('reactivation.manage'),
  requireReactivationWriteRole,
];

function displayStatus(campaign: {
  status: string;
  marketingCampaign?: {
    status: MarketingCampaignStatus;
  } | null;
}): string {
  const linkedStatus = campaign.marketingCampaign?.status;
  if (!linkedStatus) return campaign.status;
  if (linkedStatus === MarketingCampaignStatus.SENT) return 'SENT';
  if (linkedStatus === MarketingCampaignStatus.FAILED) return 'FAILED';
  if (linkedStatus === MarketingCampaignStatus.CANCELLED) return 'CANCELLED';
  return 'MIGRATED';
}

/**
 * Routes pour la réactivation des VIPs dormants (semi-automatique).
 *
 * Le cron hebdo crée des campaigns PENDING. Le gérant voit la liste
 * sur le dashboard et valide l'envoi par e-mail.
 */

export async function reactivationRoutes(app: FastifyInstance) {
  // Photo du jour, indépendante de la liste figée lors du dernier scan. Aucun envoi.
  app.get(
    '/dashboard/reactivation/overview',
    { preHandler: requireReactivation },
    async (req, reply) => {
      const restaurantId = req.restaurantId as string;
      const [restaurant, automation, selection] = await Promise.all([
        db.restaurant.findUnique({
          where: { id: restaurantId },
          select: { name: true, onboardingDone: true },
        }),
        db.marketingAutomation.findFirst({
          where: { restaurantId, type: 'DORMANT', enabled: true },
          select: { id: true },
        }),
        selectVipReactivation({ restaurantId, now: new Date() }),
      ]);
      if (!restaurant) return reply.status(404).send({ error: 'Restaurant introuvable' });
      const { counts, alreadyContacted, customers } = selection;
      return reply.send({
        counts,
        alreadyContacted,
        eligibleCount: customers.length,
        onboardingDone: restaurant.onboardingDone,
        automationActive: Boolean(automation),
        canManage: canManageReactivation(req.siteRole),
        sendsEnabled: marketingSendsOpen(restaurantId),
        restaurantName: restaurant.name,
        editableEmailBody: LEGACY_REACTIVATION_EDITABLE_BODY,
        emailExample: {
          subject: LEGACY_REACTIVATION_SUBJECT,
          body: renderMarketingTemplate(LEGACY_REACTIVATION_BODY_TEMPLATE, {
            customer: { firstName: 'Camille', name: 'Camille' },
            restaurant: { name: restaurant.name },
            reservationLink: '[Lien de réservation]',
            unsubscribeUrl: '[Lien de désinscription]',
          }),
        },
      });
    },
  );

  // Liste les campaigns PENDING + SENT (historique)
  app.get('/dashboard/reactivation', { preHandler: requireReactivation }, async (req, reply) => {
    const restaurantId = req.restaurantId as string;

    const campaigns = await db.reactivationCampaign.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        marketingCampaign: {
          select: {
            id: true,
            status: true,
            acceptedCount: true,
            failedCount: true,
            completedAt: true,
            lastErrorCode: true,
          },
        },
      },
    });

    // Pour les campaigns PENDING, charger les détails des VIPs
    // Une seule query pour tous les customers (évite un N+1 : un findMany par campaign).
    const allCustomerIds = campaigns.flatMap((c) => c.customerIds);
    const allCustomers =
      allCustomerIds.length > 0
        ? await db.customer.findMany({
            where: { restaurantId, id: { in: allCustomerIds } },
            select: {
              id: true,
              name: true,
              phone: true,
              isVip: true,
            },
          })
        : [];
    const customerMap = new Map(allCustomers.map((c) => [c.id, c]));
    // Visits and last visit are the honoured ones from the reservations, as in the CRM: the
    // legacy `visitCount` counted phone bookings and `lastSeenAt` moves with every call.
    const visitStats = await loadCustomerVisitStats(
      restaurantId,
      allCustomers.map((c) => c.id),
    );

    const result = campaigns.map((campaign) => {
      const linked = campaign.marketingCampaign;
      const status = displayStatus(campaign);
      const sentCount = linked?.acceptedCount ?? campaign.sentCount;
      const sentAt = linked?.completedAt ?? campaign.sentAt;
      if (campaign.customerIds.length === 0) {
        return {
          id: campaign.id,
          status,
          sentCount,
          sentAt,
          createdAt: campaign.createdAt,
          customerCount: 0,
          marketingCampaignId: linked?.id ?? null,
          marketingCampaignStatus: linked?.status ?? null,
          lastErrorCode: linked?.lastErrorCode ?? null,
          customers: [],
        };
      }

      const customers = campaign.customerIds
        .map((id) => customerMap.get(id))
        .filter((c): c is NonNullable<typeof c> => !!c);

      return {
        id: campaign.id,
        status,
        sentCount,
        sentAt,
        createdAt: campaign.createdAt,
        customerCount: campaign.customerIds.length,
        marketingCampaignId: linked?.id ?? null,
        marketingCampaignStatus: linked?.status ?? null,
        lastErrorCode: linked?.lastErrorCode ?? null,
        customers: customers.map((c) => ({
          id: c.id,
          name: c.name || 'Client inconnu',
          phone: c.phone,
          visitCount: visitStats.get(c.id)?.countedDates.length ?? 0,
          lastSeenAt: visitStats.get(c.id)?.visitDates.at(-1) ?? null,
          // Faux : la date est celle d'une réservation, la venue n'est pas confirmée.
          lastSeenConfirmed:
            visitStats.get(c.id)?.provenDates.at(-1)?.getTime() ===
            visitStats.get(c.id)?.visitDates.at(-1)?.getTime(),
        })),
      };
    });

    return reply.send(result);
  });

  // Valider l'envoi d'une campaign PENDING
  app.post(
    '/dashboard/reactivation/:id/send',
    { preHandler: requireReactivationWrite },
    async (req, reply) => {
      const restaurantId = req.restaurantId as string;
      const { id } = req.params as { id: string };

      const current = await db.reactivationCampaign.findFirst({
        where: { id, restaurantId },
        select: { status: true, marketingCampaignId: true },
      });
      if (!current) {
        return reply.status(404).send({ error: 'Campagne introuvable' });
      }
      if (!current.marketingCampaignId && current.status !== 'PENDING') {
        return reply.status(409).send({ error: 'Cette campagne a déjà été traitée' });
      }
      if (!current.marketingCampaignId) {
        const dormantAutomation = await db.marketingAutomation.findFirst({
          where: { restaurantId, type: 'DORMANT', enabled: true },
          select: { id: true },
        });
        if (dormantAutomation) {
          return reply.status(409).send({ error: 'REACTIVATION_AUTOMATION_ACTIVE' });
        }
      }

      // The legacy sender had no consent/suppression/frequency gate. Keep the
      // old route behind the same global freeze as governed campaigns before
      // creating or queueing anything.
      if (!marketingSendsOpen(restaurantId)) {
        return reply.status(503).send({ error: 'MARKETING_SENDS_DISABLED' });
      }
      // Le programme d'envoi refuserait de toute façon ce départ : on le dit avant de valider la liste.
      const restaurant = await db.restaurant.findUnique({
        where: { id: restaurantId },
        select: { timezone: true },
      });
      if (!withinSendHours(null, restaurant?.timezone, new Date())) {
        return reply.status(409).send({
          error: CAMPAIGN_OUTSIDE_HOURS,
          message: 'Les e-mails partent entre 8 h et 20 h. Revenez dans ce créneau pour envoyer.',
        });
      }

      // Le message porte toujours le lien de réservation : sans page en ligne, il serait retenu.
      if (!(await bookingOnline(restaurantId))) {
        return reply.status(409).send({
          error: BOOKING_LINK_OFFLINE,
          message:
            'Votre page de réservation n’est pas en ligne : le bouton ne mènerait nulle part. Remettez-la en ligne avant d’envoyer.',
        });
      }

      const email = z
        .object({
          subject: z
            .string()
            .trim()
            .min(1)
            .max(200)
            .regex(/^[^\r\n]+$/),
          body: z
            .string()
            .trim()
            .min(1)
            .max(8000)
            .refine(
              (body) => !body.includes('{{') && reactivationBodyTemplate(body).length <= 10000,
            ),
        })
        .optional()
        .safeParse(req.body);
      if (!email.success) return reply.status(400).send({ error: 'REACTIVATION_EMAIL_INVALID' });

      let migration;
      try {
        migration = await migrateLegacyReactivationCampaign({
          restaurantId,
          reactivationCampaignId: id,
          actor: req.userId ?? undefined,
          email: email.data,
        });
        if (migration.campaign.channel !== 'EMAIL') {
          return reply.status(409).send({ error: 'REACTIVATION_EMAIL_ONLY' });
        }
        if (migration.campaign.status === MarketingCampaignStatus.CANCELLED) {
          return reply.status(409).send({
            error: 'REACTIVATION_AUDIENCE_EMPTY',
            campaignId: migration.marketingCampaignId,
          });
        }
        if (migration.campaign.status === MarketingCampaignStatus.SENT) {
          return reply.status(409).send({ error: 'Cette campagne a déjà été traitée' });
        }
      } catch (error) {
        if (error instanceof Error) {
          if (error.message === 'REACTIVATION_CONTENT_ALREADY_APPROVED') {
            return reply.status(409).send({ error: error.message });
          }
          if (error.message === 'MARKETING_DAILY_BUDGET_EXCEEDED') {
            return reply.status(409).send({ error: error.message });
          }
          if (error.message === 'REACTIVATION_CAMPAIGN_NOT_FOUND') {
            return reply.status(404).send({ error: 'Campagne introuvable' });
          }
          if (error.message === 'REACTIVATION_CAMPAIGN_NOT_PENDING') {
            return reply.status(409).send({ error: 'Cette campagne a déjà été traitée' });
          }
          if (error.message.startsWith('REACTIVATION_AUDIENCE_TOO_LARGE:')) {
            return reply.status(413).send({ error: 'REACTIVATION_AUDIENCE_TOO_LARGE' });
          }
        }
        req.log.error({ err: error }, 'legacy reactivation migration failed');
        return reply.status(503).send({ error: 'MARKETING_QUEUE_ENQUEUE_UNKNOWN' });
      }

      try {
        // Queueing is an at-least-once operation. The deterministic job id
        // makes a retry safe when the provider accepted the first enqueue
        // but the HTTP request failed before receiving its response.
        const jobId = `marketing-campaign-${migration.marketingCampaignId}`;
        // Retenue la première fois (heure passée), sa tâche terminée bloquerait la même clé. Une
        // tâche en cours, elle, n'est pas retirée.
        await queues.marketingCampaign.remove(jobId);
        await queues.marketingCampaign.add(
          'send-campaign',
          { campaignId: migration.marketingCampaignId, restaurantId },
          { jobId },
        );
      } catch (error) {
        req.log.error({ err: error }, 'legacy reactivation queue enqueue failed');
        return reply.status(503).send({ error: 'MARKETING_QUEUE_ENQUEUE_UNKNOWN' });
      }

      return reply.send({
        ok: true,
        message: migration.replayed
          ? 'Envoi déjà préparé, reprise de la file en cours'
          : 'Campagne migrée, envoi en cours',
        campaignId: migration.marketingCampaignId,
        migrated: !migration.replayed,
        audienceCount: migration.audienceCount,
        droppedCustomerCount: migration.droppedCustomerCount,
      });
    },
  );

  // Ignorer une campaign PENDING
  app.post(
    '/dashboard/reactivation/:id/dismiss',
    { preHandler: requireReactivationWrite },
    async (req, reply) => {
      const restaurantId = req.restaurantId as string;
      const { id } = req.params as { id: string };

      const campaign = await db.reactivationCampaign.findFirst({
        where: { id, restaurantId },
      });

      if (!campaign) {
        return reply.status(404).send({ error: 'Campagne introuvable' });
      }

      if (campaign.status !== 'PENDING') {
        return reply.status(409).send({ error: 'Cette campagne a déjà été traitée' });
      }

      await db.reactivationCampaign.update({
        where: { id },
        data: { status: 'DISMISSED' },
      });

      return reply.send({ ok: true });
    },
  );
}
