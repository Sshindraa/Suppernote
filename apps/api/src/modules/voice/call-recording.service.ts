import {
  DeleteObjectCommand,
  GetObjectCommand,
  GetBucketVersioningCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { db } from '../../shared/db/client';
import { LONG_TRANSACTION_OPTIONS } from '../../shared/db/transaction-options';
import { logger } from '../../shared/logger/pino';
import { telnyxFetch } from '../../shared/telnyx/http-agent';
import type { CallSession } from './stream/types';

const RECORDING_FORMAT = 'mp3';

export function isCallRecordingEnabled(): boolean {
  return process.env.CALL_RECORDING_ENABLED === 'true';
}

export function isTestCallRecordingEnabled(restaurantId: string): boolean {
  // Until the live announcement/consent flow exists, recording is deliberately
  // restricted to an explicit test allowlist. The same guard is applied when
  // ingesting provider webhooks, not only when calling record_start.
  if (!isCallRecordingEnabled()) return false;

  const allowedRestaurantIds = new Set(
    (process.env.CALL_RECORDING_TEST_RESTAURANT_IDS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  return allowedRestaurantIds.has(restaurantId);
}

function bucket(): string {
  const value = process.env.CALL_RECORDINGS_BUCKET;
  if (!value) throw new Error('CALL_RECORDINGS_BUCKET not configured');
  return value;
}

function retentionDays(): number {
  const parsed = Number(process.env.CALL_RECORDINGS_RETENTION_DAYS ?? 30);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 30 ? parsed : 30;
}

function maxBytes(): number {
  const parsed = Number(process.env.CALL_RECORDINGS_MAX_BYTES ?? 50_000_000);
  return Number.isInteger(parsed) && parsed >= 1_000_000 ? parsed : 50_000_000;
}

function recordingClient(): S3Client {
  const accessKeyId = process.env.CALL_RECORDINGS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.CALL_RECORDINGS_SECRET_ACCESS_KEY;
  const endpoint = process.env.CALL_RECORDINGS_ENDPOINT;

  return new S3Client({
    region: process.env.CALL_RECORDINGS_REGION ?? 'eu-west-3',
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
  });
}

export interface SavedRecordingJobData {
  readonly callLegId: string;
  readonly recordingId: string;
  readonly downloadUrl: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
}

export interface RecoverRecordingJobData {
  readonly callLegId: string;
}

interface TelnyxRecordingListItem {
  call_leg_id?: string;
  id?: string;
  status?: string;
  download_urls?: { mp3?: string };
  recording_started_at?: string;
  recording_ended_at?: string;
}

interface TelnyxRecordingListResponse {
  data?: TelnyxRecordingListItem[];
  meta?: { total_results?: number; total_pages?: number; page_number?: number };
}

function parseRecordingDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export async function startTestCallRecording(session: CallSession): Promise<void> {
  if (!isTestCallRecordingEnabled(session.restaurantId)) return;

  const apiKey = process.env.TELNYX_API_KEY;
  if (!apiKey) throw new Error('TELNYX_API_KEY not configured');

  const prepared = await db.call.updateMany({
    where: {
      callSid: session.callLegId,
      restaurantId: session.restaurantId,
      recordingStatus: { not: 'DELETED' },
    },
    data: { recordingStatus: 'PENDING', recordingError: null },
  });
  if (prepared.count !== 1) return;

  const response = await telnyxFetch(
    `/v2/calls/${encodeURIComponent(session.callControlId)}/actions/record_start`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ format: RECORDING_FORMAT, channels: 'dual' }),
    },
  );

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    await db.call.updateMany({
      where: {
        callSid: session.callLegId,
        restaurantId: session.restaurantId,
        recordingStatus: 'PENDING',
      },
      data: {
        recordingStatus: 'FAILED',
        recordingError: `Telnyx record_start ${response.status}: ${detail}`.slice(0, 500),
      },
    });
    throw new Error(`Telnyx record_start failed: ${response.status}`);
  }
}

export async function storeSavedRecording(data: SavedRecordingJobData): Promise<void> {
  if (!isCallRecordingEnabled()) return;

  const call = await db.call.findUnique({
    where: { callSid: data.callLegId },
    select: { id: true, restaurantId: true },
  });
  if (!call) throw new Error(`Call not found for recording ${data.recordingId}`);
  if (!isTestCallRecordingEnabled(call.restaurantId)) {
    logger.info(
      { callId: call.id },
      'Recording ingestion ignored: restaurant is outside the test allowlist',
    );
    return;
  }

  const url = new URL(data.downloadUrl);
  if (url.protocol !== 'https:') throw new Error('Recording download URL must use HTTPS');

  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Recording download failed: ${response.status}`);

  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes()) throw new Error('Recording exceeds configured maximum size');

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes()) throw new Error('Recording exceeds configured maximum size');

  const storageKey = `call-recordings/${call.restaurantId}/${call.id}/${data.recordingId}.mp3`;
  const contentType = response.headers.get('content-type')?.split(';')[0] || 'audio/mpeg';
  const expiresAt = new Date(Date.now() + retentionDays() * 24 * 60 * 60 * 1000);
  const client = recordingClient();

  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM calls WHERE id = ${call.id} AND restaurant_id = ${call.restaurantId} FOR UPDATE`;
    const current = await tx.call.findFirst({
      where: { id: call.id, restaurantId: call.restaurantId, recordingStatus: { not: 'DELETED' } },
      select: { id: true, recordingProviderId: true, recordingStorageKey: true },
    });
    if (!current) throw new Error('CALL_RECORDING_NO_LONGER_AVAILABLE');
    if (
      (current.recordingProviderId && current.recordingProviderId !== data.recordingId) ||
      (current.recordingStorageKey && current.recordingStorageKey !== storageKey)
    ) {
      throw new Error('CALL_RECORDING_REQUIRES_MANUAL_REVIEW');
    }
    await client.send(
      new PutObjectCommand({
        Bucket: bucket(),
        Key: storageKey,
        Body: bytes,
        ContentType: contentType,
        CacheControl: 'private, no-store',
        ServerSideEncryption: 'AES256',
        Metadata: { call_id: call.id, expires_at: expiresAt.toISOString() },
      }),
      { abortSignal: AbortSignal.timeout(15000) },
    );

    await tx.call.update({
      where: { id: call.id },
      data: {
        recordingStatus: 'AVAILABLE',
        recordingProviderId: data.recordingId,
        recordingStorageKey: storageKey,
        recordingContentType: contentType,
        recordingSizeBytes: bytes.byteLength,
        // Telnyx's recording timestamps are optional. Invalid provider values
        // must not turn an otherwise usable recording into a failed DB write.
        recordingStartedAt: parseRecordingDate(data.startedAt),
        recordingEndedAt: parseRecordingDate(data.endedAt),
        recordingExpiresAt: expiresAt,
        recordingError: null,
      },
    });
  }, LONG_TRANSACTION_OPTIONS);
}

/**
 * Filet de sécurité si Telnyx ne livre pas le webhook `call.recording.saved`.
 * La lecture est limitée à l'appel en attente : aucun enregistrement hors
 * allowlist ne peut être créé car seuls les appels PENDING y arrivent.
 */
export async function recoverPendingRecording(data: RecoverRecordingJobData): Promise<void> {
  if (!isCallRecordingEnabled()) return;

  const call = await db.call.findUnique({
    where: { callSid: data.callLegId },
    select: { recordingStatus: true, restaurantId: true },
  });
  if (!call || call.recordingStatus !== 'PENDING') return;
  if (!isTestCallRecordingEnabled(call.restaurantId)) {
    logger.info(
      { callLegId: data.callLegId },
      'Recording recovery ignored: restaurant is outside the test allowlist',
    );
    return;
  }

  const body = await listTelnyxRecordings(data.callLegId);
  const recording = body.data?.find(
    (item) => item.status === 'completed' && item.id && item.download_urls?.mp3,
  );
  if (!recording?.id || !recording.download_urls?.mp3) {
    throw new Error('Telnyx recording is not available yet');
  }

  await storeSavedRecording({
    callLegId: data.callLegId,
    recordingId: recording.id,
    downloadUrl: recording.download_urls.mp3,
    startedAt: recording.recording_started_at,
    endedAt: recording.recording_ended_at,
  });
}

async function listTelnyxRecordings(
  callLegId: string,
  signal = AbortSignal.timeout(15_000),
): Promise<TelnyxRecordingListResponse> {
  const apiKey = process.env.TELNYX_API_KEY;
  if (!apiKey) throw new Error('TELNYX_API_KEY not configured');

  const url = new URL(`${process.env.TELNYX_API_URL ?? 'https://api.telnyx.com'}/v2/recordings`);
  url.searchParams.set('filter[call_leg_id]', callLegId);
  url.searchParams.set('page[size]', '10');
  url.searchParams.set('page[number]', '1');
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
    keepalive: true,
    signal,
  });
  if (!response.ok) throw new Error(`Telnyx recordings lookup failed: ${response.status}`);

  return (await response.json()) as TelnyxRecordingListResponse;
}

export const RECORDING_REVIEW = 'RGPD_RECORDING_ERASURE_REQUIRES_MANUAL_REVIEW';
export const RECORDING_UNAVAILABLE = 'RGPD_RECORDING_ERASURE_UNAVAILABLE';

// Un seul enregistrement attendu par jambe. Aucune suppression en cas de réponse partielle.
async function hasRecording(callSid: string, id: string, signal: AbortSignal) {
  const { data, meta } = await listTelnyxRecordings(callSid, signal);
  if (
    !Array.isArray(data) ||
    data.length > 1 ||
    meta?.page_number !== 1 ||
    meta.total_results !== data.length ||
    ![0, 1].includes(meta.total_pages ?? -1) ||
    data.some((item) => item.id !== id || item.call_leg_id !== callSid)
  ) {
    throw new Error(RECORDING_REVIEW);
  }
  return data.length === 1;
}

/** À appeler sous le verrou des appels, partagé avec l’ingestion et la génération de rapports. */
export async function eraseCallRecordings(
  calls: Array<{
    id: string;
    restaurantId: string;
    callSid: string;
    recordingStatus: string;
    recordingProviderId: string | null;
    recordingStorageKey: string | null;
    recordingExpiresAt?: Date | null;
    recordingStartedAt?: Date | null;
  }>,
  signal: AbortSignal = AbortSignal.timeout(25_000),
): Promise<void> {
  const recordings = [];
  for (const call of calls) {
    const { recordingProviderId: id, recordingStorageKey: key, recordingStatus: status } = call;
    if (
      !id &&
      !key &&
      !call.recordingExpiresAt &&
      !call.recordingStartedAt &&
      (status === 'NOT_REQUESTED' || status === 'DELETED')
    )
      continue;
    // L’ancienne expiration supprimait la clé mais gardait l’identifiant Telnyx.
    const prefix = `call-recordings/${call.restaurantId}/${call.id}/`;
    const audio = `${prefix}${id}.mp3`;
    if (
      !id ||
      !/^[a-zA-Z0-9_-]+$/.test(id) ||
      !['AVAILABLE', 'DELETED'].includes(status) ||
      (key !== audio && !(status === 'DELETED' && key === null))
    ) {
      throw new Error(RECORDING_REVIEW);
    }
    recordings.push({ id, audio, prefix, callSid: call.callSid });
  }
  if (!recordings.length) return;
  try {
    if (signal.aborted) throw new Error(RECORDING_REVIEW);
    await assertRecordingBucketUnversioned(signal);
    // Garder les verrous jusqu’à la fin des opérations déjà lancées, même si une copie échoue.
    for (let offset = 0; offset < recordings.length; offset += 3) {
      signal.throwIfAborted();
      const results = await Promise.allSettled(
        recordings.slice(offset, offset + 3).map(async ({ id, audio, prefix, callSid }) => {
          const present = await hasRecording(callSid, id, signal);
          const reports = reportStorageKeys(audio);
          const deletes = await Promise.allSettled(
            [audio, reports.json, reports.markdown].map((key) =>
              deletePrivateRecording(key, signal),
            ),
          );
          for (const deletion of deletes) if (deletion.status === 'rejected') throw deletion.reason;
          if (present) await deleteTelnyxRecording(id, signal);
          const remaining = await recordingClient().send(
            new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, MaxKeys: 1 }),
            { abortSignal: signal },
          );
          if (remaining.KeyCount !== 0 || remaining.IsTruncated || remaining.Contents?.length)
            throw new Error(RECORDING_REVIEW);
          if (await hasRecording(callSid, id, signal)) throw new Error(RECORDING_UNAVAILABLE);
        }),
      );
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    }
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && error.message.endsWith('REQUIRES_MANUAL_REVIEW'))
    )
      throw new Error(RECORDING_REVIEW);
    throw new Error(RECORDING_UNAVAILABLE);
  }
}

export async function getPrivateRecording(storageKey: string, range?: string) {
  return recordingClient().send(
    new GetObjectCommand({ Bucket: bucket(), Key: storageKey, ...(range ? { Range: range } : {}) }),
  );
}

export async function assertRecordingBucketUnversioned(
  signal = AbortSignal.timeout(15000),
): Promise<void> {
  const result = await recordingClient().send(
    new GetBucketVersioningCommand({ Bucket: bucket() }),
    {
      abortSignal: signal,
    },
  );
  if (result.Status) throw new Error('CALL_RECORDING_BUCKET_VERSIONING_REQUIRES_MANUAL_REVIEW');
}

export async function deleteTelnyxRecording(
  recordingId: string,
  signal?: AbortSignal,
): Promise<void> {
  const apiKey = process.env.TELNYX_API_KEY;
  if (!apiKey) throw new Error('TELNYX_API_KEY not configured');
  const response = await telnyxFetch(`/v2/recordings/${encodeURIComponent(recordingId)}`, {
    method: 'DELETE',
    signal,
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok && response.status !== 404)
    throw new Error(`Telnyx recording deletion failed: ${response.status}`);
}

export async function deletePrivateRecording(
  storageKey: string,
  signal = AbortSignal.timeout(15000),
): Promise<void> {
  await recordingClient().send(new DeleteObjectCommand({ Bucket: bucket(), Key: storageKey }), {
    abortSignal: signal,
  });
}

/**
 * Le rapport automatique d'un appel (JSON et Markdown) vit à côté de son enregistrement, sous le même
 * préfixe privé : même chiffrement, même durée de conservation, supprimé avec lui.
 */
export function reportStorageKeys(recordingStorageKey: string): { json: string; markdown: string } {
  const prefix = recordingStorageKey.slice(0, recordingStorageKey.lastIndexOf('/') + 1);
  return { json: `${prefix}report.json`, markdown: `${prefix}report.md` };
}

export async function putPrivateObject(
  storageKey: string,
  body: string | Uint8Array,
  contentType: string,
): Promise<void> {
  await recordingClient().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: storageKey,
      Body: body,
      ContentType: contentType.startsWith('text/') ? `${contentType}; charset=utf-8` : contentType,
      CacheControl: 'private, no-store',
      ServerSideEncryption: 'AES256',
    }),
    { abortSignal: AbortSignal.timeout(15000) },
  );
}

export async function purgeExpiredRecordings(): Promise<number> {
  if (!isCallRecordingEnabled()) return 0;

  let deleted = 0;
  while (true) {
    const expired = await db.call.findMany({
      where: { recordingStatus: 'AVAILABLE', recordingExpiresAt: { lte: new Date() } },
      select: { id: true, recordingStorageKey: true },
      take: 100,
    });

    for (const call of expired) {
      const key = call.recordingStorageKey;
      // Le changement de statut prend le même verrou que l'écriture du rapport.
      // Un échec du stockage annule le changement et laisse les clés pour la reprise.
      const removed = await db.$transaction(async (tx) => {
        // tenant-scoping: global — maintenance des enregistrements expirés.
        const claim = await tx.call.updateMany({
          where: {
            id: call.id,
            recordingStatus: 'AVAILABLE',
            recordingStorageKey: key,
            recordingExpiresAt: { lte: new Date() },
          },
          data: { recordingStatus: 'DELETED', recordingStorageKey: null, recordingError: null },
        });
        if (claim.count && key) {
          const reports = reportStorageKeys(key);
          await Promise.all(
            [key, reports.json, reports.markdown].map((key) => deletePrivateRecording(key)),
          );
        }
        return claim.count;
      }, LONG_TRANSACTION_OPTIONS);
      deleted += removed;
    }

    if (expired.length < 100) break;
  }

  logger.info({ deleted }, 'Expired call recordings purged');
  return deleted;
}
