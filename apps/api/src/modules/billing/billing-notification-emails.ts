/**
 * E-mails de fin d'essai et de service suspendu. Ils partent du bilan réel de l'essai (appels
 * décrochés, réservations prises) : le restaurateur voit ce qu'il garde ou ce qu'il perd, pas un
 * simple rappel de paiement.
 *
 * Le document passe par le gabarit partagé (`shared/email/layout`) : en-tête de marque, bouton
 * pilule et pied de compte communs. Le compte à rebours et les chiffres de l'essai restent des
 * blocs locaux, posés dans l'en-tête et le corps du message.
 */

import {
  EMAIL_COLORS,
  EMAIL_FONT,
  emailButton,
  emailHero,
  emailLayout,
  emailNote,
  emailSectionLabel,
  emailStatPanel,
  escapeHtml,
} from '../../shared/email/layout';

export type BillingNotificationKind = 'trial-ending' | 'trial-last-day' | 'service-suspended';

/** Activité de Suppernote pour le restaurant depuis le début de l'essai ou de l'abonnement. */
export type ActivityRecap = {
  /** Appels reçus par l'assistant. */
  calls: number;
  /** Réservations prises (hors annulées), tous canaux. */
  reservations: number;
  /** Couverts de ces réservations. */
  covers: number;
  /** Réservations prises au téléphone par l'assistant. */
  phoneReservations: number;
};

export type BillingEmail = { subject: string; html: string };

const TRIAL_TOTAL_DAYS = 14;
const DAY_MS = 86_400_000;

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count.toLocaleString('fr-FR')} ${count > 1 ? pluralForm : singular}`;
}

function formatDate(date: Date, withWeekday = true): string {
  return date.toLocaleDateString('fr-FR', {
    ...(withWeekday ? { weekday: 'long' } : {}),
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Paris',
  });
}

/** Résumé en une phrase, ou `null` quand l'assistant n'a encore reçu aucun appel. */
function recapSentence(recap: ActivityRecap): string | null {
  if (recap.calls === 0) return null;
  const calls = plural(recap.calls, 'appel', 'appels');
  if (recap.reservations === 0) return `Suppernote a décroché ${calls} pour vous.`;
  const reservations = plural(recap.reservations, 'réservation', 'réservations');
  const covers = plural(recap.covers, 'couvert', 'couverts');
  return `Suppernote a décroché ${calls} et pris ${reservations} pour vous (${covers}).`;
}

/** Le bilan chiffré de l'essai, dans le panneau de statistiques du gabarit. */
function recapFigures(recap: ActivityRecap): string {
  return emailStatPanel([
    { value: recap.calls, label: 'Appels décrochés' },
    { value: recap.reservations, label: 'Réservations prises' },
    { value: recap.covers, label: 'Couverts réservés' },
  ]);
}

/**
 * Compte à rebours et frise des 14 jours d'essai. Le gabarit ne porte que la marque, le badge et
 * le titre : ces deux éléments propres à la facturation prolongent son en-tête sombre.
 */
function trialCountdown(daysLeft: number, unitOverride?: string): string {
  const today = Math.min(TRIAL_TOTAL_DAYS, Math.max(1, TRIAL_TOTAL_DAYS - daysLeft + 1));
  const cells = Array.from({ length: TRIAL_TOTAL_DAYS }, (_, index) => {
    const day = index + 1;
    const color =
      day < today ? '#5c5852' : day === today ? EMAIL_COLORS.CREAM : EMAIL_COLORS.NIGHT_LINE;
    const gap =
      day < TRIAL_TOTAL_DAYS ? `<td width="4" style="font-size:0;line-height:0">&nbsp;</td>` : '';
    return `<td height="6" style="height:6px;background:${color};border-radius:6px;font-size:0;line-height:0">&nbsp;</td>${gap}`;
  }).join('');
  const unit =
    unitOverride ??
    (daysLeft <= 0
      ? 'jour restant :<br>c’est aujourd’hui'
      : `${daysLeft > 1 ? 'jours' : 'jour'}<br>d’essai restant${daysLeft > 1 ? 's' : ''}`);

  return `<tr><td style="background:${EMAIL_COLORS.NIGHT};padding:0 32px 32px">
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 4px"><tr>
      <td valign="bottom" style="font-family:${EMAIL_FONT};font-size:76px;font-weight:800;line-height:0.9;letter-spacing:-3px;color:${EMAIL_COLORS.CREAM}">${Math.max(0, daysLeft)}</td>
      <td valign="bottom" style="padding:0 0 9px 12px;font-family:${EMAIL_FONT};font-size:17px;font-weight:600;line-height:1.25;color:${EMAIL_COLORS.NIGHT_MUTED}">${unit}</td>
    </tr></table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px">
      <tr>${cells}</tr>
    </table>
  </td></tr>`;
}

/** Espace vertical entre deux blocs du corps. */
function sectionBreak(height: number): string {
  return `<div style="height:${height}px;line-height:${height}px">&nbsp;</div>`;
}

/**
 * Compte sans numéro Suppernote (attribué après le premier paiement) : aucun de ces e-mails ne
 * parle de renvoi ni d'appels.
 */
function noNumberEmail(args: {
  restaurantName: string;
  dashboardUrl: string;
  subject: string;
  title: string;
  lead: string;
  cta: { label: string; path: string };
}): BillingEmail {
  const base = args.dashboardUrl.replace(/\/+$/, '');
  const logoUrl = `${base}/apple-touch-icon.png`;
  return {
    subject: args.subject,
    html: emailLayout({
      title: args.subject,
      preheader: args.lead,
      hero: emailHero({
        logoUrl,
        badge: 'Abonnement',
        eyebrow: args.restaurantName,
        title: args.title,
        lead: args.lead,
      }),
      body: [
        emailNote({
          title: 'Sans carte, rien n’est prélevé',
          text: 'Votre espace passe en lecture seule et les réservations en ligne se ferment. Vos réservations déjà prises, vos réglages, votre salle et votre fichier client sont conservés.',
        }),
        sectionBreak(12),
        emailNote({
          title: 'Et le téléphone ?',
          text: 'Votre numéro Suppernote vous est attribué après votre premier paiement. L’assistant peut alors prendre vos appels.',
        }),
        emailButton({ label: args.cta.label, href: `${base}${args.cta.path}` }),
      ].join(''),
      footer: { type: 'none' },
      logoUrl,
    }),
  };
}

export function buildTrialEndingEmail(args: {
  restaurantName: string;
  trialEndsAt: Date;
  recap: ActivityRecap;
  dashboardUrl: string;
  now?: Date;
  numberAfterPayment?: boolean;
}): BillingEmail {
  if (args.numberAfterPayment) {
    const endsOn = formatDate(args.trialEndsAt);
    return noNumberEmail({
      ...args,
      subject: `${args.restaurantName} : votre essai Suppernote se termine ${endsOn}`,
      title: 'Votre essai touche à sa fin',
      lead: `Ajoutez une carte pour continuer après le ${endsOn}.`,
      cta: { label: 'Ajouter ma carte', path: '/dashboard/settings#settings-plan' },
    });
  }
  const base = args.dashboardUrl.replace(/\/+$/, '');
  const logoUrl = `${base}/apple-touch-icon.png`;
  const endsOn = formatDate(args.trialEndsAt);
  const endsOnShort = formatDate(args.trialEndsAt, false);
  const recap = recapSentence(args.recap);
  const subject = `${args.restaurantName} : votre essai Suppernote se termine ${endsOn}`;
  // Stripe warns three days ahead, but a retried job can leave later: count from the real end.
  const daysLeft = Math.max(
    0,
    Math.ceil((args.trialEndsAt.getTime() - (args.now ?? new Date()).getTime()) / DAY_MS),
  );
  const cta = emailButton({
    label: 'Ajouter ma carte',
    href: `${base}/dashboard/settings#settings-plan`,
    reassurance: `Aucun prélèvement avant le ${endsOnShort} · Sans engagement en mensuel`,
  });

  if (!recap) {
    // Aucun appel en 11 jours : le plus probable est un renvoi de ligne pas encore activé.
    return {
      subject,
      html: emailLayout({
        title: subject,
        preheader:
          'Votre numéro Suppernote n’a encore reçu aucun appel : vérifiez le renvoi de votre ligne.',
        hero:
          emailHero({
            logoUrl,
            badge: 'Essai gratuit',
            eyebrow: args.restaurantName,
            title: 'Votre assistant attend son premier appel',
            lead: `Votre essai se termine ${endsOn}, et votre numéro Suppernote n’a encore reçu aucun appel.`,
          }) + trialCountdown(daysLeft),
        body: [
          emailSectionLabel('À faire maintenant'),
          emailNote({
            title: 'Activez le renvoi de votre ligne',
            text: 'Le plus souvent, le renvoi de votre numéro vers Suppernote n’est pas encore activé. Une fois fait, l’assistant décroche à votre place pendant le service, dès le premier appel.',
          }),
          cta,
        ].join(''),
        footer: { type: 'account', restaurantName: args.restaurantName },
        logoUrl,
      }),
    };
  }

  return {
    subject,
    html: emailLayout({
      title: subject,
      preheader: `${recap} Ajoutez une carte pour que l’assistant continue après le ${endsOnShort}.`,
      hero:
        emailHero({
          logoUrl,
          badge: 'Essai gratuit',
          eyebrow: args.restaurantName,
          title: 'Votre essai touche à sa fin',
          lead: `Ajoutez une carte pour que l’assistant continue de répondre à vos clients après le ${endsOn}.`,
        }) + trialCountdown(daysLeft),
      body: [
        emailSectionLabel('Ce que Suppernote a fait pour vous'),
        recapFigures(args.recap),
        cta,
        `<p style="margin:22px 0 0;padding-top:20px;border-top:1px solid ${EMAIL_COLORS.LINE};font-family:${EMAIL_FONT};font-size:14px;line-height:1.6;color:${EMAIL_COLORS.MUTED};text-align:center">Sans carte, l’assistant cessera de décrocher le ${escapeHtml(endsOnShort)} : pensez alors à désactiver le renvoi de votre ligne vers Suppernote. Vos réglages restent conservés.</p>`,
      ].join(''),
      footer: { type: 'account', restaurantName: args.restaurantName },
      logoUrl,
    }),
  };
}

export function buildTrialLastDayEmail(args: {
  restaurantName: string;
  trialEndsAt: Date;
  dashboardUrl: string;
  numberAfterPayment?: boolean;
}): BillingEmail {
  if (args.numberAfterPayment) {
    return noNumberEmail({
      ...args,
      subject: `${args.restaurantName} : votre essai se termine demain`,
      title: 'Votre essai se termine demain',
      lead: `Fin de l’essai : ${formatDate(args.trialEndsAt)}. Ajoutez une carte pour continuer.`,
      cta: { label: 'Ajouter une carte', path: '/dashboard/settings#settings-plan' },
    });
  }
  const base = args.dashboardUrl.replace(/\/+$/, '');
  const logoUrl = `${base}/apple-touch-icon.png`;
  const endsOn = formatDate(args.trialEndsAt);
  const endsOnShort = formatDate(args.trialEndsAt, false);
  const subject = `${args.restaurantName} : votre essai se termine demain`;

  return {
    subject,
    html: emailLayout({
      title: subject,
      preheader: `Votre essai se termine demain, le ${endsOnShort}. Ajoutez une carte pour continuer.`,
      hero:
        emailHero({
          logoUrl,
          badge: 'Essai gratuit',
          eyebrow: args.restaurantName,
          title: 'Votre essai se termine demain',
          lead: `Fin de l’essai : ${endsOn}.`,
        }) + trialCountdown(1, 'jour restant'),
      body: [
        emailSectionLabel('Ce qui s’arrête'),
        emailNote({
          title: 'Suppernote ne prend plus les réservations par téléphone',
          text: 'À la fin de l’essai, l’assistant ne prend plus les réservations. Si votre ligne reste renvoyée vers Suppernote, les appels sont transférés vers votre ligne de restaurant pendant 7 jours.',
        }),
        sectionBreak(12),
        emailNote({
          title: 'Votre ligne est-elle renvoyée vers Suppernote ?',
          text: 'Après l’arrêt, les appels reçus par Suppernote sont transférés vers votre ligne de restaurant pendant 7 jours. En cas d’échec du transfert ou après ces 7 jours, vos clients entendent un court message leur demandant de rappeler un peu plus tard. Si vous ne souhaitez pas continuer, désactivez le renvoi chez votre opérateur pour que vos clients vous joignent directement.',
          accent: EMAIL_COLORS.ALERT,
        }),
        sectionBreak(12),
        emailNote({
          title: 'Tout est conservé',
          text: 'Vos réservations déjà prises, vos réglages, votre salle et votre fichier client sont conservés. Réactivation immédiate.',
        }),
        emailButton({
          label: 'Ajouter une carte',
          href: `${base}/dashboard/settings#settings-plan`,
          reassurance: `Votre essai se termine le ${endsOnShort}.`,
        }),
      ].join(''),
      // Un seul lien d'action dans cet e-mail : pas de navigation dans le pied de page.
      footer: { type: 'none' },
      logoUrl,
    }),
  };
}

export function buildServiceSuspendedEmail(args: {
  restaurantName: string;
  /** L'abonnement s'est terminé à la fin de l'essai (et non après une résiliation). */
  endedFromTrial: boolean;
  recap: ActivityRecap;
  dashboardUrl: string;
  numberAfterPayment?: boolean;
}): BillingEmail {
  if (args.numberAfterPayment) {
    return noNumberEmail({
      ...args,
      subject: `${args.restaurantName} : vos réservations en ligne sont fermées`,
      title: 'Vos réservations en ligne sont fermées',
      lead: `${args.endedFromTrial ? 'Votre essai gratuit' : 'Votre abonnement Suppernote'} est terminé. Votre espace est en lecture seule.`,
      cta: { label: 'Choisir ma formule', path: '/pricing' },
    });
  }
  const base = args.dashboardUrl.replace(/\/+$/, '');
  const logoUrl = `${base}/apple-touch-icon.png`;
  const recap = recapSentence(args.recap);
  const ended = args.endedFromTrial
    ? 'Votre essai gratuit est terminé'
    : 'Votre abonnement Suppernote est terminé';
  const period = args.endedFromTrial ? 'votre essai' : 'votre abonnement';
  const subject = `${args.restaurantName} : Suppernote ne prend plus les réservations par téléphone`;

  return {
    subject,
    html: emailLayout({
      title: subject,
      preheader: `${ended}. Vos réservations déjà prises, vos réglages, votre salle et votre fichier client sont conservés.`,
      hero: emailHero({
        logoUrl,
        badge: 'Assistant en pause',
        badgeDot: EMAIL_COLORS.ALERT,
        eyebrow: args.restaurantName,
        title: 'Suppernote ne prend plus les réservations par téléphone',
        lead: `${ended} : l’assistant de réservation ne prend plus les réservations. Les appels renvoyés sont transférés vers votre ligne pendant 7 jours.`,
      }),
      body: [
        ...(recap
          ? [
              emailSectionLabel(`Pendant ${period}, voici ce qu’il a fait pour vous`),
              recapFigures(args.recap),
              sectionBreak(16),
            ]
          : []),
        emailNote({
          title: 'Votre ligne est-elle encore renvoyée vers Suppernote ?',
          text: 'Pendant les 7 jours suivant la fin de votre abonnement, les appels renvoyés vers Suppernote sont transférés vers votre ligne de restaurant. Si le transfert échoue ou après ces 7 jours, vos clients entendent un court message indiquant que la prise de réservation par téléphone est momentanément indisponible et leur demandant de rappeler un peu plus tard. Si vous ne souhaitez pas continuer, désactivez le renvoi chez votre opérateur pour que vos clients vous joignent directement.',
          accent: EMAIL_COLORS.ALERT,
        }),
        sectionBreak(12),
        emailNote({
          title: 'Tout est conservé',
          text: 'Vos réservations déjà prises, vos réglages, votre salle et votre fichier client sont conservés. Réactivation immédiate, sans rien reconfigurer.',
        }),
        emailButton({
          label: 'Réactiver mon assistant',
          href: `${base}/pricing`,
          reassurance: 'Reprise immédiate · Sans engagement en mensuel',
        }),
      ].join(''),
      // Un seul lien d'action dans cet e-mail : pas de navigation dans le pied de page.
      footer: { type: 'none' },
      logoUrl,
    }),
  };
}
