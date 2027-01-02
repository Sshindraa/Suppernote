/**
 * Prépare les destinataires d'une campagne demandée par le gérant. Réutilise les autorisations
 * (`buildAudience`), le plafond de 7 jours et la vérification de réservation de l'arbitre, la capacité
 * et la prévision du remplissage. N'envoie rien et ne remplace aucun contrôle fait à l'envoi.
 */
import type { HouseMail } from '@suppernote/shared';
import { randomInt } from 'node:crypto';
import { Prisma, type MarketingCampaign } from '@prisma/client';
import { db } from '../../shared/db/client';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
  restaurantClockParts,
} from '../../shared/timezone/restaurant-day';
import { zonedTimeToUtc } from '../../shared/timezone/restaurant-time';
import type { TonightService } from '../companion/tonight';
import { isPublicConnectPage } from '../connect/connect.types';
import { probeBooking } from '../marketing-arbiter/readers';
import { forecastEmptyPlaces, loadForecastHistory, serviceWindow } from './fill-forecast';
import {
  HOLDOUT_MIN_CUSTOMERS,
  HOLDOUT_RATE,
  drawHoldout,
  serviceCapacity,
} from './fill-service.service';
import {
  HOLDOUT_INCLUSION_REASON,
  buildAudience,
  createMarketingCampaign,
  readRemainingDailyEmailBudget,
  RESUMED_FROM,
  validateMarketingTemplate,
  type CampaignChannelCode,
  usesReservationLink,
} from './marketing-campaign.service';
import {
  avoidRuleFor,
  checkRecipientEligibility,
  type RefusalReason,
} from './recipient-eligibility';
import {
  INTEREST,
  SELECTION_THRESHOLDS,
  SELECTION_VERSION,
  groupLabel,
  selectRecipients,
  type GroupKey,
  NEWS_SIGNUP_SOURCE,
  type Interest,
  type Knowledge,
  type Pick,
  type Profile,
  type SelectionGoal,
} from './recipient-selection';

export type SelectionInput = {
  restaurantId: string;
  goal: SelectionGoal;
  channel: CampaignChannelCode;
  /** Le groupe choisi à la main, pour `group`. */
  segmentId?: string;
  /** Obligatoire pour remplir un service, facultatif pour une occasion. */
  target?: { date: string; service: TonightService };
  /** Départ envisagé pour juger la sélection ; ne programme rien. */
  sendAt?: Date;
  now?: Date;
  /** Le message porte le lien de réservation (abonnés : seul cas où la page doit être en ligne). */
  withBookingLink?: boolean;
};

export type AdviceCode =
  | 'OK'
  | 'SERVICE_ENDED'
  | 'SERVICE_CLOSED'
  | 'SERVICE_FULL'
  | 'BOOKING_CLOSED'
  | 'BOOKING_UNCERTAIN'
  | 'NO_FLOOR_PLAN'
  | 'PAGE_OFFLINE'
  | 'REGISTER_UNAVAILABLE'
  | 'FILLS_ALONE'
  | 'NO_CONTACT'
  | 'ALL_SOLICITED'
  | 'NOT_ENOUGH_HISTORY'
  | 'NOBODY_LATE'
  | 'NOBODY_LEFT';

export type Advice = { send: boolean; code: AdviceCode; message: string };
export type ExclusionKey =
  | Exclude<RefusalReason, 'UNKNOWN'>
  | 'NO_CONTACT'
  | 'NO_CONSENT'
  | 'OPPOSED'
  | 'FREQUENCY_CAP';

export type SelectionPerson = { id: string; name: string | null; fact: string; group: GroupKey };

export type SelectionGroup = {
  key: GroupKey;
  label: string;
  interest: Interest;
  recommended: boolean;
  ids: string[];
};

export type RecipientSelection = {
  /** `blocking` : aucun brouillon ne doit être préparé. */
  advice: Advice & { blocking: boolean };
  knowledge: Knowledge;
  /** Fuseau du restaurant. */
  timeZone: string;
  /** Clients recommandés, témoin compris. */
  count: number;
  groups: SelectionGroup[];
  excluded: Array<{ key: ExclusionKey; label: string; count: number }>;
  limits: string[];
  places: { free: number; expected: number } | null;
  /** Clients retenus qui ne recevront rien, pour mesurer l'effet (remplissage seulement). */
  holdout: number;
};

const EXCLUSION_LABELS: Record<ExclusionKey, string> = {
  ALREADY_BOOKED: 'Ont déjà réservé',
  SOLICITED: 'Déjà invités, ou sur le point de l’être, à moins de 7 jours d’écart',
  BOOKED_NEARBY: 'Attendus chez vous à quelques jours près',
  FREQUENCY_CAP: 'Trop de messages reçus récemment',
  OPPOSED: 'Ne veulent plus recevoir vos messages',
  NO_CONSENT: 'N’ont pas donné leur accord',
  NO_CONTACT: 'Sans coordonnées pour ce mode de contact',
  BOOKING_BLOCKED: 'Doivent vous appeler pour réserver, après plusieurs absences',
  DUPLICATE: 'Fiches en double, une seule est gardée',
};

const ADVICE: Record<Exclude<AdviceCode, 'OK'>, string> = {
  SERVICE_ENDED: 'Ce service sera passé quand votre message partira. Choisissez une autre date.',
  SERVICE_CLOSED: 'Vous n’ouvrez pas pour ce service. Choisissez une autre date.',
  SERVICE_FULL: 'Ce service est complet : vos clients ne pourraient pas réserver.',
  BOOKING_CLOSED:
    'Les réservations en ligne seront closes quand votre message partira. Choisissez une autre date.',
  BOOKING_UNCERTAIN:
    'Les dernières tables sont en cours de réservation. Réessayez dans quelques minutes.',
  NO_FLOOR_PLAN:
    'Renseignez votre plan de salle : sans lui, vos clients ne peuvent pas réserver en ligne.',
  PAGE_OFFLINE:
    'Votre page de réservation n’est pas en ligne : le lien de votre message ne mènerait nulle part.',
  REGISTER_UNAVAILABLE:
    'La liste des désinscriptions n’a pas pu être vérifiée. Aucun message ne doit partir pour le moment.',
  FILLS_ALONE:
    'Ce service se remplit d’habitude avec les réservations de dernière minute. Mieux vaut garder vos invitations pour un autre jour.',
  NO_CONTACT: 'Aucun client n’a encore accepté de recevoir vos messages.',
  ALL_SOLICITED: 'Tous vos clients joignables ont été invités récemment. Mieux vaut patienter.',
  NOT_ENOUGH_HISTORY:
    'Vos réservations sont trop récentes ou trop peu nombreuses pour dire qui ne réserve plus.',
  NOBODY_LATE:
    'Vos clients joignables réservent à leur rythme habituel : personne à relancer aujourd’hui.',
  NOBODY_LEFT: 'Il ne reste aucun client à inviter une fois ces exclusions faites.',
};
const SUBSCRIBER_ADVICE: Partial<Record<AdviceCode, string>> = {
  NO_CONTACT: 'Aucun abonné à qui écrire pour le moment.',
  ALL_SOLICITED: 'Vos abonnés ont reçu un e-mail il y a moins de 7 jours. Mieux vaut patienter.',
  NOBODY_LEFT: 'Aucun abonné à qui écrire pour le moment.',
};
/** Rien ne sert d'insister : le client ne pourrait pas réserver, ou une protection manque. */
export const BLOCKING_ADVICE: ReadonlySet<AdviceCode> = new Set([
  'SERVICE_ENDED',
  'SERVICE_CLOSED',
  'SERVICE_FULL',
  'BOOKING_CLOSED',
  'BOOKING_UNCERTAIN',
  'NO_FLOOR_PLAN',
  'PAGE_OFFLINE',
  'REGISTER_UNAVAILABLE',
]);

const advise = (code: Exclude<AdviceCode, 'OK'>, extra = ''): Advice => ({
  send: false,
  code,
  message: ADVICE[code] + extra,
});

function legalExclusion(reason: string): ExclusionKey {
  if (reason === 'NO_CONTACT' || reason === 'NO_CONSENT' || reason === 'FREQUENCY_CAP') {
    return reason;
  }
  return 'OPPOSED';
}

/** Vrai si un client peut réserver en ligne au moment où le message part. */
async function bookingAdvice(
  input: SelectionInput,
  now: Date,
  sendAt: Date,
  timeZone: string,
): Promise<{ advice: Advice | null; places: { free: number; expected: number } | null }> {
  const { restaurantId, target } = input;
  const stop = (code: Exclude<AdviceCode, 'OK'>) => ({ advice: advise(code), places: null });
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: {
      slug: true,
      publishedAt: true,
      agenticOptIn: true,
      siteStatus: true,
      exposureSettings: { select: { connectPublished: true } },
    },
  });
  if (
    !restaurant ||
    !isPublicConnectPage(restaurant) ||
    restaurant.siteStatus === 'SUSPENDED' ||
    restaurant.siteStatus === 'ARCHIVED'
  ) {
    return stop('PAGE_OFFLINE');
  }
  if (!target) return { advice: null, places: null };
  const window = serviceWindow(target.date, target.service, timeZone);
  if (window.end <= sendAt) return stop('SERVICE_ENDED');
  const capacity = await serviceCapacity({ restaurantId, ...window });
  if (!capacity.known) return stop('NO_FLOOR_PLAN');
  const [probe, history] = await Promise.all([
    probeBooking({
      restaurantId,
      date: target.date,
      window,
      partySize: 2,
      customerAt: sendAt,
      knownAt: now,
    }),
    loadForecastHistory(restaurantId, now),
  ]);
  if (!probe.ok) throw new Error(`BOOKING_PROBE_FAILED: ${probe.error}`);
  switch (probe.value.state) {
    case 'FERME':
      return stop('SERVICE_CLOSED');
    case 'COMPLET':
      // Des créneaux tous passés se lisent aussi « complets » : ne pas le dire à tort.
      return stop(
        probe.value.closesAt && probe.value.closesAt <= sendAt ? 'BOOKING_CLOSED' : 'SERVICE_FULL',
      );
    case 'REFUS_DELAI':
      return stop('BOOKING_CLOSED');
    case 'INCERTAIN':
      return stop('BOOKING_UNCERTAIN');
    case 'RESTRICTION':
      return stop('PAGE_OFFLINE');
  }
  const { emptyPlaces } = forecastEmptyPlaces({
    rows: history,
    ...target,
    freePlaces: Math.max(0, capacity.free),
    now,
    timeZone,
  });
  const places = { free: Math.max(0, capacity.free), expected: emptyPlaces };
  // Le gérant peut tenir à annoncer une soirée qui se remplirait seule ; pas à la « remplir ».
  return {
    advice: input.goal === 'service' && emptyPlaces === 0 ? advise('FILLS_ALONE') : null,
    places,
  };
}

/** Clients autorisés, moins ceux que le contrat commun écarte ; avec leurs faits. */
async function loadProfiles(input: SelectionInput, now: Date, sendAt: Date) {
  const { restaurantId, channel, goal, target, segmentId } = input;
  const audience = await buildAudience({
    restaurantId,
    channel,
    now: sendAt,
    ...(goal === 'group' ? { segmentId } : { allCustomers: true }),
    subscribersOnly: goal === 'subscribers',
  });
  const ids = audience.members.map((member) => member.customerId);
  const occasion = goal === 'occasion';
  const segmentKey =
    goal === 'group'
      ? (
          await db.customerSegment.findFirst({
            where: { id: segmentId, restaurantId },
            select: { systemKey: true },
          })
        )?.systemKey
      : null;
  const [eligibility, customers, permissions, events, orders, conversions] = await Promise.all([
    checkRecipientEligibility({
      restaurantId,
      channel,
      customerIds: ids,
      sendAt,
      now,
      moment: 'DRAFT',
      // La convention d'enregistrement des campagnes : la journée choisie, découpée à l'heure de Paris.
      targetServiceStart:
        goal !== 'return' && target ? serviceWindow(target.date, target.service).start : null,
      avoid: avoidRuleFor({ goal, segmentKey }),
    }),
    db.customer.findMany({
      where: { restaurantId, id: { in: ids } },
      select: { id: true, name: true },
    }),
    db.marketingPermission.findMany({
      where: { restaurantId, channel, status: 'OPTED_IN' },
      select: { customerId: true, consentedAt: true, source: true },
    }),
    !occasion
      ? []
      : db.experienceReservation.findMany({
          where: {
            restaurantId,
            status: 'CONFIRMED',
            customerId: { not: null },
            session: { startsAt: { lt: now }, status: { not: 'CANCELLED' } },
          },
          select: {
            customerId: true,
            experience: { select: { name: true } },
            session: { select: { startsAt: true } },
            reservation: { select: { state: true } },
          },
        }),
    !occasion
      ? []
      : db.eventOrder.findMany({
          where: {
            restaurantId,
            status: 'CONFIRMED',
            customerId: { not: null },
            session: { startsAt: { lt: now } },
          },
          select: {
            customerId: true,
            event: { select: { name: true } },
            session: { select: { startsAt: true } },
            reservation: { select: { state: true } },
          },
        }),
    !occasion
      ? []
      : db.marketingConversion.findMany({
          where: {
            active: true,
            campaign: { restaurantId },
            customer: { restaurantId },
            reservation: { restaurantId, isTest: false },
          },
          select: { customerId: true, attributedAt: true },
        }),
  ]);

  const excluded = new Map<ExclusionKey, number>();
  const exclude = (key: ExclusionKey, n = 1) => excluded.set(key, (excluded.get(key) ?? 0) + n);
  for (const [reason, n] of Object.entries(audience.excludedByReason)) {
    exclude(legalExclusion(reason), n);
  }
  for (const reason of eligibility.refused.values()) {
    if (reason !== 'UNKNOWN') exclude(reason);
  }

  const consentedAt = new Map(permissions.map((row) => [row.customerId, row.consentedAt]));
  const signups = new Map(
    permissions
      .filter((row) => row.source === NEWS_SIGNUP_SOURCE)
      .map((row) => [row.customerId, row.consentedAt]),
  );
  const lastEvent = new Map<string, { name: string; at: Date }>();
  for (const row of [
    ...events.map((e) => ({ ...e, name: e.experience.name })),
    ...orders.map((o) => ({ ...o, name: o.event.name })),
  ]) {
    if (!row.customerId || ['NO_SHOW', 'CANCELLED'].includes(row.reservation?.state ?? ''))
      continue;
    const known = lastEvent.get(row.customerId);
    if (!known || known.at < row.session.startsAt) {
      lastEvent.set(row.customerId, { name: row.name, at: row.session.startsAt });
    }
  }
  const invitedBookingAt = new Map<string, Date>();
  for (const { customerId, attributedAt } of conversions) {
    const known = invitedBookingAt.get(customerId);
    if (!known || known < attributedAt) invitedBookingAt.set(customerId, attributedAt);
  }

  const names = new Map(customers.map((customer) => [customer.id, customer.name]));
  const profiles: Profile[] = eligibility.eligible.map((id) => {
    // L'inscription peut être portée par une autre fiche de la même adresse.
    const signup = (eligibility.sameAddress.get(id) ?? [id]).find((twin) => signups.has(twin));
    return {
      id,
      name: names.get(id) ?? null,
      visitDates: eligibility.visits.get(id)!.visitDates,
      event: lastEvent.get(id) ?? null,
      invitedBookingAt: invitedBookingAt.get(id) ?? null,
      consentedAt: (signup ? signups.get(signup) : consentedAt.get(id)) ?? null,
      subscribed: !!signup,
    };
  });
  return {
    segmentKey,
    profiles,
    snapshots: new Map(audience.members.map((member) => [member.customerId, member])),
    allowed: audience.members.length,
    registerChecked: audience.optOutRegisterChecked !== false,
    excluded,
    free: eligibility.unsolicited,
    freeAgainAt: eligibility.freeAgainAt,
  };
}

/** Sans date indiquée : tout de suite, ou à 8 h chez le restaurant si l'heure est passée. */
function nextSendAt(now: Date, timeZone: string): Date {
  const { dayKey, hour } = restaurantClockParts(now, timeZone);
  if (hour >= 8 && hour < 20) return now;
  return zonedTimeToUtc(hour < 8 ? dayKey : addDaysToDateKey(dayKey, 1), '08:00', timeZone);
}

const dayLabel = (at: Date, timeZone: string) =>
  at.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone });

async function prepare(input: SelectionInput) {
  if (input.goal === 'service' && !input.target) throw new Error('SELECTION_TARGET_REQUIRED');
  if (input.goal === 'group' && !input.segmentId) throw new Error('SELECTION_SEGMENT_REQUIRED');
  const now = input.now ?? new Date();
  const restaurant = await db.restaurant.findUnique({
    where: { id: input.restaurantId },
    select: { timezone: true },
  });
  const timeZone = normalizeRestaurantTimeZone(restaurant?.timezone);
  const sendAt = input.sendAt && input.sendAt > now ? input.sendAt : nextSendAt(now, timeZone);
  const [booking, loaded] = await Promise.all([
    // Un groupe choisi à la main peut servir un message sans réservation : la page n'est pas exigée.
    // Des nouvelles aux abonnés non plus, sauf si elles proposent de réserver.
    input.goal === 'group' || (input.goal === 'subscribers' && !input.withBookingLink)
      ? { advice: null, places: null }
      : bookingAdvice(input, now, sendAt, timeZone),
    loadProfiles(input, now, sendAt),
  ]);
  const { places } = booking;
  const { knowledge, picks } = selectRecipients(
    loaded.profiles,
    { goal: input.goal, target: input.target, now, timeZone },
    places
      ? (input.goal === 'service' ? places.expected : places.free) *
          SELECTION_THRESHOLDS.invitesPerPlace
      : undefined,
  );
  const chosen = picks.filter((pick) => pick.recommended).length;

  let advice = booking.advice;
  // Une liste vide (aucun client) n'a pas consulté le registre : ce n'est pas une panne.
  if (loaded.allowed > 0 && !loaded.registerChecked) advice = advise('REGISTER_UNAVAILABLE');
  if (!advice && chosen === 0) {
    if (loaded.allowed === 0) advice = advise('NO_CONTACT');
    else if (loaded.free === 0 && !loaded.excluded.has('ALREADY_BOOKED')) {
      advice = advise(
        'ALL_SOLICITED',
        loaded.freeAgainAt
          ? ` Prochaine invitation possible ${dayLabel(loaded.freeAgainAt, timeZone)}.`
          : '',
      );
    } else if (input.goal === 'return' && picks.length > 0) {
      advice = advise(knowledge === 'SUFFISANTE' ? 'NOBODY_LATE' : 'NOT_ENOUGH_HISTORY');
    } else advice = advise('NOBODY_LEFT');
  }
  // Une prochaine date possible après le service annoncé n'aide pas : le dire pour ce service.
  if (
    advice?.code === 'ALL_SOLICITED' &&
    input.target &&
    loaded.freeAgainAt &&
    loaded.freeAgainAt >= serviceWindow(input.target.date, input.target.service, timeZone).start
  ) {
    const who = input.goal === 'group' ? 'de ce groupe ' : '';
    const meal = input.target.service === 'midi' ? 'midi' : 'soir';
    const day = dayLabel(
      serviceWindow(input.target.date, input.target.service, timeZone).start,
      timeZone,
    );
    advice = {
      ...advice,
      message: `Aucun client ${who}ne peut recevoir cette invitation avant ${day} ${meal}.`,
    };
  }
  // Des abonnés ne sont pas des « clients » : peut-être qu'aucun n'a encore réservé.
  const forSubscribers = input.goal === 'subscribers' && advice && SUBSCRIBER_ADVICE[advice.code];
  if (forSubscribers) advice = { ...advice!, message: forSubscribers };
  // Pour un groupe choisi, « personne » parle de ce groupe, pas de toute la clientèle.
  if (input.goal === 'group' && advice?.code === 'NO_CONTACT') {
    advice = {
      ...advice,
      message: loaded.excluded.size
        ? 'Aucun client de ce groupe n’a accepté de recevoir ce message.'
        : 'Aucun client dans ce groupe pour le moment.',
    };
  }
  return {
    ...loaded,
    now,
    sendAt,
    timeZone,
    places,
    knowledge,
    picks,
    chosen,
    advice: advice ?? ({ send: true, code: 'OK', message: '' } satisfies Advice),
  };
}

/** Sous le minimum qui rend la mesure concluante, priver des clients d'une invitation ne sert à rien. */
function holdoutSize(goal: SelectionGoal, selected: number): number {
  const size = goal === 'service' ? Math.round(selected * HOLDOUT_RATE) : 0;
  return size >= HOLDOUT_MIN_CUSTOMERS ? size : 0;
}

function groupsOf(picks: Pick[], target: SelectionInput['target']): SelectionGroup[] {
  const groups = new Map<GroupKey, SelectionGroup>();
  for (const pick of picks) {
    const group = groups.get(pick.group) ?? {
      key: pick.group,
      label: groupLabel(pick.group, target),
      interest: INTEREST[pick.group],
      recommended: pick.recommended,
      ids: [],
    };
    group.ids.push(pick.id);
    groups.set(pick.group, group);
  }
  return [...groups.values()];
}

/** Sélection prête à relire : des identifiants, les fiches se lisent page par page. N'écrit rien. */
export async function previewRecipientSelection(
  input: SelectionInput,
): Promise<RecipientSelection> {
  const { picks, chosen, advice, knowledge, places, excluded, sendAt, timeZone } =
    await prepare(input);
  const limits: string[] = [];
  if (input.goal === 'subscribers') {
    // Une inscription dit tout : aucune supposition sur les habitudes.
  } else if (knowledge === 'AUCUNE' && chosen > 0) {
    limits.push(
      'Suppernote ne connaît encore aucune réservation de ces clients : la sélection ne dit rien de leurs habitudes.',
    );
  } else if (knowledge === 'PARTIELLE' && chosen > 0) {
    limits.push(
      'Peu de réservations sont enregistrées pour l’instant : la sélection s’affinera avec vos prochains services.',
    );
  }
  if (input.goal === 'occasion' && !picks.some((pick) => INTEREST[pick.group] === 'OBSERVE')) {
    limits.push(
      'Aucun client n’a encore montré son intérêt pour ce type d’occasion : leur goût reste une supposition.',
    );
  }
  const holdout = holdoutSize(input.goal, chosen);
  if (input.channel === 'EMAIL' && chosen > 0) {
    const budget = await readRemainingDailyEmailBudget(sendAt);
    if (chosen - holdout > budget) {
      limits.push(
        `Il reste ${budget} e-mails à envoyer ce jour-là : réduisez la sélection ou choisissez un autre jour.`,
      );
    }
  }
  return {
    advice: { ...advice, blocking: BLOCKING_ADVICE.has(advice.code) },
    knowledge,
    timeZone,
    count: chosen,
    groups: groupsOf(picks, input.target),
    excluded: (Object.keys(EXCLUSION_LABELS) as ExclusionKey[]).flatMap((key) =>
      excluded.has(key) ? [{ key, label: EXCLUSION_LABELS[key], count: excluded.get(key)! }] : [],
    ),
    limits,
    places,
    holdout,
  };
}

export class SelectionRefusedError extends Error {
  constructor(readonly advice: Advice) {
    super('SELECTION_REFUSED');
  }
}

/** Une page des clients retenus ou écartables, avec leur fait ; recherche sur le nom. */
export async function listRecipientPeople(
  input: SelectionInput & { group?: GroupKey; search?: string; offset: number; limit: number },
): Promise<{ total: number; people: SelectionPerson[] }> {
  const { picks } = await prepare(input);
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();
  const wanted = fold(input.search?.trim() ?? '');
  const found = picks.filter(
    (pick) =>
      (!input.group || pick.group === input.group) &&
      (!wanted || fold(pick.name ?? '').includes(wanted)),
  );
  return {
    total: found.length,
    people: found
      .slice(input.offset, input.offset + input.limit)
      .map(({ id, name, fact, group }) => ({ id, name, fact, group })),
  };
}

type DraftInput = SelectionInput & {
  recipients: string[];
  name: string;
  objective: string;
  subject?: string | null;
  bodyTemplate: string;
  scheduledAt?: Date | null;
  timezone?: string;
  photo?: string;
  house?: HouseMail & { logo?: string };
  createdBy?: string;
};

/**
 * Les membres d'un brouillon. La sélection est recalculée : elle peut retirer des clients (réservés
 * ou invités entre-temps), jamais en ajouter. Sans aucun destinataire demandé, le travail se garde
 * quand même : le départ reste refusé tant que la liste est vide.
 */
async function draftMembers(input: DraftInput) {
  const { picks, advice, snapshots, segmentKey } = await prepare({
    ...input,
    withBookingLink: usesReservationLink(input.bodyTemplate),
  });
  const asked = new Set(input.recipients);
  const selected = picks.filter((pick) => asked.has(pick.id));
  if (asked.size > 0) {
    if (BLOCKING_ADVICE.has(advice.code)) throw new SelectionRefusedError(advice);
    if (selected.length === 0) {
      throw new SelectionRefusedError(advice.send ? advise('NOBODY_LEFT') : advice);
    }
  }
  const seed = randomInt(0x7fffffff);
  const holdout = drawHoldout(
    selected.map((pick) => pick.id),
    holdoutSize(input.goal, selected.length),
    seed,
  );
  const members = selected.map((pick) => {
    const member = snapshots.get(pick.id)!;
    return {
      customerId: pick.id,
      inclusionReason: holdout.has(pick.id) ? HOLDOUT_INCLUSION_REASON : member.inclusionReason,
      snapshot: {
        ...member.snapshot,
        modelVersion: SELECTION_VERSION,
        selectionGoal: input.goal,
        // Le départ applique la même règle que l'aperçu pour ce groupe.
        ...(segmentKey && { segmentKey }),
        ...(input.goal === 'group' && { selectionSegmentId: input.segmentId }),
        group: pick.group,
        fact: pick.fact,
        recommended: pick.recommended,
        ...(input.goal === 'service' && { tier: pick.tier, holdoutSeed: seed }),
      },
    };
  });
  return {
    members,
    dropped: asked.size - selected.length,
    blocked: BLOCKING_ADVICE.has(advice.code),
  };
}

/** Brouillon pour les clients que le gérant a vus et gardés. */
export async function createRecipientSelectionDraft(
  input: DraftInput,
): Promise<{ campaign: MarketingCampaign; dropped: number }> {
  const { members, dropped } = await draftMembers(input);
  const window = input.target && serviceWindow(input.target.date, input.target.service);
  const campaign = await createMarketingCampaign({
    restaurantId: input.restaurantId,
    name: input.name,
    objective: input.objective,
    channel: input.channel,
    members,
    targetServiceStart: window?.start,
    targetServiceEnd: window?.end,
    subject: input.subject,
    bodyTemplate: input.bodyTemplate,
    scheduledAt: input.scheduledAt,
    timezone: input.timezone,
    photo: input.photo,
    house: input.house,
    createdBy: input.createdBy,
  });
  return { campaign, dropped };
}

/** Ce qu'il faut pour reprendre une annonce là où elle a été laissée. */
export async function readRecipientSelectionDraft(restaurantId: string, id: string) {
  const campaign = await db.marketingCampaign.findFirst({
    where: { id, restaurantId },
    include: { visual: true, audienceMembers: { select: { customerId: true, snapshot: true } } },
  });
  if (!campaign) return null;
  const chosen = campaign.audienceMembers[0]?.snapshot as Prisma.JsonObject | undefined;
  return {
    id: campaign.id,
    status: campaign.status,
    /** La liste d'une reprise et un habillage versionné ne se refont pas dans « Annoncer un plat ». */
    elsewhere: !rewritable(chosen, campaign.visual?.house),
    subject: campaign.subject,
    bodyTemplate: campaign.bodyTemplate,
    targetServiceStart: campaign.targetServiceStart,
    updatedAt: campaign.updatedAt,
    photo: campaign.visual?.photoDataUrl ?? null,
    house: campaign.visual?.house ?? null,
    segmentId: (chosen?.selectionSegmentId as string | undefined) ?? null,
    recipients: campaign.audienceMembers.map((member) => member.customerId),
  };
}

// La liste d'une reprise écarte les personnes peut-être déjà jointes ; un habillage versionné porte
// des champs que cet écran ne sait pas reconstruire.
function rewritable(first: Prisma.JsonObject | undefined, house: Prisma.JsonValue | undefined) {
  return !first?.[RESUMED_FROM] && (house as Prisma.JsonObject | null | undefined)?.v === undefined;
}

export class DraftConflictError extends Error {
  constructor(readonly code: 'CAMPAIGN_NOT_FOUND' | 'CAMPAIGN_NOT_EDITABLE' | 'CAMPAIGN_CHANGED') {
    super(code);
  }
}

/**
 * Réenregistre un brouillon. `expectedUpdatedAt` : deux appareils ouverts sur la même annonce ne
 * s'écrasent pas en silence, le second est prévenu.
 */
export async function updateRecipientSelectionDraft(
  input: DraftInput & { id: string; expectedUpdatedAt: Date },
): Promise<{ campaign: MarketingCampaign; dropped: number }> {
  const existing = await db.marketingCampaign.findFirst({
    where: { id: input.id, restaurantId: input.restaurantId },
    select: {
      status: true,
      audienceMembers: { select: { snapshot: true }, take: 1 },
      // Préparés mais jamais pris en charge : ils se refont. Le reste interdit la réécriture.
      _count: { select: { messages: { where: { status: { not: 'PENDING' } } } } },
      visual: { select: { house: true } },
    },
  });
  if (!existing) throw new DraftConflictError('CAMPAIGN_NOT_FOUND');
  const first = existing.audienceMembers[0]?.snapshot as Prisma.JsonObject | undefined;
  if (
    !['DRAFT', 'READY'].includes(existing.status) ||
    existing._count.messages > 0 ||
    !rewritable(first, existing.visual?.house)
  ) {
    throw new DraftConflictError('CAMPAIGN_NOT_EDITABLE');
  }
  const content = validateMarketingTemplate(input);
  const { members, dropped, blocked } = await draftMembers(input);
  // Envoi momentanément impossible : on garde le texte sans effacer les personnes déjà choisies.
  const keepList = blocked && input.recipients.length === 0;
  const window = input.target && serviceWindow(input.target.date, input.target.service);
  const now = new Date();
  const campaign = await db.$transaction(async (tx) => {
    const { count } = await tx.marketingCampaign.updateMany({
      where: {
        id: input.id,
        restaurantId: input.restaurantId,
        status: { in: ['DRAFT', 'READY'] },
        updatedAt: input.expectedUpdatedAt,
      },
      data: {
        // Une annonce déprogrammée redevient un brouillon : elle sera préparée à nouveau.
        status: 'DRAFT',
        name: input.name,
        subject: content.subject,
        bodyTemplate: content.bodyTemplate,
        targetServiceStart: window?.start ?? null,
        targetServiceEnd: window?.end ?? null,
        ...(!keepList && {
          audienceCount: members.filter(
            (member) => member.inclusionReason !== HOLDOUT_INCLUSION_REASON,
          ).length,
        }),
        lastErrorCode: null,
        updatedAt: now,
      },
    });
    if (!count) throw new DraftConflictError('CAMPAIGN_CHANGED');
    if (!keepList) {
      await tx.campaignAudienceMember.deleteMany({ where: { campaignId: input.id } });
    }
    if (members.length) {
      await tx.campaignAudienceMember.createMany({
        data: members.map((member) => ({
          campaignId: input.id,
          customerId: member.customerId,
          audienceVersion: 1,
          inclusionReason: member.inclusionReason,
          snapshot: member.snapshot as Prisma.InputJsonValue,
          capturedAt: now,
        })),
      });
    }
    const visual = { photoDataUrl: input.photo ?? null, house: input.house ?? Prisma.DbNull };
    await tx.marketingCampaignVisual.upsert({
      where: { campaignId: input.id },
      create: { campaignId: input.id, ...visual },
      update: visual,
    });
    return tx.marketingCampaign.findUniqueOrThrow({
      where: { id: input.id, restaurantId: input.restaurantId },
    });
  });
  return { campaign, dropped };
}
