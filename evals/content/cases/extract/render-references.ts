/**
 * Rend les textes réellement livrés (sujet + corps en texte brut) en exécutant le vrai code de
 * `apps/api/src` avec les valeurs d'exemple des tests. Lecture seule : aucun envoi, aucun réseau.
 *
 * Usage (bun) : voir INVENTORY.md § « Reproduire les références ». Sortie : JSON sur stdout.
 * Le script suppose une copie de `apps/api/src` + `packages/shared` avec node_modules résolu
 * et un tsconfig qui mappe `@suppernote/shared` (le worktree evals n'installe pas de dépendances).
 */
// @ts-nocheck — script bun hors projet : exécuté à la main, jamais compilé par le monorepo.
import { mock } from 'bun:test';

type Sent = { to?: string; subject: string; html: string };
const sent: Sent[] = [];
const SRC = process.env.EVALS_API_SRC ?? `${process.cwd()}/apps/api/src`;

mock.module(`${SRC}/shared/email/index.ts`, () => ({
  sendEmail: async (options: Sent) => {
    sent.push(options);
    return undefined;
  },
}));
mock.module(`${SRC}/env.ts`, () => ({ env: new Proxy({}, { get: () => undefined }) }));
mock.module(`${SRC}/shared/logger/pino.ts`, () => ({
  logger: {
    info() {},
    warn() {},
    error() {},
    debug() {},
    child() {
      return this;
    },
  },
}));

// ─── HTML → texte brut ──────────────────────────────────────────────────────

function decode(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&rarr;/g, '→')
    .replace(/&middot;/g, '·')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#847;|&zwnj;/g, '')
    .replace(/&amp;/g, '&');
}

// Répété jusqu'à stabilité : un seul passage peut laisser une balise reconstituée.
function stripTags(html: string): string {
  let out = html;
  let previous: string;
  do {
    previous = out;
    out = out.replace(/<[^>]*>/g, '');
  } while (out !== previous);
  return out;
}

export function htmlToText(html: string): string {
  let out = html
    .replace(/\s*\n\s*/g, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = stripTags(label).trim();
      return text ? `${text} (${href})` : href;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h1|h2|h3|div)>/gi, '\n\n')
    .replace(/<\/(tr|table|li)>/gi, '\n')
    .replace(/<\/td>/gi, ' ');
  out = decode(stripTags(out));
  return out
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line, i, all) => line !== '' || (all[i - 1] ?? '') !== '')
    .join('\n')
    .trim();
}

/** Préheader (texte masqué d'aperçu) : conservé séparément, il fait partie du livrable. */
function preheader(html: string): string | null {
  const m = /<div style="display:none[^>]*>([\s\S]*?)<\/div>/.exec(html);
  return m ? decode(m[1]!).trim() : null;
}

/**
 * Retire le gabarit de marque que le système ajoute lui-même (wordmark, slogan, pied de page
 * légal) : le rédacteur évalué écrit le contenu, pas l'habillage. Voir INVENTORY.md.
 */
function stripTemplateChrome(text: string): string {
  const lines = text.split('\n');
  const footerStart = lines.findIndex((line) => line.startsWith('Suppernote, le chef de rang'));
  const kept = (footerStart >= 0 ? lines.slice(0, footerStart) : lines).filter(
    (line) =>
      line !== 'Suppernote' &&
      !line.startsWith('Vous recevez cet e-mail parce que vous avez créé le compte') &&
      line !== 'Suppernote — Plateforme de réservation pour restaurants',
  );
  return kept
    .join('\n')
    .replace(
      /\s*Vous recevez cet e-mail parce que vous avez créé le compte Suppernote de [^\n]*/g,
      '',
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function email(subject: string, html: string, withPreheader = false): { reference: string } {
  const pre = withPreheader ? preheader(html) : null;
  const body = stripTemplateChrome(
    htmlToText(html.replace(/<div style="display:none[\s\S]*?<\/div>/, '')),
  );
  return {
    reference: `Objet : ${subject}\n${pre ? `Préheader : ${pre}\n` : ''}\n${body}`,
  };
}

const out: Record<string, { reference: string }> = {};

// ─── Facturation / essai ────────────────────────────────────────────────────
{
  const { buildTrialEndingEmail, buildServiceSuspendedEmail } = await import(
    `${SRC}/modules/billing/billing-notification-emails.ts`
  );
  const busy = { calls: 47, reservations: 18, covers: 52, phoneReservations: 15 };
  const silent = { calls: 0, reservations: 0, covers: 0, phoneReservations: 0 };
  const trialEndsAt = new Date('2026-10-30T10:00:00.000Z');
  const now = new Date('2026-10-27T10:00:00.000Z');
  const dashboardUrl = 'https://suppernote.com';
  let e = buildTrialEndingEmail({
    restaurantName: 'Le Bistrot',
    trialEndsAt,
    recap: busy,
    dashboardUrl,
    now,
  });
  out['essai-j3-bilan'] = email(e.subject, e.html, true);
  e = buildTrialEndingEmail({
    restaurantName: 'Le Bistrot',
    trialEndsAt,
    recap: silent,
    dashboardUrl,
    now,
  });
  out['essai-j3-aucun-appel'] = email(e.subject, e.html, true);
  e = buildServiceSuspendedEmail({
    restaurantName: 'Le Bistrot',
    endedFromTrial: true,
    recap: busy,
    dashboardUrl,
  });
  out['essai-termine-service-suspendu'] = email(e.subject, e.html, true);
  e = buildServiceSuspendedEmail({
    restaurantName: 'Le Bistrot',
    endedFromTrial: false,
    recap: silent,
    dashboardUrl,
  });
  out['abonnement-termine-service-suspendu'] = email(e.subject, e.html, true);
}

// ─── Onboarding ─────────────────────────────────────────────────────────────
{
  const { buildReminderEmail } = await import(`${SRC}/modules/restaurants/onboarding-reminder.ts`);
  const base = { restaurantName: 'Chez Suppernote', dashboardUrl: 'https://suppernote.com' };
  const phone = '+33451221999';
  let e = buildReminderEmail({
    ...base,
    kind: 'stalled',
    action: { kind: 'room', step: 'hours' },
  })!;
  out['onboarding-salle-horaires'] = email(e.subject, e.html);
  e = buildReminderEmail({
    ...base,
    kind: 'stalled',
    action: { kind: 'channels', remaining: ['phone', 'online'], step: null },
  })!;
  out['onboarding-deux-canaux'] = email(e.subject, e.html);
  e = buildReminderEmail({
    ...base,
    kind: 'stalled',
    action: { kind: 'channels', remaining: ['online'], step: 'connect-identity' },
  })!;
  out['onboarding-un-canal-en-ligne'] = email(e.subject, e.html);
  e = buildReminderEmail({
    ...base,
    kind: 'inactive',
    action: { kind: 'complete' },
    assistantPhoneNumber: phone,
  })!;
  out['onboarding-assistant-attend'] = email(e.subject, e.html);
}

// ─── Réputation ─────────────────────────────────────────────────────────────
{
  process.env.API_URL = 'https://api.suppernote.com';
  mock.module(`${SRC}/shared/db/client.ts`, () => ({ db: {} }));
  mock.module(`${SRC}/shared/redis/client.ts`, () => ({
    redisQueue: {},
    redisSession: {},
    redisCache: {},
    getCachedContext: async () => null,
    setCachedContext: async () => undefined,
    buildRedisUrls: () => ({}),
  }));
  mock.module(`${SRC}/shared/queue/queues.ts`, () => ({ queues: { reconciliation: {} } }));
  const { buildReputationEmail } = await import(
    `${SRC}/modules/reputation/reputation-email.service.ts`
  );
  const e = buildReputationEmail('Bistrot', 'TOKEN_EXEMPLE');
  out['reputation-retour-prive'] = email(e.subject, e.html);
}

// ─── Confirmation de réservation (e-mail) ───────────────────────────────────
{
  mock.module(`${SRC}/modules/marketing/marketing-consent.service.ts`, () => ({
    marketingEmailConsentStatus: async () => 'OFFERABLE',
  }));
  mock.module(`${SRC}/modules/marketing/marketing-unsubscribe.service.ts`, () => ({
    createMarketingConsentToken: async () => 'TOKEN_EXEMPLE',
    buildMarketingConsentUrl: (t: string) => `https://api.suppernote.com/marketing/consent#${t}`,
  }));
  const { buildReservationConfirmationEmail } = await import(
    `${SRC}/modules/reservations/reservation-confirmation-email.ts`
  );
  const e = buildReservationConfirmationEmail({
    restaurantName: 'Chez Suppernote',
    date: 'mardi 27 octobre 2099',
    time: '19:30',
    partySize: 2,
    managementUrl: 'https://suppernote.com/r#EXEMPLE_JETON.EXEMPLE_SIGNATURE',
    consentUrl: 'https://api.suppernote.com/marketing/consent#TOKEN_EXEMPLE',
  });
  out['confirmation-reservation-email'] = email(e.subject, e.html);
}

// ─── Cartes cadeaux ─────────────────────────────────────────────────────────
{
  process.env.CONNECT_URL = 'https://suppernote.com';
  process.env.API_URL = 'https://api.suppernote.com';
  const gift = await import(`${SRC}/modules/gift-cards/gift-card-email.service.ts`);
  const BASE = {
    giftCardId: 'gc-1',
    code: 'gc_full_long_id_123',
    shortCode: 'SKR-TEST-01',
    amount: 100,
    restaurantName: 'Chez Suppernote',
    senderName: 'Alice',
    senderEmail: 'alice@example.com',
    recipientName: 'Bob',
    recipientEmail: 'bob@example.com',
    message: 'Bon anniversaire !',
    occasion: 'Anniversaire',
    pdfUrl: 'https://cdn.example.com/gc-1.pdf',
  };
  const take = () => sent.splice(0, sent.length)[0]!;
  await gift.sendSenderReceipt(BASE);
  let m = take();
  out['cadeau-recu-expediteur'] = email(m.subject, m.html);
  await gift.sendRecipientGiftCard(BASE);
  m = take();
  out['cadeau-recu-destinataire'] = email(m.subject, m.html);
  await gift.sendCrowdfundingClosed({
    to: 'bob@example.com',
    recipientName: 'Bob',
    title: 'Cagnotte Bob',
    totalCollected: 120,
    commissionAmount: 6,
    finalAmount: 114,
    code: 'cg-full',
    shortCode: 'SKR-TEST-02',
    restaurantName: 'Chez Suppernote',
    pdfUrl: 'https://cdn.example.com/cg.pdf',
  });
  m = take();
  out['cadeau-cagnotte-prete'] = email(m.subject, m.html);
  await gift.sendExpirationReminder({
    giftCardId: 'gc-1',
    code: 'gc_full_long_id_123',
    shortCode: 'SKR-TEST-01',
    amount: 100,
    remainingAmount: 75,
    restaurantName: 'Chez Suppernote',
    recipientName: 'Bob',
    recipientEmail: 'bob@example.com',
    expiresAt: new Date('2026-12-31'),
  });
  m = take();
  out['cadeau-expiration-proche'] = email(m.subject, m.html);
  await gift.sendRefundNotificationSender({
    giftCardId: 'gc-1',
    shortCode: 'SKR-TEST-01',
    code: 'gc_full_long_id_123',
    refundAmount: 50,
    restaurantName: 'Chez Suppernote',
    senderName: 'Alice',
    senderEmail: 'alice@example.com',
    restaurantEmail: 'manager@example.invalid',
  });
  m = take();
  out['cadeau-remboursement-expediteur'] = email(m.subject, m.html);
  await gift.sendContributionConfirmation({
    to: 'contrib@example.com',
    contributorName: 'Charlie',
    amount: 25,
    title: 'Cagnotte Bob',
    recipientName: 'Bob',
    restaurantName: 'Chez Suppernote',
    code: 'cg-1',
  });
  m = take();
  out['cadeau-contribution-confirmee'] = email(m.subject, m.html);
  await gift.sendCrowdfundingContributionNotification({
    to: 'creator@example.com',
    creatorName: 'Bob',
    contributorName: 'Alice',
    amount: 30,
    title: 'Cagnotte Bob',
    recipientName: 'Bob',
    restaurantName: 'Chez Suppernote',
    code: 'cg-1',
  });
  m = take();
  out['cadeau-contribution-createur'] = email(m.subject, m.html);
}

// ─── Liste d'attente (e-mail + SMS) ─────────────────────────────────────────
{
  const wl = await import(`${SRC}/modules/agentic-reservations/emails/waiting-list-promotion.ts`);
  const { formatDate } = await import('@suppernote/shared');
  const slotStart = new Date('2026-01-14T19:30:00.000Z');
  const date = formatDate(slotStart, 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = formatDate(slotStart, 'fr-FR', { hour: '2-digit', minute: '2-digit' });
  const data = {
    restaurantName: 'Chez Suppernote',
    date,
    time,
    partySize: 4,
    restaurantPhone: '+33123456789',
  };
  out['liste-attente-sms'] = { reference: wl.buildWaitingListPromotionSms(data) };
  out['liste-attente-email'] = email(
    `Votre table chez ${data.restaurantName} est confirmée`,
    wl.buildWaitingListPromotionEmailHtml(data),
  );
  (out['liste-attente-sms'] as Record<string, unknown>).vars = data;
}

// ─── SMS de confirmation ────────────────────────────────────────────────────
{
  const { buildConfirmationText } = await import(`${SRC}/shared/messaging/confirmation-text.ts`);
  out['sms-confirmation-sans-lien'] = {
    reference: buildConfirmationText('Chez Suppernote', '18/10/2026', '19:00', 4),
  };
  // Variante avec lien court : écartée (lien désactivé par défaut, retiré par #737) — voir INVENTORY.md.
}

// ─── Récupération d'appel ───────────────────────────────────────────────────
{
  mock.module(`${SRC}/shared/redis/client.ts`, () => ({
    redisQueue: {},
    redisSession: {},
    redisCache: {},
    getCachedContext: async () => null,
    setCachedContext: async () => undefined,
    buildRedisUrls: () => ({}),
  }));
  mock.module(`${SRC}/shared/telnyx/client.ts`, () => ({ sendSms: async () => undefined }));
  mock.module(`${SRC}/shared/queue/workers/helper.ts`, () => ({
    setupWorkerListeners() {},
    jobLogger: () => ({ info() {}, warn() {}, error() {} }),
  }));
  mock.module(`${SRC}/shared/queue/queues.ts`, () => ({
    queues: {
      analytics: { add: async () => undefined },
      reconciliation: { add: async () => undefined },
    },
  }));
  const { processCallRecoveryJob } = await import(
    `${SRC}/shared/queue/workers/call-recovery.worker.ts`
  );
  process.env.SITE_URL = 'https://suppernote.com';
  const claims = new Map<string, string>();
  const claimStore = {
    async set(key: string, value: string, _m: string, _s: number, nx?: string) {
      if (nx === 'NX' && claims.has(key)) return null;
      claims.set(key, value);
      return 'OK';
    },
    async get(key: string) {
      return claims.get(key) ?? null;
    },
    async del(key: string) {
      claims.delete(key);
      return 1;
    },
    async eval(_s: string, _n: number, key: string, token: string, next: string) {
      const cur = claims.get(key);
      if (!cur || !cur.includes(`"token":"${token}"`)) return 0;
      if (next === '__DELETE__') claims.delete(key);
      else claims.set(key, next);
      return 1;
    },
  };
  const texts: string[] = [];
  const deps = {
    claimStore,
    sendSms: async (_to: string, text: string) => {
      texts.push(text);
      return undefined;
    },
    reservationLookup: async () => false,
  };
  const job = (data: Record<string, unknown>, callId: string) => ({
    id: 'job-1',
    name: 'send-recovery-sms',
    data: {
      callId,
      restaurantId: 'rest-1',
      customerPhone: '+33612345678',
      customerName: null,
      restaurantName: 'Chez Suppernote',
      restaurantSlug: 'chez-sokar-demo',
      restaurantPhone: '+33123456789',
      reason: 'no_action_with_intent',
      ...data,
    },
  });
  await processCallRecoveryJob(
    job({ customerName: 'Jean Dupont' }, 'call-a') as never,
    deps as never,
  );
  await processCallRecoveryJob(job({ restaurantSlug: null }, 'call-b') as never, deps as never);
  out['sms-recuperation-appel-lien'] = { reference: texts[0]! };
  out['sms-recuperation-appel-telephone'] = { reference: texts[1]! };

  // SMS « carte non enregistrée à temps » (empreinte bancaire expirée) : fixture du test guarantee.sms.
  const guarantee = await import(
    `${SRC}/modules/reservation-payments/reservation-guarantee.sms.ts`
  );
  const row = {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    restaurantId: 'rest-1',
    status: 'EXPIRED',
    amount: 80,
    expiresAt: new Date('2026-11-13T12:00:00.000Z'),
    reservation: {
      state: 'EXPIRED',
      customerPhone: '+33612345678',
      partySize: 4,
      startsAt: new Date('2026-11-20T18:30:00.000Z'),
      reservedAt: new Date('2026-11-20T18:30:00.000Z'),
      restaurant: { name: 'Chez Test', slug: 'chez-test', timezone: 'Europe/Paris' },
    },
  };
  const guaranteeTexts: string[] = [];
  await guarantee.processCardGuaranteeSmsJob(
    {
      name: 'card-guarantee-expired',
      data: { paymentId: row.id, restaurantId: 'rest-1', nonce: 'first' },
    } as never,
    {
      db: { reservationPayment: { findFirst: async () => row } } as never,
      sendSms: (async (_to: string, text: string) => {
        guaranteeTexts.push(text);
        return { outcome: 'accepted', provider: 'telnyx', channel: 'sms' };
      }) as never,
      claimStore: claimStore as never,
    },
  );
  out['sms-garantie-carte-expiree'] = { reference: guaranteeTexts[0]! };
}

// ─── Modèles marketing (SMS) ────────────────────────────────────────────────
{
  mock.module(`${SRC}/shared/db/client.ts`, () => ({ db: {} }));
  const legacy = await import(`${SRC}/modules/marketing/legacy-reactivation.service.ts`);
  const fill = await import(`${SRC}/modules/marketing/fill-service.service.ts`);
  out['sms-reactivation-modele'] = { reference: legacy.LEGACY_REACTIVATION_BODY_TEMPLATE };
  out['sms-places-libres-modele'] = { reference: fill.DEFAULT_FILL_BODY };
}

process.stdout.write(`${JSON.stringify(out, null, 2)}\n`, () => process.exit(0));
