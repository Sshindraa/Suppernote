/**
 * Choix des destinataires d'une campagne : règles pures, sans base ni horloge. Chaque client reçoit un
 * groupe et un fait vérifiable, jamais un score ni une probabilité. Les exclusions impératives sont
 * faites avant d'arriver ici, et l'envoi les revérifie de toute façon.
 */
import {
  LIFECYCLE_THRESHOLDS,
  elapsedLabel,
  medianIntervalDays,
} from '../customers/customer-lifecycle';
import { SERVICE_SPLIT_HOUR, type TonightService } from '../companion/tonight';
import { tierOf, type FillTier } from './fill-targeting';

const DAY_MS = 86_400_000;
export const SELECTION_VERSION = 'selection-v1';

/** shortcut: repères posés à la main, à revoir avec les résultats du pilote. */
export const SELECTION_THRESHOLDS = {
  /** En dessous, trier sur les habitudes écarterait presque tout le monde. */
  minKnownCustomers: 20,
  /** Pas plus d'invitations que cela par place libre : un plafond, pas une prévision. */
  invitesPerPlace: 10,
  recentConsentDays: 90,
  /** Venir au moins deux fois sur le même repas, dans ce délai, pour parler d'habitude. */
  mealHabitDays: 180,
  mealHabitVisits: 2,
  /** Même durée que l'effacement des contacts inactifs. */
  staleVisitDays: 3 * 365,
} as const;

/** `group` : le gérant a choisi un groupe, Suppernote ne fait qu'en écarter qui doit l'être. */
export type SelectionGoal = 'service' | 'return' | 'occasion' | 'group' | 'subscribers';
export type Interest = 'OBSERVE' | 'POSSIBLE' | 'INCONNU';
export type GroupKey =
  | 'CRENEAU'
  | 'MEME_REPAS'
  | 'EVENEMENT'
  | 'INVITATION'
  | 'ACTUELS'
  | 'RYTHME_ROMPU'
  | 'PEU_VENUS'
  | 'ABONNES'
  | 'NOUVEAUX'
  | 'AUTRE_MOMENT'
  | 'ELOIGNES'
  | 'A_LEUR_RYTHME'
  | 'TRES_ANCIENS'
  | 'SANS_HISTORIQUE'
  | 'AU_DELA'
  | 'GROUPE_CHOISI';

/** Origine d'un accord donné en s'inscrivant soi-même aux nouvelles. */
export const NEWS_SIGNUP_SOURCE = 'NEWS_SIGNUP';

export type Profile = {
  id: string;
  name: string | null;
  /** Visites passées, de la plus ancienne à la plus récente. */
  visitDates: Date[];
  /** Dernier événement passé où une place a été réservée. */
  event: { name: string; at: Date } | null;
  /** Dernière réservation honorée ou prise après une invitation. */
  invitedBookingAt: Date | null;
  consentedAt: Date | null;
  /** Inscrit de lui-même aux nouvelles du restaurant. */
  subscribed?: boolean;
};

export type Occasion = {
  goal: SelectionGoal;
  now: Date;
  /** Service visé ; obligatoire pour `service`, facultatif pour les autres. */
  target?: { date: string; service: TonightService };
  /** Fuseau du restaurant. */
  timeZone?: string;
};

export type Pick = {
  id: string;
  name: string | null;
  group: GroupKey;
  fact: string;
  tier: FillTier;
  recommended: boolean;
};

export type Knowledge = 'AUCUNE' | 'PARTIELLE' | 'SUFFISANTE';

/** Ordre d'affichage et de priorité, puis ce que le groupe permet de dire de l'intérêt. */
const GROUP_ORDER: Record<SelectionGoal, GroupKey[]> = {
  service: [
    'CRENEAU',
    'MEME_REPAS',
    'ABONNES',
    'NOUVEAUX',
    'AUTRE_MOMENT',
    'SANS_HISTORIQUE',
    'TRES_ANCIENS',
  ],
  occasion: [
    'EVENEMENT',
    'INVITATION',
    'ACTUELS',
    'ABONNES',
    'NOUVEAUX',
    'SANS_HISTORIQUE',
    'ELOIGNES',
    'TRES_ANCIENS',
  ],
  return: [
    'RYTHME_ROMPU',
    'PEU_VENUS',
    'A_LEUR_RYTHME',
    'ABONNES',
    'SANS_HISTORIQUE',
    'TRES_ANCIENS',
  ],
  group: ['GROUPE_CHOISI'],
  subscribers: ['ABONNES'],
};

const RECOMMENDED: Record<SelectionGoal, GroupKey[]> = {
  service: ['CRENEAU', 'MEME_REPAS', 'ABONNES', 'NOUVEAUX'],
  occasion: ['EVENEMENT', 'INVITATION', 'ACTUELS', 'ABONNES', 'NOUVEAUX'],
  return: ['RYTHME_ROMPU', 'PEU_VENUS'],
  group: ['GROUPE_CHOISI'],
  subscribers: ['ABONNES'],
};

/** Ajoutés quand l'historique est trop mince pour préférer quelqu'un. */
const RECOMMENDED_WITHOUT_HISTORY: Record<SelectionGoal, GroupKey[]> = {
  service: ['AUTRE_MOMENT', 'SANS_HISTORIQUE'],
  occasion: ['SANS_HISTORIQUE'],
  return: [],
  group: [],
  subscribers: [],
};

export const INTEREST: Record<GroupKey, Interest> = {
  CRENEAU: 'OBSERVE',
  MEME_REPAS: 'OBSERVE',
  EVENEMENT: 'OBSERVE',
  INVITATION: 'OBSERVE',
  RYTHME_ROMPU: 'OBSERVE',
  ACTUELS: 'POSSIBLE',
  PEU_VENUS: 'POSSIBLE',
  AUTRE_MOMENT: 'POSSIBLE',
  ELOIGNES: 'POSSIBLE',
  A_LEUR_RYTHME: 'POSSIBLE',
  AU_DELA: 'POSSIBLE',
  ABONNES: 'POSSIBLE',
  NOUVEAUX: 'INCONNU',
  SANS_HISTORIQUE: 'INCONNU',
  TRES_ANCIENS: 'INCONNU',
  GROUPE_CHOISI: 'INCONNU',
};

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

export function slotName(target: { date: string; service: TonightService }): string {
  return `${WEEKDAYS[new Date(`${target.date}T12:00:00Z`).getUTCDay()]} ${target.service}`;
}

const mealName = (service: TonightService) => (service === 'midi' ? 'déjeuner' : 'dîner');

export function groupLabel(key: GroupKey, target?: Occasion['target']): string {
  switch (key) {
    case 'CRENEAU':
      return target
        ? `Ont réservé plusieurs fois le ${slotName(target)}`
        : 'Ont réservé ce service';
    case 'MEME_REPAS':
      return target
        ? `Ont réservé plusieurs fois au ${mealName(target.service)}`
        : 'Ont réservé ce repas';
    case 'EVENEMENT':
      return 'Déjà inscrits à l’un de vos événements';
    case 'INVITATION':
      return 'Ont déjà réservé après une invitation';
    case 'ACTUELS':
      return 'Vos clients actuels';
    case 'RYTHME_ROMPU':
      return 'Réservaient régulièrement chez vous';
    case 'PEU_VENUS':
      return 'Une ou deux réservations, il y a plus de 6 mois';
    case 'ABONNES':
      return 'Inscrits à vos nouvelles';
    case 'NOUVEAUX':
      return 'Nouveaux contacts';
    case 'AUTRE_MOMENT':
      return 'Réservent plutôt à d’autres moments';
    case 'ELOIGNES':
      return 'Ne réservent plus comme avant';
    case 'A_LEUR_RYTHME':
      return 'Réservent à leur rythme';
    case 'TRES_ANCIENS':
      return 'Aucune réservation depuis plus de 3 ans';
    case 'SANS_HISTORIQUE':
      return 'Aucune réservation connue';
    case 'AU_DELA':
      return 'Plus nombreux que les places à proposer';
    case 'GROUPE_CHOISI':
      return 'Votre groupe';
  }
}

const daysBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY_MS;
const ago = (at: Date, now: Date) =>
  `il y a ${elapsedLabel(Math.max(0, Math.floor(daysBetween(at, now))))}`;
// La sélection lit des réservations : sans preuve de venue, elle n'écrit pas « visite ».
const bookingsLabel = (n: number) => (n === 1 ? '1 réservation' : `${n} réservations`);

function rhythm(visits: Date[]): number | null {
  return visits.length >= LIFECYCLE_THRESHOLDS.rhythmMinVisits ? medianIntervalDays(visits) : null;
}

/**
 * En retard sur son propre rythme quand il est connu ; sinon, au-delà du délai général. Un client qui
 * vient tous les six mois n'est donc pas « perdu » à sept mois, contrairement au statut du CRM, qui
 * endort tout le monde à 180 jours.
 */
function isLate(visits: Date[], now: Date): boolean {
  const gap = daysBetween(visits[visits.length - 1]!, now);
  const usual = rhythm(visits);
  return usual === null
    ? gap > LIFECYCLE_THRESHOLDS.dormantAfterDays
    : gap > LIFECYCLE_THRESHOLDS.atRiskMinGapDays &&
        gap > usual * LIFECYCLE_THRESHOLDS.atRiskIntervalMultiplier;
}

function visitFact(visits: Date[], now: Date): string {
  const last = visits[visits.length - 1]!;
  const usual = rhythm(visits);
  const habit =
    usual !== null && usual >= 2
      ? `, ${elapsedLabel(Math.round(usual))} entre deux en général`
      : '';
  return visits.length === 1
    ? `1 réservation, ${ago(last, now)}`
    : `${bookingsLabel(visits.length)}${habit}, la dernière ${ago(last, now)}`;
}

// Un formateur par fuseau : en recréer un par visite coûtait trois secondes pour 80 000 visites.
const clocks = new Map<string, Intl.DateTimeFormat>();
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function localClock(at: Date, timeZone: string): { weekday: number; hour: number } {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    });
    clocks.set(timeZone, clock);
  }
  const parts = clock.formatToParts(at);
  const value = (type: string) => parts.find((part) => part.type === type)!.value;
  return { weekday: EN_WEEKDAYS.indexOf(value('weekday')), hour: Number(value('hour')) };
}

/** Visites de l'année sur le même repas, et parmi elles sur le même jour de semaine. */
function targetVisits(
  visits: Date[],
  target: NonNullable<Occasion['target']>,
  now: Date,
  timeZone: string,
) {
  const weekday = new Date(`${target.date}T12:00:00Z`).getUTCDay();
  const meal: Date[] = [];
  const slot: Date[] = [];
  let year = 0;
  for (const at of visits) {
    if (daysBetween(at, now) > 365) continue;
    year++;
    const parts = localClock(at, timeZone);
    if (parts.hour < SERVICE_SPLIT_HOUR !== (target.service === 'midi')) continue;
    meal.push(at);
    if (parts.weekday === weekday) slot.push(at);
  }
  return { meal, slot, year };
}

/**
 * Annonce datée : ce client réserve-t-il ce repas ? Au moins deux fois et la moitié de ses
 * réservations des six derniers mois. Des réservations, jamais présentées comme des venues.
 */
function mealHabit(
  visits: Date[],
  at: ReturnType<typeof targetVisits>,
  target: NonNullable<Occasion['target']>,
  now: Date,
): string | undefined {
  const recent = (dates: Date[]) =>
    dates.filter((date) => daysBetween(date, now) <= SELECTION_THRESHOLDS.mealHabitDays).length;
  const meal = recent(at.meal);
  if (meal < SELECTION_THRESHOLDS.mealHabitVisits || meal * 2 < recent(visits)) return undefined;
  const slot = recent(at.slot);
  const [count, when] =
    slot >= SELECTION_THRESHOLDS.mealHabitVisits
      ? [slot, `le ${slotName(target)}`]
      : [meal, `au ${mealName(target.service)}`];
  return `A réservé ${count} fois ${when} en 6 mois`;
}

function classify(
  profile: Profile,
  occasion: Occasion,
): Omit<Pick, 'recommended'> & { rank: number; habit?: string } {
  const { now, goal, target } = occasion;
  const visits = profile.visitDates;
  const last = visits[visits.length - 1];
  const at =
    target && visits.length
      ? targetVisits(visits, target, now, occasion.timeZone ?? 'Europe/Paris')
      : null;
  const lastSlot = at?.slot[at.slot.length - 1];
  const tier = tierOf(
    {
      slotVisits: at?.slot.length ?? 0,
      visits: at?.year ?? visits.length,
      lastSlotAt: lastSlot?.getTime() ?? 0,
      lastAt: last?.getTime() ?? 0,
    },
    now,
  );
  const habit = goal === 'occasion' && at ? mealHabit(visits, at, target!, now) : undefined;
  const as = (group: GroupKey, fact: string, rank = last?.getTime() ?? 0) => ({
    habit,
    id: profile.id,
    name: profile.name,
    group,
    fact,
    tier,
    rank,
  });

  if (goal === 'subscribers') {
    const consent = profile.consentedAt;
    return as(
      'ABONNES',
      consent ? `Inscription à vos nouvelles ${ago(consent, now)}` : 'Inscription à vos nouvelles',
      consent?.getTime() ?? 0,
    );
  }
  if (goal === 'group') {
    return as(
      'GROUPE_CHOISI',
      last ? visitFact(visits, now) : 'Accepte vos messages, aucune réservation connue',
    );
  }
  if (goal === 'occasion') {
    if (profile.event) {
      const { name, at: eventAt } = profile.event;
      return as('EVENEMENT', `A réservé « ${name} », ${ago(eventAt, now)}`, eventAt.getTime());
    }
    if (profile.invitedBookingAt) {
      return as(
        'INVITATION',
        `A réservé après une invitation, ${ago(profile.invitedBookingAt, now)}`,
      );
    }
  }
  if (!last) {
    const consent = profile.consentedAt;
    // Une inscription reste une demande de nouvelles : elle ne s'éteint pas après 90 jours.
    if (profile.subscribed) {
      return as(
        'ABONNES',
        consent
          ? `Inscription à vos nouvelles ${ago(consent, now)}`
          : 'Inscription à vos nouvelles',
        consent?.getTime() ?? 0,
      );
    }
    return consent && daysBetween(consent, now) <= SELECTION_THRESHOLDS.recentConsentDays
      ? as(
          'NOUVEAUX',
          `Accord enregistré ${ago(consent, now)}, aucune réservation connue`,
          consent.getTime(),
        )
      : as(
          'SANS_HISTORIQUE',
          'Accepte vos messages, aucune réservation connue',
          consent?.getTime() ?? 0,
        );
  }
  const fact = visitFact(visits, now);
  if (daysBetween(last, now) > SELECTION_THRESHOLDS.staleVisitDays) return as('TRES_ANCIENS', fact);

  if (goal === 'return') {
    if (!isLate(visits, now)) return as('A_LEUR_RYTHME', fact);
    return as(rhythm(visits) === null ? 'PEU_VENUS' : 'RYTHME_ROMPU', fact);
  }
  if (goal === 'occasion') return as(isLate(visits, now) ? 'ELOIGNES' : 'ACTUELS', fact);

  if (tier === 'CRENEAU') {
    return as(
      'CRENEAU',
      `${bookingsLabel(at!.slot.length)} le ${slotName(target!)} en un an, la dernière ${ago(lastSlot!, now)}`,
      at!.slot.length * 1e13 + lastSlot!.getTime(),
    );
  }
  const recentMeals = at!.meal.filter(
    (date) => daysBetween(date, now) <= SELECTION_THRESHOLDS.mealHabitDays,
  );
  if (recentMeals.length >= SELECTION_THRESHOLDS.mealHabitVisits) {
    return as(
      'MEME_REPAS',
      `${bookingsLabel(recentMeals.length)} au ${mealName(target!.service)} en 6 mois, la dernière ${ago(recentMeals[recentMeals.length - 1]!, now)}`,
      recentMeals.length * 1e13 + last.getTime(),
    );
  }
  return as('AUTRE_MOMENT', fact);
}

export function knowledgeOf(profiles: Profile[]): Knowledge {
  const known = profiles.filter((profile) => profile.visitDates.length > 0).length;
  if (known === 0) return 'AUCUNE';
  return known < SELECTION_THRESHOLDS.minKnownCustomers ? 'PARTIELLE' : 'SUFFISANTE';
}

/** Répartit les clients joignables. `maxInvites` : plafond lié aux places, absent sans service visé. */
export function selectRecipients(
  profiles: Profile[],
  occasion: Occasion,
  maxInvites = Infinity,
): { knowledge: Knowledge; picks: Pick[] } {
  const knowledge = knowledgeOf(profiles);
  const order = GROUP_ORDER[occasion.goal];
  const wanted = new Set<GroupKey>(RECOMMENDED[occasion.goal]);
  if (knowledge !== 'SUFFISANTE') {
    for (const key of RECOMMENDED_WITHOUT_HISTORY[occasion.goal]) wanted.add(key);
  }
  const classified = profiles.map((profile) => {
    const pick = classify(profile, occasion);
    // Qui s'est inscrit aux nouvelles n'est jamais écarté parce que ses réservations datent ou
    // tombent sur un autre service.
    if (!profile.subscribed || wanted.has(pick.group)) return pick;
    if (!RECOMMENDED[occasion.goal].includes('ABONNES')) return pick;
    const consent = profile.consentedAt;
    return {
      ...pick,
      habit: undefined,
      group: 'ABONNES' as GroupKey,
      fact: consent
        ? `Inscription à vos nouvelles ${ago(consent, occasion.now)}`
        : 'Inscription à vos nouvelles',
      rank: consent?.getTime() ?? 0,
    };
  });
  // L'habitude du repas ne départage que les annonces datées dont le plafond laisse du monde
  // dehors : elle change l'ordre dans un groupe, jamais qui est éligible.
  const overCap = classified.filter((pick) => wanted.has(pick.group)).length > maxInvites;
  const ahead = (pick: { habit?: string }) => Number(overCap && !!pick.habit);
  const sorted = classified.sort(
    (a, b) =>
      order.indexOf(a.group) - order.indexOf(b.group) ||
      ahead(b) - ahead(a) ||
      b.rank - a.rank ||
      a.id.localeCompare(b.id),
  );
  let kept = 0;
  return {
    knowledge,
    picks: sorted.map(({ rank: _rank, habit, ...rest }) => {
      // Le groupe d'un inscrit ou d'un invité dit déjà pourquoi il est là : son fait reste.
      const explains = rest.group === 'ACTUELS' || rest.group === 'ELOIGNES';
      const pick = overCap && habit && explains ? { ...rest, fact: habit } : rest;
      if (!wanted.has(pick.group)) return { ...pick, recommended: false };
      if (kept >= maxInvites) return { ...pick, group: 'AU_DELA', recommended: false };
      kept++;
      return { ...pick, recommended: true };
    }),
  };
}
