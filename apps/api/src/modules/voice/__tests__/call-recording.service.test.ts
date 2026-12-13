import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { s3Send } = vi.hoisted(() => ({ s3Send: vi.fn().mockResolvedValue({}) }));

vi.mock('@aws-sdk/client-s3', () => {
  class Command {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  }
  return {
    S3Client: class {
      send = s3Send;
    },
    PutObjectCommand: Command,
    GetObjectCommand: Command,
    GetBucketVersioningCommand: Command,
    ListObjectsV2Command: Command,
    DeleteObjectCommand: Command,
  };
});

import { db } from '../../../shared/db/client';
import {
  assertRecordingBucketUnversioned,
  eraseCallRecordings,
  deleteTelnyxRecording,
  purgeExpiredRecordings,
  putPrivateObject,
  recoverPendingRecording,
  reportStorageKeys,
  startTestCallRecording,
  storeSavedRecording,
} from '../call-recording.service';
import type { CallSession } from '../stream/types';

const session = {
  callControlId: 'control-1',
  callLegId: 'leg-1',
  restaurantId: 'rest-1',
} as CallSession;

describe('call recording service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.call.findFirst).mockResolvedValue({ id: 'call-1' } as never);
    vi.mocked(db.call.updateMany).mockResolvedValue({ count: 1 });
    process.env.CALL_RECORDING_ENABLED = 'true';
    process.env.CALL_RECORDING_TEST_RESTAURANT_IDS = 'rest-1';
    process.env.CALL_RECORDINGS_BUCKET = 'private-recordings';
    process.env.CALL_RECORDINGS_RETENTION_DAYS = '30';
    process.env.CALL_RECORDINGS_MAX_BYTES = '50000000';
    process.env.TELNYX_API_KEY = ['test', 'api', 'key'].join('-');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.CALL_RECORDING_ENABLED;
    delete process.env.CALL_RECORDING_TEST_RESTAURANT_IDS;
    delete process.env.CALL_RECORDINGS_BUCKET;
    delete process.env.CALL_RECORDINGS_RETENTION_DAYS;
    delete process.env.CALL_RECORDINGS_MAX_BYTES;
  });

  it('refuses to replace a different saved recording', async () => {
    vi.mocked(db.call.findUnique).mockResolvedValue({
      id: 'call-1',
      restaurantId: 'rest-1',
    } as never);
    vi.mocked(db.call.findFirst).mockResolvedValue({
      id: 'call-1',
      recordingProviderId: 'previous-id',
      recordingStorageKey: 'previous-key',
    } as never);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 })),
    );
    await expect(
      storeSavedRecording({
        callLegId: 'leg-1',
        recordingId: 'new-id',
        downloadUrl: 'https://recordings.invalid/audio',
      }),
    ).rejects.toThrow('CALL_RECORDING_REQUIRES_MANUAL_REVIEW');
    expect(s3Send).not.toHaveBeenCalled();
  });

  it('refuses a new recording after deletion has started', async () => {
    vi.mocked(db.call.updateMany).mockResolvedValueOnce({ count: 0 });
    vi.stubGlobal('fetch', vi.fn());
    await startTestCallRecording(session);
    expect(fetch).not.toHaveBeenCalled();
  });

  const recorded = {
    id: 'call-1',
    restaurantId: 'rest-1',
    callSid: 'leg-1',
    recordingProviderId: 'rec-1',
    recordingStatus: 'AVAILABLE',
    recordingStorageKey: 'call-recordings/rest-1/call-1/rec-1.mp3',
  };

  it.each([
    { recordingStatus: 'PENDING' },
    { recordingStatus: 'FAILED' },
    { recordingProviderId: null },
    { recordingStorageKey: 'call-recordings/rest-2/call-1/rec-1.mp3' },
  ])('refuse la suppression automatique si les références sont ambiguës %o', async (invalid) => {
    await expect(eraseCallRecordings([recorded, { ...recorded, ...invalid }])).rejects.toThrow(
      'REQUIRES_MANUAL_REVIEW',
    );
    expect(s3Send).not.toHaveBeenCalled();
  });

  it('refuse les lots trop longs ou hors délai avant toute suppression', async () => {
    await expect(eraseCallRecordings(Array(4).fill(recorded))).rejects.toThrow(
      'REQUIRES_MANUAL_REVIEW',
    );
    await expect(eraseCallRecordings([recorded], AbortSignal.abort())).rejects.toThrow(
      'REQUIRES_MANUAL_REVIEW',
    );
    expect(s3Send).not.toHaveBeenCalled();
  });

  it.each([
    { data: [], meta: { page_number: 1, total_pages: 2, total_results: 11 } },
    {
      data: [{ id: 'rec-1', call_leg_id: 'other' }],
      meta: { page_number: 1, total_pages: 1, total_results: 1 },
    },
    { data: [] },
  ])('refuse la liste incomplète ou incohérente de Telnyx %o', async (body) => {
    const provider = vi.fn().mockResolvedValueOnce(Response.json(body));
    vi.stubGlobal('fetch', provider);
    await expect(eraseCallRecordings([recorded])).rejects.toThrow('REQUIRES_MANUAL_REVIEW');
    expect(provider.mock.calls[0][0].searchParams.get('filter[call_leg_id]')).toBe('leg-1');
    expect(s3Send).toHaveBeenCalledTimes(1);
  });

  it('efface aussi les rapports et reprend après une défaillance Telnyx, sans faux succès', async () => {
    const present = () =>
      Response.json({
        data: [{ id: 'rec-1', call_leg_id: 'leg-1' }],
        meta: { total_results: 1, total_pages: 1, page_number: 1 },
      });
    const empty = () =>
      Response.json({ data: [], meta: { total_results: 0, total_pages: 0, page_number: 1 } });
    const provider = vi
      .fn()
      .mockResolvedValueOnce(present())
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(present())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(present())
      .mockResolvedValueOnce(empty())
      .mockResolvedValueOnce(empty());
    vi.stubGlobal('fetch', provider);
    s3Send.mockResolvedValue({ KeyCount: 0 });
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(eraseCallRecordings([recorded])).rejects.toThrow(
        'RGPD_RECORDING_ERASURE_UNAVAILABLE',
      );
    }
    await eraseCallRecordings([
      { ...recorded, recordingStatus: 'DELETED', recordingStorageKey: null },
    ]);
    expect(s3Send.mock.calls.flatMap(([command]) => command.input.Key ?? [])).toEqual(
      Array(3)
        .fill([
          recorded.recordingStorageKey,
          'call-recordings/rest-1/call-1/report.json',
          'call-recordings/rest-1/call-1/report.md',
        ])
        .flat(),
    );
    expect(provider).toHaveBeenCalledTimes(7);
  });

  it('n’annonce pas de succès si une copie reste sous le préfixe privé', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ data: [], meta: { total_results: 0, total_pages: 0, page_number: 1 } }),
        ),
    );
    s3Send.mockResolvedValue({ KeyCount: 1 });
    await expect(eraseCallRecordings([recorded])).rejects.toThrow('REQUIRES_MANUAL_REVIEW');
  });

  it('deletes a Telnyx recording and treats a missing recording as already deleted', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(null, { status: 503 })),
    );
    await deleteTelnyxRecording('synthetic/id');
    await deleteTelnyxRecording('synthetic/id');
    await expect(deleteTelnyxRecording('synthetic/id')).rejects.toThrow(
      'Telnyx recording deletion failed: 503',
    );
    expect(fetch).toHaveBeenCalledWith(
      'https://api.telnyx.com/v2/recordings/synthetic%2Fid',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('fails closed if the bucket retains object versions', async () => {
    s3Send.mockResolvedValueOnce({ Status: 'Enabled' });
    await expect(assertRecordingBucketUnversioned()).rejects.toThrow(
      'CALL_RECORDING_BUCKET_VERSIONING_REQUIRES_MANUAL_REVIEW',
    );
  });

  it('starts a dual-channel MP3 recording and marks the call pending', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));

    await startTestCallRecording(session);

    expect(fetch).toHaveBeenCalledWith(
      'https://api.telnyx.com/v2/calls/control-1/actions/record_start',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ format: 'mp3', channels: 'dual' }),
      }),
    );
    expect(db.call.updateMany).toHaveBeenCalledWith({
      where: { callSid: 'leg-1', restaurantId: 'rest-1', recordingStatus: { not: 'DELETED' } },
      data: expect.objectContaining({ recordingStatus: 'PENDING' }),
    });
    expect(vi.mocked(db.call.updateMany).mock.calls[0]?.[0].data).not.toHaveProperty(
      'recordingConsentAnnouncedAt',
    );
  });

  it('does not record a restaurant absent from the test allowlist', async () => {
    process.env.CALL_RECORDING_TEST_RESTAURANT_IDS = 'another-restaurant';
    vi.stubGlobal('fetch', vi.fn());

    await startTestCallRecording(session);

    expect(fetch).not.toHaveBeenCalled();
    expect(db.call.updateMany).not.toHaveBeenCalled();
  });

  it('does not ingest a provider recording outside the test allowlist', async () => {
    vi.mocked(db.call.findUnique).mockResolvedValue({
      id: 'call-outside-allowlist',
      restaurantId: 'another-restaurant',
    } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);
    vi.stubGlobal('fetch', vi.fn());

    await storeSavedRecording({
      callLegId: 'leg-1',
      recordingId: 'rec-outside-allowlist',
      downloadUrl: 'https://recordings.telnyx.com/signed.mp3',
    });

    expect(fetch).not.toHaveBeenCalled();
    expect(s3Send).not.toHaveBeenCalled();
    expect(db.call.update).not.toHaveBeenCalled();
  });

  it('copies the short-lived Telnyx file into private storage with retention metadata', async () => {
    vi.mocked(db.call.findUnique).mockResolvedValue({
      id: 'call-1',
      restaurantId: 'rest-1',
    } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);
    const audio = new Uint8Array([1, 2, 3, 4]);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(audio, {
          status: 200,
          headers: { 'content-type': 'audio/mpeg', 'content-length': '4' },
        }),
      ),
    );

    await storeSavedRecording({
      callLegId: 'leg-1',
      recordingId: 'rec-1',
      downloadUrl: 'https://recordings.telnyx.com/signed.mp3',
      startedAt: '2026-07-22T10:00:00.000Z',
      endedAt: '2026-07-22T10:01:00.000Z',
    });

    expect(s3Send).toHaveBeenCalledOnce();
    expect(s3Send.mock.calls[0][0].input).toEqual(
      expect.objectContaining({
        Bucket: 'private-recordings',
        Key: 'call-recordings/rest-1/call-1/rec-1.mp3',
        ContentType: 'audio/mpeg',
        CacheControl: 'private, no-store',
      }),
    );
    expect(db.call.update).toHaveBeenCalledWith({
      where: { id: 'call-1' },
      data: expect.objectContaining({
        recordingStatus: 'AVAILABLE',
        recordingStorageKey: 'call-recordings/rest-1/call-1/rec-1.mp3',
        recordingSizeBytes: 4,
        recordingStartedAt: new Date('2026-07-22T10:00:00.000Z'),
        recordingEndedAt: new Date('2026-07-22T10:01:00.000Z'),
      }),
    });
  });

  it('ignore les timestamps provider invalides sans perdre le fichier', async () => {
    vi.mocked(db.call.findUnique).mockResolvedValue({
      id: 'call-1',
      restaurantId: 'rest-1',
    } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 })),
    );

    await storeSavedRecording({
      callLegId: 'leg-1',
      recordingId: 'rec-invalid-date',
      downloadUrl: 'https://recordings.telnyx.com/signed.mp3',
      startedAt: 'not-a-date',
      endedAt: 'also-not-a-date',
    });

    expect(db.call.update).toHaveBeenCalledWith({
      where: { id: 'call-1' },
      data: expect.objectContaining({
        recordingStatus: 'AVAILABLE',
        recordingStartedAt: undefined,
        recordingEndedAt: undefined,
      }),
    });
  });

  it('recovers a pending recording when the provider webhook is missing', async () => {
    vi.mocked(db.call.findUnique)
      .mockResolvedValueOnce({ recordingStatus: 'PENDING', restaurantId: 'rest-1' } as never)
      .mockResolvedValueOnce({ id: 'call-1', restaurantId: 'rest-1' } as never);
    const audio = new Uint8Array([1, 2, 3, 4]);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'rec-1',
                  status: 'completed',
                  download_urls: { mp3: 'https://recordings.telnyx.com/signed.mp3' },
                },
              ],
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(new Response(audio, { status: 200 })),
    );

    await recoverPendingRecording({ callLegId: 'leg-1' });

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.any(URL),
      expect.objectContaining({ headers: { Authorization: 'Bearer test-api-key' } }),
    );
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('filter%5Bcall_leg_id%5D=leg-1');
    expect(s3Send).toHaveBeenCalledOnce();
  });

  it('does not recover a pending recording outside the test allowlist', async () => {
    vi.mocked(db.call.findUnique).mockResolvedValue({
      recordingStatus: 'PENDING',
      restaurantId: 'another-restaurant',
    } as never);
    vi.stubGlobal('fetch', vi.fn());

    await recoverPendingRecording({ callLegId: 'leg-1' });

    expect(fetch).not.toHaveBeenCalled();
    expect(s3Send).not.toHaveBeenCalled();
  });

  it('refuses a non-HTTPS provider URL', async () => {
    vi.mocked(db.call.findUnique).mockResolvedValue({
      id: 'call-1',
      restaurantId: 'rest-1',
    } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);

    await expect(
      storeSavedRecording({
        callLegId: 'leg-1',
        recordingId: 'rec-1',
        downloadUrl: 'http://example.test/recording.mp3',
      }),
    ).rejects.toThrow('must use HTTPS');
    expect(s3Send).not.toHaveBeenCalled();
  });
});

describe('call report storage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CALL_RECORDING_ENABLED = 'true';
    process.env.CALL_RECORDINGS_BUCKET = 'private-recordings';
  });

  afterEach(() => {
    delete process.env.CALL_RECORDING_ENABLED;
    delete process.env.CALL_RECORDINGS_BUCKET;
  });

  it('keeps the report next to the recording, under the same private prefix', () => {
    expect(reportStorageKeys('call-recordings/rest-1/call-1/rec-1.mp3')).toEqual({
      json: 'call-recordings/rest-1/call-1/report.json',
      markdown: 'call-recordings/rest-1/call-1/report.md',
    });
  });

  it('writes private, encrypted, non-cacheable objects', async () => {
    await putPrivateObject('call-recordings/rest-1/call-1/report.md', '# rapport', 'text/markdown');

    const command = s3Send.mock.calls[0][0] as { input: Record<string, unknown> };
    expect(command.input).toMatchObject({
      Bucket: 'private-recordings',
      Key: 'call-recordings/rest-1/call-1/report.md',
      ContentType: 'text/markdown; charset=utf-8',
      CacheControl: 'private, no-store',
      ServerSideEncryption: 'AES256',
    });
  });

  it('purges the reports together with the expired recording', async () => {
    vi.mocked(db.call.findMany).mockResolvedValueOnce([
      { id: 'call-1', recordingStorageKey: 'call-recordings/rest-1/call-1/rec-1.mp3' },
    ] as never);
    vi.mocked(db.call.update).mockResolvedValue({} as never);

    expect(await purgeExpiredRecordings()).toBe(1);
    expect(db.call.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'call-1', recordingStatus: 'AVAILABLE' }),
      }),
    );

    const deletedKeys = s3Send.mock.calls.map(
      (call) => (call[0] as { input: { Key: string } }).input.Key,
    );
    expect(deletedKeys).toEqual([
      'call-recordings/rest-1/call-1/rec-1.mp3',
      'call-recordings/rest-1/call-1/report.json',
      'call-recordings/rest-1/call-1/report.md',
    ]);
  });
});
