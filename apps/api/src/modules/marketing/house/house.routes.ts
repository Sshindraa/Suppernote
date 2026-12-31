/**
 * L'identité d'une maison vue par son restaurateur : ce que Suppernote en sait, et ses réponses
 * « C'est nous / Presque / Ça ne nous ressemble pas ». Toujours pour le restaurant de la session.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { DIRECTION_IDS } from '@suppernote/shared';
import { requireOrg } from '../../../plugins/clerk';
import { requireCapability } from '../../entitlements/entitlement.guard';
import { hashActor } from '../marketing-campaign.service';
import {
  HouseChangedError,
  approveHouse,
  forgetApproval,
  forgetPreference,
  readHouse,
  rememberPreference,
} from './house.service';

export const preferencesSchema = z
  .object({
    lighter: z.boolean().optional(),
    plainer: z.boolean().optional(),
    reserved: z.boolean().optional(),
    noPhoto: z.boolean().optional(),
    direction: z.enum(DIRECTION_IDS).optional(),
  })
  .strict();

export const HOUSE_CHANGED = {
  error: 'HOUSE_CHANGED',
  message: 'La présentation de votre maison a changé. Relisez l’aperçu avant de continuer.',
};

const ApproveSchema = z.object({
  fingerprint: z.string().max(64),
  once: preferencesSchema.optional(),
});
const RememberSchema = z.object({ change: preferencesSchema });
const Params = z.object({ id: z.string().min(1).max(64) });

async function answer(reply: FastifyReply, work: () => Promise<unknown>) {
  try {
    return reply.send({ data: await work() });
  } catch (error) {
    if (error instanceof HouseChangedError) return reply.status(409).send(HOUSE_CHANGED);
    throw error;
  }
}

export async function houseRoutes(app: FastifyInstance) {
  const preHandler = [requireOrg(), requireCapability('marketing.campaigns')];

  app.get('/marketing/house', { preHandler }, (request, reply) =>
    answer(reply, () => readHouse(request.restaurantId!)),
  );

  app.post('/marketing/house/approval', { preHandler }, (request, reply) => {
    const body = ApproveSchema.parse(request.body);
    return answer(reply, () =>
      approveHouse({
        restaurantId: request.restaurantId!,
        by: hashActor(request.userId ?? undefined),
        ...body,
      }),
    );
  });

  app.delete('/marketing/house/approval', { preHandler }, (request, reply) =>
    answer(reply, () => forgetApproval(request.restaurantId!)),
  );

  app.post('/marketing/house/preferences', { preHandler }, (request, reply) => {
    const { change } = RememberSchema.parse(request.body);
    return answer(reply, () =>
      rememberPreference(request.restaurantId!, change, hashActor(request.userId ?? undefined)),
    );
  });

  app.delete('/marketing/house/preferences/:id', { preHandler }, (request, reply) => {
    const { id } = Params.parse(request.params);
    return answer(reply, () => forgetPreference(request.restaurantId!, id));
  });
}
