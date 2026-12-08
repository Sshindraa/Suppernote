/**
 * Tests for the gift card email service.
 *
 * Chaque fonction :
 *  - skip si l'email du destinataire est manquant (no-op + warn)
 *  - appelle sendEmail avec to + subject + html
 *
 * Le HTML doit contenir les variables interpolées (montant, code,
 * restaurant, etc.) — on assert sur la présence de marqueurs clés.
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';

// setup.ts mocke le service complet avec des no-ops. On le démocke
// pour exécuter la vraie implémentation.
vi.mock('../gift-card-email.service', async (importOriginal) => {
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

vi.mock('../../../shared/email', () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

import { sendEmail } from '../../../shared/email';
import { assertEmailDocument } from '../../../shared/email/__tests__/assert-email-document';

type EmailService = typeof import('../gift-card-email.service');
let sendSenderReceipt: EmailService['sendSenderReceipt'];
let sendRecipientGiftCard: EmailService['sendRecipientGiftCard'];
let sendRestaurantSaleNotification: EmailService['sendRestaurantSaleNotification'];
let sendContributionConfirmation: EmailService['sendContributionConfirmation'];
let sendCrowdfundingContributionNotification: EmailService['sendCrowdfundingContributionNotification'];
let sendCrowdfundingClosed: EmailService['sendCrowdfundingClosed'];
let sendExpirationReminder: EmailService['sendExpirationReminder'];
let sendRefundNotificationSender: EmailService['sendRefundNotificationSender'];
let sendRefundNotificationRestaurant: EmailService['sendRefundNotificationRestaurant'];

const ENV_BACKUP = {
  CONNECT_URL: process.env.CONNECT_URL,
  API_URL: process.env.API_URL,
  DASHBOARD_URL: process.env.DASHBOARD_URL,
};

beforeAll(async () => {
  // Des URLs absolues connues : les boutons et liens secondaires du gabarit
  // refusent les href relatifs.
  process.env.CONNECT_URL = 'https://suppernote.com';
  process.env.API_URL = 'https://api.suppernote.com';
  process.env.DASHBOARD_URL = 'https://suppernote.com';

  const mod = await import('../gift-card-email.service');
  sendSenderReceipt = mod.sendSenderReceipt;
  sendRecipientGiftCard = mod.sendRecipientGiftCard;
  sendRestaurantSaleNotification = mod.sendRestaurantSaleNotification;
  sendContributionConfirmation = mod.sendContributionConfirmation;
  sendCrowdfundingContributionNotification = mod.sendCrowdfundingContributionNotification;
  sendCrowdfundingClosed = mod.sendCrowdfundingClosed;
  sendExpirationReminder = mod.sendExpirationReminder;
  sendRefundNotificationSender = mod.sendRefundNotificationSender;
  sendRefundNotificationRestaurant = mod.sendRefundNotificationRestaurant;
});

afterAll(() => {
  for (const key of ['CONNECT_URL', 'API_URL', 'DASHBOARD_URL'] as const) {
    const value = ENV_BACKUP[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const mockSendEmail = vi.mocked(sendEmail);

const BASE_DATA = {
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

describe('gift-card-email.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendEmail.mockResolvedValue(undefined);
  });

  describe('sendSenderReceipt', () => {
    it('envoie le reçu à senderEmail avec le sujet et le montant', async () => {
      await sendSenderReceipt(BASE_DATA);
      expect(mockSendEmail).toHaveBeenCalledTimes(1);
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('alice@example.com');
      expect(call.subject).toBe('Reçu de votre carte cadeau — Chez Suppernote');
      expect(call.html).toContain('100€');
      expect(call.html).toContain('Bob');
      expect(call.html).toContain('Anniversaire');
      expect(call.html).toContain('Bon anniversaire');
      expect(() => assertEmailDocument(call.html, 'cadeau-recu-expediteur')).not.toThrow();
      expect(call.html).toContain('>Reçu</span>');
      expect(call.html).toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
      expect(call.html).not.toContain('&rarr;');
    });

    it("n'envoie rien si senderEmail est null (skip + warn)", async () => {
      await sendSenderReceipt({ ...BASE_DATA, senderEmail: null });
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it('omet les lignes occasion et message si elles sont null', async () => {
      await sendSenderReceipt({
        ...BASE_DATA,
        message: null,
        occasion: null,
      });
      const call = mockSendEmail.mock.calls[0]?.[0] as { html: string };
      expect(call.html).not.toContain('Occasion');
      expect(call.html).not.toContain('Message :');
    });
  });

  describe('sendRecipientGiftCard', () => {
    it('envoie la carte cadeau au destinataire avec le shortCode', async () => {
      await sendRecipientGiftCard(BASE_DATA);
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('bob@example.com');
      expect(call.subject).toBe('Vous avez reçu une carte cadeau de 100€ — Chez Suppernote');
      expect(call.html).toContain('SKR-TEST-01');
      expect(call.html).toContain('gc_full_long_id_123'); // Référence complète
      expect(call.html).toContain('100€');
      expect(call.html).toContain('Alice');
      expect(() => assertEmailDocument(call.html, 'cadeau-recu-destinataire')).not.toThrow();
      expect(call.html).toContain('>Carte cadeau</span>');
      expect(call.html).toContain('href="https://suppernote.com/gift-card/SKR-TEST-01"');
      expect(call.html).toContain('Consulter ma carte');
      expect(call.html).toContain('Télécharger la carte cadeau (PDF)');
      expect(call.html).toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
      expect(call.html.match(/&rarr;/g)).toHaveLength(1);
    });

    it("n'envoie rien si recipientEmail est null", async () => {
      await sendRecipientGiftCard({ ...BASE_DATA, recipientEmail: null });
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it('utilise le code long en fallback si shortCode est null', async () => {
      await sendRecipientGiftCard({ ...BASE_DATA, shortCode: null });
      const call = mockSendEmail.mock.calls[0]?.[0] as { html: string };
      // Le code long apparaît, mais pas de ligne "Référence : <short>"
      expect(call.html).toContain('gc_full_long_id_123');
      expect(call.html).not.toContain('Référence :');
    });

    it('omet le lien PDF si pdfUrl est null', async () => {
      await sendRecipientGiftCard({ ...BASE_DATA, pdfUrl: null });
      const call = mockSendEmail.mock.calls[0]?.[0] as { html: string };
      expect(call.html).not.toContain('Télécharger la carte cadeau');
    });
  });

  describe('sendRestaurantSaleNotification', () => {
    it('envoie la notification au restaurateur avec commission + net', async () => {
      await sendRestaurantSaleNotification({
        restaurantName: 'Chez Suppernote',
        restaurantEmail: 'manager@example.invalid',
        amount: 100,
        commissionAmount: 5,
        senderName: 'Alice',
        recipientName: 'Bob',
        giftCardId: 'gc-1',
      });
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('manager@example.invalid');
      expect(call.subject).toBe('Nouvelle vente de carte cadeau — 100€');
      expect(call.html).toContain('100€');
      expect(call.html).toContain('5€'); // commission
      expect(call.html).toContain('95€'); // net
      expect(() => assertEmailDocument(call.html, 'cadeau-vente-restaurant')).not.toThrow();
      expect(call.html).toContain('>Vente</span>');
      expect(call.html).toContain('href="https://suppernote.com/dashboard/gift-cards"');
      expect(call.html).toContain('Voir mes cartes cadeaux');
      expect(call.html).toContain(
        'Vous recevez cet e-mail parce que vous avez un compte Suppernote pour Chez Suppernote.',
      );
      expect(call.html).not.toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
    });

    it("n'envoie rien si restaurantEmail est null", async () => {
      await sendRestaurantSaleNotification({
        restaurantName: 'Chez Suppernote',
        restaurantEmail: null,
        amount: 100,
        commissionAmount: 5,
        senderName: null,
        recipientName: null,
        giftCardId: 'gc-1',
      });
      expect(mockSendEmail).not.toHaveBeenCalled();
    });
  });

  describe('sendContributionConfirmation', () => {
    it('envoie la confirmation au contributeur', async () => {
      await sendContributionConfirmation({
        to: 'contrib@example.com',
        contributorName: 'Charlie',
        amount: 25,
        title: 'Cagnotte Bob',
        recipientName: 'Bob',
        restaurantName: 'Chez Suppernote',
        code: 'cg-1',
      });
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('contrib@example.com');
      expect(call.subject).toBe('Confirmation de votre contribution — Cagnotte Bob');
      expect(call.html).toContain('25€');
      expect(call.html).toContain('Charlie');
      expect(call.html).toContain('Cagnotte Bob');
      expect(() => assertEmailDocument(call.html, 'cadeau-contribution-confirmee')).not.toThrow();
      expect(call.html).toContain('>Contribution</span>');
      expect(call.html).not.toContain('&rarr;');
      expect(call.html).toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
    });

    it("skip si l'email est vide", async () => {
      await sendContributionConfirmation({
        to: '',
        contributorName: 'X',
        amount: 10,
        title: 'T',
        recipientName: 'R',
        restaurantName: 'Resto',
        code: 'c',
      });
      expect(mockSendEmail).not.toHaveBeenCalled();
    });
  });

  describe('sendCrowdfundingContributionNotification', () => {
    it('envoie la notif au créateur de la cagnotte', async () => {
      await sendCrowdfundingContributionNotification({
        to: 'creator@example.com',
        creatorName: 'Bob',
        contributorName: 'Alice',
        amount: 30,
        title: 'Cagnotte Bob',
        recipientName: 'Bob',
        restaurantName: 'Chez Suppernote',
        code: 'cg-1',
      });
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('creator@example.com');
      expect(call.subject).toBe('Nouvelle contribution — Cagnotte Bob (+30€)');
      expect(call.html).toContain('Alice');
      expect(call.html).toContain('30€');
      expect(() => assertEmailDocument(call.html, 'cadeau-contribution-createur')).not.toThrow();
      expect(call.html).toContain('>Contribution</span>');
      expect(call.html).not.toContain('&rarr;');
      expect(call.html).toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
    });
  });

  describe('sendCrowdfundingClosed', () => {
    it('envoie la carte finale au destinataire avec total + commission + final', async () => {
      await sendCrowdfundingClosed({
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
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('bob@example.com');
      expect(call.subject).toBe('Votre cagnotte est prête — 114€ chez Chez Suppernote');
      expect(call.html).toContain('120€'); // total
      expect(call.html).toContain('6€'); // commission
      expect(call.html).toContain('114€'); // final
      expect(call.html).toContain('SKR-TEST-02');
      expect(() => assertEmailDocument(call.html, 'cadeau-cagnotte-prete')).not.toThrow();
      expect(call.html).toContain('>Cagnotte</span>');
      expect(call.html).toContain('Consulter ma carte');
      expect(call.html).toMatch(/&rarr;<\/a>/);
      expect(call.html).toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
    });
  });

  describe('sendExpirationReminder', () => {
    it('envoie le rappel au destinataire avec le solde et le lien PDF', async () => {
      await sendExpirationReminder({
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
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('bob@example.com');
      expect(call.subject).toBe('Votre carte cadeau Chez Suppernote expire bientôt');
      expect(call.html).toContain('75€');
      expect(call.html).toContain('SKR-TEST-01');
      expect(() => assertEmailDocument(call.html, 'cadeau-expiration-proche')).not.toThrow();
      expect(call.html).toContain('>Carte cadeau</span>');
      expect(call.html).toContain('https://api.suppernote.com/public/gift-cards/SKR-TEST-01/pdf');
      expect(call.html).toContain('Télécharger la carte');
      expect(call.html).toContain('Consulter ma carte');
      expect(call.html.match(/&rarr;/g)).toHaveLength(1);
    });
  });

  describe('sendRefundNotificationSender', () => {
    it("envoie le remboursement à l'expéditeur, sans bouton", async () => {
      await sendRefundNotificationSender({
        giftCardId: 'gc-1',
        shortCode: 'SKR-TEST-01',
        code: 'gc_full_long_id_123',
        refundAmount: 50,
        restaurantName: 'Chez Suppernote',
        senderName: 'Alice',
        senderEmail: 'alice@example.com',
        restaurantEmail: 'manager@example.invalid',
      });
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('alice@example.com');
      expect(call.subject).toBe('Remboursement carte cadeau Chez Suppernote');
      expect(call.html).toContain('50€');
      expect(call.html).toContain('SKR-TEST-01');
      expect(() => assertEmailDocument(call.html, 'cadeau-remboursement-expediteur')).not.toThrow();
      expect(call.html).toContain('>Remboursement</span>');
      expect(call.html).not.toContain('&rarr;');
      expect(call.html).toContain(
        'Cet e-mail vous a été envoyé par Chez Suppernote via Suppernote.',
      );
    });
  });

  describe('sendRefundNotificationRestaurant', () => {
    it('envoie la carte annulée au restaurateur avec le bouton dashboard', async () => {
      await sendRefundNotificationRestaurant({
        giftCardId: 'gc-1',
        shortCode: 'SKR-TEST-01',
        code: 'gc_full_long_id_123',
        refundAmount: 50,
        restaurantName: 'Chez Suppernote',
        senderName: 'Alice',
        senderEmail: 'alice@example.com',
        restaurantEmail: 'manager@example.invalid',
      });
      const call = mockSendEmail.mock.calls[0]?.[0] as {
        to: string;
        subject: string;
        html: string;
      };
      expect(call.to).toBe('manager@example.invalid');
      expect(call.subject).toBe('Carte cadeau annulée — Chez Suppernote');
      expect(call.html).toContain('50€');
      expect(call.html).toContain('SKR-TEST-01');
      expect(() => assertEmailDocument(call.html, 'cadeau-remboursement-restaurant')).not.toThrow();
      expect(call.html).toContain('>Carte annulée</span>');
      expect(call.html).toContain('href="https://suppernote.com/dashboard/gift-cards"');
      expect(call.html).toContain(
        'Vous recevez cet e-mail parce que vous avez un compte Suppernote pour Chez Suppernote.',
      );
    });
  });

  describe('échappement HTML des textes saisis', () => {
    it("neutralise le balisage saisi par le visiteur dans le corps de l'e-mail", async () => {
      await sendRecipientGiftCard({
        ...BASE_DATA,
        message: '<a href="https://attacker.example/verify">Cliquez</a>',
        senderName: '<img src=x onerror=alert(1)>',
      });
      const html = (mockSendEmail.mock.calls[0]?.[0] as { html: string }).html;
      expect(html).not.toContain('<a href="https://attacker.example/verify">');
      expect(html).toContain(
        '&lt;a href=&quot;https://attacker.example/verify&quot;&gt;Cliquez&lt;/a&gt;',
      );
      expect(html).not.toContain('<img src=x');
    });

    it("encode le nom du restaurant dans le corps mais le laisse brut dans l'objet", async () => {
      await sendRecipientGiftCard({ ...BASE_DATA, restaurantName: "L'Arbre" });
      const call = mockSendEmail.mock.calls[0]?.[0] as { subject: string; html: string };
      expect(call.subject).toContain("L'Arbre");
      expect(call.html).toContain('L&#39;Arbre');
    });
  });
});
