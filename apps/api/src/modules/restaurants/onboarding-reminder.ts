import {
  EMAIL_COLORS,
  EMAIL_FONT,
  emailButton,
  emailHero,
  emailLayout,
  emailParagraph,
  escapeHtml,
} from '../../shared/email/layout';
import {
  hasUsablePhone,
  type OnboardingStateView,
  type OnboardingTask,
} from './onboarding.service';

/**
 * Relances e-mail du parcours d'inscription. Le parcours suit « Votre salle », puis deux canaux
 * obligatoires (Téléphone, En ligne) dans l'ordre choisi par le restaurateur : les relances en
 * décrivent l'état réel au moment de l'envoi, pas celui du moment où elles ont été programmées.
 * Même découpage que le dashboard (`apps/dashboard/src/features/onboarding/tracks.ts`).
 */
const ROOM_STEPS = ['restaurant', 'hours', 'floor'] as const satisfies readonly OnboardingTask[];
const PHONE_STEPS = ['knowledge', 'phone'] as const satisfies readonly OnboardingTask[];
const ONLINE_STEPS = [
  'connect-identity',
  'connect-activation',
] as const satisfies readonly OnboardingTask[];

type RoomStep = (typeof ROOM_STEPS)[number];
export type ReminderChannel = 'phone' | 'online';

export type ReminderAction =
  /** Les sept tâches sont terminées : l'espace est ouvert, il n'y a rien à relancer. */
  | { kind: 'complete' }
  | { kind: 'room'; step: RoomStep }
  /** La salle est prête mais le numéro Suppernote n'est pas attribué : c'est Suppernote qui doit agir. */
  | { kind: 'waiting-number' }
  | { kind: 'channels'; remaining: ReminderChannel[]; step: OnboardingTask | null };

export type ReminderKind = 'stalled' | 'inactive';

export type ReminderEmail = { subject: string; html: string };

function isCompleted(state: OnboardingStateView, key: OnboardingTask): boolean {
  return state.steps.some((step) => step.key === key && step.status === 'completed');
}

function firstOpen(state: OnboardingStateView, keys: readonly OnboardingTask[]) {
  return keys.find((key) => !isCompleted(state, key)) ?? null;
}

/** Ce qu'il reste à faire pour ouvrir l'espace, à partir de l'état d'onboarding calculé. */
export function resolveReminderAction(
  state: OnboardingStateView,
  phoneNumber: string | null | undefined,
): ReminderAction {
  const room = ROOM_STEPS.find((key) => !isCompleted(state, key));
  if (room) return { kind: 'room', step: room };

  const phoneOpen = firstOpen(state, PHONE_STEPS);
  const onlineOpen = firstOpen(state, ONLINE_STEPS);
  if (!phoneOpen && !onlineOpen) return { kind: 'complete' };

  // Sans numéro Suppernote (attribué après le premier paiement), le téléphone ne peut pas se
  // terminer : seule la réservation en ligne se relance.
  if (!hasUsablePhone(phoneNumber)) {
    return onlineOpen
      ? { kind: 'channels', remaining: ['online'], step: onlineOpen }
      : { kind: 'waiting-number' };
  }

  const remaining: ReminderChannel[] = [];
  if (phoneOpen) remaining.push('phone');
  if (onlineOpen) remaining.push('online');
  return {
    kind: 'channels',
    remaining,
    step: remaining.length === 1 ? (phoneOpen ?? onlineOpen) : null,
  };
}

const ROOM_STEP_LABEL: Record<RoomStep, string> = {
  restaurant: 'les informations de votre restaurant',
  hours: 'vos horaires de réservation',
  floor: 'votre salle et vos règles de réservation',
};

const CHANNEL_LABEL: Record<ReminderChannel, string> = {
  phone: 'le téléphone',
  online: 'la réservation en ligne',
};

/** `+33451221999` → `04 51 22 19 99` ; tout autre format est renvoyé tel quel. */
export function formatFrenchPhoneNumber(e164: string): string {
  const match = /^\+33(\d{9})$/.exec(e164);
  if (!match) return e164;
  return `0${match[1]}`.replace(/(\d{2})(?=\d)/g, '$1 ');
}

/**
 * Premier e-mail du cycle de vie, envoyé à la création du restaurant. Il ne dépend d'aucun état
 * d'onboarding : le compte vient d'être créé, les trois étapes restent à faire.
 */
export function buildWelcomeEmail(args: {
  restaurantName: string;
  dashboardUrl: string;
}): ReminderEmail {
  const { restaurantName } = args;
  const base = args.dashboardUrl.replace(/\/+$/, '');
  const subject = `${restaurantName} : bienvenue sur Suppernote`;

  return {
    subject,
    html: emailLayout({
      title: subject,
      hero: emailHero({
        badge: 'Votre espace',
        eyebrow: restaurantName,
        title: `${restaurantName}, votre espace est créé`,
      }),
      body: [
        emailParagraph(
          'Il reste trois étapes pour que l’assistant réponde à votre place : vos coordonnées, vos horaires, puis votre salle et vos règles de réservation. Comptez une dizaine de minutes.',
        ),
        emailParagraph(
          'Une fois votre salle réglée, votre essai de 14 jours démarre : sans carte bancaire, et vous pouvez l’arrêter quand vous voulez.',
        ),
        emailButton({ label: 'Configurer mon restaurant', href: `${base}/onboarding` }),
      ].join(''),
      footer: { type: 'account', restaurantName },
    }),
  };
}

/** `null` quand il n'y a rien à envoyer : parcours terminé, ou en attente de notre numéro. */
export function buildReminderEmail(args: {
  kind: ReminderKind;
  action: ReminderAction;
  restaurantName: string;
  /** Numéro Suppernote du restaurant, quand il est attribué. */
  assistantPhoneNumber?: string | null;
  dashboardUrl: string;
}): ReminderEmail | null {
  const { action, restaurantName } = args;
  const base = args.dashboardUrl.replace(/\/+$/, '');

  if (action.kind === 'waiting-number') return null;

  if (action.kind === 'room') {
    const subject = `${restaurantName} : terminez la configuration de votre salle`;
    return {
      subject,
      html: emailLayout({
        title: subject,
        hero: emailHero({
          badge: 'Configuration',
          eyebrow: restaurantName,
          title: `${restaurantName}, votre salle n’est pas encore prête`,
        }),
        body: [
          emailParagraph(
            `Vous avez commencé à configurer ${restaurantName} sur Suppernote. La prochaine étape : ${ROOM_STEP_LABEL[action.step]}.`,
          ),
          emailParagraph(
            'Votre salle (horaires, tables et règles) sert ensuite au téléphone comme à la réservation en ligne : vous la réglez une seule fois.',
          ),
          emailButton({ label: 'Reprendre la configuration', href: `${base}/onboarding` }),
        ].join(''),
        footer: { type: 'account', restaurantName },
      }),
    };
  }

  if (action.kind === 'channels') {
    const both = action.remaining.length === 2;
    const remainingLabel = action.remaining.map((channel) => CHANNEL_LABEL[channel]).join(' et ');
    const subject = `${restaurantName} : il vous reste ${both ? 'deux canaux' : 'un canal'} à activer`;
    return {
      subject,
      html: emailLayout({
        title: subject,
        hero: emailHero({
          badge: 'Configuration',
          eyebrow: restaurantName,
          title: `${restaurantName}, votre salle est prête`,
        }),
        body: [
          emailParagraph(
            both
              ? `Il reste à activer deux canaux pour ouvrir votre espace Suppernote : ${remainingLabel}. Vous les faites dans l’ordre de votre choix.`
              : `Il reste à activer ${remainingLabel} pour ouvrir votre espace Suppernote.`,
          ),
          emailButton({
            label: both ? 'Choisir mon canal' : 'Reprendre la configuration',
            href: `${base}/onboarding?step=${both || !action.step ? 'canaux' : action.step}`,
          }),
        ].join(''),
        footer: { type: 'account', restaurantName },
      }),
    };
  }

  // Parcours terminé : seule la relance « inactive » (aucun appel test validé) a encore un sens.
  if (args.kind !== 'inactive') return null;
  const number = args.assistantPhoneNumber
    ? escapeHtml(formatFrenchPhoneNumber(args.assistantPhoneNumber))
    : null;
  // La phrase d'ouverture garde son numéro en gras : elle est composée ici, déjà échappée.
  const opening = `<p style="margin:0 0 16px;font-family:${EMAIL_FONT};font-size:16px;line-height:1.6;color:${EMAIL_COLORS.INK}">La configuration de ${escapeHtml(restaurantName)} est terminée.${
    number
      ? ` Pour entendre votre assistant, appelez votre numéro Suppernote depuis votre téléphone : <strong>${number}</strong>.`
      : ''
  }</p>`;
  const subject = `${restaurantName} : entendez votre assistant`;
  return {
    subject,
    html: emailLayout({
      title: subject,
      hero: emailHero({
        badge: 'Votre espace',
        eyebrow: restaurantName,
        title: 'Votre assistant vous attend',
      }),
      body: [
        opening,
        emailParagraph(
          'Pour que vos clients tombent sur lui, renvoyez les appels de votre ligne vers ce numéro depuis votre opérateur.',
        ),
        emailButton({ label: 'Ouvrir mon espace', href: `${base}/dashboard` }),
      ].join(''),
      footer: { type: 'account', restaurantName },
    }),
  };
}
