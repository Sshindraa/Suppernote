import * as Sentry from '@sentry/nextjs';
import { groupSentryByEnvironment, stripSentryRequestData } from '@suppernote/shared';

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
  release: process.env.SENTRY_RELEASE ?? undefined,
  tracesSampleRate: parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1'),
  sampleRate: parseFloat(process.env.SENTRY_SAMPLE_RATE ?? '1.0'),
  beforeSend: (event) => groupSentryByEnvironment(stripSentryRequestData(event)),
  beforeSendTransaction: stripSentryRequestData,
  beforeBreadcrumb: stripSentryRequestData,
  debug: false,
});
