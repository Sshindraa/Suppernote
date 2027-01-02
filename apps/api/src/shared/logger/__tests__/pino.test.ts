import { PassThrough } from 'node:stream';
import pino from 'pino';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { REDACT_CENSOR, REDACT_PATHS, safeRequestUrl, serializeRequest } from '../pino';

it('ne journalise pas le jeton du lien RGPD', () => {
  expect(safeRequestUrl('/voice/stream/call-id?token=secret')).toBe('/voice/stream/call-id');
  expect(safeRequestUrl('/api/rgpd/confirm-link?token=secret')).toBe('/api/rgpd/confirm-link');
  expect(safeRequestUrl('/marketing/news/confirm?token=secret')).toBe('/marketing/news/confirm');
  expect(safeRequestUrl('/health?probe=ready')).toBe('/health?probe=ready');
});

describe('logger redaction', () => {
  it('masks the card code in a real Fastify request log and keeps the remaining URL', async () => {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    const logger = pino({ serializers: { req: serializeRequest } }, output);
    const app = Fastify({ loggerInstance: logger });
    app.get('/public/gift-cards/:code/pdf', async () => ({ ok: true }));
    await app.inject('/public/gift-cards/FAKE123/pdf?download=1');
    await app.close();
    logger.flush();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const logs = Buffer.concat(chunks).toString();
    expect(logs).not.toContain('FAKE123');
    expect(logs).toContain('/public/gift-cards/[REDACTED]/pdf?download=1');
  });

  it('ne journalise jamais la recherche Appels portée par X-Calls-Query', async () => {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    const logger = pino({ serializers: { req: serializeRequest } }, output);
    const app = Fastify({ loggerInstance: logger });
    app.get('/calls/history', async () => ({ ok: true }));
    await app.inject({
      method: 'GET',
      url: '/calls/history?periode=7d',
      headers: { 'x-calls-query': 'Camille%2006%2012' },
    });
    await app.close();
    logger.flush();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const logs = Buffer.concat(chunks).toString();
    expect(logs).toContain('/calls/history?periode=7d');
    expect(logs).not.toContain('Camille');
    expect(logs).not.toContain('06%2012');
    expect(logs).not.toContain('x-calls-query');
  });

  it('redacts provider phone fields at the root and in nested payloads', async () => {
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));

    const testLogger = pino(
      {
        base: null,
        timestamp: false,
        redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR },
      },
      output,
    );

    testLogger.info(
      {
        from: '+33612345678',
        to: '+33123456789',
        providerPayload: { phoneNumber: '+33698765432' },
        fromState: 'IDLE',
      },
      'redaction-check',
    );
    testLogger.flush();
    await new Promise<void>((resolve) => setImmediate(resolve));

    const record = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
    expect(record.from).toBe(REDACT_CENSOR);
    expect(record.to).toBe(REDACT_CENSOR);
    expect((record.providerPayload as Record<string, unknown>).phoneNumber).toBe(REDACT_CENSOR);
    expect(record.fromState).toBe('IDLE');
  });
});
