import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { Readable } from 'node:stream';

vi.mock('../../voice/call-recording.service', () => ({
  getPrivateRecording: vi.fn(),
  deletePrivateRecording: vi.fn(),
  deleteTelnyxRecording: vi.fn(),
  assertRecordingBucketUnversioned: vi.fn(),
  reportStorageKeys: (key: string) => {
    const prefix = key.slice(0, key.lastIndexOf('/') + 1);
    return { json: `${prefix}report.json`, markdown: `${prefix}report.md` };
  },
}));

import { getApp, closeApp } from '../../../test/helpers';
import { db } from '../../../shared/db/client';
import {
  deletePrivateRecording,
  deleteTelnyxRecording,
  getPrivateRecording,
} from '../../voice/call-recording.service';

describe('call.routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await closeApp();
  });

  describe('GET /calls', () => {
    it('retourne la liste paginée des calls du restaurant', async () => {
      const app = await getApp();
      const calls = [
        { id: 'c1', restaurantId: 'test-rest-1', createdAt: new Date() },
        { id: 'c2', restaurantId: 'test-rest-1', createdAt: new Date() },
      ];
      vi.mocked(db.call.findMany).mockResolvedValue(
        calls as unknown as Awaited<ReturnType<typeof db.call.findMany>>,
      );
      vi.mocked(db.call.count).mockResolvedValue(42);

      // restaurantId comes from the auth context (requireOrg), NOT the query
      // string — never trust a client-supplied value for tenant scoping.
      const res = await app.inject({
        method: 'GET',
        url: '/calls?limit=10&offset=5',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      // Date objects get serialised to ISO strings on the wire; compare fields.
      expect(body.data).toHaveLength(2);
      expect(body.data[0].id).toBe('c1');
      expect(body.data[1].id).toBe('c2');
      expect(body.data[0].restaurantId).toBe('test-rest-1');
      expect(body.total).toBe(42);
      expect(body.limit).toBe(10);
      expect(body.offset).toBe(5);

      expect(db.call.findMany).toHaveBeenCalledWith({
        where: { restaurantId: 'test-rest-1' },
        orderBy: { createdAt: 'desc' },
        take: 10,
        skip: 5,
      });
      expect(db.call.count).toHaveBeenCalledWith({
        where: { restaurantId: 'test-rest-1' },
      });
    });

    it('utilise les valeurs par défaut pour limit/offset (50/0)', async () => {
      const app = await getApp();
      vi.mocked(db.call.findMany).mockResolvedValue([]);
      vi.mocked(db.call.count).mockResolvedValue(0);

      const res = await app.inject({
        method: 'GET',
        url: '/calls',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.limit).toBe(50);
      expect(body.offset).toBe(0);
    });

    it('rejette un limit hors bornes (max 100) avec 400', async () => {
      const app = await getApp();

      const res = await app.inject({
        method: 'GET',
        url: '/calls?limit=500',
        headers: { authorization: 'Bearer test' },
      });

      // Zod validation in route handler → 400
      expect(res.statusCode).toBe(400);
      expect(db.call.findMany).not.toHaveBeenCalled();
    });

    it('retourne 401 sans en-tête Authorization (auth guard)', async () => {
      const app = await getApp();

      const res = await app.inject({
        method: 'GET',
        url: '/calls',
      });

      expect(res.statusCode).toBe(401);
    });
  });

  describe('GET /calls/:id', () => {
    it('retourne le call avec son latencyTrace si trouvé dans le scope', async () => {
      const app = await getApp();
      const call = {
        id: 'c1',
        restaurantId: 'test-rest-1',
        latencyTrace: { sttMs: 120, llmMs: 340 },
      };
      vi.mocked(db.call.findUnique).mockResolvedValue(
        call as unknown as Awaited<ReturnType<typeof db.call.findUnique>>,
      );

      const res = await app.inject({
        method: 'GET',
        url: '/calls/c1',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(call);
      expect(db.call.findUnique).toHaveBeenCalledWith({
        where: { id: 'c1', restaurantId: 'test-rest-1' },
        include: {
          latencyTrace: true,
          voiceTelemetry: true,
          voiceTurns: {
            orderBy: { sequence: 'asc' },
            take: 200,
          },
        },
      });
    });

    it('retourne 404 si le call n’appartient pas au restaurant (scope guard)', async () => {
      const app = await getApp();
      // Prisma where { id, restaurantId } ne matche rien → null
      vi.mocked(db.call.findUnique).mockResolvedValue(null);

      const res = await app.inject({
        method: 'GET',
        url: '/calls/c_other_restaurant',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'Call not found' });
    });
  });

  describe('DELETE /calls/:id', () => {
    it('supprime le call scoped au restaurant (204)', async () => {
      const app = await getApp();
      vi.mocked(db.call.findUnique).mockResolvedValue({
        recordingStorageKey: null,
      } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);
      vi.mocked(db.call.delete).mockResolvedValue(
        {} as unknown as Awaited<ReturnType<typeof db.call.delete>>,
      );

      const res = await app.inject({
        method: 'DELETE',
        url: '/calls/c1',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(204);
      expect(db.call.delete).toHaveBeenCalledWith({
        where: { id: 'c1', restaurantId: 'test-rest-1' },
      });
    });

    it.each(['PENDING', 'FAILED'] as const)(
      'demande une revue manuelle pour un enregistrement %s',
      async (recordingStatus) => {
        const app = await getApp();
        vi.mocked(db.call.findUnique).mockResolvedValue({
          recordingStatus,
          recordingStorageKey: null,
          recordingProviderId: null,
        } as never);
        const response = await app.inject({
          method: 'DELETE',
          url: '/calls/c1',
          headers: { authorization: 'Bearer test' },
        });
        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({ error: 'CALL_RECORDING_REQUIRES_MANUAL_REVIEW' });
        expect(db.call.updateMany).not.toHaveBeenCalled();
        expect(db.call.delete).not.toHaveBeenCalled();
        expect(deletePrivateRecording).not.toHaveBeenCalled();
        expect(deleteTelnyxRecording).not.toHaveBeenCalled();
      },
    );

    it("supprime aussi l'objet audio privé lorsqu'il existe", async () => {
      const app = await getApp();
      vi.mocked(db.call.findUnique).mockResolvedValue({
        recordingStorageKey: 'call-recordings/rest/call/rec.mp3',
        recordingProviderId: 'recording-1',
      } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);

      const res = await app.inject({
        method: 'DELETE',
        url: '/calls/c1',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(204);
      expect(deletePrivateRecording).toHaveBeenCalledWith('call-recordings/rest/call/rec.mp3');
      expect(deletePrivateRecording).toHaveBeenCalledWith('call-recordings/rest/call/report.json');
      expect(deletePrivateRecording).toHaveBeenCalledWith('call-recordings/rest/call/report.md');
      expect(deleteTelnyxRecording).toHaveBeenCalledWith('recording-1');
    });
  });

  it('conserve la référence de l’appel si la suppression du rapport échoue', async () => {
    const app = await getApp();
    vi.mocked(db.call.findUnique).mockResolvedValue({
      recordingStorageKey: 'call-recordings/rest/call/rec.mp3',
      recordingProviderId: 'recording-1',
    } as never);
    vi.mocked(deletePrivateRecording)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('storage unavailable'));
    const response = await app.inject({
      method: 'DELETE',
      url: '/calls/c1',
      headers: { authorization: 'Bearer test' },
    });
    expect(response.statusCode).toBe(500);
    expect(deletePrivateRecording).toHaveBeenCalledTimes(2);
    expect(db.call.delete).not.toHaveBeenCalled();
  });

  describe('GET /calls/:id/recording', () => {
    it("stream l'audio uniquement pour un call du restaurant authentifié", async () => {
      const app = await getApp();
      vi.mocked(db.call.findUnique).mockResolvedValue({
        recordingStatus: 'AVAILABLE',
        recordingStorageKey: 'call-recordings/rest/call/rec.mp3',
        recordingContentType: 'audio/mpeg',
        recordingSizeBytes: 4,
        recordingExpiresAt: new Date(Date.now() + 60_000),
      } as unknown as Awaited<ReturnType<typeof db.call.findUnique>>);
      vi.mocked(getPrivateRecording).mockResolvedValue({
        Body: Readable.from(Buffer.from([1, 2, 3, 4])),
        ContentLength: 4,
        ContentRange: 'bytes 0-3/4',
      } as Awaited<ReturnType<typeof getPrivateRecording>>);

      const res = await app.inject({
        method: 'GET',
        url: '/calls/c1/recording',
        headers: { authorization: 'Bearer test', range: 'bytes=0-3' },
      });

      expect(res.statusCode).toBe(206);
      expect(res.headers['content-type']).toContain('audio/mpeg');
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(getPrivateRecording).toHaveBeenCalledWith(
        'call-recordings/rest/call/rec.mp3',
        'bytes=0-3',
      );
    });

    it('ne révèle pas les enregistrements hors du restaurant', async () => {
      const app = await getApp();
      vi.mocked(db.call.findUnique).mockResolvedValue(null);

      const res = await app.inject({
        method: 'GET',
        url: '/calls/other/recording',
        headers: { authorization: 'Bearer test' },
      });

      expect(res.statusCode).toBe(404);
      expect(getPrivateRecording).not.toHaveBeenCalled();
    });
  });
  describe('messages laissés à Léa', () => {
    const auth = { authorization: 'Bearer test' };

    it('liste les messages du restaurant, à traiter d’abord, bornés par la limite', async () => {
      const app = await getApp();
      vi.mocked(db.message.findMany).mockResolvedValue([{ id: 'm1' }] as never);
      vi.mocked(db.message.count).mockResolvedValue(3);

      const res = await app.inject({
        method: 'GET',
        url: '/calls/messages?limit=20',
        headers: auth,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: [{ id: 'm1' }], pending: 3 });
      expect(db.message.findMany).toHaveBeenCalledWith({
        where: { restaurantId: 'test-rest-1' },
        orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
        take: 20,
      });
      expect(db.message.count).toHaveBeenCalledWith({
        where: { restaurantId: 'test-rest-1', status: 'PENDING' },
      });
    });

    it('marque un message traité en filtrant par restaurant', async () => {
      const app = await getApp();
      vi.mocked(db.message.updateMany).mockResolvedValue({ count: 1 });

      const res = await app.inject({
        method: 'PATCH',
        url: '/calls/messages/m1',
        headers: auth,
        payload: { status: 'DONE' },
      });

      expect(res.statusCode).toBe(200);
      expect(db.message.updateMany).toHaveBeenCalledWith({
        where: { id: 'm1', restaurantId: 'test-rest-1' },
        data: { status: 'DONE' },
      });
    });

    it('ne touche pas le message d’un autre restaurant', async () => {
      const app = await getApp();
      vi.mocked(db.message.updateMany).mockResolvedValue({ count: 0 });

      const res = await app.inject({
        method: 'PATCH',
        url: '/calls/messages/autre',
        headers: auth,
        payload: { status: 'PENDING' },
      });

      expect(res.statusCode).toBe(404);
    });

    it('refuse un statut inconnu', async () => {
      const app = await getApp();
      const res = await app.inject({
        method: 'PATCH',
        url: '/calls/messages/m1',
        headers: auth,
        payload: { status: 'X' },
      });
      expect(res.statusCode).toBe(400);
      expect(db.message.updateMany).not.toHaveBeenCalled();
    });

    it('lecture seule : lit mais ne modifie pas ; équipe de service : refusée', async () => {
      const app = await getApp();
      vi.mocked(db.message.findMany).mockResolvedValue([] as never);
      const enforce = { ...auth, 'x-test-enforce-role-policy': '1' };
      const readOnly = { ...enforce, 'x-test-site-role': 'READ_ONLY' };
      const staff = { ...enforce, 'x-test-site-role': 'STAFF' };

      const read = await app.inject({ method: 'GET', url: '/calls/messages', headers: readOnly });
      const write = await app.inject({
        method: 'PATCH',
        url: '/calls/messages/m1',
        headers: readOnly,
        payload: { status: 'DONE' },
      });
      const denied = await app.inject({ method: 'GET', url: '/calls/messages', headers: staff });

      expect(read.statusCode).toBe(200);
      expect(write.statusCode).toBe(403);
      expect(denied.statusCode).toBe(403);
      expect(db.message.updateMany).not.toHaveBeenCalled();
    });
  });
});
