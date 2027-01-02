/** Inscription publique aux nouvelles, et la vue du restaurateur sur ses abonnés. */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { logger } from '../../shared/logger/pino';
import { requireOrg } from '../../plugins/clerk';
import { publicReadMax } from '../../plugins/rate-limit';
import { audienceOpen } from './audience-access';
import { evaluateCapability } from '../entitlements/entitlement.service';
import { requireCapability } from '../entitlements/entitlement.guard';
import { marketingSendsOpen } from './marketing-pilot';
import {
  NewsSignupError,
  ensureAudienceAddress,
  findSignupRestaurant,
  listSubscribers,
  newsSignupPageUrl,
  removeSubscriber,
  requestNewsSignup,
  restaurantHouse,
} from './news-signup.service';

const Params = z.object({ address: z.string().min(1).max(80) });
const Body = z.strictObject({
  email: z.string().min(3).max(254),
  /** Champ invisible : un automate le remplit, une personne non. */
  website: z.string().max(200).optional(),
});

const AudienceQuery = z.object({
  q: z.string().trim().max(254).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(50),
});
const Subscriber = z.object({ customerId: z.string().min(1).max(128) });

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
      return reply.send(await restaurantHouse(restaurant.id, restaurant.name));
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
  const audience = { preHandler: [requireOrg(), requireCapability('customers.basic')] };

  app.get('/marketing/audience', audience, async (req, reply) => {
    const restaurantId = req.restaurantId as string;
    const query = AudienceQuery.safeParse(req.query ?? {});
    if (!query.success) return reply.status(400).send({ code: 'INVALID_QUERY' });
    try {
      const enabled = audienceOpen(restaurantId);
      const [address, subscribers, campaigns, restaurant] = await Promise.all([
        // Inscriptions coupées : aucune adresse publique n'est réservée.
        enabled ? ensureAudienceAddress(restaurantId) : null,
        listSubscribers(restaurantId),
        evaluateCapability(restaurantId, 'marketing.campaigns'),
        db.restaurant.findUnique({
          where: { id: restaurantId },
          select: { name: true, siteStatus: true },
        }),
      ]);
      const week = Date.now() - 7 * 86_400_000;
      const search = query.data.q?.toLowerCase();
      // shortcut: tri et recherche en mémoire ; paginer en base au-delà de 10 000 abonnés.
      const found = search
        ? subscribers.filter((row) => row.email.toLowerCase().includes(search))
        : subscribers;
      return reply.header('Cache-Control', 'no-store').send({
        data: {
          name: restaurant?.name ?? '',
          enabled,
          open: enabled && restaurant?.siteStatus === 'ACTIVE',
          url: address ? newsSignupPageUrl(address) : null,
          total: subscribers.length,
          recent: subscribers.filter((row) => (row.subscribedAt?.getTime() ?? 0) > week).length,
          matching: found.length,
          subscribers: found.slice(0, query.data.limit),
          announcementsIncluded: campaigns.allowed,
          sendsEnabled: marketingSendsOpen(restaurantId),
        },
      });
    } catch (error) {
      return refuse(reply, error);
    }
  });

  app.post('/marketing/audience/:customerId/unsubscribe', audience, async (req, reply) => {
    const params = Subscriber.safeParse(req.params);
    if (!params.success) return reply.status(404).send({ code: 'NOT_FOUND' });
    try {
      const removed = await removeSubscriber(req.restaurantId as string, params.data.customerId);
      if (!removed) return reply.status(404).send({ code: 'NOT_FOUND' });
      return reply.send({ ok: true });
    } catch (error) {
      return refuse(reply, error);
    }
  });
}
