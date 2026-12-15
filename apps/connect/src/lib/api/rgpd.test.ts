import { afterEach, describe, expect, it, vi } from 'vitest';
import { eraseData, requestErasureCode, requestOppositionLink } from './rgpd';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('client RGPD', () => {
  it('transmet la preuve anti-robot aux demandes de SMS et de lien', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    const captchaToken = crypto.randomUUID();
    await requestErasureCode('+33639980000', captchaToken);
    await requestOppositionLink('+33639980000', 'guest@example.test', captchaToken);
    for (const [, init] of fetchMock.mock.calls)
      expect(JSON.parse(String(init.body))).toMatchObject({ captchaToken });
  });
  it('attend plus longtemps que la transaction d’effacement (10 s + 30 s)', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await eraseData('+33600000000', 'proof');

    expect(timeout.mock.calls[0][0]).toBeGreaterThan(40_000);
    expect(fetchMock.mock.calls[0][1].signal).toBe(timeout.mock.results[0].value);
  });
});
