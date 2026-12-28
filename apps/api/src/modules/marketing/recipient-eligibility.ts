/**
 * Contrat commun : un client autorisé peut-il être invité maintenant ? Appelé quand un brouillon se
 * prépare, et fait pour être rappelé juste avant l'envoi, quel que soit le parcours qui a créé la
 * campagne. Ne juge ni le consentement ni les oppositions : `buildAudience` et le worker le font.
 */
import { db } from '../../shared/db/client';
import { ACTIVE_RESERVATION_STATES } from '../../shared/reservations/capacity';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
  restaurantClockParts,
  restaurantDayRange,
} from '../../shared/timezone/restaurant-day';
import { DEFAULT_NOSHOW_WARNING_THRESHOLD } from '../agentic-reservations/core/policies.service';
import {
  customerPhoneLookupValues,
  normalizeCustomerEmail,
} from '../customers/customer-crm.service';
import {
  summarizeLifecycleReservations,
  type LifecycleReservation,
} from '../customers/customer-lifecycle';
import { PILOT_GAP_HOURS, contactPressure } from '../marketing-arbiter/pressure';
import { loadMarketingContacts } from '../marketing-arbiter/readers';
import type { CampaignChannelCode } from './marketing-campaign.service';

/** Un client attendu dans les 7 jours autour du service visé est laissé tranquille. */
const NEARBY_DAYS = 7;

export type RefusalReason =
  | 'UNKNOWN'
  | 'DUPLICATE'
  | 'ALREADY_BOOKED'
  | 'SOLICITED'
  | 'BOOKED_NEARBY'
  | 'BOOKING_BLOCKED';

export type EligibilityArgs = {
  restaurantId: string;
  channel: CampaignChannelCode;
  /** Tous les destinataires envisagés : les doublons se jugent sur l'ensemble. */
  customerIds: string[];
  /** Instant où le message part, ou partirait. */
  sendAt: Date;
  /**
   * `DRAFT` : les invitations programmées ou approuvées comptent. `SEND` : seuls comptent les
   * messages partis, en cours de départ ou peut-être reçus, sinon deux campagnes programmées se
   * bloqueraient l'une l'autre et personne ne recevrait rien.
   */
  moment: 'DRAFT' | 'SEND';
  /** En `SEND`, la campagne en cours : ses destinataires en attente ne la bloquent pas. */
  campaignId?: string;
  /** La valeur enregistrée sur la campagne ; la journée visée est lue à l'heure du restaurant. */
  targetServiceStart?: Date | null;
  /** Écarte aussi les clients attendus à quelques jours près, ou déjà attendus un autre jour. */
  avoid?: 'NEARBY' | 'UPCOMING';
  now?: Date;
};

export type Eligibility = {
  eligible: string[];
  refused: Map<string, RefusalReason>;
  visits: Map<string, { visitDates: Date[]; noShows365d: number }>;
  timeZone: string;
  /** Clients sans invitation à moins de 7 jours, avant les autres règles. */
  unsolicited: number;
  freeAgainAt: Date | null;
};

export async function checkRecipientEligibility(args: EligibilityArgs): Promise<Eligibility> {
  const { restaurantId, channel, sendAt, moment, campaignId, targetServiceStart, avoid } = args;
  const now = args.now ?? new Date();
  const [restaurant, customers, reservations, contacts, settings] = await Promise.all([
    db.restaurant.findUnique({ where: { id: restaurantId }, select: { timezone: true } }),
    db.customer.findMany({
      where: { restaurantId, archivedAt: null, mergedIntoId: null },
      select: { id: true, phone: true, emailNormalized: true },
    }),
    db.reservation.findMany({
      where: { restaurantId, isTest: false, NOT: { state: 'CANCELLED' } },
      select: {
        customerId: true,
        customerPhone: true,
        customerEmail: true,
        state: true,
        status: true,
        startsAt: true,
        reservedAt: true,
      },
    }),
    loadMarketingContacts(restaurantId, new Date(sendAt.getTime() - PILOT_GAP_HOURS * 3_600_000), {
      sentOnly: moment === 'SEND',
      campaignId,
    }),
    db.restaurantExposureSettings.findUnique({
      where: { restaurantId },
      select: { noShowPolicy: true },
    }),
  ]);
  const timeZone = normalizeRestaurantTimeZone(restaurant?.timezone);

  // Une même adresse e-mail ne reçoit qu'un message : ses fiches partagent réservations et pression.
  const ownerOf = new Map<string, string>();
  const idsByEmail = new Map<string, string>();
  for (const { id, emailNormalized } of customers) {
    const owner = emailNormalized ? idsByEmail.get(emailNormalized) : undefined;
    ownerOf.set(id, owner ?? id);
    if (emailNormalized && !owner) idsByEmail.set(emailNormalized, id);
  }
  const idByPhone = new Map(
    customers.flatMap(({ id, phone }) =>
      customerPhoneLookupValues(phone).map((value) => [value, id] as const),
    ),
  );
  const ownersOfBooking = (row: (typeof reservations)[number]) => {
    const email = row.customerEmail && normalizeCustomerEmail(row.customerEmail);
    const ids = [
      row.customerId,
      email && idsByEmail.get(email),
      ...(row.customerPhone ? customerPhoneLookupValues(row.customerPhone) : []).map((value) =>
        idByPhone.get(value),
      ),
    ];
    return ids.flatMap((id) => (id && ownerOf.get(id)) || []);
  };

  // La fenêtre enregistrée commence à 0 h ou 16 h à Paris : sa date est celle que le gérant a choisie.
  const targetDay =
    targetServiceStart && restaurantClockParts(targetServiceStart, 'Europe/Paris').dayKey;
  const day = targetDay ? restaurantDayRange(targetDay, timeZone) : null;
  const near = targetDay
    ? {
        gte: restaurantDayRange(addDaysToDateKey(targetDay, -NEARBY_DAYS), timeZone).gte,
        lt: restaurantDayRange(addDaysToDateKey(targetDay, NEARBY_DAYS), timeZone).lt,
      }
    : null;
  const history = new Map<string, LifecycleReservation[]>();
  const booked = new Set<string>();
  const nearby = new Set<string>();
  for (const row of reservations) {
    const at = row.startsAt ?? row.reservedAt;
    if (row.customerId) {
      const list = history.get(row.customerId) ?? [];
      list.push(row);
      history.set(row.customerId, list);
    }
    const active = (ACTIVE_RESERVATION_STATES as readonly string[]).includes(row.state);
    if (!active || row.status === 'CANCELLED' || row.status === 'NO_SHOW') continue;
    if (day && at >= day.gte && at < day.lt) {
      for (const id of ownersOfBooking(row)) booked.add(id);
    } else if (
      (avoid === 'UPCOMING' && at >= now) ||
      (avoid === 'NEARBY' && near && at >= near.gte && at < near.lt)
    ) {
      for (const id of ownersOfBooking(row)) nearby.add(id);
    }
  }

  const refused = new Map<string, RefusalReason>();
  const visits = new Map<string, { visitDates: Date[]; noShows365d: number }>();
  // La fiche gardée pour une adresse est celle qui a le plus de visites.
  const kept = new Map<string, string>();
  const byId = new Set(customers.map(({ id }) => id));
  for (const id of new Set(args.customerIds)) {
    if (!byId.has(id)) {
      refused.set(id, 'UNKNOWN');
      continue;
    }
    const summary = summarizeLifecycleReservations(history.get(id) ?? [], now);
    visits.set(id, summary);
    const key = channel === 'EMAIL' ? ownerOf.get(id)! : id;
    const current = kept.get(key);
    const better = !current || summary.visitDates.length > visits.get(current)!.visitDates.length;
    if (current) refused.set(better ? current : id, 'DUPLICATE');
    if (better) kept.set(key, id);
  }

  const pressure = contactPressure({
    eligibleIds: [...new Set([...kept.values()].map((id) => ownerOf.get(id)!))],
    contacts: contacts.map((contact) => ({
      ...contact,
      customerId: ownerOf.get(contact.customerId) ?? contact.customerId,
    })),
    sendAt,
  });
  const free = new Set(pressure.free);
  const eligible: string[] = [];
  for (const id of kept.values()) {
    const owner = ownerOf.get(id)!;
    if (booked.has(owner)) refused.set(id, 'ALREADY_BOOKED');
    else if (!free.has(owner)) refused.set(id, 'SOLICITED');
    else if (nearby.has(owner)) {
      refused.set(id, avoid === 'UPCOMING' ? 'ALREADY_BOOKED' : 'BOOKED_NEARBY');
    } else if (
      settings?.noShowPolicy === 'block' &&
      visits.get(id)!.noShows365d > DEFAULT_NOSHOW_WARNING_THRESHOLD
    ) {
      refused.set(id, 'BOOKING_BLOCKED');
    } else eligible.push(id);
  }
  return {
    eligible,
    refused,
    visits,
    timeZone,
    unsolicited: free.size,
    freeAgainAt: pressure.freeAgainAt,
  };
}
