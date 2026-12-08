import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const sent: Array<{ to?: string; subject: string; html: string }> = [];
  const sendEmail = vi.fn(async (options: { to?: string; subject: string; html: string }) => {
    sent.push(options);
    return undefined;
  });
  return { sent, sendEmail };
});

vi.mock('../index', () => ({ sendEmail: mockState.sendEmail }));
vi.mock('../../../modules/gift-cards/gift-card-email.service', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sendSenderReceipt: actual.sendSenderReceipt,
    sendRecipientGiftCard: actual.sendRecipientGiftCard,
    sendRestaurantSaleNotification: actual.sendRestaurantSaleNotification,
    sendContributionConfirmation: actual.sendContributionConfirmation,
    sendCrowdfundingContributionNotification: actual.sendCrowdfundingContributionNotification,
    sendCrowdfundingClosed: actual.sendCrowdfundingClosed,
    sendExpirationReminder: actual.sendExpirationReminder,
    sendRefundNotificationSender: actual.sendRefundNotificationSender,
    sendRefundNotificationRestaurant: actual.sendRefundNotificationRestaurant,
  };
});
vi.mock('../../db/client', () => ({ db: {} }));
vi.mock('../../redis/client', () => ({
  redisQueue: {},
  redisSession: {},
  redisCache: {},
  getCachedContext: async () => null,
  setCachedContext: async () => undefined,
  buildRedisUrls: () => ({}),
}));
vi.mock('../../queue/queues', () => ({ queues: { reconciliation: { add: vi.fn() } } }));
vi.mock('../../logger/pino', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: vi.fn() },
}));
vi.mock('../../../modules/marketing/marketing-consent.service', () => ({
  marketingEmailConsentStatus: vi.fn(async () => 'OFFERABLE'),
}));
vi.mock('../../../modules/marketing/marketing-unsubscribe.service', () => ({
  createMarketingConsentToken: vi.fn(async () => 'TOKEN_EXEMPLE'),
  buildMarketingConsentUrl: vi.fn(
    (token: string) => `https://api.suppernote.com/marketing/consent#${token}`,
  ),
}));

type RenderedEmail = { id: string; subject: string; family: string; html: string };

function addRenderedEmail(
  rendered: RenderedEmail[],
  id: string,
  subject: string,
  family: string,
  html: string,
): void {
  rendered.push({ id, subject, family, html });
}

function takeSentEmail(): { to?: string; subject: string; html: string } {
  const email = mockState.sent.shift();
  if (!email) throw new Error('Expected the email builder to call the mocked sendEmail');
  return email;
}

describe.skipIf(!process.env.RENDER_EMAILS_OUT)('email render harness', () => {
  it('renders the 24 stable fixtures without sending email or making network calls', async () => {
    mockState.sent.length = 0;
    mockState.sendEmail.mockClear();
    process.env.API_URL = 'https://api.suppernote.com';
    process.env.CONNECT_URL = 'https://suppernote.com';
    process.env.EMAIL_TEST_ALLOWLIST = 'render-harness-no-real-recipient@example.invalid';

    const renderMailer = await import('../index');
    expect(vi.isMockFunction(renderMailer.sendEmail)).toBe(true);
    const rendered: RenderedEmail[] = [];

    const billing = await import('../../../modules/billing/billing-notification-emails');
    const busy = { calls: 47, reservations: 18, covers: 52, phoneReservations: 15 };
    const silent = { calls: 0, reservations: 0, covers: 0, phoneReservations: 0 };
    const trialEndsAt = new Date('2026-10-30T10:00:00.000Z');
    const now = new Date('2026-10-27T10:00:00.000Z');
    const dashboardUrl = 'https://suppernote.com';

    const trialWithActivity = billing.buildTrialEndingEmail({
      restaurantName: 'Le Bistrot',
      trialEndsAt,
      recap: busy,
      dashboardUrl,
      now,
    });
    addRenderedEmail(
      rendered,
      'essai-j3-bilan',
      trialWithActivity.subject,
      'billing',
      trialWithActivity.html,
    );

    const trialWithoutActivity = billing.buildTrialEndingEmail({
      restaurantName: 'Le Bistrot',
      trialEndsAt,
      recap: silent,
      dashboardUrl,
      now,
    });
    addRenderedEmail(
      rendered,
      'essai-j3-aucun-appel',
      trialWithoutActivity.subject,
      'billing',
      trialWithoutActivity.html,
    );

    const trialLastDay = billing.buildTrialLastDayEmail({
      restaurantName: 'Le Bistrot',
      trialEndsAt,
      dashboardUrl,
    });
    addRenderedEmail(
      rendered,
      'essai-j1-dernier-jour',
      trialLastDay.subject,
      'billing',
      trialLastDay.html,
    );

    const trialSuspended = billing.buildServiceSuspendedEmail({
      restaurantName: 'Le Bistrot',
      endedFromTrial: true,
      recap: busy,
      dashboardUrl,
    });
    addRenderedEmail(
      rendered,
      'essai-termine-service-suspendu',
      trialSuspended.subject,
      'billing',
      trialSuspended.html,
    );

    const subscriptionSuspended = billing.buildServiceSuspendedEmail({
      restaurantName: 'Le Bistrot',
      endedFromTrial: false,
      recap: silent,
      dashboardUrl,
    });
    addRenderedEmail(
      rendered,
      'abonnement-termine-service-suspendu',
      subscriptionSuspended.subject,
      'billing',
      subscriptionSuspended.html,
    );

    const onboarding = await import('../../../modules/restaurants/onboarding-reminder');
    const onboardingBase = { restaurantName: 'Chez Suppernote', dashboardUrl };
    type ReminderInput = Parameters<typeof onboarding.buildReminderEmail>[0];
    const reminders: Array<{ id: string; input: ReminderInput }> = [
      {
        id: 'onboarding-salle-restaurant',
        input: { ...onboardingBase, kind: 'stalled', action: { kind: 'room', step: 'restaurant' } },
      },
      {
        id: 'onboarding-salle-horaires',
        input: { ...onboardingBase, kind: 'stalled', action: { kind: 'room', step: 'hours' } },
      },
      {
        id: 'onboarding-salle-plan',
        input: { ...onboardingBase, kind: 'stalled', action: { kind: 'room', step: 'floor' } },
      },
      {
        id: 'onboarding-deux-canaux',
        input: {
          ...onboardingBase,
          kind: 'stalled',
          action: { kind: 'channels', remaining: ['phone', 'online'], step: null },
        },
      },
      {
        id: 'onboarding-un-canal-telephone',
        input: {
          ...onboardingBase,
          kind: 'stalled',
          action: { kind: 'channels', remaining: ['phone'], step: 'knowledge' },
        },
      },
      {
        id: 'onboarding-un-canal-en-ligne',
        input: {
          ...onboardingBase,
          kind: 'stalled',
          action: { kind: 'channels', remaining: ['online'], step: 'connect-identity' },
        },
      },
      {
        id: 'onboarding-assistant-attend',
        input: {
          ...onboardingBase,
          kind: 'inactive',
          action: { kind: 'complete' },
          assistantPhoneNumber: '+334****1999',
        },
      },
    ];
    for (const reminder of reminders) {
      const email = onboarding.buildReminderEmail(reminder.input);
      if (!email) throw new Error(`Missing onboarding fixture: ${reminder.id}`);
      addRenderedEmail(rendered, reminder.id, email.subject, 'onboarding', email.html);
    }

    const reputation = await import('../../../modules/reputation/reputation-email.service');
    const reputationEmail = reputation.buildReputationEmail('Bistrot', 'TOKEN_EXEMPLE');
    addRenderedEmail(
      rendered,
      'reputation-retour-prive',
      reputationEmail.subject,
      'reputation',
      reputationEmail.html,
    );

    const reservations =
      await import('../../../modules/reservations/reservation-confirmation-email');
    const reservationEmail = reservations.buildReservationConfirmationEmail({
      restaurantName: 'Chez Suppernote',
      date: 'mardi 27 octobre 2099',
      time: '19:30',
      partySize: 2,
      managementUrl: 'https://suppernote.com/r#EXEMPLE_JETON.EXEMPLE_SIGNATURE',
      consentUrl: 'https://api.suppernote.com/marketing/consent#TOKEN_EXEMPLE',
    });
    addRenderedEmail(
      rendered,
      'confirmation-reservation-email',
      reservationEmail.subject,
      'reservations',
      reservationEmail.html,
    );

    const giftCards = await import('../../../modules/gift-cards/gift-card-email.service');
    const baseGiftCard = {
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

    await giftCards.sendSenderReceipt(baseGiftCard);
    expect(mockState.sendEmail).toHaveBeenCalledTimes(1);
    const senderReceipt = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-recu-expediteur',
      senderReceipt.subject,
      'gift-cards',
      senderReceipt.html,
    );

    await giftCards.sendRecipientGiftCard(baseGiftCard);
    const recipientDelivery = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-recu-destinataire',
      recipientDelivery.subject,
      'gift-cards',
      recipientDelivery.html,
    );

    await giftCards.sendRestaurantSaleNotification({
      restaurantName: 'Chez Suppernote',
      restaurantEmail: 'manager@example.invalid',
      amount: 100,
      commissionAmount: 5,
      senderName: 'Alice',
      recipientName: 'Bob',
      giftCardId: 'gc-1',
    });
    const restaurantSale = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-vente-restaurant',
      restaurantSale.subject,
      'gift-cards',
      restaurantSale.html,
    );

    await giftCards.sendCrowdfundingClosed({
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
    const crowdfundingClosed = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-cagnotte-prete',
      crowdfundingClosed.subject,
      'gift-cards',
      crowdfundingClosed.html,
    );

    await giftCards.sendExpirationReminder({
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
    const expirationReminder = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-expiration-proche',
      expirationReminder.subject,
      'gift-cards',
      expirationReminder.html,
    );

    const refundData = {
      giftCardId: 'gc-1',
      shortCode: 'SKR-TEST-01',
      code: 'gc_full_long_id_123',
      refundAmount: 50,
      restaurantName: 'Chez Suppernote',
      senderName: 'Alice',
      senderEmail: 'alice@example.com',
      restaurantEmail: 'manager@example.invalid',
    };
    await giftCards.sendRefundNotificationSender(refundData);
    const senderRefund = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-remboursement-expediteur',
      senderRefund.subject,
      'gift-cards',
      senderRefund.html,
    );

    await giftCards.sendRefundNotificationRestaurant(refundData);
    const restaurantRefund = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-remboursement-restaurant',
      restaurantRefund.subject,
      'gift-cards',
      restaurantRefund.html,
    );

    await giftCards.sendContributionConfirmation({
      to: 'contrib@example.com',
      contributorName: 'Charlie',
      amount: 25,
      title: 'Cagnotte Bob',
      recipientName: 'Bob',
      restaurantName: 'Chez Suppernote',
      code: 'cg-1',
    });
    const contributionConfirmation = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-contribution-confirmee',
      contributionConfirmation.subject,
      'gift-cards',
      contributionConfirmation.html,
    );

    await giftCards.sendCrowdfundingContributionNotification({
      to: 'creator@example.com',
      creatorName: 'Bob',
      contributorName: 'Alice',
      amount: 30,
      title: 'Cagnotte Bob',
      recipientName: 'Bob',
      restaurantName: 'Chez Suppernote',
      code: 'cg-1',
    });
    const contributionNotification = takeSentEmail();
    addRenderedEmail(
      rendered,
      'cadeau-contribution-createur',
      contributionNotification.subject,
      'gift-cards',
      contributionNotification.html,
    );

    const waitingList =
      await import('../../../modules/agentic-reservations/emails/waiting-list-promotion');
    const { formatDate } = await import('@suppernote/shared');
    const slotStart = new Date('2026-01-14T19:30:00.000Z');
    const waitingListData = {
      restaurantName: 'Chez Suppernote',
      date: formatDate(slotStart, 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }),
      time: formatDate(slotStart, 'fr-FR', { hour: '2-digit', minute: '2-digit' }),
      partySize: 4,
      restaurantPhone: '+331****6789',
    };
    addRenderedEmail(
      rendered,
      'liste-attente-email',
      `Votre table chez ${waitingListData.restaurantName} est confirmée`,
      'waiting-list',
      waitingList.buildWaitingListPromotionEmailHtml(waitingListData),
    );

    const analytics = await import('../../../modules/analytics/report.service');
    // Keep both names so this fixture works with f85c9842 and the concurrent answeredCalls shape.
    const reportFixture = {
      restaurantName: 'Le Bistrot',
      totalCalls: 17,
      answeredCalls: 17,
      reserved: 11,
      cancelled: 3,
      estimatedRevenue: 1234.5,
      totalCouverts: 52,
    };
    const reportHtml = analytics.buildReportEmail(
      reportFixture as Parameters<typeof analytics.buildReportEmail>[0],
    );
    addRenderedEmail(
      rendered,
      'rapport-du-soir',
      'Rapport du jour — Le Bistrot',
      'analytics',
      reportHtml,
    );

    expect(rendered).toHaveLength(25);
    expect(new Set(rendered.map((email) => email.id)).size).toBe(25);
    expect(mockState.sent).toHaveLength(0);

    const outputDirectory = resolve(process.env.RENDER_EMAILS_OUT!);
    mkdirSync(outputDirectory, { recursive: true });
    for (const email of rendered) {
      writeFileSync(resolve(outputDirectory, `${email.id}.html`), email.html, 'utf8');
    }
    writeFileSync(
      resolve(outputDirectory, 'index.json'),
      JSON.stringify(
        rendered.map(({ id, subject, family }) => ({ id, subject, family })),
        null,
        2,
      ),
      'utf8',
    );

    expect(rendered.map((email) => email.id)).toEqual([
      'essai-j3-bilan',
      'essai-j3-aucun-appel',
      'essai-j1-dernier-jour',
      'essai-termine-service-suspendu',
      'abonnement-termine-service-suspendu',
      'onboarding-salle-restaurant',
      'onboarding-salle-horaires',
      'onboarding-salle-plan',
      'onboarding-deux-canaux',
      'onboarding-un-canal-telephone',
      'onboarding-un-canal-en-ligne',
      'onboarding-assistant-attend',
      'reputation-retour-prive',
      'confirmation-reservation-email',
      'cadeau-recu-expediteur',
      'cadeau-recu-destinataire',
      'cadeau-vente-restaurant',
      'cadeau-cagnotte-prete',
      'cadeau-expiration-proche',
      'cadeau-remboursement-expediteur',
      'cadeau-remboursement-restaurant',
      'cadeau-contribution-confirmee',
      'cadeau-contribution-createur',
      'liste-attente-email',
      'rapport-du-soir',
    ]);
  });
});
