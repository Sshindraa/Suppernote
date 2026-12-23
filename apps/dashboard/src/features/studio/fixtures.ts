import type {
  StudioAccess,
  StudioAudience,
  StudioContext,
  StudioCreativeFacts,
  StudioPolicy,
  StudioServiceFacts,
} from './types';
import type { ServicePeriod } from './invitation';

export type StudioHouseKey = 'carmelo' | 'cantine';

export type StudioHouseProfile = {
  key: StudioHouseKey;
  id: string;
  name: string;
  colors: {
    paper: string;
    ink: string;
    accent: string;
    accentContrast: string;
    forest: string;
  };
  fonts: { display: string; body: string };
  defaultVisualId: 'affiche' | 'gravure' | 'assiette' | 'texte';
  licenseNote: string;
  defaultContent: {
    dishTitle: string;
    dishShort: string;
    subject: string;
    body: string;
    serviceLabel: string;
  };
  preferences: {
    preferredVisualId?: 'affiche' | 'gravure' | 'assiette' | 'texte' | null;
    avoidDiscounts: boolean;
  };
};

export const STUDIO_HOUSES: Record<StudioHouseKey, StudioHouseProfile> = {
  carmelo: {
    key: 'carmelo',
    id: 'demo-carmelo',
    name: 'Carmelo',
    colors: {
      paper: '#F5F0E6',
      ink: '#1F1B16',
      accent: '#C81020',
      accentContrast: '#F5F0E6',
      forest: '#2E4A3A',
    },
    fonts: { display: 'Georgia, "Times New Roman", serif', body: 'Inter, system-ui, sans-serif' },
    defaultVisualId: 'affiche',
    licenseNote:
      'Une invitation de cuisine italienne, directe, en français avec les noms de plats d’origine. Un seul sujet par support. L’illustration vermillon est acceptable pour les soirées. Pas de prix remisé, aucune urgence inventée.',
    defaultContent: {
      dishTitle: 'Tagliolini à la truffe blanche',
      dishShort: 'tagliolini à la truffe blanche',
      subject: 'Jeudi, la truffe blanche à la carte',
      body: 'Jeudi 10 décembre, nous servons nos tagliolini à la truffe blanche au dîner. Nous vous accueillons à partir de 19 h.',
      serviceLabel: 'Jeudi 10 décembre, le soir',
    },
    preferences: { avoidDiscounts: true },
  },
  cantine: {
    key: 'cantine',
    id: 'demo-cantine',
    name: 'La Cantine du Coin',
    colors: {
      paper: '#F7F3E8',
      ink: '#23211C',
      accent: '#2F5D50',
      accentContrast: '#F7F3E8',
      forest: '#2F5D50',
    },
    fonts: { display: '"Iowan Old Style", Georgia, serif', body: 'Inter, system-ui, sans-serif' },
    defaultVisualId: 'texte',
    licenseNote:
      'Une cantine de quartier qui change son menu à midi. Garder la date, le prix confirmé et l’heure de retrait en tête. Pas d’affiche italienne par défaut.',
    defaultContent: {
      dishTitle: 'Soupe du jour',
      dishShort: 'soupe du jour',
      subject: 'La soupe du jour, prête à midi',
      body: 'À midi, la soupe du jour est prête au comptoir. Nous vous accueillons à partir de 12 h.',
      serviceLabel: 'Jeudi 10 décembre, le midi',
    },
    preferences: { avoidDiscounts: true },
  },
};

const BASE_SERVICE_ID = 'svc:2026-12-10:1';

type StudioContextOverrides = Partial<
  Omit<StudioContext, 'access' | 'service' | 'audience' | 'policy'>
> & {
  access?: Partial<StudioAccess>;
  service?: Partial<StudioServiceFacts>;
  audience?: Partial<StudioAudience>;
  policy?: Partial<StudioPolicy>;
};

export function baseStudioContext(overrides: StudioContextOverrides = {}): StudioContext {
  const base: StudioContext = {
    scope: 'demo-carmelo',
    houseId: 'demo-carmelo',
    houseName: 'Carmelo',
    intent: 'FILL_SERVICE',
    origin: 'PROACTIVE',
    asOf: '2026-12-08T16:05:00+01:00',
    channel: 'EMAIL',
    access: { canView: true, canWrite: true, sameScope: true },
    service: {
      id: BASE_SERVICE_ID,
      timezone: 'Europe/Paris',
      startsAt: '2026-12-10T19:00:00+01:00',
      endsAt: '2026-12-10T23:00:00+01:00',
      currentConfirmed: 24,
      bookableForTwo: true,
      bookingLinkVerified: true,
      configurationChanged: false,
      closed: false,
      isFull: false,
    },
    evidence: {
      ref: 'book-01',
      checkpoint: 'J_MINUS_2',
      observedAt: '2026-12-08T16:00:00+01:00',
      confirmed: 24,
      pending: 2,
      comparableConfirmed: [30, 32, 34, 36, 40, 41, 44, 46],
    },
    offer: {
      ref: 'chef-01',
      title: 'Tagliolini à la truffe blanche',
      confirmedFor: BASE_SERVICE_ID,
      validUntil: '2026-12-10T23:00:00+01:00',
      confirmed: true,
    },
    audience: { channel: 'EMAIL', eligibleCount: 86, version: 4 },
    policy: {
      canPrepare: true,
      frequencyAllowed: true,
      hasEquivalent: false,
      dismissed: false,
      dismissedOccurrences: [],
      equivalentCampaign: null,
    },
    houseVersion: 3,
    creativeVersion: 1,
  };
  return mergeContext(base, overrides);
}

function mergeContext(base: StudioContext, overrides: StudioContextOverrides): StudioContext {
  return {
    ...base,
    ...overrides,
    access: { ...base.access, ...(overrides.access ?? {}) },
    service: { ...base.service, ...(overrides.service ?? {}) },
    evidence: 'evidence' in overrides ? overrides.evidence : base.evidence,
    offer: 'offer' in overrides ? overrides.offer : base.offer,
    audience: { ...base.audience, ...(overrides.audience ?? {}) },
    policy: { ...base.policy, ...(overrides.policy ?? {}) },
    creative: overrides.creative ?? base.creative,
  };
}

function withVisuals(
  visuals: NonNullable<StudioCreativeFacts['visualRights']>,
): StudioContextOverrides {
  return { creative: { visualRights: visuals } };
}

/** Semaines rejouables du lot C : une date, un service et le menu fictif de chaque maison. */
export type StudioWeek = {
  date: string;
  service: ServicePeriod;
  /** Heures locales du service, `HH:MM`. */
  hours: [string, string];
  asOf: string;
  linkDown?: boolean;
  menus: Record<StudioHouseKey, { title: string; priceCents: number | null; eligible: number }>;
};

export type StudioScenario = {
  id: string;
  letter: string;
  label: string;
  context: StudioContext;
  week?: StudioWeek;
};

function weekScenario(id: string, label: string, week: StudioWeek): StudioScenario {
  const offset = '+01:00';
  return {
    id,
    letter: 'Lot C',
    label,
    week,
    context: baseStudioContext({
      intent: 'ANNOUNCE_NEWS',
      origin: 'REQUESTED',
      asOf: week.asOf,
      evidence: undefined,
      service: {
        id: `svc:${week.date}:1`,
        startsAt: `${week.date}T${week.hours[0]}:00${offset}`,
        endsAt: `${week.date}T${week.hours[1]}:00${offset}`,
        bookingLinkVerified: !week.linkDown,
      },
    }),
  };
}

const fullComparables = [30, 32, 34, 36, 40, 41, 44, 46];

export const STUDIO_SCENARIOS: StudioScenario[] = [
  {
    id: 'reference',
    letter: 'A',
    label: 'A · Référence — 24 confirmés, 8 comparables, plat confirmé',
    context: baseStudioContext(),
  },
  {
    id: 'no-history-proactive',
    letter: 'B',
    label: 'B · Suggestion sans historique',
    context: baseStudioContext({ evidence: undefined }),
  },
  {
    id: 'no-history-requested',
    letter: 'C',
    label: 'C · Annonce demandée sans historique',
    context: baseStudioContext({
      intent: 'ANNOUNCE_NEWS',
      origin: 'REQUESTED',
      evidence: undefined,
    }),
  },
  {
    id: 'three-comparables',
    letter: 'D',
    label: 'D · 3 comparables — silence',
    context: baseStudioContext({
      evidence: {
        ...baseStudioContext().evidence!,
        comparableConfirmed: fullComparables.slice(0, 3),
      },
    }),
  },
  {
    id: 'four-comparables',
    letter: 'D',
    label: 'D · 4 comparables — constat descriptif',
    context: baseStudioContext({
      evidence: {
        ...baseStudioContext().evidence!,
        comparableConfirmed: fullComparables.slice(0, 4),
      },
    }),
  },
  {
    id: 'seven-comparables',
    letter: 'D',
    label: 'D · 7 comparables — constat descriptif',
    context: baseStudioContext({
      evidence: {
        ...baseStudioContext().evidence!,
        comparableConfirmed: fullComparables.slice(0, 7),
      },
    }),
  },
  {
    id: 'pending-enough',
    letter: 'E',
    label: 'E · 6 couverts en attente — attendre',
    context: baseStudioContext({
      evidence: { ...baseStudioContext().evidence!, pending: 6 },
    }),
  },
  {
    id: 'in-range',
    letter: 'F',
    label: 'F · 30 confirmés, minimum historique 30',
    context: baseStudioContext({
      service: { ...baseStudioContext().service, currentConfirmed: 30 },
      evidence: { ...baseStudioContext().evidence!, confirmed: 30 },
    }),
  },
  {
    id: 'slot-unavailable',
    letter: 'G',
    label: 'G · Créneau non réservable',
    context: baseStudioContext({
      service: { ...baseStudioContext().service, bookableForTwo: false },
    }),
  },
  {
    id: 'offer-unconfirmed',
    letter: 'H',
    label: 'H · Plat non confirmé — question',
    context: baseStudioContext({
      offer: { ...baseStudioContext().offer!, confirmed: false },
    }),
  },
  {
    id: 'link-broken',
    letter: 'I',
    label: 'I · Lien de réservation défaillant',
    context: baseStudioContext({
      service: { ...baseStudioContext().service, bookingLinkVerified: false },
      offer: { ...baseStudioContext().offer!, confirmed: false },
    }),
  },
  {
    id: 'service-full',
    letter: 'J',
    label: 'J · Service complet pendant la relecture',
    context: baseStudioContext({
      service: { ...baseStudioContext().service, isFull: true, bookableForTwo: false },
      existingWork: true,
    }),
  },
  {
    id: 'audience-empty',
    letter: 'K',
    label: 'K · Audience éligible vide',
    context: baseStudioContext({
      audience: { ...baseStudioContext().audience, eligibleCount: 0 },
    }),
  },
  {
    id: 'frequency-reached',
    letter: 'K',
    label: 'K · Fréquence de contact atteinte',
    context: baseStudioContext({
      policy: { ...baseStudioContext().policy, frequencyAllowed: false },
    }),
  },
  {
    id: 'equivalent-draft',
    letter: 'L',
    label: 'L · Brouillon équivalent accessible',
    context: baseStudioContext({
      policy: {
        ...baseStudioContext().policy,
        equivalentCampaign: { status: 'DRAFT', id: 'draft-demo-1', accessible: true },
      },
    }),
  },
  {
    id: 'equivalent-sent',
    letter: 'L',
    label: 'L · Campagne équivalente déjà envoyée',
    context: baseStudioContext({
      policy: {
        ...baseStudioContext().policy,
        equivalentCampaign: { status: 'SENT', id: 'sent-demo-1' },
      },
    }),
  },
  {
    id: 'visual-rights',
    letter: 'M',
    label: 'M · Droits visuels expirés — repli texte',
    context: baseStudioContext(
      withVisuals({
        affiche: { allowed: true, rightsValid: false },
        gravure: { allowed: true, rightsValid: false },
        assiette: { allowed: true, rightsValid: false },
        texte: { allowed: true, rightsValid: true },
      }),
    ),
  },
  {
    id: 'read-only',
    letter: 'P',
    label: 'P · Consultation uniquement',
    context: baseStudioContext({ access: { canWrite: false } }),
  },
  {
    id: 'other-scope',
    letter: 'P',
    label: 'P · Autre établissement',
    context: baseStudioContext({
      scope: 'other-house',
      access: { sameScope: false, canView: false },
    }),
  },
  {
    id: 'dismissed',
    letter: 'S',
    label: 'S · Refus « Pas pour ce jeudi »',
    context: baseStudioContext({
      policy: { ...baseStudioContext().policy, dismissedOccurrences: [BASE_SERVICE_ID] },
    }),
  },
  {
    id: 'h-minus-2',
    letter: 'T',
    label: 'T · H−2, suggestion spontanée',
    context: baseStudioContext({
      asOf: '2026-12-10T17:05:00+01:00',
      evidence: { ...baseStudioContext().evidence!, checkpoint: 'H_MINUS_2' },
    }),
  },
  {
    id: 'sms',
    letter: 'U',
    label: 'U · SMS sélectionné — parcours texte',
    context: baseStudioContext({
      channel: 'SMS',
      audience: { ...baseStudioContext().audience, channel: 'SMS' },
    }),
  },
  {
    id: 'generation-without-consent',
    letter: 'AA',
    label: 'AA · Autorisation de traitement absente',
    context: baseStudioContext({
      creative: { generationRequested: true, processingConsent: false },
    }),
  },
];

STUDIO_SCENARIOS.push(
  weekScenario('lunch-week-1', 'Midi · jeudi 10 décembre, formule à 14,50 € (demandée)', {
    date: '2026-12-10',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2026-12-08T10:30:00+01:00',
    menus: {
      cantine: { title: 'Parmentier de canard', priceCents: 1450, eligible: 42 },
      carmelo: { title: 'Gnocchi à la sauge', priceCents: 1900, eligible: 86 },
    },
  }),
  weekScenario('lunch-week-2', 'Midi · jeudi 17 décembre, formule à 16 €', {
    date: '2026-12-17',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2026-12-15T10:30:00+01:00',
    menus: {
      cantine: { title: 'Blanquette de volaille', priceCents: 1600, eligible: 42 },
      carmelo: { title: 'Rigatoni alla norma', priceCents: 1900, eligible: 86 },
    },
  }),
  weekScenario('lunch-price-17', 'Jeudi 17 décembre, 11 h : formule passée à 17 €', {
    date: '2026-12-17',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2026-12-17T11:00:00+01:00',
    menus: {
      cantine: { title: 'Blanquette de volaille', priceCents: 1700, eligible: 42 },
      carmelo: { title: 'Rigatoni alla norma', priceCents: 1900, eligible: 86 },
    },
  }),
  weekScenario('lunch-price-removed', 'Jeudi 17 décembre, 11 h : prix retiré', {
    date: '2026-12-17',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2026-12-17T11:00:00+01:00',
    menus: {
      cantine: { title: 'Blanquette de volaille', priceCents: null, eligible: 42 },
      carmelo: { title: 'Rigatoni alla norma', priceCents: 1900, eligible: 86 },
    },
  }),
  weekScenario('lunch-dish-changed', 'Jeudi 17 décembre, 11 h : autre plat, même prix', {
    date: '2026-12-17',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2026-12-17T11:00:00+01:00',
    menus: {
      cantine: { title: 'Sauté de dinde au citron', priceCents: 1600, eligible: 42 },
      carmelo: { title: 'Rigatoni alla norma', priceCents: 1900, eligible: 86 },
    },
  }),
  weekScenario('lunch-no-price', 'Midi · jeudi 7 janvier, prix non confirmé', {
    date: '2027-01-07',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2027-01-05T10:30:00+01:00',
    menus: {
      cantine: { title: 'Lentilles et saucisse fumée', priceCents: null, eligible: 42 },
      carmelo: { title: 'Risotto aux champignons', priceCents: null, eligible: 86 },
    },
  }),
  weekScenario('lunch-link-down', 'Midi · jeudi 17 décembre, réservation indisponible', {
    date: '2026-12-17',
    service: 'midi',
    hours: ['12:00', '14:00'],
    asOf: '2026-12-15T10:30:00+01:00',
    linkDown: true,
    menus: {
      cantine: { title: 'Blanquette de volaille', priceCents: 1600, eligible: 42 },
      carmelo: { title: 'Rigatoni alla norma', priceCents: 1900, eligible: 86 },
    },
  }),
  weekScenario('dinner-week-2', 'Soir · jeudi 17 décembre (contrôle dîner)', {
    date: '2026-12-17',
    service: 'soir',
    hours: ['19:30', '22:30'],
    asOf: '2026-12-15T10:30:00+01:00',
    menus: {
      cantine: { title: 'Soupe à l’oignon', priceCents: 2200, eligible: 42 },
      carmelo: { title: 'Ossobuco', priceCents: 3200, eligible: 86 },
    },
  }),
);

export function scenarioById(id: string): StudioScenario {
  return STUDIO_SCENARIOS.find((scenario) => scenario.id === id) ?? STUDIO_SCENARIOS[0]!;
}

export function houseContext(houseKey: StudioHouseKey, scenario: StudioScenario): StudioContext {
  const house = STUDIO_HOUSES[houseKey];
  const content = house.defaultContent;
  const serviceId = `svc:${scenario.context.service.id.split(':')[1]}:1`;
  const menu = scenario.week?.menus[houseKey];
  if (menu) {
    return {
      ...scenario.context,
      scope: house.id,
      houseId: house.id,
      houseName: house.name,
      audience: { ...scenario.context.audience, eligibleCount: menu.eligible },
      offer: {
        ref: `menu-${houseKey}-${scenario.week!.date}-${scenario.week!.service}`,
        title: menu.title,
        priceCents: menu.priceCents,
        confirmedFor: serviceId,
        validUntil: scenario.context.service.endsAt,
        confirmed: true,
      },
    };
  }
  return {
    ...scenario.context,
    scope: house.id,
    houseId: house.id,
    houseName: house.name,
    offer: scenario.context.offer
      ? {
          ...scenario.context.offer,
          title: content.dishTitle,
          confirmedFor:
            scenario.context.offer.confirmedFor === scenario.context.service.id
              ? serviceId
              : scenario.context.offer.confirmedFor,
        }
      : scenario.context.offer,
  };
}

export function defaultContentForHouse(house: StudioHouseProfile) {
  return {
    subject: house.defaultContent.subject,
    body: house.defaultContent.body,
  };
}

export function scenarioServiceDate(scenario: StudioScenario): string {
  return scenario.context.service.id.split(':')[1] ?? '2026-12-10';
}
