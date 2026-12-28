import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireOrg } from '../../plugins/clerk';
import { requireCapability } from '../entitlements/entitlement.guard';
import { invalidateFillSuggestions } from './fill-suggestions.service';
import {
  CAMPAIGN_CHANNELS,
  MAX_CAMPAIGN_AUDIENCE,
  validateMarketingTemplate,
} from './marketing-campaign.service';
import { houseSchema, photoDataUrl } from './marketing-email';
import { INTEREST, type GroupKey } from './recipient-selection';
import {
  SelectionRefusedError,
  createRecipientSelectionDraft,
  listRecipientPeople,
  previewRecipientSelection,
} from './recipient-selection.service';

const TargetSchema = z.object({ date: z.iso.date(), service: z.enum(['midi', 'soir']) });
const Id = z.string().min(1).max(128);
const GroupSchema = z.enum(Object.keys(INTEREST) as [GroupKey, ...GroupKey[]]);
const SelectionSchema = z.object({
  goal: z.enum(['service', 'return', 'occasion', 'group']),
  channel: z.enum(CAMPAIGN_CHANNELS),
  segmentId: Id.optional(),
  target: TargetSchema.optional(),
  sendAt: z.coerce.date().optional(),
});
type Asked = { goal: string; target?: unknown; segmentId?: string };
const complete = (body: Asked) =>
  (body.goal !== 'service' || body.target !== undefined) &&
  (body.goal !== 'group' || body.segmentId !== undefined);
const incomplete = { message: 'Choisissez la date du service ou le groupe de clients.' };

const PeopleSchema = SelectionSchema.extend({
  group: GroupSchema.optional(),
  search: z.string().trim().max(100).optional(),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(50),
});

const DraftSchema = SelectionSchema.extend({
  /** Les clients vus et gardés par le gérant : le brouillon ne peut en contenir d'autres. */
  recipients: z.array(Id).min(1).max(MAX_CAMPAIGN_AUDIENCE),
  name: z.string().trim().min(1).max(100),
  objective: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(200).nullable().optional(),
  bodyTemplate: z.string().trim().min(1).max(10_000),
  scheduledAt: z.coerce.date().nullable().optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  photo: photoDataUrl.optional(),
  house: houseSchema.optional(),
});

/**
 * Destinataires préparés pour une campagne demandée par le gérant. Des POST : l'équipe de service et
 * la lecture seule y sont refusées par défaut (role-policy.ts), les réponses portent des noms.
 */
export async function recipientSelectionRoutes(app: FastifyInstance) {
  const preHandler = [requireOrg(), requireCapability('marketing.campaigns')];

  app.post('/marketing/recipients/preview', { preHandler }, async (request, reply) => {
    const body = SelectionSchema.refine(complete, incomplete).parse(request.body);
    try {
      const data = await previewRecipientSelection({
        ...body,
        restaurantId: request.restaurantId!,
      });
      return reply.send({ data });
    } catch (error) {
      if (tooLarge(error)) return reply.status(413).send({ error: 'AUDIENCE_TOO_LARGE' });
      throw error;
    }
  });

  app.post('/marketing/recipients/people', { preHandler }, async (request, reply) => {
    const body = PeopleSchema.refine(complete, incomplete).parse(request.body);
    const data = await listRecipientPeople({ ...body, restaurantId: request.restaurantId! });
    return reply.send({ data });
  });

  app.post('/marketing/recipients/draft', { preHandler }, async (request, reply) => {
    const body = DraftSchema.refine(complete, incomplete).parse(request.body);
    if ((body.photo || body.house) && body.channel !== 'EMAIL') {
      return reply.status(400).send({
        error: 'INVALID_CAMPAIGN',
        message: 'La photo et l’habillage partent par e-mail uniquement.',
      });
    }
    try {
      validateMarketingTemplate(body);
    } catch {
      return reply.status(400).send({
        error: 'INVALID_CAMPAIGN',
        message: 'Vérifiez l’objet et le texte de votre message.',
      });
    }
    try {
      const { campaign, dropped } = await createRecipientSelectionDraft({
        ...body,
        restaurantId: request.restaurantId!,
        createdBy: request.userId ?? undefined,
      });
      if (body.goal === 'service') await invalidateFillSuggestions(request.restaurantId!);
      return reply.status(201).send({
        data: {
          id: campaign.id,
          status: campaign.status,
          audienceCount: campaign.audienceCount,
          dropped,
          targetServiceStart: campaign.targetServiceStart,
          targetServiceEnd: campaign.targetServiceEnd,
        },
      });
    } catch (error) {
      if (error instanceof SelectionRefusedError) {
        return reply
          .status(409)
          .send({ error: `SELECTION_${error.advice.code}`, message: error.advice.message });
      }
      if (tooLarge(error)) return reply.status(413).send({ error: 'AUDIENCE_TOO_LARGE' });
      throw error;
    }
  });
}

function tooLarge(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('AUDIENCE_TOO_LARGE:');
}
