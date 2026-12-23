import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireOrg } from '../../plugins/clerk';
import { DECISION_CATEGORIES, DECISION_DOMAINS, DecisionCursorError } from './decision.types';
import { getDecisionSummary, listDecisions } from './decision.service';

const DECISION_READER_ROLES = new Set(['OWNER', 'MANAGER', 'ORG_MEMBER']);

/**
 * Les décisions ne sont servies qu'à un rôle capable de les traiter dans leur domaine.
 * STAFF et READ_ONLY sont refusés : le compteur ne doit révéler aucune situation
 * qu'ils ne peuvent pas résoudre.
 */
function requireDecisionReader() {
  return async (
    request: { siteRole?: string },
    reply: FastifyReply,
  ): Promise<void | FastifyReply> => {
    if (request.siteRole && DECISION_READER_ROLES.has(request.siteRole)) return;
    return reply.status(403).send({
      error: 'DECISIONS_FORBIDDEN',
      message: 'Le centre de décisions est réservé aux responsables de l’établissement.',
    });
  };
}

const DecisionListQuerySchema = z.object({
  category: z.enum(DECISION_CATEGORIES).optional(),
  domain: z.enum(DECISION_DOMAINS).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(1000).optional(),
});

export async function decisionRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = [requireOrg(), requireDecisionReader()];

  app.get('/decisions/summary', { preHandler }, async (request, reply) => {
    const restaurantId = request.restaurantId!;
    const summary = await getDecisionSummary({
      restaurantId,
      siteRole: request.siteRole ?? '',
    });
    if (!summary.complete) {
      request.log.warn(
        {
          restaurantId,
          unavailable: summary.sources
            .filter((source) => source.availability === 'unavailable')
            .map((source) => source.key),
        },
        'decision summary partial',
      );
    }
    return reply.send(summary);
  });

  app.get('/decisions', { preHandler }, async (request, reply) => {
    const query = DecisionListQuerySchema.parse(request.query);
    try {
      const list = await listDecisions({
        restaurantId: request.restaurantId!,
        siteRole: request.siteRole ?? '',
        category: query.category,
        domain: query.domain,
        limit: query.limit,
        cursor: query.cursor,
      });
      if (!list.complete) {
        request.log.warn(
          {
            restaurantId: request.restaurantId,
            unavailable: list.sources
              .filter((source) => source.availability === 'unavailable')
              .map((source) => source.key),
          },
          'decision list partial',
        );
      }
      return reply.send(list);
    } catch (error) {
      if (error instanceof DecisionCursorError) {
        return reply.status(400).send({ error: 'INVALID_CURSOR' });
      }
      throw error;
    }
  });
}
