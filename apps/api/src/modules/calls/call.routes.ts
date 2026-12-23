import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { requireOrg } from '../../plugins/clerk';
import { Readable } from 'node:stream';
import {
  assertRecordingBucketUnversioned,
  deletePrivateRecording,
  deleteTelnyxRecording,
  getPrivateRecording,
  reportStorageKeys,
} from '../voice/call-recording.service';
import { CallPeriodError, type CallsPeriodInput } from './call-period';
import {
  getCallDetail,
  getCallHistory,
  getCallPerformance,
  getCallRequests,
  type CallsFilters,
} from './call-insights';

const CallQuerySchema = z.object({
  // restaurantId is injected by requireOrg() from the Clerk orgId — never trust
  // a client-supplied value here. Scope the Prisma queries with req.restaurantId.
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const MessageQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });
const MessageStatusSchema = z.object({ status: z.enum(['PENDING', 'DONE']) });

const CallsPeriodQuerySchema = z.object({
  periode: z.enum(['today', 'yesterday', '7d', '30d', 'custom', 'all']).default('7d'),
  du: z.string().optional(),
  au: z.string().optional(),
});

const CallsFilterQuerySchema = z.object({
  motif: z.enum(['RESERVATION', 'HOURS', 'MENU', 'CANCEL', 'OTHER', 'unknown']).optional(),
  resultat: z
    .enum(['RESERVED', 'INFO', 'MESSAGE', 'HANDOFF', 'NO_ACTION', 'ERROR', 'unknown'])
    .optional(),
  reservation: z.enum(['1']).optional(),
  message: z.enum(['1']).optional(),
  transcription: z.enum(['1']).optional(),
  enregistrement: z.enum(['1']).optional(),
});

const CallsHistoryQuerySchema = CallsPeriodQuerySchema.merge(CallsFilterQuerySchema).extend({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const CallsDetailQuerySchema = CallsPeriodQuerySchema.merge(CallsFilterQuerySchema).extend({
  context: z.enum(['1']).optional(),
});

const CallsPerformanceQuerySchema = CallsPeriodQuerySchema;

const CallsRequestsQuerySchema = z.object({
  statut: z.enum(['pending', 'done']).default('pending'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

function periodInputFrom(query: {
  periode: CallsPeriodInput['periode'];
  du?: string;
  au?: string;
}): CallsPeriodInput {
  return { periode: query.periode, du: query.du, au: query.au };
}

function filtersFrom(query: {
  motif?: CallsFilters['motif'];
  resultat?: CallsFilters['resultat'];
  reservation?: '1';
  message?: '1';
  transcription?: '1';
  enregistrement?: '1';
}): CallsFilters {
  return {
    motif: query.motif,
    resultat: query.resultat,
    reservation: query.reservation === '1',
    message: query.message === '1',
    transcription: query.transcription === '1',
    enregistrement: query.enregistrement === '1',
  };
}

/**
 * La recherche peut contenir un nom ou un téléphone : elle circule dans un
 * en-tête encodé, jamais dans l'URL (partageable, logs d'accès ou analytics).
 */
function readCallsSearch(req: { headers: Record<string, string | string[] | undefined> }): {
  q?: string;
  error?: string;
} {
  const raw = req.headers['x-calls-query'];
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (!header) return {};
  let decoded: string;
  try {
    decoded = decodeURIComponent(header);
  } catch {
    return { error: 'Recherche invalide.' };
  }
  const trimmed = decoded.trim();
  if (trimmed.length > 100) return { error: 'Recherche trop longue (100 caractères maximum).' };
  return { q: trimmed || undefined };
}

function sendPeriodError(
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
  error: unknown,
) {
  if (error instanceof CallPeriodError) {
    return reply.status(400).send({ error: error.message });
  }
  throw error;
}

function publicCall<T extends Record<string, unknown>>(call: T) {
  const {
    recordingStorageKey: _storageKey,
    recordingProviderId: _providerId,
    recordingError: _error,
    ...safe
  } = call;
  return safe;
}

export async function callRoutes(app: FastifyInstance) {
  app.get('/calls', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId;
    const query = CallQuerySchema.parse(req.query);
    const { limit, offset } = query;

    const [calls, total] = await Promise.all([
      db.call.findMany({
        where: { restaurantId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      db.call.count({ where: { restaurantId } }),
    ]);

    return reply.send({
      data: calls.map((call) => publicCall(call as unknown as Record<string, unknown>)),
      total,
      limit,
      offset,
    });
  });

  app.get('/calls/history', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId;
    const query = CallsHistoryQuerySchema.parse(req.query);
    const search = readCallsSearch(req);
    if (search.error) return reply.status(400).send({ error: search.error });
    try {
      const payload = await getCallHistory(restaurantId, {
        periodInput: periodInputFrom(query),
        page: query.page,
        limit: query.limit,
        filters: filtersFrom(query),
        q: search.q,
      });
      return reply.send(payload);
    } catch (error) {
      return sendPeriodError(reply, error);
    }
  });

  app.get('/calls/performance', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId;
    const query = CallsPerformanceQuerySchema.parse(req.query);
    try {
      const payload = await getCallPerformance(restaurantId, periodInputFrom(query), new Date());
      return reply.send(payload);
    } catch (error) {
      return sendPeriodError(reply, error);
    }
  });

  app.get('/calls/requests', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId;
    const query = CallsRequestsQuerySchema.parse(req.query);
    const payload = await getCallRequests(restaurantId, {
      statut: query.statut,
      page: query.page,
      limit: query.limit,
    });
    return reply.send(payload);
  });

  app.get('/calls/:id/detail', { preHandler: requireOrg() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const restaurantId = req.restaurantId;
    const query = CallsDetailQuerySchema.parse(req.query);
    const search = readCallsSearch(req);
    if (search.error) return reply.status(400).send({ error: search.error });
    try {
      const payload = await getCallDetail(restaurantId, id, {
        siteRole: req.siteRole,
        context:
          query.context === '1'
            ? {
                periodInput: periodInputFrom(query),
                filters: filtersFrom(query),
                q: search.q,
              }
            : undefined,
      });
      if (!payload) return reply.status(404).send({ error: 'Call not found' });
      return reply.send(payload);
    } catch (error) {
      return sendPeriodError(reply, error);
    }
  });

  // Messages laissés à Léa. Déclarées avant /calls/:id ; consultation seulement, aucune notification.
  app.get('/calls/messages', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId;
    const { limit } = MessageQuerySchema.parse(req.query);
    const [data, pending] = await Promise.all([
      db.message.findMany({
        where: { restaurantId },
        // 'PENDING' > 'DONE' : en ordre décroissant, les messages à traiter passent d'abord.
        orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
        take: limit,
      }),
      db.message.count({ where: { restaurantId, status: 'PENDING' } }),
    ]);
    return reply.send({ data, pending });
  });

  app.patch('/calls/messages/:id', { preHandler: requireOrg() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const restaurantId = req.restaurantId;
    const parsed = MessageStatusSchema.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Statut invalide' });
    const { count } = await db.message.updateMany({
      where: { id, restaurantId },
      data: { status: parsed.data.status },
    });
    if (count === 0) return reply.status(404).send({ error: 'Message not found' });
    return reply.send({ id, status: parsed.data.status });
  });

  app.get('/calls/:id', { preHandler: requireOrg() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const restaurantId = req.restaurantId;

    const call = await db.call.findUnique({
      where: { id, restaurantId },
      include: {
        latencyTrace: true,
        voiceTelemetry: true,
        voiceTurns: {
          orderBy: { sequence: 'asc' },
          take: 200,
        },
      },
    });

    if (!call) {
      return reply.status(404).send({ error: 'Call not found' });
    }

    return reply.send(publicCall(call as unknown as Record<string, unknown>));
  });

  app.get('/calls/:id/recording', { preHandler: requireOrg() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const restaurantId = req.restaurantId;
    const call = await db.call.findUnique({
      where: { id, restaurantId },
      select: {
        recordingStatus: true,
        recordingStorageKey: true,
        recordingContentType: true,
        recordingSizeBytes: true,
        recordingExpiresAt: true,
      },
    });

    if (!call) return reply.status(404).send({ error: 'Call not found' });
    if (
      call.recordingStatus !== 'AVAILABLE' ||
      !call.recordingStorageKey ||
      !call.recordingSizeBytes
    ) {
      return reply.status(404).send({ error: 'Recording not available' });
    }
    if (call.recordingExpiresAt && call.recordingExpiresAt <= new Date()) {
      return reply.status(410).send({ error: 'Recording expired' });
    }

    const requestedRange = req.headers.range;
    let range: string | undefined;
    if (requestedRange) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(requestedRange);
      if (!match) return reply.status(416).send({ error: 'Invalid byte range' });
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), call.recordingSizeBytes - 1) : undefined;
      if (start >= call.recordingSizeBytes || (end !== undefined && end < start)) {
        return reply.status(416).send({ error: 'Invalid byte range' });
      }
      range = `bytes=${start}-${end ?? ''}`;
    }

    const object = await getPrivateRecording(call.recordingStorageKey, range);
    if (!object.Body) return reply.status(502).send({ error: 'Recording storage unavailable' });

    reply.header('Content-Type', call.recordingContentType ?? 'audio/mpeg');
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Accept-Ranges', 'bytes');
    if (object.ContentLength !== undefined) reply.header('Content-Length', object.ContentLength);
    if (object.ContentRange) reply.header('Content-Range', object.ContentRange);
    if (range) reply.status(206);

    return reply.send(object.Body as Readable);
  });

  app.delete('/calls/:id', { preHandler: requireOrg() }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const restaurantId = req.restaurantId;
    const call = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM calls WHERE id = ${id} AND restaurant_id = ${restaurantId} FOR UPDATE`;
      const current = await tx.call.findUnique({
        where: { id, restaurantId },
        select: { recordingStorageKey: true, recordingStatus: true, recordingProviderId: true },
      });
      if (!current) return null;
      if (
        ['PENDING', 'FAILED'].includes(current.recordingStatus) ||
        ((current.recordingStorageKey || current.recordingStatus === 'AVAILABLE') &&
          !current.recordingProviderId)
      ) {
        return 'manual_review' as const;
      }
      await tx.call.updateMany({
        where: { id, restaurantId },
        data: { recordingStatus: 'DELETED' },
      });
      return current;
    });
    if (!call) return reply.status(404).send({ error: 'Call not found' });
    if (call === 'manual_review') {
      return reply.status(409).send({ error: 'CALL_RECORDING_REQUIRES_MANUAL_REVIEW' });
    }
    if (call.recordingStorageKey) {
      const reports = reportStorageKeys(call.recordingStorageKey);
      await assertRecordingBucketUnversioned();
      await deletePrivateRecording(call.recordingStorageKey);
      await deletePrivateRecording(reports.json);
      await deletePrivateRecording(reports.markdown);
    }
    if (call.recordingProviderId) await deleteTelnyxRecording(call.recordingProviderId);
    await db.call.delete({ where: { id, restaurantId } });
    return reply.status(204).send();
  });
}
