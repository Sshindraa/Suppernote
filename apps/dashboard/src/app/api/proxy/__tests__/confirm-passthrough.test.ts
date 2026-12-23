/** Le proxy ne doit ni masquer un 404 ou un 409, ni rejouer une confirmation. */
import type { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../[...path]/route';

vi.mock('../forwarded-headers', () => ({
  authenticatedHeaders: async () => ({ cookie: 'test' }),
  upstreamResponseHeaders: () => new Headers(),
}));

const body = { expected: { startsAt: '2099-06-05T18:00:00.000Z', partySize: 8 } };
const request = {
  nextUrl: { search: '' },
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
} as unknown as NextRequest;
const send = () =>
  POST(request, { params: Promise.resolve({ path: ['reservations', 'r1', 'confirm'] }) });

describe('proxy : confirmation dédiée', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([200, 404, 405, 409])('transmet le chemin, le corps et le statut %i', async (status) => {
    const upstream = vi.fn().mockResolvedValue(new Response('{"code":"X"}', { status }));
    vi.stubGlobal('fetch', upstream);
    const response = await send();
    expect(response.status).toBe(status);
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toMatch(/\/reservations\/r1\/confirm$/);
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify(body) });
  });

  it('API injoignable : 502, un seul envoi', async () => {
    const upstream = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', upstream);
    expect((await send()).status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
