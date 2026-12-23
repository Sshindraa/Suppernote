import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireOrg } from '../../plugins/clerk';
import { ServiceContextError, getServiceContext } from './service-context.service';

const SERVICE_CONTEXT_READER_ROLES = new Set(['OWNER', 'MANAGER', 'ORG_MEMBER']);

/**
 * Même garde que le centre de décisions : la synthèse du service n'est servie qu'à un rôle qui
 * peut agir sur l'établissement. STAFF et READ_ONLY sont refusés explicitement.
 */
function requireServiceContextReader() {
  return async (
    request: { siteRole?: string },
    reply: FastifyReply,
  ): Promise<void | FastifyReply> => {
    if (request.siteRole && SERVICE_CONTEXT_READER_ROLES.has(request.siteRole)) return;
    return reply.status(403).send({
      error: 'SERVICE_CONTEXT_FORBIDDEN',
      message: 'Le contexte de service est réservé aux responsables de l’établissement.',
    });
  };
}

const ServiceContextQuerySchema = z.object({
  date: z.string().max(32).optional(),
  serviceId: z.string().max(64).optional(),
});

export async function serviceContextRoutes(app: FastifyInstance): Promise<void> {
  const preHandler = [requireOrg(), requireServiceContextReader()];

  app.get('/dashboard/service-context', { preHandler }, async (request, reply) => {
    const query = ServiceContextQuerySchema.parse(request.query);
    try {
      const context = await getServiceContext({
        restaurantId: request.restaurantId!,
        date: query.date ?? null,
        serviceId: query.serviceId ?? null,
        now: new Date(),
      });
      return reply.send(context);
    } catch (error) {
      if (error instanceof ServiceContextError) {
        return reply.status(error.statusCode).send({ error: error.code, message: error.message });
      }
      throw error;
    }
  });
}
