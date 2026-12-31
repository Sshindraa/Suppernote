import type { staleInvitation } from '@suppernote/shared';
import { toZonedInput } from '@/lib/zoned-time';

export type MarketingChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

export type Segment = {
  id: string;
  name: string;
  definitionVersion: number;
  systemKey?: string | null;
  isSystem: boolean;
  systemDescription?: string | null;
  lastCount?: number | null;
};

export type AudiencePreview = {
  channel: MarketingChannel;
  audienceVersion: number;
  candidateCount: number;
  eligibleCount: number;
  excludedByReason: Record<string, number>;
  sample: Array<{ id: string; name: string | null; isVip: boolean; inclusionReason: string }>;
};

export type CampaignPreview = {
  campaign: {
    id: string;
    name: string;
    objective: string;
    channel: MarketingChannel;
    status: string;
    subject: string | null;
    bodyTemplate: string;
    scheduledAt: string | null;
    timezone: string;
  };
  audience: { captured: number; eligible: number; sampleCustomer: string | null };
  /** `html` : l'e-mail tel qu'il partira. */
  render: {
    subject: string | null;
    body: string;
    html?: string | null;
    usedFallbackCustomer: boolean;
  };
  /** Mentions qui contredisent le service annoncé, titre de l'e-mail compris. */
  stale?: ReturnType<typeof staleInvitation>;
  usage: {
    category: 'SMS_SEGMENTS' | 'WHATSAPP_MESSAGES' | 'EMAIL_MESSAGES';
    unitsPerMessage: number;
    totalUnits: number;
    encoding: 'gsm7' | 'ucs2' | 'message';
  };
  costEstimate: {
    amount: number | string | null;
    currency: string;
    status: string;
    reason: string;
    tariffId?: string;
    pricePerUnit?: string;
  };
};

export type SavedCampaign = {
  id: string;
  name: string;
  objective: string;
  channel: MarketingChannel;
  status: string;
  segmentId: string | null;
  subject: string | null;
  bodyTemplate: string;
  timezone: string;
  scheduledAt: string | null;
  audienceCount: number;
  targetServiceStart?: string | null;
  targetServiceEnd?: string | null;
  /** La présentation de la maison enregistrée avec la campagne. */
  house?: unknown;
};

export type CampaignTestPreview = {
  mode: 'DRY_RUN';
  providerContacted: false;
  recipient: 'MANAGER';
  reason: string;
  preview: CampaignPreview;
};

export const CHANNEL_LABELS: Record<MarketingChannel, string> = {
  SMS: 'SMS',
  EMAIL: 'E-mail',
  WHATSAPP: 'WhatsApp',
};

export function channelUsageLabel(category: CampaignPreview['usage']['category']): string {
  if (category === 'SMS_SEGMENTS') return 'segments SMS';
  if (category === 'WHATSAPP_MESSAGES') return 'messages WhatsApp';
  return 'emails';
}

/** Motifs d'exclusion de l'aperçu d'audience, en français. */
const EXCLUSION_LABELS: Record<string, string> = {
  NO_CONTACT: 'Sans coordonnées pour ce canal',
  NO_CONSENT: 'Consentement non recueilli',
  OPTED_OUT: 'Désinscrits',
  FREQUENCY_CAP: 'Déjà contactés récemment',
};

export function exclusionLabel(reason: string): string {
  if (reason.startsWith('SUPPRESSED:')) return 'Liste d’opposition';
  return EXCLUSION_LABELS[reason] ?? 'Autre motif';
}

export function encodingLabel(encoding: CampaignPreview['usage']['encoding']): string {
  if (encoding === 'gsm7') return 'SMS standard';
  if (encoding === 'ucs2') return 'SMS avec caractères spéciaux';
  return '1 message par destinataire';
}

export const MAX_BODY_LENGTH: Record<MarketingChannel, number> = {
  SMS: 918,
  WHATSAPP: 918,
  EMAIL: 10_000,
};

export const TIMEZONES: Array<[string, string]> = [
  ['Europe/Paris', 'Paris (métropole)'],
  ['Europe/Brussels', 'Bruxelles'],
  ['Europe/Zurich', 'Zurich'],
  ['Europe/London', 'Londres'],
  ['America/Martinique', 'Martinique'],
  ['America/Guadeloupe', 'Guadeloupe'],
  ['America/Cayenne', 'Guyane'],
  ['Indian/Reunion', 'La Réunion'],
  ['Indian/Mayotte', 'Mayotte'],
  ['Pacific/Tahiti', 'Polynésie française'],
  ['Pacific/Noumea', 'Nouvelle-Calédonie'],
];

export type Goal = 'service' | 'return' | 'menu' | 'custom';
export const GOALS = {
  service: 'Remplir un service',
  return: 'Faire revenir des clients',
  menu: 'Annoncer une occasion',
  custom: 'Écrire un message libre',
};

export type Meal = 'midi' | 'soir';
export type Service = { date: string; service: Meal };

/** Service noté sur la campagne. Le serveur découpe la journée à l'heure de Paris : midi part de 0 h. */
export function savedService(start: string | null | undefined): Service | null {
  if (!start) return null;
  const [date = '', time] = toZonedInput(new Date(start), 'Europe/Paris').split('T');
  return { date, service: time === '00:00' ? 'midi' : 'soir' };
}
export const SERVICE_ENDED =
  'Service passé. Choisissez un nouveau service et relisez le message avant de l’envoyer.';

/** Le service annoncé est passé : le serveur refuse l'envoi tant qu'un autre n'est pas choisi. */
export const serviceEnded = (end: string | null | undefined) =>
  !!end && new Date(end).getTime() <= Date.now();

const MONTHS =
  'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre';

/** Jours, dates et repas cités dans le message qui ne sont pas ceux du service annoncé. */
export function otherDates(text: string, { date, service }: Service): string[] {
  const at = new Date(date + 'T12:00:00');
  if (Number.isNaN(at.getTime())) return [];
  const weekday = at.toLocaleDateString('fr-FR', { weekday: 'long' });
  const day = at.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }).replace('1er', '1');
  const cited = text.toLowerCase();
  const found = [
    ...(cited.match(/(?:lun|mar|mercre|jeu|vendre|same)di|dimanche/g) ?? []).filter(
      (word) => word !== weekday,
    ),
    ...[...cited.matchAll(new RegExp(`(\\d{1,2})(?:er)?\\s+(${MONTHS})`, 'g'))]
      .filter(([, n, month]) => `${Number(n)} ${month}` !== day)
      .map(([match]) => match),
    ...(cited.match(service === 'midi' ? /dîner|soir(?![a-zé])/g : /déjeuner|midi/g) ?? []),
  ];
  return [...new Set(found)];
}

export const SERVICE_OVER = 'Les réservations pour ce service sont closes.';
export const NO_FLOOR_PLAN = 'Renseignez votre plan de salle : sans lui, l’invitation ne part pas.';

export type ServicePreview = {
  status: 'CAPACITY_UNKNOWN' | 'SERVICE_CLOSED' | 'SERVICE_FULL' | 'PLANNED';
  over?: boolean;
  freePlaces?: number;
  emptyPlaces?: number;
  excludedSameDay?: number;
  excludedNearby?: number;
  excludedByReason?: Record<string, number>;
  budgetExhausted?: boolean;
  audience?: number;
  sends?: number;
  costEstimate?: { amount: number | string | null };
};

export function serviceProblem(plan: ServicePreview) {
  if (plan.status === 'CAPACITY_UNKNOWN')
    return 'Renseignez la capacité de la salle pour ce service.';
  if (plan.status === 'SERVICE_CLOSED') return 'Le restaurant est fermé pour ce service.';
  if (plan.emptyPlaces === 0 && plan.status === 'PLANNED')
    return 'Ce service devrait se remplir sans relance.';
  if (plan.status === 'SERVICE_FULL')
    return plan.over ? SERVICE_OVER : 'Ce service est déjà complet.';
  if (plan.budgetExhausted) return 'Le budget de cette campagne est épuisé.';
  if (!plan.audience || plan.sends === 0)
    return 'Aucun client à contacter pour ce service. Essayez une autre date.';
  return '';
}

export function suggestion(goal: Goal, date: string, meal: Meal, channel: MarketingChannel) {
  const day = date
    ? new Date(date + 'T12:00:00').toLocaleDateString('fr-FR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      })
    : '';
  const mealName = meal === 'midi' ? 'déjeuner' : 'dîner';
  const when = day ? 'le ' + mealName + ' du ' + day : 'ce ' + mealName;
  const [subject, text] = {
    service: [
      'Une table pour ' + when + ' ?',
      'Nous serions ravis de vous accueillir pour ' + when + '. Vous serez des nôtres ?',
    ],
    return: [
      'Et si on se retrouvait ?',
      'Cela fait un moment ! Nous serions ravis de vous retrouver autour de notre table.',
    ],
    menu: [
      'Découvrez notre nouvelle carte',
      'La carte change au fil des saisons. Venez découvrir nos nouveaux plats !',
    ],
    custom: ['', ''],
  }[goal];
  const body = !text
    ? ''
    : channel === 'EMAIL'
      ? 'Bonjour «Prénom»,\n\n' + text + '\n\n«Lien de réservation»\n\nÀ bientôt,\n«Restaurant»'
      : '«Restaurant» — ' + text + ' «Lien de réservation»';
  return { subject, body, when };
}

export const FIELDS = {
  '«Prénom»': '{{customer.firstName}}',
  '«Nom»': '{{customer.name}}',
  '«Restaurant»': '{{restaurant.name}}',
  '«Lien de réservation»': '{{reservationLink}}',
};

const OPT_OUT = '{{unsubscribeUrl}}';

export function readable(text: string) {
  text = text.replace(/{{\s*([a-zA-Z][a-zA-Z0-9.]*)\s*}}/g, '{{$1}}');
  for (const [label, code] of Object.entries(FIELDS)) text = text.replaceAll(code, label);
  return text.replace(/STOP\s*:\s*\{\{unsubscribeUrl\}\}/gi, '').replaceAll(OPT_OUT, '');
}

export function serialize(text: string) {
  for (const [label, code] of Object.entries(FIELDS)) text = text.replaceAll(label, code);
  return text.trim();
}

export function withOptOut(body: string, channel: MarketingChannel) {
  return serialize(body) + (channel === 'EMAIL' ? '\n\n' : ' STOP : ') + OPT_OUT;
}

export function messageProblem(body: string, subject: string | null, channel: MarketingChannel) {
  if (subject !== null && !subject) return 'Ajoutez un objet à votre e-mail.';
  if (subject && subject.length > 200) return 'Raccourcissez l’objet à 200 caractères.';
  if (!body.trim()) return 'Rédigez votre message.';
  const content = serialize(body) + (subject ?? '');
  if (/\[[^\]]*\]/.test(content))
    return 'Remplacez les passages entre crochets avant de continuer.';
  if (/[{}«»]/.test(readable(content).replace(/«[^«»]+»/g, '')))
    return 'Vérifiez les champs de personnalisation du message.';
  if (withOptOut(body, channel).length > MAX_BODY_LENGTH[channel])
    return 'Votre message est trop long. Raccourcissez-le.';
  return '';
}
