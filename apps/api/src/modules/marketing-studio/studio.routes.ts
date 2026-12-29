/**
 * Routes de la nouvelle page Marketing. Ouvertes aux seuls établissements nommés par
 * `MARKETING_STUDIO_RESTAURANT_IDS` (vide : personne) ; tous les autres gardent l'ancienne page.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { requireCapability } from '../entitlements/entitlement.guard';
import { requireOrg } from '../../plugins/clerk';
import { DecisionOutdated, keepDecision, undoDecision } from './decisions';
import { hashActor } from '../marketing/marketing-campaign.service';
import { correctPrices, PriceCorrectionRefused } from './price-correction';
import { readStudio } from './reading';

const price = z.string().regex(/^\d{1,4}(?:[.,]\d{1,2})?$/);
const PriceCorrectionSchema = z.object({
  dish: z.string().trim().min(1).max(120),
  from: price,
  to: price,
  campaigns: z
    .array(z.object({ id: z.string().min(1).max(128), updatedAt: z.string().datetime() }))
    .min(1)
    .max(20),
});

const DecisionKeySchema = z.object({
  campaignId: z.string().min(1).max(128),
  kind: z.enum(['PRIX', 'DATES']),
  subject: z.string().min(1).max(160),
});
const DecisionSchema = DecisionKeySchema.extend({
  circumstances: z.string().regex(/^[a-f0-9]{64}$/),
});

/** shortcut: la photo entière, douze au plus ; une vraie vignette demande de la stocker. */
const PHOTOS_MAX = 12;

/** Vrai seulement pour un établissement nommé : l'activation, et son retrait, ne touchent rien d'autre. */
export function studioEnabled(
  restaurantId: string,
  ids = process.env.MARKETING_STUDIO_RESTAURANT_IDS,
) {
  return Boolean(restaurantId) && (ids ?? '').split(',').some((id) => id.trim() === restaurantId);
}

async function requireStudio(request: FastifyRequest, reply: FastifyReply) {
  if (!studioEnabled(request.restaurantId!)) return reply.status(404).send({ error: 'NOT_FOUND' });
}

export async function studioReadingRoutes(app: FastifyInstance) {
  app.get('/marketing/studio/access', { preHandler: [requireOrg()] }, async (request, reply) =>
    reply.send({ data: { enabled: studioEnabled(request.restaurantId!) } }),
  );

  const guard = {
    preHandler: [requireOrg(), requireStudio, requireCapability('marketing.campaigns')],
  };

  app.get('/marketing/studio', guard, async (request, reply) =>
    reply.send({ data: await readStudio(request.restaurantId!) }),
  );

  // Les couleurs et les mots de chaque annonce ; la photo, lourde, seulement à la demande.
  app.get('/marketing/studio/creations', guard, async (request, reply) => {
    const { photos } = z.object({ photos: z.string().max(2000).optional() }).parse(request.query);
    const wanted = photos?.split(',').slice(0, PHOTOS_MAX);
    const rows = await db.marketingCampaignVisual.findMany({
      where: {
        campaign: { restaurantId: request.restaurantId! },
        ...(wanted && { campaignId: { in: wanted } }),
      },
      select: { campaignId: true, house: !wanted, photoDataUrl: Boolean(wanted) },
    });
    return reply.send({ data: rows });
  });

  app.post('/marketing/studio/price-correction', guard, async (request, reply) => {
    const body = PriceCorrectionSchema.parse(request.body);
    try {
      await correctPrices({
        restaurantId: request.restaurantId!,
        by: hashActor(request.userId ?? undefined),
        ...body,
      });
      return reply.send({ data: { corrected: body.campaigns.length } });
    } catch (error) {
      if (!(error instanceof PriceCorrectionRefused)) throw error;
      return reply.status(409).send({ error: error.code, campaignId: error.campaignId });
    }
  });

  // « Garder » : enregistré seulement si la situation lue est toujours la bonne.
  app.post('/marketing/studio/decisions', guard, async (request, reply) => {
    const { campaignId, ...decision } = DecisionSchema.parse(request.body);
    try {
      await keepDecision({
        restaurantId: request.restaurantId!,
        campaignId,
        decision,
        actor: request.userId ?? undefined,
      });
      return reply.send({ data: { kept: true } });
    } catch (error) {
      if (!(error instanceof DecisionOutdated)) throw error;
      return reply.status(409).send({ error: 'CIRCONSTANCES_CHANGEES' });
    }
  });

  app.delete('/marketing/studio/decisions', guard, async (request, reply) => {
    const key = DecisionKeySchema.parse(request.query);
    await undoDecision({ restaurantId: request.restaurantId!, ...key });
    return reply.send({ data: { kept: false } });
  });
}
