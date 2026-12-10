import { afterEach, describe, expect, it, vi } from 'vitest';
import { eraseData } from './rgpd';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('client RGPD', () => {
  it('attend plus longtemps que la transaction d’effacement (10 s + 30 s)', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);

    await eraseData('+33600000000', 'proof');

    expect(timeout.mock.calls[0][0]).toBeGreaterThan(40_000);
    expect(fetchMock.mock.calls[0][1].signal).toBe(timeout.mock.results[0].value);
  });
});
