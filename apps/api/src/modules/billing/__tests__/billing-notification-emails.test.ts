import { describe, expect, it } from 'vitest';
import { assertEmailDocument } from '../../../shared/email/__tests__/assert-email-document';
import {
  buildServiceSuspendedEmail,
  buildTrialEndingEmail,
  buildTrialLastDayEmail,
  type ActivityRecap,
} from '../billing-notification-emails';

const busy: ActivityRecap = { calls: 47, reservations: 18, covers: 52, phoneReservations: 15 };
const silent: ActivityRecap = { calls: 0, reservations: 0, covers: 0, phoneReservations: 0 };
const trialEndsAt = new Date('2026-10-30T10:00:00.000Z');

/** Le document respecte le gabarit partagé, sans logo embarqué en base64. */
function expectSharedLayout(html: string, label: string): void {
  expect(() => assertEmailDocument(html, label)).not.toThrow();
  expect(html).not.toContain('data:image');
}

describe('e-mail de fin d’essai', () => {
  it('fait le bilan de l’essai et mène à l’ajout de la carte', () => {
    const email = buildTrialEndingEmail({
      restaurantName: 'Le Bistrot',
      trialEndsAt,
      recap: busy,
      dashboardUrl: 'https://suppernote.com/',
      now: new Date('2026-10-27T10:00:00.000Z'),
    });
    expect(email.html).toContain('>3</td>');
    expect(email.html).toContain('d’essai restants');
    expect(email.html).toContain('src="https://suppernote.com/apple-touch-icon.png"');
    expect(email.html).toContain('Suppernote, le chef de rang digital de votre restaurant');
    expect(email.html).toContain('Il répond, il réserve, il organise votre salle.');
    expect(email.html).not.toContain('assistant téléphonique des restaurants');
    expect(email.html).toContain('>52</p>');
    expectSharedLayout(email.html, 'essai-j3-bilan');
    expect(email.subject).toBe(
      'Le Bistrot : votre essai Suppernote se termine vendredi 30 octobre',
    );
    expect(email.html).toContain(
      'Suppernote a décroché 47 appels et pris 18 réservations pour vous (52 couverts).',
    );
    expect(email.html).toContain('href="https://suppernote.com/dashboard/settings#settings-plan"');
    expect(email.html).toContain('Ajouter ma carte');
  });

  it('signale un renvoi de ligne probablement absent quand aucun appel n’est arrivé', () => {
    const email = buildTrialEndingEmail({
      restaurantName: 'Le Bistrot',
      trialEndsAt,
      recap: silent,
      dashboardUrl: 'https://suppernote.com',
    });
    expect(email.html).toContain('n’a encore reçu aucun appel');
    expect(email.html).toContain('renvoi de votre ligne');
    expectSharedLayout(email.html, 'essai-j3-aucun-appel');
  });

  it('accorde le singulier et échappe le nom du restaurant', () => {
    const email = buildTrialEndingEmail({
      restaurantName: 'Chez <Léa> & Co',
      trialEndsAt,
      recap: { calls: 1, reservations: 1, covers: 1, phoneReservations: 1 },
      dashboardUrl: 'https://suppernote.com',
    });
    expect(email.html).toContain(
      'Suppernote a décroché 1 appel et pris 1 réservation pour vous (1 couvert).',
    );
    expect(email.html).toContain('Chez &lt;Léa&gt; &amp; Co');
    expect(email.html).not.toContain('<Léa>');
    expect(email.html).toContain(
      '<title>Chez &lt;Léa&gt; &amp; Co : votre essai Suppernote se termine vendredi 30 octobre</title>',
    );
    expectSharedLayout(email.html, 'essai-j3-nom-echappe');
  });
});

describe('e-mail du dernier jour d’essai', () => {
  it('annonce ce qui s’arrête, les données conservées et un seul CTA pour ajouter une carte', () => {
    const email = buildTrialLastDayEmail({
      restaurantName: 'Le Bistrot',
      trialEndsAt,
      dashboardUrl: 'https://suppernote.com/',
    });

    expect(email.subject).toBe('Le Bistrot : votre essai se termine demain');
    expect(email.html).toContain('>1</td>');
    expect(email.html).toContain('jour restant</td>');
    expect(email.html).toContain('vendredi 30 octobre');
    expect(email.html).toContain('Suppernote ne prend plus les réservations par téléphone');
    expect(email.html).toContain('Votre ligne est-elle renvoyée vers Suppernote ?');
    expect(email.html).toContain(
      'En cas d’échec du transfert ou après ces 7 jours, vos clients entendent un court message leur demandant de rappeler un peu plus tard.',
    );
    expect(email.html).toContain(
      'Si vous ne souhaitez pas continuer, désactivez le renvoi chez votre opérateur pour que vos clients vous joignent directement.',
    );
    expect(email.html).toContain('Tout est conservé');
    expect(email.html).toContain(
      'Vos réservations déjà prises, vos réglages, votre salle et votre fichier client sont conservés.',
    );
    expect(email.html).toContain('Réactivation immédiate');
    expect(email.html).toContain('href="https://suppernote.com/dashboard/settings#settings-plan"');
    expect(email.html).toContain('Ajouter une carte');
    expect(email.html.match(/<a\b/g)).toHaveLength(1);
    expectSharedLayout(email.html, 'essai-j1-dernier-jour');
  });
});

describe('e-mail de service suspendu', () => {
  it('rappelle ce que l’essai a apporté et mène à la réactivation', () => {
    const email = buildServiceSuspendedEmail({
      restaurantName: 'Le Bistrot',
      endedFromTrial: true,
      recap: busy,
      dashboardUrl: 'https://suppernote.com',
    });
    expect(email.subject).toBe(
      'Le Bistrot : Suppernote ne prend plus les réservations par téléphone',
    );
    expect(email.html).toContain('Pendant votre essai, voici ce qu’il a fait pour vous');
    expect(email.html).toContain('>47</p>');
    expect(email.html).toContain('Votre essai gratuit est terminé');
    expect(email.html).toContain('href="https://suppernote.com/pricing"');
    expect(email.html).toContain('Suppernote ne prend plus les réservations par téléphone');
    expect(email.html).toContain(
      'les appels renvoyés vers Suppernote sont transférés vers votre ligne de restaurant',
    );
    expect(email.html).toContain('Si le transfert échoue ou après ces 7 jours');
    expect(email.html).toContain('court message');
    expect(email.html).toContain('désactivez le renvoi chez votre opérateur');
    expect(email.html).toContain(
      'Vos réservations déjà prises, vos réglages, votre salle et votre fichier client sont conservés.',
    );
    expect(email.html.match(/<a\b/g)).toHaveLength(1);
    expectSharedLayout(email.html, 'essai-termine-service-suspendu');
  });

  it('parle d’abonnement terminé après une résiliation', () => {
    const email = buildServiceSuspendedEmail({
      restaurantName: 'Le Bistrot',
      endedFromTrial: false,
      recap: silent,
      dashboardUrl: 'https://suppernote.com',
    });
    expect(email.html).toContain('Votre abonnement Suppernote est terminé');
    expect(email.html).not.toContain('Pendant votre');
    expectSharedLayout(email.html, 'abonnement-termine-service-suspendu');
  });
});

describe('essai sans numéro : aucun e-mail ne promet le téléphone', () => {
  const base = {
    restaurantName: 'Le Bistrot',
    trialEndsAt,
    recap: silent,
    dashboardUrl: 'https://suppernote.com',
    numberAfterPayment: true,
  };

  it.each([
    ['rappel', () => buildTrialEndingEmail(base)],
    ['dernier jour', () => buildTrialLastDayEmail(base)],
    ['service suspendu', () => buildServiceSuspendedEmail({ ...base, endedFromTrial: true })],
  ])('%s', (_nom, build) => {
    const email = build();
    expect(email.html + email.subject).not.toMatch(/renvoi|renvoy|transfér|décroch|par téléphone/);
    expect(email.html).toContain('après votre premier paiement');
    expect(email.html).toContain('lecture seule');
  });
});
