import { describe, expect, it } from 'vitest';
import { redactGiftCardEvent, redactGiftCardUrls } from './gift-card-redaction';

describe('gift card URL redaction', () => {
  it.each([
    ['/public/gift-cards/FAKE123/pdf?download=1', '/public/gift-cards/[REDACTED]/pdf?download=1'],
    ['/public/v1/gift-cards/FAKE123/book', '/public/v1/gift-cards/[REDACTED]/book'],
    [
      '/public/gift-cards/crowdfunding/FAKE123/contribute',
      '/public/gift-cards/crowdfunding/[REDACTED]/contribute',
    ],
    [
      'https://example.test/gift-card/FAKE123?from=mail',
      'https://example.test/gift-card/[REDACTED]?from=mail',
    ],
    ['/health?probe=ready', '/health?probe=ready'],
    ['/gift-card/crowdfunding', '/gift-card/[REDACTED]'],
    ['/public/gift-cards/crowdfunding/crowdfunding', '/public/gift-cards/crowdfunding/[REDACTED]'],
  ])('masks only the sensitive segment in %s', (input, expected) => {
    expect(redactGiftCardUrls(input)).toBe(expected);
  });

  it('cleans URLs, breadcrumbs and matching route parameters in Sentry events', () => {
    const event = {
      request: {
        url: 'https://example.test/public/gift-cards/FAKE%2D123/pdf',
        data: { code: 'FAKE-123' },
      },
      breadcrumbs: [{ data: { url: '/public/gift-cards/FAKE%2D123/pdf?view=1' } }],
      extra: {
        path: '/gift-card/FAKE%2D123',
        message: 'Conflict gift-card-FAKE-123-key',
        untouched: 'diagnostic',
      },
    };
    const clean = redactGiftCardEvent(event);
    expect(JSON.stringify(clean)).not.toContain('FAKE');
    expect(clean.request.data.code).toBe('[REDACTED]');
    expect(clean.breadcrumbs[0].data.url).toBe('/public/gift-cards/[REDACTED]/pdf?view=1');
    expect(clean.extra.untouched).toBe('diagnostic');
  });

  it('does not overflow on a Sentry transaction, whose SDK scopes are circular', () => {
    const client: Record<string, unknown> = {};
    const scope = { _client: client };
    client.scope = scope;
    const event = {
      transaction: 'GET /gift-card/FAKE123',
      sdkProcessingMetadata: {
        capturedSpanScope: scope,
        dynamicSamplingContext: { transaction: '/gift-card/FAKE123' },
      },
    };
    const clean = redactGiftCardEvent(event);
    expect(clean.transaction).toBe('GET /gift-card/[REDACTED]');
    expect(clean.sdkProcessingMetadata.dynamicSamplingContext.transaction).toBe(
      '/gift-card/[REDACTED]',
    );
    expect(clean.sdkProcessingMetadata.capturedSpanScope).toBe(scope);
  });

  it('redacts circular data without overflowing', () => {
    const data: Record<string, unknown> = { url: '/gift-card/FAKE123' };
    data.self = data;
    const clean = redactGiftCardEvent({ data });
    expect(clean.data.url).toBe('/gift-card/[REDACTED]');
    expect(clean.data.self).toBe(clean.data);
  });
});
