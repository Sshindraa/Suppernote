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
import { HOUSE_CHANGED, preferencesSchema } from './house/house.routes';
import {
  CardChangedError,
  HouseChangedError,
  HouseDraftError,
  composeFreeDraft,
  composeHouseDraft,
} from './house/house.service';
import { houseSchema, logoDataUrl, photoDataUrl } from './marketing-email';
import { INTEREST, type GroupKey } from './recipient-selection';
import {
  DraftConflictError,
  SelectionRefusedError,
  createRecipientSelectionDraft,
  readRecipientSelectionDraft,
  updateRecipientSelectionDraft,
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
  // Vide : le gérant garde son annonce avant d'avoir un public ; rien ne pourra partir.
  recipients: z.array(Id).max(MAX_CAMPAIGN_AUDIENCE),
  name: z.string().trim().min(1).max(100),
  objective: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(200).nullable().optional(),
  bodyTemplate: z.string().trim().min(1).max(10_000),
  scheduledAt: z.coerce.date().nullable().optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  photo: photoDataUrl.optional(),
  house: houseSchema.optional(),
  /** L'annonce aux couleurs de la maison : le serveur compose l'habillage avec ces faits. */
  houseDraft: z
    .object({
      fingerprint: z.string().max(64),
      dish: z.string().trim().min(1).max(200),
      /** La rubrique du plat choisi : départage les homonymes. */
      category: z.string().max(120).optional(),
      description: z.string().max(1_000).optional(),
      date: z.iso.date(),
      meal: z.enum(['midi', 'soir']),
      price: z.number().positive().max(9_999).optional(),
      once: preferencesSchema.optional(),
      logo: logoDataUrl.optional(),
    })
    .strict()
    .optional(),
  /** « Écrire un message libre », choisi par le gérant : jamais déduit du groupe ni du texte. */
  kind: z.literal('libre').optional(),
  /** La présentation que l'écran a montrée avant l'enregistrement ; absente, il était simple. */
  houseSeen: z
    .object({ fingerprint: z.string().max(64), logo: logoDataUrl.optional() })
    .strict()
    .optional(),
});

const ResaveSchema = DraftSchema.extend({ expectedUpdatedAt: z.coerce.date() });
const Params = z.object({ id: Id });

const RESAVE_PROBLEMS = {
  CAMPAIGN_NOT_FOUND: [404, 'Cette annonce n’existe plus.'],
  CAMPAIGN_NOT_EDITABLE: [409, 'Cette annonce ne peut plus être modifiée ici.'],
  CAMPAIGN_CHANGED: [
    409,
    'Cette annonce a été modifiée sur un autre écran. Rouvrez-la avant d’enregistrer.',
  ],
} as const;

/** Ce qui ne va pas dans un brouillon, avant de toucher à la base. */
function draftProblem(body: z.infer<typeof DraftSchema>): string | null {
  if ((body.photo || body.house || body.houseDraft) && body.channel !== 'EMAIL') {
    return 'La photo et l’habillage partent par e-mail uniquement.';
  }
  try {
    validateMarketingTemplate(body);
    return null;
  } catch {
    return 'Vérifiez l’objet et le texte de votre message.';
  }
}

/** `houseDraft` devient l'habillage enregistré ; l'ancien `house` reste accepté tel quel. */
async function dressed<T extends z.infer<typeof DraftSchema>>(restaurantId: string, body: T) {
  const { houseDraft, ...rest } = body;
  if (!houseDraft) return rest;
  return {
    ...rest,
    house: await composeHouseDraft(restaurantId, { ...houseDraft, photo: !!body.photo }),
  };
}

/** Une nouvelle annonce libre part aux couleurs montrées. Seulement à la création. */
async function dressedFree<T extends z.infer<typeof DraftSchema>>(restaurantId: string, body: T) {
  const { kind, houseSeen, ...rest } = body;
  const free =
    kind === 'libre' && body.channel === 'EMAIL' && !body.target && !body.photo && !body.house;
  const house = free ? await composeFreeDraft(restaurantId, body, houseSeen) : undefined;
  return house ? { ...rest, house } : rest;
}

function houseProblem(error: unknown) {
  if (error instanceof CardChangedError) {
    return { status: 409, body: { error: 'CARD_CHANGED', message: error.fact } } as const;
  }
  if (error instanceof HouseChangedError) return { status: 409, body: HOUSE_CHANGED } as const;
  if (error instanceof HouseDraftError) {
    const message = 'Vérifiez le plat, la date et le prix annoncés.';
    return { status: 400, body: { error: 'INVALID_CAMPAIGN', message } } as const;
  }
  return null;
}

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
    const problem = draftProblem(body);
    if (problem) return reply.status(400).send({ error: 'INVALID_CAMPAIGN', message: problem });
    try {
      const { campaign, dropped } = await createRecipientSelectionDraft({
        ...(await dressedFree(request.restaurantId!, await dressed(request.restaurantId!, body))),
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
          updatedAt: campaign.updatedAt,
          targetServiceStart: campaign.targetServiceStart,
          targetServiceEnd: campaign.targetServiceEnd,
        },
      });
    } catch (error) {
      const house = houseProblem(error);
      if (house) return reply.status(house.status).send(house.body);
      if (error instanceof SelectionRefusedError) {
        return reply
          .status(409)
          .send({ error: `SELECTION_${error.advice.code}`, message: error.advice.message });
      }
      if (tooLarge(error)) return reply.status(413).send({ error: 'AUDIENCE_TOO_LARGE' });
      throw error;
    }
  });

  app.get('/marketing/recipients/draft/:id', { preHandler }, async (request, reply) => {
    const { id } = Params.parse(request.params);
    const data = await readRecipientSelectionDraft(request.restaurantId!, id);
    if (!data) return reply.status(404).send({ error: 'CAMPAIGN_NOT_FOUND' });
    return reply.send({ data });
  });

  app.put('/marketing/recipients/draft/:id', { preHandler }, async (request, reply) => {
    const { id } = Params.parse(request.params);
    const body = ResaveSchema.refine(complete, incomplete).parse(request.body);
    const problem = draftProblem(body);
    if (problem) return reply.status(400).send({ error: 'INVALID_CAMPAIGN', message: problem });
    try {
      const { campaign, dropped } = await updateRecipientSelectionDraft({
        ...(await dressed(request.restaurantId!, body)),
        id,
        restaurantId: request.restaurantId!,
      });
      return reply.send({
        data: {
          id: campaign.id,
          audienceCount: campaign.audienceCount,
          dropped,
          updatedAt: campaign.updatedAt,
        },
      });
    } catch (error) {
      if (error instanceof DraftConflictError) {
        const [status, message] = RESAVE_PROBLEMS[error.code];
        return reply.status(status).send({ error: error.code, message });
      }
      const house = houseProblem(error);
      if (house) return reply.status(house.status).send(house.body);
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
