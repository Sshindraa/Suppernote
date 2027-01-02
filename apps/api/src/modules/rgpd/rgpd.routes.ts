/**
 * Routes RGPD : right-to-erasure, data-export, privacy-policy,
 * identity-verification (OTP SMS / lien signé email).
 *
 * Architecture sécurité (Phase 7+ — levée du stop P0) :
 *   - POST /api/rgpd/request-verification : envoie l'OTP SMS, ou le lien e-mail
 *     (intent `withdraw_marketing`, opposition seulement)
 *   - POST /api/rgpd/confirm-verification : valide OTP/lien, renvoie verificationToken
 *   - GET  /api/rgpd/confirm-link        : équivalent GET pour les liens email
 *   - POST /api/rgpd/erase               : REQUIERT verificationToken (header)
 *   - POST /api/rgpd/export              : REQUIERT verificationToken (header)
 *   - POST /api/rgpd/withdraw-marketing  : REQUIERT verificationToken (header)
 *   - GET  /api/rgpd/privacy-policy      : public
 *
 * Le verificationToken est un one-shot à 10 min, lié au (subject, intent).
 * Anti-rejeu : on vérifie que `subject` du token = `subject` du payload.
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { RECORDING_REVIEW, RECORDING_UNAVAILABLE } from '../voice/call-recording.service';
import { ErasureService, ErasureSubjectNotFoundError } from './erasure.service';
import { ExportService, ExportSubjectNotFoundError } from './export.service';
import { withdrawSubjectMarketing } from './marketing-withdrawal.service';
import {
  eraseSubscriptions,
  exportSubscriptions,
  unsubscribeEverywhere,
  viewSubscriptions,
} from './subscriber-data.service';
import { PRIVACY_POLICY_TEXT, PRIVACY_POLICY_SUMMARY } from './privacy-policy';
import {
  EMAIL_LINK_INTENT,
  IdentityVerificationService,
  IdentityVerificationError,
} from './identity-verification.service';
import { logger } from '../../shared/logger/pino';
import { requireOrg } from '../../plugins/clerk';
import { requireCapability } from '../entitlements/entitlement.guard';
import { db } from '../../shared/db/client';
import { redisCache } from '../../shared/redis/client';
import {
  rgpdRateLimit,
  RATE_LIMIT_CONFIRM_LINK_MAX,
  RATE_LIMIT_CONFIRM_VERIFICATION_MAX,
  RATE_LIMIT_ERASE_MAX,
  RATE_LIMIT_EXPORT_MAX,
  RATE_LIMIT_REQUEST_VERIFICATION_MAX,
  RATE_LIMIT_WITHDRAW_MARKETING_MAX,
} from './constants';

const RequestVerificationSchema = z
  .object({
    subject: z.string().min(8).max(254),
    intent: z.enum(['erase', 'export', EMAIL_LINK_INTENT]),
    email: z.string().email().max(254).optional(),
    captchaToken: z.string().optional(),
  })
  .refine((body) => body.intent !== EMAIL_LINK_INTENT || body.email, {
    message: 'email required',
    path: ['email'],
  });

// SMS : subject + code. Lien e-mail : token seul, le sujet est relu en base.
const ConfirmVerificationSchema = z
  .object({
    subject: z.string().min(8).max(254).optional(),
    intent: z.enum(['erase', 'export', EMAIL_LINK_INTENT]),
    code: z.string().length(6).optional(),
    token: z.string().min(10).max(200).optional(),
  })
  .refine(
    (body) =>
      body.intent === EMAIL_LINK_INTENT ? Boolean(body.token) : Boolean(body.subject && body.code),
    { message: 'subject and code required (SMS), or token (email link)' },
  );

const SubscriberLinkSchema = z.strictObject({
  email: z.string().email().max(254),
  captchaToken: z.string().max(2048).optional(),
});

const SubscriberTokenSchema = z.strictObject({ token: z.string().min(20).max(200) });

const EraseSchema = z.object({
  subject: z.string().min(8).max(254),
  reason: z.string().max(500).optional(),
});

const ExportSchema = z.object({
  subject: z.string().min(8).max(254),
});

export async function rgpdRoutes(app: FastifyInstance): Promise<void> {
  const erasureService = new ErasureService(db);
  const exportService = new ExportService(db);
  const verificationService = new IdentityVerificationService(db, redisCache);

  // Public actions belong to the guest. The authenticated dashboard proxy
  // never relays them, even for an owner presenting a valid personal token.
  app.addHook('onRequest', async (req, reply) => {
    if (
      (req.routeOptions.url?.startsWith('/api/rgpd/') ||
        req.routeOptions.url?.startsWith('/public/subscriber-data/')) &&
      req.method === 'POST' &&
      req.headers['x-suppernote-dashboard']
    ) {
      return reply.status(403).send({ code: 'PERSONAL_REQUEST_ONLY' });
    }
  });

  // Like the CRM CSV export, restricted to the owner. Never accept a phone,
  // restaurant or action token from the body. The SMS code is consumed here.
  const ownerExport = [requireOrg(), requireCapability('customers.basic')];
  async function restaurantExport(req: FastifyRequest, reply: FastifyReply, code?: string) {
    const restaurantId = req.restaurantId;
    if (!restaurantId || req.siteRole !== 'OWNER') {
      return reply.status(403).send({ code: 'ROLE_FORBIDDEN' });
    }
    const { id } = req.params as { id: string };
    try {
      const customer = await db.customer.findFirst({
        where: { id, restaurantId, archivedAt: null, phone: { not: null } },
        select: { phone: true },
      });
      if (!customer) return reply.status(404).send({ code: 'SUBJECT_NOT_FOUND' });
      const subject = customer.phone!;
      const intent = `crm-export:${restaurantId}:${id}` as const;
      if (!code) {
        return reply.send(
          await verificationService.requestVerification({ subject, intent, ip: req.ip }),
        );
      }
      await verificationService.consumeOtp({ subject, intent, code });
      return reply
        .header('Cache-Control', 'no-store')
        .send(await exportService.exportRestaurantCustomer(restaurantId, id, subject));
    } catch (err) {
      if (err instanceof IdentityVerificationError) return verificationError(reply, err);
      if (err instanceof ExportSubjectNotFoundError)
        return reply.status(404).send({ code: 'SUBJECT_NOT_FOUND' });
      logger.error({ err: err instanceof Error ? err.name : 'unknown' }, 'CRM export failed');
      return reply.status(500).send({ error: 'Internal error' });
    }
  }

  app.post(
    '/crm/customers/:id/export/request-verification',
    {
      preHandler: ownerExport,
      config: { rateLimit: rgpdRateLimit(RATE_LIMIT_REQUEST_VERIFICATION_MAX) },
    },
    (req, reply) => {
      if (!z.strictObject({}).safeParse(req.body).success)
        return reply.status(400).send({ error: 'Invalid payload' });
      return restaurantExport(req, reply);
    },
  );
  app.post(
    '/crm/customers/:id/export',
    { preHandler: ownerExport, config: { rateLimit: rgpdRateLimit(RATE_LIMIT_EXPORT_MAX) } },
    (req, reply) => {
      const body = z.strictObject({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid payload' });
      return restaurantExport(req, reply, body.data.code);
    },
  );

  // ─── 1. Demande de vérification d'identité ──────────────

  app.post(
    '/api/rgpd/request-verification',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_REQUEST_VERIFICATION_MAX) } },
    async (req, reply) => {
      const parse = RequestVerificationSchema.safeParse(req.body);
      if (!parse.success) {
        return reply.status(400).send({ error: 'Invalid payload', details: parse.error.format() });
      }
      try {
        const { intent, email, ...rest } = parse.data;
        const result =
          intent === EMAIL_LINK_INTENT
            ? await verificationService.requestEmailLink({ ...rest, email: email!, ip: req.ip })
            : await verificationService.requestVerification({ ...rest, intent, email, ip: req.ip });
        return reply.send(result);
      } catch (err) {
        if (err instanceof IdentityVerificationError) {
          return verificationError(reply, err);
        }
        logger.error(
          { err: err instanceof Error ? err.name : 'unknown' },
          'request-verification failed',
        );
        return reply.status(500).send({ error: 'Internal error' });
      }
    },
  );

  // ─── 2. Confirmation (OTP ou token) ──────────────────────

  app.post(
    '/api/rgpd/confirm-verification',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_CONFIRM_VERIFICATION_MAX) } },
    async (req, reply) => {
      const parse = ConfirmVerificationSchema.safeParse(req.body);
      if (!parse.success) {
        return reply.status(400).send({ error: 'Invalid payload', details: parse.error.format() });
      }
      try {
        const { subject, intent, code, token } = parse.data;
        const result =
          intent === EMAIL_LINK_INTENT
            ? await verificationService.confirmEmailLink(token!)
            : await verificationService.confirmVerification({ subject: subject!, intent, code });
        return reply.send(result);
      } catch (err) {
        if (err instanceof IdentityVerificationError) {
          const status =
            err.code === 'RATE_LIMITED'
              ? 429
              : err.code === 'NOT_FOUND' || err.code === 'EXPIRED'
                ? 410
                : 400;
          return reply.status(status).send({ code: err.code, error: err.message });
        }
        logger.error(
          { err: err instanceof Error ? err.name : 'unknown' },
          'confirm-verification failed',
        );
        return reply.status(500).send({ error: 'Internal error' });
      }
    },
  );

  // ─── 3. Confirmation via lien email (GET) ───────────────
  // Le lien email contient UNIQUEMENT le token. Le subject est lu depuis
  // le token signé (anti-confusion : on ne peut pas confirmer le token
  // de Bob en prétendant être Alice). Le token est one-shot (jti tracké).

  app.get(
    '/api/rgpd/confirm-link',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_CONFIRM_LINK_MAX) } },
    async (req, reply) => {
      const q = req.query as { token?: string };
      if (!q.token) {
        return reply
          .status(400)
          .type('text/html')
          .send('<html><body><h1>❌ Paramètres manquants</h1><p>token requis.</p></body></html>');
      }
      try {
        const confirmed = await verificationService.confirmSignedLinkToken(q.token);
        const verificationToken = escapeHtml(confirmed.verificationToken);
        const intent = escapeHtml(confirmed.intent);
        const subject = escapeHtml(confirmed.subject);
        return reply.type('text/html').send(
          `<html><body style="font-family:sans-serif;max-width:600px;margin:40px auto;padding:20px">
          <h1>✅ Vérification confirmée</h1>
          <p>Votre identité a été vérifiée. Voici votre token à usage unique (valide 10 min) :</p>
          <pre style="background:#f4f4f4;padding:12px;border-radius:4px;word-break:break-all">${verificationToken}</pre>
          <p><strong>Action suivante :</strong> utilisez ce token dans le header <code>X-Identity-Token</code> pour appeler <code>POST /api/rgpd/${intent}</code> avec le subject <code>${subject}</code>.</p>
        </body></html>`,
        );
      } catch (err) {
        if (err instanceof IdentityVerificationError) {
          return reply
            .status(400)
            .type('text/html')
            .send(`<html><body><h1>❌ ${err.code}</h1><p>${err.message}</p></body></html>`);
        }
        logger.error({ err: err instanceof Error ? err.name : 'unknown' }, 'confirm-link failed');
        return reply
          .status(500)
          .type('text/html')
          .send('<html><body><h1>Internal error</h1></body></html>');
      }
    },
  );

  // ─── 4. Helper : extrait + vérifie le token du header ───

  async function requireVerifiedIdentity(
    req: FastifyRequest,
    reply: FastifyReply,
    expectedIntent: 'erase' | 'export' | 'withdraw_marketing',
  ): Promise<{ subject: string; jti?: string } | null> {
    const token = req.headers['x-identity-token'];
    if (!token || typeof token !== 'string') {
      reply.status(401).send({
        code: 'IDENTITY_REQUIRED',
        error: 'X-Identity-Token header required. Call /api/rgpd/request-verification first.',
      });
      return null;
    }
    try {
      return await verificationService.verifyVerificationToken(
        token,
        // Opposition : jeton SMS (intention export) ou jeton issu du lien e-mail.
        expectedIntent === 'withdraw_marketing' ? ['export', EMAIL_LINK_INTENT] : expectedIntent,
        expectedIntent === 'erase',
      );
    } catch (err) {
      if (err instanceof IdentityVerificationError) {
        reply.status(401).send({ code: err.code, error: err.message });
        return null;
      }
      logger.error(
        { err: err instanceof Error ? err.name : 'unknown' },
        'rgpd identity token failed',
      );
      reply.status(500).send({ error: 'Internal error' });
      return null;
    }
  }

  // ─── 5. Erase (REQUIERT identité vérifiée) ──────────────

  app.post(
    '/api/rgpd/erase',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_ERASE_MAX) } },
    async (req, reply) => {
      const parse = EraseSchema.safeParse(req.body);
      if (!parse.success) {
        return reply.status(400).send({ error: 'Invalid payload', details: parse.error.format() });
      }
      const verified = await requireVerifiedIdentity(req, reply, 'erase');
      if (!verified) return;
      if (!verified.jti) {
        return reply
          .status(401)
          .send({ code: 'IDENTITY_REQUIRED', error: 'Invalid erasure token' });
      }
      if (verified.subject !== parse.data.subject) {
        return reply.status(403).send({
          code: 'SUBJECT_MISMATCH',
          error: 'Verified identity does not match the subject in the payload',
        });
      }
      try {
        const result = await erasureService.eraseSubject({
          subject: parse.data.subject,
          reason: 'user_request',
          actor: 'rgpd:user',
          verificationJti: verified.jti,
        });
        return reply.send({
          ok: true,
          anonymized: {
            reservations: result.reservationsAnonymized,
            calls: result.callsAnonymized,
            consentsRetained: result.consentsRetained,
          },
          erasedAt: result.erasedAt.toISOString(),
        });
      } catch (err) {
        if (err instanceof IdentityVerificationError) {
          return reply.status(401).send({ code: err.code, error: err.message });
        }
        if (err instanceof ErasureSubjectNotFoundError) {
          return reply.status(404).send({ code: 'SUBJECT_NOT_FOUND', error: err.message });
        }
        if (
          err instanceof Error &&
          [RECORDING_REVIEW, RECORDING_UNAVAILABLE].includes(err.message)
        ) {
          logger.warn({ code: err.message }, 'rgpd recording erasure incomplete');
          return reply
            .status(err.message === RECORDING_REVIEW ? 409 : 503)
            .send({ code: err.message, error: 'Recording erasure incomplete' });
        }
        // Transaction annulée (jeton compris) : la même demande peut être rejouée.
        if (err instanceof Error && err.message === 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE') {
          return reply.status(503).send({
            code: 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE',
            error: 'Opposition register unavailable, retry the request',
          });
        }
        // Nom d'erreur seulement : le message Prisma peut contenir le numéro du sujet.
        logger.error({ err: err instanceof Error ? err.name : 'unknown' }, 'rgpd erase failed');
        return reply.status(500).send({ error: 'Internal error' });
      }
    },
  );

  // ─── 6. Export (REQUIERT identité vérifiée) ─────────────

  app.post(
    '/api/rgpd/export',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_EXPORT_MAX) } },
    async (req, reply) => {
      const parse = ExportSchema.safeParse(req.body);
      if (!parse.success) {
        return reply.status(400).send({ error: 'Invalid payload', details: parse.error.format() });
      }
      const verified = await requireVerifiedIdentity(req, reply, 'export');
      if (!verified) return;
      if (verified.subject !== parse.data.subject) {
        return reply.status(403).send({
          code: 'SUBJECT_MISMATCH',
          error: 'Verified identity does not match the subject in the payload',
        });
      }
      try {
        const result = await exportService.exportSubject({ subject: parse.data.subject });
        return reply.send(result);
      } catch (err) {
        if (err instanceof ExportSubjectNotFoundError) {
          return reply.status(404).send({ code: 'SUBJECT_NOT_FOUND', error: err.message });
        }
        logger.error({ err: err instanceof Error ? err.name : 'unknown' }, 'rgpd export failed');
        return reply.status(500).send({ error: 'Internal error' });
      }
    },
  );

  // ─── 7. Withdraw marketing (REQUIERT identité) ──────────

  app.post(
    '/api/rgpd/withdraw-marketing',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_WITHDRAW_MARKETING_MAX) } },
    async (req, reply) => {
      const parse = ExportSchema.safeParse(req.body);
      if (!parse.success) {
        return reply.status(400).send({ error: 'Invalid payload', details: parse.error.format() });
      }
      const verified = await requireVerifiedIdentity(req, reply, 'withdraw_marketing');
      if (!verified) return;
      if (verified.subject !== parse.data.subject) {
        return reply.status(403).send({
          code: 'SUBJECT_MISMATCH',
          error: 'Verified identity does not match the subject in the payload',
        });
      }
      try {
        const result = await withdrawSubjectMarketing({ prisma: db, subject: parse.data.subject });
        return reply.send({
          ok: true,
          updated: result.consentsWithdrawn,
          customersWithdrawn: result.customersWithdrawn,
        });
      } catch (err) {
        // Registre d'opposition indisponible : rien n'est validé côté personne, la requête peut être rejouée.
        if (err instanceof Error && err.message === 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE') {
          return reply.status(503).send({
            code: 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE',
            error: 'Opposition register unavailable, retry the request',
          });
        }
        logger.error({ err: err instanceof Error ? err.name : 'unknown' }, 'rgpd withdraw failed');
        return reply.status(500).send({ error: 'Internal error' });
      }
    },
  );

  // ─── 8. News subscribers, proven by their e-mail address ─
  // Under /public/: nginx refuses unknown /api/rgpd/ paths.

  app.post(
    '/public/subscriber-data/link',
    { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_REQUEST_VERIFICATION_MAX) } },
    async (req, reply) => {
      const parse = SubscriberLinkSchema.safeParse(req.body);
      if (!parse.success) return reply.status(400).send({ error: 'Invalid payload' });
      try {
        await verificationService.requestSubscriberLink({ ...parse.data, ip: req.ip });
        return reply.send({ ok: true });
      } catch (err) {
        if (err instanceof IdentityVerificationError) return verificationError(reply, err);
        logger.error(
          { err: err instanceof Error ? err.name : 'unknown' },
          'subscriber link failed',
        );
        return reply.status(500).send({ error: 'Internal error' });
      }
    },
  );

  const subscriberActions = {
    view: async (email: string) => ({ subscriptions: await viewSubscriptions(db, email) }),
    export: (email: string) => exportSubscriptions(db, email),
    unsubscribe: async (email: string) => ({ files: await unsubscribeEverywhere(db, email) }),
    erase: async (email: string) => ({ files: await eraseSubscriptions(db, email) }),
  };
  for (const [action, run] of Object.entries(subscriberActions)) {
    app.post(
      `/public/subscriber-data/${action}`,
      { config: { rateLimit: rgpdRateLimit(RATE_LIMIT_EXPORT_MAX) } },
      async (req, reply) => {
        const parse = SubscriberTokenSchema.safeParse(req.body);
        if (!parse.success) return reply.status(400).send({ error: 'Invalid payload' });
        try {
          const email = await verificationService.readSubscriberLink(parse.data.token);
          return reply.header('Cache-Control', 'no-store').send(await run(email));
        } catch (err) {
          if (err instanceof IdentityVerificationError) {
            return reply.status(410).send({ code: err.code });
          }
          logger.error(
            { err: err instanceof Error ? err.name : 'unknown', action },
            'subscriber request failed',
          );
          // Replayable: the link stays valid and every step is idempotent.
          return reply.status(503).send({ code: 'UNAVAILABLE' });
        }
      },
    );
  }

  // ─── 9. Privacy policy (public) ─────────────────────────

  app.get('/api/rgpd/privacy-policy', async (_req, reply) => {
    return reply.send({
      summary: PRIVACY_POLICY_SUMMARY,
      text: PRIVACY_POLICY_TEXT,
    });
  });
}

function verificationError(reply: FastifyReply, err: IdentityVerificationError) {
  const status =
    err.code === 'RATE_LIMITED' ? 429 : err.code === 'PROTECTION_UNAVAILABLE' ? 503 : 400;
  return reply.status(status).send({ code: err.code, error: err.message });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
