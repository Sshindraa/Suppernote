/** Inscription publique aux nouvelles, et la vue du restaurateur sur ses abonnés. */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { logger } from '../../shared/logger/pino';
import { requireOrg } from '../../plugins/clerk';
import { publicReadMax } from '../../plugins/rate-limit';
import { evaluateCapability } from '../entitlements/entitlement.service';
import { requireCapability } from '../entitlements/entitlement.guard';
import { marketingSendsOpen } from './marketing-pilot';
import {
  NewsSignupError,
  ensureAudienceAddress,
  findSignupRestaurant,
  listSubscribers,
  newsSignupPageUrl,
  requestNewsSignup,
} from './news-signup.service';

const Params = z.object({ address: z.string().min(1).max(80) });
const Body = z.strictObject({
  email: z.string().min(3).max(254),
  /** Champ invisible : un automate le remplit, une personne non. */
  website: z.string().max(200).optional(),
});

const STATUS: Record<NewsSignupError['code'], number> = {
  NOT_FOUND: 404,
  INVALID_EMAIL: 400,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503,
  LINK_EXPIRED: 410,
};

function refuse(reply: FastifyReply, error: unknown) {
  if (error instanceof NewsSignupError) {
    return reply.status(STATUS[error.code]).send({ code: error.code });
  }
  // Jamais le message : il peut porter l'adresse.
  logger.error({ err: error instanceof Error ? error.name : 'unknown' }, 'news signup failed');
  return reply.status(503).send({ code: 'UNAVAILABLE' });
}

export async function newsSignupRoutes(app: FastifyInstance) {
  app.get(
    '/public/r/:address/news',
    { config: { rateLimit: { max: publicReadMax(60), timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = Params.safeParse(req.params);
      const restaurant = params.success ? await findSignupRestaurant(params.data.address) : null;
      if (!restaurant) return reply.status(404).send({ code: 'NOT_FOUND' });
      return reply.send({ name: restaurant.name });
    },
  );

  app.post(
    '/public/r/:address/news',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const params = Params.safeParse(req.params);
      const body = Body.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.status(400).send({ code: 'INVALID_EMAIL' });
      }
      if (body.data.website) return reply.status(202).send({ ok: true });
      try {
        await requestNewsSignup({
          address: params.data.address,
          email: body.data.email,
          ip: req.ip,
        });
        return reply.status(202).send({ ok: true });
      } catch (error) {
        return refuse(reply, error);
      }
    },
  );

  // Tous les forfaits : constituer son audience commence le premier jour. Envoyer reste Pro.
  app.get(
    '/marketing/audience',
    { preHandler: [requireOrg(), requireCapability('customers.basic')] },
    async (req, reply) => {
      const restaurantId = req.restaurantId as string;
      try {
        const [address, subscribers, campaigns, restaurant] = await Promise.all([
          ensureAudienceAddress(restaurantId),
          listSubscribers(restaurantId),
          evaluateCapability(restaurantId, 'marketing.campaigns'),
          db.restaurant.findUnique({
            where: { id: restaurantId },
            select: { name: true, siteStatus: true },
          }),
        ]);
        return reply.header('Cache-Control', 'no-store').send({
          data: {
            name: restaurant?.name ?? '',
            open: restaurant?.siteStatus === 'ACTIVE',
            url: newsSignupPageUrl(address),
            subscribers,
            announcementsIncluded: campaigns.allowed,
            sendsEnabled: marketingSendsOpen(restaurantId),
          },
        });
      } catch (error) {
        return refuse(reply, error);
      }
    },
  );
}
