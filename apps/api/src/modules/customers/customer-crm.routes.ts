import { Prisma } from '@prisma/client';
import {
  CreateProfileSchema,
  EditProfileSchema,
  ProfileConflict,
  saveCustomerProfile,
} from './customer-profile';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireOrg } from '../../plugins/clerk';
import { db } from '../../shared/db/client';
import { requireCapability } from '../entitlements/entitlement.guard';
import { evaluateCapability } from '../entitlements/entitlement.service';
import {
  appendCustomerTimelineEvent,
  assignCustomerTag,
  buildCustomerTimelineDedupeKey,
  calculateCustomerMetricSnapshot,
  CUSTOMER_PREFERENCE_KEYS,
  CustomerMetricSnapshotRepairError,
  deleteCustomerPreference,
  normalizeCustomerPreferenceValue,
  previewCustomerMetricSnapshotRepair,
  repairCustomerMetricSnapshot,
  removeCustomerTag,
  upsertCustomerPreference,
  upsertCustomerTag,
} from './customer-crm.service';
import {
  CustomerMergeError,
  listCustomerDuplicates,
  listCustomerMergeAudits,
  mergeCustomerProfiles,
  previewCustomerMerge,
  type CustomerMergePreferenceResolution,
} from './customer-merge.service';
import {
  canViewSensitiveNotes,
  canWriteSensitiveNotes,
  effectiveSensitiveNoteRoles,
  hasSensitiveNoteRoleOverride,
  redactSensitiveCustomerFields,
  SENSITIVE_NOTE_ROLE_ORDER,
} from './customer-privacy';
import {
  computeCustomerLifecycle,
  filterCustomerIdsByVisits,
  loadComputedCustomerVisits,
  withCustomerLifecycles,
} from './customer-lifecycle';
import { buildCustomerSearchFilter } from './customer.routes';
import { loadCustomerKnowledge } from './customer-knowledge';
import { getCustomerRealSpend } from '../pos/pos-check-spend';

/**
 * Most profiles read to filter by status or visits, both computed from the reservations.
 * shortcut: filters in memory over at most this many profiles; move the status into the
 * metric projection once a restaurant gets close to it.
 */
const CRM_COMPUTED_FILTER_SCAN_LIMIT = 5_000;

const CustomerIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

const TimelineQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const CrmListQuerySchema = z.object({
  search: z.string().trim().min(1).max(100).optional(),
  isVip: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  minHonored365d: z.coerce.number().int().min(0).max(10_000).optional(),
  lifecycle: z.enum(['new', 'active', 'regular', 'books_often', 'at_risk', 'dormant']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().trim().min(1).max(128).optional(),
});

const DataSourceSchema = z.enum(['MANUAL', 'RESERVATION', 'VOICE_SUGGESTION', 'POS', 'IMPORT']);
const TagBodySchema = z.object({
  key: z.string().trim().min(2).max(64),
  label: z.string().trim().min(1).max(80),
  colorToken: z.string().trim().min(2).max(32).nullable().optional(),
  source: DataSourceSchema.default('MANUAL'),
  ruleId: z.string().trim().min(1).max(128).nullable().optional(),
  ruleVersion: z.coerce.number().int().min(1).max(10_000).nullable().optional(),
});

const TagParamsSchema = CustomerIdParamsSchema.extend({ tagId: z.string().trim().min(1).max(128) });
const PreferenceParamsSchema = CustomerIdParamsSchema.extend({
  key: z.enum(CUSTOMER_PREFERENCE_KEYS),
});
const PreferenceBodySchema = z.object({
  value: z.unknown(),
  source: DataSourceSchema.default('MANUAL'),
  confidence: z.coerce.number().min(0).max(1).nullable().optional(),
  confirmedAt: z.coerce.date().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
});

const MergeSourcesSchema = z.object({
  sourceCustomerIds: z.array(z.string().trim().min(1).max(128)).min(1).max(5),
});
const MergeBodySchema = MergeSourcesSchema.extend({
  preferenceResolution: z
    .partialRecord(z.enum(['target', 'source', 'latest']), z.unknown())
    .optional()
    .default({}),
});
const DuplicateQuerySchema = z.object({
  minScore: z.coerce.number().int().min(0).max(100).default(60),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().trim().min(1).max(300).optional(),
});
const MergeAuditQuerySchema = z.object({
  targetCustomerId: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().trim().min(1).max(128).optional(),
});
const ProjectionRepairPreviewQuerySchema = z.object({
  now: z.coerce.date().optional(),
});

const requireCrmAdvanced = [requireOrg(), requireCapability('customers.advanced')];
// CRM de base (Essential) : fiche en lecture simple et préférences de service (allergies comprises).
const requireCrmBasic = [requireOrg(), requireCapability('customers.basic')];

const SensitiveNoteRoleSchema = z.enum(['OWNER', 'MANAGER', 'STAFF', 'READ_ONLY', 'ORG_MEMBER']);
const SensitiveNoteRolesBodySchema = z
  .object({
    sensitiveNoteRoles: z.array(SensitiveNoteRoleSchema).min(1).max(6).nullable(),
  })
  .refine(
    ({ sensitiveNoteRoles }) => sensitiveNoteRoles === null || sensitiveNoteRoles.includes('OWNER'),
    { message: 'La liste doit toujours conserver le rôle OWNER.' },
  );

async function requireMergePreviewRole(
  request: { siteRole?: string },
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (request.siteRole === 'OWNER' || request.siteRole === 'MANAGER') return;
  return reply.status(403).send({
    error: 'CRM_MERGE_ROLE_REQUIRED',
    message: 'La détection et la prévisualisation des fusions sont réservées aux responsables.',
  });
}

async function requireMergeOwnerRole(
  request: { siteRole?: string },
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (request.siteRole === 'OWNER') return;
  return reply.status(403).send({
    error: 'CRM_MERGE_OWNER_REQUIRED',
    message: 'Seul le propriétaire du site peut confirmer une fusion client.',
  });
}

async function requireProjectionRepairOwnerRole(
  request: { siteRole?: string },
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (request.siteRole === 'OWNER') return;
  return reply.status(403).send({
    error: 'CRM_PROJECTION_REPAIR_OWNER_REQUIRED',
    message: 'Seul le propriétaire du site peut réparer une projection CRM.',
  });
}

async function requireCrmWriteRole(
  request: { siteRole?: string },
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (request.siteRole === 'OWNER' || request.siteRole === 'MANAGER') return;
  return reply.status(403).send({
    error: 'CRM_WRITE_ROLE_REQUIRED',
    message: 'La modification des fiches, préférences et tags CRM est réservée aux responsables.',
  });
}

async function requireCrmPrivacyOwner(
  request: { siteRole?: string },
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (request.siteRole === 'OWNER') return;
  return reply.status(403).send({
    error: 'CRM_PRIVACY_OWNER_REQUIRED',
    message: 'Seul le propriétaire du site peut configurer la visibilité des notes CRM.',
  });
}

const requireCrmMergePreview = [
  requireOrg(),
  requireCapability('crm.merge'),
  requireMergePreviewRole,
];
const requireCrmMergeMutation = [
  requireOrg(),
  requireCapability('crm.merge'),
  requireMergeOwnerRole,
];
const requireCrmProjectionRepairPreview = [requireOrg(), requireCapability('customers.advanced')];
const requireCrmProjectionRepairMutation = [
  requireOrg(),
  requireCapability('customers.advanced'),
  requireProjectionRepairOwnerRole,
];
const requireCrmAdvancedWrite = [
  requireOrg(),
  requireCapability('customers.advanced'),
  requireCrmWriteRole,
];
const requireCrmBasicWrite = [
  requireOrg(),
  requireCapability('customers.basic'),
  requireCrmWriteRole,
];
const requireCrmPrivacy = [
  requireOrg(),
  requireCapability('customers.advanced'),
  requireCrmPrivacyOwner,
];

function mergeErrorResponse(
  error: unknown,
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (!(error instanceof CustomerMergeError)) return null;
  const status =
    error.code === 'CUSTOMER_NOT_FOUND' || error.code === 'CRM_TENANT_MISMATCH'
      ? 404
      : error.code === 'CUSTOMER_NOT_ACTIVE' ||
          error.code === 'MERGE_IDENTITY_CONFLICT' ||
          error.code === 'MERGE_PREFERENCE_RESOLUTION_REQUIRED' ||
          error.code === 'MERGE_IDEMPOTENCY_KEY_REUSED'
        ? 409
        : 400;
  return reply.status(status).send({ error: error.code, message: error.message });
}

export function projectionRepairErrorResponse(
  error: unknown,
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
) {
  if (!(error instanceof CustomerMetricSnapshotRepairError)) return null;
  const status =
    error.code === 'CUSTOMER_NOT_FOUND' || error.code === 'CRM_TENANT_MISMATCH'
      ? 404
      : error.code === 'CUSTOMER_NOT_ACTIVE' || error.code === 'IDEMPOTENCY_KEY_INVALID'
        ? 409
        : error.code === 'IDEMPOTENCY_KEY_REQUIRED'
          ? 400
          : 400;
  return reply.status(status).send({ error: error.code, message: error.message });
}

async function findActiveCustomer(id: string, restaurantId: string): Promise<boolean> {
  const customer = await db.customer.findFirst({
    where: { id, restaurantId, archivedAt: null },
    select: { id: true },
  });
  return Boolean(customer);
}

async function saveProfile(request: FastifyRequest, reply: FastifyReply) {
  const restaurantId = request.restaurantId!;
  const id =
    request.method === 'PATCH' ? CustomerIdParamsSchema.parse(request.params).id : undefined;
  const input = (id ? EditProfileSchema : CreateProfileSchema).parse(request.body);
  if (input.notes !== undefined) {
    const site = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: { crmSensitiveNoteRoles: true },
    });
    if (!canWriteSensitiveNotes(request.siteRole, site?.crmSensitiveNoteRoles))
      return reply.status(403).send({ error: 'CUSTOMER_NOTES_WRITE_ROLE_REQUIRED' });
  }
  try {
    const data = await saveCustomerProfile(restaurantId, input, id);
    if (!data) return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
    return reply.status(id ? 200 : 201).send({ data });
  } catch (error) {
    if (error instanceof ProfileConflict) return reply.status(409).send({ error: error.message });
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2002', 'P2034', 'P2025'].includes(error.code)
    )
      return reply.status(409).send({ error: 'PROFILE_CONFLICT' });
    throw error;
  }
}

export async function customerCrmRoutes(app: FastifyInstance) {
  app.get('/crm/privacy', { preHandler: requireCrmPrivacy }, async (request, reply) => {
    const site = await db.restaurant.findUnique({
      where: { id: request.restaurantId },
      select: { crmSensitiveNoteRoles: true },
    });
    if (!site) return reply.status(404).send({ error: 'RESTAURANT_NOT_FOUND' });
    return reply.send({
      data: {
        sensitiveNoteRoles: effectiveSensitiveNoteRoles(site.crmSensitiveNoteRoles),
        source: hasSensitiveNoteRoleOverride(site.crmSensitiveNoteRoles) ? 'SITE' : 'ENVIRONMENT',
      },
    });
  });

  app.patch('/crm/privacy', { preHandler: requireCrmPrivacy }, async (request, reply) => {
    const body = SensitiveNoteRolesBodySchema.parse(request.body);
    const roles = body.sensitiveNoteRoles
      ? [...new Set(body.sensitiveNoteRoles)].sort(
          (left, right) =>
            SENSITIVE_NOTE_ROLE_ORDER.indexOf(left) - SENSITIVE_NOTE_ROLE_ORDER.indexOf(right),
        )
      : null;
    const updated = await db.restaurant.update({
      where: { id: request.restaurantId },
      data: { crmSensitiveNoteRoles: roles?.join(',') ?? null },
      select: { crmSensitiveNoteRoles: true },
    });
    return reply.send({
      data: {
        sensitiveNoteRoles: effectiveSensitiveNoteRoles(updated.crmSensitiveNoteRoles),
        source: hasSensitiveNoteRoleOverride(updated.crmSensitiveNoteRoles)
          ? 'SITE'
          : 'ENVIRONMENT',
      },
    });
  });

  app.get('/crm/duplicates', { preHandler: requireCrmMergePreview }, async (request, reply) => {
    const query = DuplicateQuerySchema.parse(request.query);
    return reply.send(
      await listCustomerDuplicates({
        restaurantId: request.restaurantId!,
        minScore: query.minScore,
        limit: query.limit,
        cursor: query.cursor,
      }),
    );
  });

  app.get('/crm/merges', { preHandler: requireCrmMergePreview }, async (request, reply) => {
    const query = MergeAuditQuerySchema.parse(request.query);
    return reply.send(
      await listCustomerMergeAudits({
        restaurantId: request.restaurantId!,
        targetCustomerId: query.targetCustomerId,
        limit: query.limit,
        cursor: query.cursor,
      }),
    );
  });

  app.get(
    '/crm/customers/:id/projection-repair-preview',
    { preHandler: requireCrmProjectionRepairPreview },
    async (request, reply) => {
      const { id } = CustomerIdParamsSchema.parse(request.params);
      const query = ProjectionRepairPreviewQuerySchema.parse(request.query);
      try {
        return reply.send({
          data: await previewCustomerMetricSnapshotRepair({
            restaurantId: request.restaurantId!,
            customerId: id,
            now: query.now,
          }),
        });
      } catch (error) {
        const response = projectionRepairErrorResponse(error, reply);
        if (response) return response;
        throw error;
      }
    },
  );

  app.post(
    '/crm/customers/:id/projection-repair',
    { preHandler: requireCrmProjectionRepairMutation },
    async (request, reply) => {
      const { id } = CustomerIdParamsSchema.parse(request.params);
      const idempotencyHeader = request.headers['idempotency-key'];
      const idempotencyKey = Array.isArray(idempotencyHeader)
        ? idempotencyHeader[0]
        : idempotencyHeader;
      try {
        const result = await repairCustomerMetricSnapshot({
          restaurantId: request.restaurantId!,
          customerId: id,
          idempotencyKey: idempotencyKey ?? '',
          actor: request.userId ?? undefined,
        });
        return reply.status(result.replayed ? 200 : 201).send({ data: result });
      } catch (error) {
        const response = projectionRepairErrorResponse(error, reply);
        if (response) return response;
        throw error;
      }
    },
  );

  app.post(
    '/crm/customers/:id/merge-preview',
    { preHandler: requireCrmMergePreview },
    async (request, reply) => {
      const { id } = CustomerIdParamsSchema.parse(request.params);
      const body = MergeSourcesSchema.parse(request.body);
      try {
        const preview = await previewCustomerMerge({
          restaurantId: request.restaurantId!,
          targetCustomerId: id,
          sourceCustomerIds: body.sourceCustomerIds,
        });
        const restaurant = await db.restaurant.findUnique({
          where: { id: request.restaurantId! },
          select: { crmSensitiveNoteRoles: true },
        });
        if (canViewSensitiveNotes(request.siteRole, restaurant?.crmSensitiveNoteRoles)) {
          return reply.send({ data: preview });
        }
        return reply.send({
          data: {
            ...preview,
            target: redactSensitiveCustomerFields(preview.target),
            sources: preview.sources.map((source) => redactSensitiveCustomerFields(source)),
            conflicts: {
              ...preview.conflicts,
              profileFields: preview.conflicts.profileFields.filter(
                ({ field }) => field !== 'notes' && field !== 'specialOccasion',
              ),
            },
          },
        });
      } catch (error) {
        const response = mergeErrorResponse(error, reply);
        if (response) return response;
        throw error;
      }
    },
  );

  app.post(
    '/crm/customers/:id/merge',
    { preHandler: requireCrmMergeMutation },
    async (request, reply) => {
      const { id } = CustomerIdParamsSchema.parse(request.params);
      const body = MergeBodySchema.parse(request.body);
      const idempotencyHeader = request.headers['idempotency-key'];
      const idempotencyKey = Array.isArray(idempotencyHeader)
        ? idempotencyHeader[0]
        : idempotencyHeader;
      try {
        const result = await mergeCustomerProfiles({
          restaurantId: request.restaurantId!,
          targetCustomerId: id,
          sourceCustomerIds: body.sourceCustomerIds,
          preferenceResolution: body.preferenceResolution as Record<
            string,
            CustomerMergePreferenceResolution
          >,
          actor: request.userId ?? undefined,
          idempotencyKey: idempotencyKey ?? '',
        });
        return reply.status(result.replayed ? 200 : 201).send({ data: result });
      } catch (error) {
        const response = mergeErrorResponse(error, reply);
        if (response) return response;
        throw error;
      }
    },
  );

  app.get('/crm/customers', { preHandler: requireCrmAdvanced }, async (request, reply) => {
    const query = CrmListQuerySchema.parse(request.query);
    const restaurantId = request.restaurantId!;
    const where = {
      restaurantId,
      archivedAt: null,
      mergedIntoId: null,
      ...(query.isVip === undefined ? {} : { isVip: query.isVip }),
      ...(query.search ? { OR: buildCustomerSearchFilter(query.search) } : {}),
    };
    // `createdAt` never changes: unlike `updatedAt`, bumped by every call, the cursor cannot
    // skip or repeat a profile between two pages.
    const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

    let page;
    let nextCursor: string | null = null;
    const now = new Date();
    let loadedStats: Awaited<ReturnType<typeof loadComputedCustomerVisits>> | undefined;
    if (query.lifecycle !== undefined || query.minHonored365d !== undefined) {
      // Status and visits come from the reservations, the same numbers the list then shows.
      const candidates = await db.customer.findMany({
        where: { ...where, restaurantId },
        orderBy,
        select: { id: true },
        take: CRM_COMPUTED_FILTER_SCAN_LIMIT,
      });
      const candidateIds = candidates.map((candidate) => candidate.id);
      loadedStats = await loadComputedCustomerVisits(restaurantId, candidateIds, now);
      const matching = await filterCustomerIdsByVisits(
        restaurantId,
        candidateIds,
        query,
        now,
        loadedStats,
      );
      const start = query.cursor ? matching.indexOf(query.cursor) + 1 : 0;
      const pageIds = matching.slice(start, start + query.limit);
      if (start + query.limit < matching.length) nextCursor = pageIds[pageIds.length - 1] ?? null;
      const rows = await db.customer.findMany({
        where: { restaurantId, id: { in: pageIds } },
        include: { metricSnapshot: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      page = pageIds.flatMap((id) => byId.get(id) ?? []);
    } else {
      const customers = await db.customer.findMany({
        where: { ...where, restaurantId },
        orderBy,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        take: query.limit + 1,
        include: { metricSnapshot: true },
      });
      const hasNextPage = customers.length > query.limit;
      page = hasNextPage ? customers.slice(0, query.limit) : customers;
      nextCursor = hasNextPage ? (page[page.length - 1]?.id ?? null) : null;
    }
    const data = await withCustomerLifecycles(restaurantId, page, now, loadedStats);
    const restaurant = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: { crmSensitiveNoteRoles: true },
    });
    const canViewNotes = canViewSensitiveNotes(request.siteRole, restaurant?.crmSensitiveNoteRoles);
    return reply.send({
      data: data.map((customer) =>
        canViewNotes ? customer : redactSensitiveCustomerFields(customer),
      ),
      nextCursor,
    });
  });

  app.post('/crm/customers', { preHandler: requireCrmBasicWrite }, saveProfile);
  app.patch('/crm/customers/:id', { preHandler: requireCrmBasicWrite }, saveProfile);

  app.get('/crm/customers/:id', { preHandler: requireCrmBasic }, async (request, reply) => {
    const { id } = CustomerIdParamsSchema.parse(request.params);
    const customer = await db.customer.findFirst({
      where: { id, restaurantId: request.restaurantId, archivedAt: null },
      include: {
        restaurant: { select: { crmSensitiveNoteRoles: true, timezone: true } },
        reservations: {
          where: { restaurantId: request.restaurantId, isTest: false },
          orderBy: [{ reservedAt: 'desc' }, { id: 'desc' }],
          take: 50,
          select: {
            id: true,
            reservedAt: true,
            startsAt: true,
            createdAt: true,
            partySize: true,
            channel: true,
            status: true,
            state: true,
            specialRequests: true,
            table: { select: { name: true, floorPlan: { select: { restaurantId: true } } } },
          },
        },
        identities: {
          where: { restaurantId: request.restaurantId },
          select: {
            id: true,
            type: true,
            value: true,
            normalizedValue: true,
            verifiedAt: true,
            source: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        metricSnapshot: { where: { restaurantId: request.restaurantId } },
        preferences: {
          where: { restaurantId: request.restaurantId },
          orderBy: { key: 'asc' },
        },
        tagAssignments: {
          where: { tag: { restaurantId: request.restaurantId } },
          include: { tag: true },
          orderBy: { assignedAt: 'asc' },
        },
        timelineEvents: {
          where: { restaurantId: request.restaurantId },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: 50,
        },
      },
    });
    if (!customer) {
      return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
    }

    const canViewNotes = canViewSensitiveNotes(
      request.siteRole,
      customer.restaurant?.crmSensitiveNoteRoles,
    );
    // La fiche lit toutes les dates, indépendamment des 50 repas affichés ou de la dernière tâche.
    const now = new Date();
    const { values, visitDates, provenDates, countedVisits } =
      await calculateCustomerMetricSnapshot(
        { restaurantId: request.restaurantId!, customerId: customer.id, now },
        db,
      );
    const lifecycle = computeCustomerLifecycle(visitDates, now, provenDates);
    const knowledge = (
      await loadCustomerKnowledge(
        request.restaurantId!,
        [customer.id],
        customer.restaurant?.timezone ?? 'Europe/Paris',
        now,
        db,
      )
    ).get(customer.id)!;
    const visitSummary = {
      visits: countedVisits,
      visits365d: values.honored365d,
      noShows365d: values.noShow365d,
      firstVisitAt: visitDates.sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
      lastVisitAt: values.lastHonoredAt,
      nextReservationAt: values.nextReservationAt,
    };
    const { restaurant, reservations, ...fields } = customer;
    const profile = {
      ...fields,
      canWriteNotes: canWriteSensitiveNotes(request.siteRole, restaurant?.crmSensitiveNoteRoles),
      timezone: restaurant?.timezone,
      reservations: reservations?.map(({ table, specialRequests, ...meal }) => ({
        ...meal,
        tableName: table?.floorPlan.restaurantId === request.restaurantId ? table?.name : null,
        specialRequests: canViewNotes ? specialRequests : null,
      })),
    };
    const timeline = customer.timelineEvents.map((event) =>
      canViewNotes ? event : { ...event, metadata: {} },
    );
    profile.timelineEvents = timeline;
    const { allowed: isPro } = await evaluateCapability(request.restaurantId, 'customers.advanced');
    // Additif : absent sans droit pos.connect ou sans ticket rapproché.
    const realSpend = await getCustomerRealSpend(request.restaurantId!, customer.id);
    if (!isPro) {
      // Fiche simple : historique, préférences et notes ; valeur, statut et tags restent CRM Pro.
      const {
        metricSnapshot: _metricSnapshot,
        tagAssignments: _tagAssignments,
        timelineEvents: _timelineEvents,
        ...basicProfile
      } = canViewNotes ? profile : redactSensitiveCustomerFields(profile);
      // Fiche simple : les faits de fréquentation, sans leur interprétation.
      const {
        usualPartySize: _partySize,
        usualWeekday: _weekday,
        usualService: _service,
        daysBetweenVisits: _rhythm,
        lastSixMonths: _halves,
        season: _season,
        ...facts
      } = knowledge;
      return reply.send({
        data: {
          ...basicProfile,
          crmAccess: 'basic',
          visitSummary,
          knowledge: facts,
          preferences: customer.preferences,
          timeline,
          ...(realSpend ? { realSpend } : {}),
        },
      });
    }
    return reply.send({
      data: {
        ...(canViewNotes ? profile : redactSensitiveCustomerFields(profile)),
        crmAccess: 'pro',
        lifecycle,
        knowledge,
        visitSummary: {
          ...visitSummary,
          covers365d: values.covers365d,
          cancelled365d: values.cancelled365d,
        },
        ...(realSpend ? { realSpend } : {}),
        metrics: customer.metricSnapshot,
        preferences: customer.preferences,
        tags: customer.tagAssignments.map((assignment) => assignment.tag),
        tagAssignments: customer.tagAssignments,
        timeline,
      },
    });
  });

  app.get(
    '/crm/customers/:id/timeline',
    { preHandler: requireCrmAdvanced },
    async (request, reply) => {
      const { id } = CustomerIdParamsSchema.parse(request.params);
      const query = TimelineQuerySchema.parse(request.query);
      const customer = await db.customer.findFirst({
        where: { id, restaurantId: request.restaurantId, archivedAt: null },
        select: { id: true, restaurant: { select: { crmSensitiveNoteRoles: true } } },
      });
      if (!customer) {
        return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
      }

      const events = await db.customerTimelineEvent.findMany({
        where: { restaurantId: request.restaurantId, customerId: id },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        take: query.limit + 1,
      });
      const hasNextPage = events.length > query.limit;
      const page = hasNextPage ? events.slice(0, query.limit) : events;
      const nextCursor = hasNextPage ? (page[page.length - 1]?.id ?? null) : null;
      const canViewNotes = canViewSensitiveNotes(
        request.siteRole,
        customer.restaurant?.crmSensitiveNoteRoles,
      );
      return reply.send({
        data: page.map((event) => (canViewNotes ? event : { ...event, metadata: {} })),
        nextCursor,
      });
    },
  );

  app.get('/crm/tags', { preHandler: requireCrmAdvanced }, async (request, reply) => {
    const tags = await db.customerTag.findMany({
      where: { restaurantId: request.restaurantId },
      orderBy: [{ isSystem: 'desc' }, { label: 'asc' }],
      include: { _count: { select: { assignments: true } } },
    });
    return reply.send({ data: tags });
  });

  app.post(
    '/crm/customers/:id/tags',
    { preHandler: requireCrmAdvancedWrite },
    async (request, reply) => {
      const { id } = CustomerIdParamsSchema.parse(request.params);
      const body = TagBodySchema.parse(request.body);
      const restaurantId = request.restaurantId!;
      if (!(await findActiveCustomer(id, restaurantId))) {
        return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
      }
      const tag = await upsertCustomerTag({
        restaurantId,
        key: body.key,
        label: body.label,
        colorToken: body.colorToken,
      });
      const result = await assignCustomerTag({
        restaurantId,
        customerId: id,
        tagId: tag.id,
        source: body.source,
        ruleId: body.ruleId,
        ruleVersion: body.ruleVersion,
      });
      if (result.created) {
        const assignmentTimestamp =
          result.assignment.assignedAt instanceof Date
            ? result.assignment.assignedAt.toISOString()
            : new Date().toISOString();
        await appendCustomerTimelineEvent({
          restaurantId,
          customerId: id,
          eventType: 'CUSTOMER_TAG_ASSIGNED',
          sourceType: 'customer_tag',
          sourceId: `${tag.id}:${assignmentTimestamp}`,
          dedupeKey: buildCustomerTimelineDedupeKey({
            restaurantId,
            customerId: id,
            eventType: 'CUSTOMER_TAG_ASSIGNED',
            sourceType: 'customer_tag',
            sourceId: `${tag.id}:${assignmentTimestamp}`,
          }),
          summaryCode: 'customer.tag_assigned',
          metadata: { tagKey: tag.key, source: body.source },
        });
      }
      return reply
        .status(result.created ? 201 : 200)
        .send({ data: { tag, assignment: result.assignment } });
    },
  );

  app.delete(
    '/crm/customers/:id/tags/:tagId',
    { preHandler: requireCrmAdvancedWrite },
    async (request, reply) => {
      const { id, tagId } = TagParamsSchema.parse(request.params);
      const restaurantId = request.restaurantId!;
      if (!(await findActiveCustomer(id, restaurantId))) {
        return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
      }
      const removed = await removeCustomerTag({ restaurantId, customerId: id, tagId });
      if (!removed) return reply.status(404).send({ error: 'TAG_ASSIGNMENT_NOT_FOUND' });
      const removalTimestamp = new Date().toISOString();
      await appendCustomerTimelineEvent({
        restaurantId,
        customerId: id,
        eventType: 'CUSTOMER_TAG_REMOVED',
        sourceType: 'customer_tag',
        sourceId: `${tagId}:${removalTimestamp}`,
        dedupeKey: buildCustomerTimelineDedupeKey({
          restaurantId,
          customerId: id,
          eventType: 'CUSTOMER_TAG_REMOVED',
          sourceType: 'customer_tag',
          sourceId: `${tagId}:${removalTimestamp}`,
        }),
        summaryCode: 'customer.tag_removed',
        metadata: { tagId },
      });
      return reply.send({ data: { removed: true } });
    },
  );

  app.put(
    '/crm/customers/:id/preferences/:key',
    { preHandler: requireCrmBasicWrite },
    async (request, reply) => {
      const { id, key } = PreferenceParamsSchema.parse(request.params);
      const body = PreferenceBodySchema.parse(request.body);
      const restaurantId = request.restaurantId!;
      if (!(await findActiveCustomer(id, restaurantId))) {
        return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
      }
      const preference = await upsertCustomerPreference({
        restaurantId,
        customerId: id,
        key,
        value: normalizeCustomerPreferenceValue(body.value),
        source: body.source,
        confidence: body.confidence,
        confirmedAt: body.confirmedAt,
        expiresAt: body.expiresAt,
      });
      const preferenceTimestamp =
        preference.updatedAt instanceof Date
          ? preference.updatedAt.toISOString()
          : new Date().toISOString();
      await appendCustomerTimelineEvent({
        restaurantId,
        customerId: id,
        eventType: 'CUSTOMER_PREFERENCE_UPDATED',
        sourceType: 'customer_preference',
        sourceId: `${preference.id}:${preferenceTimestamp}`,
        dedupeKey: buildCustomerTimelineDedupeKey({
          restaurantId,
          customerId: id,
          eventType: 'CUSTOMER_PREFERENCE_UPDATED',
          sourceType: 'customer_preference',
          sourceId: `${preference.id}:${preferenceTimestamp}`,
        }),
        summaryCode: 'customer.preference_updated',
        metadata: { preferenceKey: preference.key, source: body.source },
      });
      return reply.send({ data: preference });
    },
  );

  app.delete(
    '/crm/customers/:id/preferences/:key',
    { preHandler: requireCrmBasicWrite },
    async (request, reply) => {
      const { id, key } = PreferenceParamsSchema.parse(request.params);
      const restaurantId = request.restaurantId!;
      if (!(await findActiveCustomer(id, restaurantId))) {
        return reply.status(404).send({ error: 'CUSTOMER_NOT_FOUND' });
      }
      const removed = await deleteCustomerPreference({ restaurantId, customerId: id, key });
      if (!removed) return reply.status(404).send({ error: 'PREFERENCE_NOT_FOUND' });
      const removalTimestamp = new Date().toISOString();
      await appendCustomerTimelineEvent({
        restaurantId,
        customerId: id,
        eventType: 'CUSTOMER_PREFERENCE_REMOVED',
        sourceType: 'customer_preference',
        sourceId: `${key}:${removalTimestamp}`,
        dedupeKey: buildCustomerTimelineDedupeKey({
          restaurantId,
          customerId: id,
          eventType: 'CUSTOMER_PREFERENCE_REMOVED',
          sourceType: 'customer_preference',
          sourceId: `${key}:${removalTimestamp}`,
        }),
        summaryCode: 'customer.preference_removed',
        metadata: { preferenceKey: key },
      });
      return reply.send({ data: { removed: true } });
    },
  );
}
