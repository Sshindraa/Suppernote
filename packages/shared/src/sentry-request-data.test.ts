import { describe, expect, it } from 'vitest';
import { stripSentryRequestData } from './sentry-request-data';

describe('données de requête envoyées à Sentry', () => {
  it('retire corps, cookies, en-têtes d’identification et paramètres d’URL', () => {
    const event = {
      request: {
        method: 'POST',
        url: 'https://example.test/reservations?phone=SECRET',
        query_string: 'phone=SECRET',
        data: '{"guestName":"SECRET"}',
        cookies: { s: 'SECRET' },
        headers: {
          Authorization: 'Bearer SECRET',
          cookie: 's=SECRET',
          'x-api-key': 'SECRET',
          referer: 'https://example.test/?q=SECRET',
          'user-agent': 'test-agent',
        },
      },
      contexts: {
        trace: {
          data: {
            'http.url': 'https://example.test/reservations?phone=SECRET',
            'http.target': '/reservations?phone=SECRET',
            'http.query': '?phone=SECRET',
            'http.request.header.cookie.s': 'SECRET',
            'http.method': 'POST',
          },
        },
      },
      spans: [{ data: { 'url.full': 'https://provider.test/x?to=SECRET', 'url.query': 'SECRET' } }],
      breadcrumbs: [{ data: { url: 'https://provider.test/x?to=SECRET', 'http.query': 'SECRET' } }],
    };

    const clean = stripSentryRequestData(event);

    expect(JSON.stringify(clean)).not.toContain('SECRET');
    expect(clean.request).toEqual({
      method: 'POST',
      url: 'https://example.test/reservations',
      headers: { 'user-agent': 'test-agent' },
    });
    expect(clean.contexts.trace.data).toEqual({
      'http.url': 'https://example.test/reservations',
      'http.target': '/reservations',
      'http.method': 'POST',
    });
  });

  it('nettoie un fil d’Ariane seul et laisse le reste intact', () => {
    const breadcrumb = { message: 'GET', data: { url: '/x?q=SECRET', status_code: 200 } };
    expect(stripSentryRequestData(breadcrumb)).toEqual({
      message: 'GET',
      data: { url: '/x', status_code: 200 },
    });
    expect(stripSentryRequestData({ message: 'sans données' })).toEqual({
      message: 'sans données',
    });
  });
});
