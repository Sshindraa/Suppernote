/**
 * Contrat commun : un client autorisé peut-il être invité maintenant ? Appelé quand un brouillon se
 * prépare, et fait pour être rappelé juste avant l'envoi, quel que soit le parcours qui a créé la
 * campagne. Ne juge ni le consentement ni les oppositions : `buildAudience` et le worker le font.
 */
import type { Prisma } from '@prisma/client';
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
/** Au-delà, mieux vaut tout lire d'une fois que passer des milliers de paramètres à Postgres. */
const SCOPED_UP_TO = 500;

export type AvoidRule = 'NEARBY' | 'UPCOMING';

/** La règle propre à l'objectif d'une campagne, la même à la préparation et au départ. */
export function avoidRuleFor(campaign: {
  /** Objectif de la sélection des destinataires : `service`, `return`, `occasion` ou `group`. */
  goal?: unknown;
  objective?: string;
  vipReactivation?: boolean;
  segmentKey?: string | null;
  /** Audience calculée par le remplissage de service. */
  fill?: boolean;
}): AvoidRule | undefined {
  const { goal, objective, vipReactivation, segmentKey, fill } = campaign;
  if (
    goal === 'return' ||
    vipReactivation ||
    objective === 'LEGACY_REACTIVATION' ||
    objective === 'AUTOMATION_DORMANT' ||
    segmentKey === 'dormant_90d' ||
    segmentKey === 'cancelled_without_return'
  ) {
    return 'UPCOMING';
  }
  return goal === 'service' || fill ? 'NEARBY' : undefined;
}

/**
 * Fiches, réservations et invitations utiles. Pour un petit lot (le départ), seulement les fiches des
 * destinataires et de leurs doubles d'adresse, leur historique, et les réservations à partir de
 * `bookedFrom` qui portent leur numéro ou leur adresse.
 */
async function loadRecipientData(
  restaurantId: string,
  customerIds: string[],
  since: Date,
  bookedFrom: Date,
  contactOptions: { sentOnly: boolean; campaignId?: string },
) {
  const active = { archivedAt: null, mergedIntoId: null };
  // Fiches archivées ou fusionnées : jamais destinataires, mais leurs messages comptent pour
  // l'adresse dans la règle des sept jours.
  const retired = { OR: [{ archivedAt: { not: null } }, { mergedIntoId: { not: null } }] };
  const select = { id: true, phone: true, emailNormalized: true } as const;
  const reservationSelect = {
    customerId: true,
    customerPhone: true,
    customerEmail: true,
    state: true,
    status: true,
    startsAt: true,
    reservedAt: true,
  } as const;
  const reservations = { isTest: false, NOT: { state: 'CANCELLED' as const } };
  if (customerIds.length > SCOPED_UP_TO) {
    return Promise.all([
      db.customer.findMany({ where: { restaurantId, ...active }, select }),
      db.reservation.findMany({
        where: { restaurantId, ...reservations },
        select: reservationSelect,
      }),
      loadMarketingContacts(restaurantId, since, contactOptions),
      db.customer.findMany({
        where: { restaurantId, emailNormalized: { not: null }, ...retired },
        select,
      }),
    ]);
  }
  const asked = await db.customer.findMany({
    where: { restaurantId, ...active, id: { in: customerIds } },
    select,
  });
  const emails = asked.flatMap((row) => row.emailNormalized ?? []);
  const twins = emails.length
    ? await db.customer.findMany({
        where: {
          restaurantId,
          ...active,
          emailNormalized: { in: emails },
          id: { notIn: customerIds },
        },
        select,
      })
    : [];
  const customers = [...asked, ...twins];
  const ids = customers.map((row) => row.id);
  const former = emails.length
    ? await db.customer.findMany({
        where: { restaurantId, emailNormalized: { in: emails }, ...retired },
        select,
      })
    : [];
  // Une réservation sans fiche, ou rattachée à une autre : retrouvée par la fin du numéro ou par
  // l'adresse, puis jugée exactement comme les autres. La base trie, pour ne pas tout relire.
  const tails = customers
    .map((row) => (row.phone ?? '').replace(/\D/g, '').slice(-9))
    .filter((tail) => tail.length >= 6);
  const matched = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM reservations
    WHERE restaurant_id = ${restaurantId}
      AND (reserved_at >= ${bookedFrom} OR starts_at >= ${bookedFrom})
      AND (right(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 9) = ANY(${tails}::text[])
        OR lower(btrim(customer_email)) = ANY(${emails}::text[]))`;
  const [found, contacts] = await Promise.all([
    db.reservation.findMany({
      where: {
        restaurantId,
        ...reservations,
        OR: [{ customerId: { in: ids } }, { id: { in: matched.map((row) => row.id) } }],
      },
      select: reservationSelect,
    }),
    loadMarketingContacts(restaurantId, since, {
      ...contactOptions,
      customerIds: [...ids, ...former.map((row) => row.id)],
    }),
  ]);
  return [customers, found, contacts, former] as const;
}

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
  /**
   * En `SEND`, la campagne en cours : ses destinataires en attente ne la bloquent pas. Un message
   * déjà réservé ou parti compte, même le sien : à appeler avant de réserver.
   */
  campaignId?: string;
  /** La valeur enregistrée sur la campagne ; la journée visée est lue à l'heure du restaurant. */
  targetServiceStart?: Date | null;
  /** Écarte aussi les clients attendus à quelques jours près, ou déjà attendus un autre jour. */
  avoid?: AvoidRule;
  now?: Date;
};

export type Eligibility = {
  eligible: string[];
  refused: Map<string, RefusalReason>;
  visits: Map<string, { visitDates: Date[]; noShows365d: number }>;
  timeZone: string;
  /** Les fiches qui partagent l'adresse de chaque destinataire : une seule invitation pour elles. */
  sameAddress: Map<string, string[]>;
  /** Clients sans invitation à moins de 7 jours, avant les autres règles. */
  unsolicited: number;
  freeAgainAt: Date | null;
};

export async function checkRecipientEligibility(args: EligibilityArgs): Promise<Eligibility> {
  const { restaurantId, channel, sendAt, moment, campaignId, targetServiceStart, avoid } = args;
  const now = args.now ?? new Date();
  const [restaurant, [customers, reservations, contacts, former], settings] = await Promise.all([
    db.restaurant.findUnique({ where: { id: restaurantId }, select: { timezone: true } }),
    loadRecipientData(
      restaurantId,
      args.customerIds,
      new Date(sendAt.getTime() - PILOT_GAP_HOURS * 3_600_000),
      new Date(
        Math.min(now.getTime(), targetServiceStart?.getTime() ?? now.getTime()) -
          (NEARBY_DAYS + 2) * 86_400_000,
      ),
      { sentOnly: moment === 'SEND', campaignId },
    ),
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
  // Les anciennes fiches d'une adresse ne comptent que pour les messages qu'elle a déjà reçus.
  const formerOwner = new Map(
    former.flatMap(({ id, emailNormalized }) => {
      const owner = emailNormalized ? idsByEmail.get(emailNormalized) : undefined;
      return owner ? [[id, owner] as const] : [];
    }),
  );
  const idByPhone = new Map(
    customers.flatMap(({ id, phone }) =>
      (phone ? customerPhoneLookupValues(phone) : []).map((value) => [value, id] as const),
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
      customerId:
        ownerOf.get(contact.customerId) ??
        formerOwner.get(contact.customerId) ??
        contact.customerId,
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
  const idsByOwner = new Map<string, string[]>();
  for (const [id, owner] of [...ownerOf, ...formerOwner]) {
    idsByOwner.set(owner, [...(idsByOwner.get(owner) ?? []), id]);
  }
  const sameAddress = new Map(
    args.customerIds.map((id) => [id, idsByOwner.get(ownerOf.get(id) ?? id) ?? [id]]),
  );
  return {
    eligible,
    refused,
    visits,
    timeZone,
    sameAddress,
    unsolicited: free.size,
    freeAgainAt: pressure.freeAgainAt,
  };
}

/**
 * La règle des sept jours pour une seule adresse, au moment de réserver son message : à appeler dans
 * la transaction qui tient le verrou d'envoi du restaurant.
 */
export async function solicitedSinceCheck(
  tx: Pick<Prisma.TransactionClient, 'marketingCampaign'>,
  args: { restaurantId: string; customerIds: string[]; campaignId: string; sendAt: Date },
): Promise<boolean> {
  const { restaurantId, customerIds, campaignId, sendAt } = args;
  const contacts = await loadMarketingContacts(
    restaurantId,
    new Date(sendAt.getTime() - PILOT_GAP_HOURS * 3_600_000),
    { sentOnly: true, campaignId, customerIds, database: tx },
  );
  const pressure = contactPressure({
    eligibleIds: ['adresse'],
    contacts: contacts.map((contact) => ({ ...contact, customerId: 'adresse' })),
    sendAt,
  });
  return pressure.free.length === 0;
}
