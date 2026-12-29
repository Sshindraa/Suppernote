/**
 * Adaptateurs en lecture seule entre les contrats existants et l'arbitre. Aucune écriture : ni base,
 * ni Redis (la disponibilité est lue avec un client de transaction, ce qui contourne son cache).
 * Expérimental : aucun appelant dans le produit.
 */
import type { Prisma } from '@prisma/client';
import { db } from '../../shared/db/client';
import { loadMinLeadTimeMinutes } from '../../shared/reservations/lead-time';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';
import { zonedTimeToUtc } from '../../shared/timezone/restaurant-time';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
} from '../../shared/timezone/restaurant-day';
import { clockPartsInTimeZone } from '../companion/query-data';
import { isInService, type TonightService } from '../companion/tonight';
import { CapacityAwareAvailabilityService } from '../floor-plan/availability-capacity-aware.service';
import { isPublicConnectPage } from '../connect/connect.types';
import { buildAudience, messageOutcome } from '../marketing/marketing-campaign.service';
import { tierOf } from '../marketing/fill-targeting';
import {
  SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES,
  SERVICE_BOOK_COMPARISON_WINDOW_WEEKS,
} from '../service-book-memory/service-book-memory.constants';
import { LATE_HABIT_MIN, LATE_HABIT_SERVICES } from './constants';
import { contactPressure, type Contact } from './pressure';
import type { Audience, BookingProbe, Comparable, Read } from './types';

const DAY_MS = 24 * 3600_000;
const PRESENCE_STATES = ['SEATED', 'HONORED'];

/**
 * Ce qu'une ligne de réservation établit sur son canal. `PHONE` est la valeur par défaut de la
 * base : sans appel rattaché, elle n'établit rien. Un assistant ou une promotion de liste
 * d'attente ne montrent pas que le client a utilisé un lien web.
 */
export function bookingChannel(r: {
  channel?: string | null;
  callId?: string | null;
  source?: string | null;
}): 'web' | 'other' | 'unknown' {
  if (r.channel === 'WEB') return r.source === 'waiting_list' ? 'other' : 'web';
  if (r.channel === 'PHONE') return r.callId ? 'other' : 'unknown';
  return r.channel ? 'other' : 'unknown';
}

async function attempt<T>(restaurantId: string, load: () => Promise<T>): Promise<Read<T>> {
  try {
    return { ok: true, restaurantId, value: await load() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Rejoue ce que verrait un client en ligne à l'instant `customerAt`, avec le délai réel. */
export function probeBooking(args: {
  restaurantId: string;
  date: string;
  window: { start: Date; end: Date };
  partySize: number;
  customerAt: Date;
  /** Instant de la décision : rien de postérieur n'entre dans l'historique. */
  knownAt: Date;
}): Promise<Read<BookingProbe>> {
  const { restaurantId, date, window, partySize, customerAt, knownAt } = args;
  return attempt(restaurantId, async () => {
    const restaurant = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        timezone: true,
        exposureSettings: true,
        slug: true,
        publishedAt: true,
        agenticOptIn: true,
        siteStatus: true,
      },
    });
    if (!restaurant) throw new Error('RESTAURANT_INTROUVABLE');
    const minLeadTimeMinutes = await loadMinLeadTimeMinutes(db, restaurantId);
    const zone = normalizeRestaurantTimeZone(restaurant.timezone);
    const count = () => ({ services: 0, reservations: 0 });
    const late = {
      services: 0,
      web: count(),
      other: count(),
      unknown: count(),
      overlap: 0,
      webOrUnknown: 0,
    };
    let slots = 'aucun';
    let closesAt: Date | null = null;
    const result = (state: BookingProbe['state'], habitual = false): BookingProbe => ({
      state,
      minLeadTimeMinutes,
      habitual,
      at: customerAt,
      date,
      partySize,
      slots,
      closesAt,
      late,
    });
    // Mêmes conditions que la page publique : publication, site actif, taille maximale.
    const settings = restaurant.exposureSettings;
    if (
      !isPublicConnectPage(restaurant) ||
      restaurant.siteStatus === 'SUSPENDED' ||
      restaurant.siteStatus === 'ARCHIVED' ||
      partySize > (settings?.maxPartySize ?? partySize)
    ) {
      return result('RESTRICTION');
    }
    const free = async (lead: number) => {
      // `db` en second argument : aperçu privé, le cache Redis n'est ni lu ni écrit.
      const dto = await new CapacityAwareAvailabilityService(db).getAvailability(
        { restaurantId, date, partySize, now: customerAt, minLeadTimeMinutes: lead },
        db,
      );
      return dto.slots.filter((slot) => {
        const at = zonedTimeToUtc(date, slot.time, zone);
        return at >= window.start && at < window.end;
      });
    };
    const online = await free(minLeadTimeMinutes);
    if (online.length === 0) return result('FERME');
    const first = online[0]!.time;
    const last = online[online.length - 1]!.time;
    slots = first === last ? first : `${first} à ${last}`;
    closesAt = new Date(zonedTimeToUtc(date, last, zone).getTime() - minLeadTimeMinutes * 60_000);
    if (online.some((slot) => slot.available)) return result('RESERVABLE');
    // La disponibilité compte les réservations temporaires à l'heure réelle, pas à `customerAt`.
    const held = await db.agenticHold.findFirst({
      where: {
        restaurantId,
        type: 'HOLD',
        status: 'ACTIVE',
        expiresAt: { gt: new Date() },
        slotStart: { gte: window.start, lt: window.end },
      },
      select: { id: true },
    });
    if (held) return result('INCERTAIN');
    if (!(await free(0)).some((slot) => slot.available)) return result('COMPLET');

    const past = await db.reservation.findMany({
      where: {
        restaurantId,
        isTest: false,
        state: { in: [...COUNTED_RESERVATION_STATES] },
        reservedAt: {
          gte: new Date(window.start.getTime() - 84 * DAY_MS),
          lt: new Date(Math.min(window.start.getTime(), knownAt.getTime())),
        },
        createdAt: { lte: knownAt },
      },
      select: { reservedAt: true, createdAt: true, channel: true, callId: true, source: true },
    });
    for (let k = 1; k <= 12 && late.services < LATE_HABIT_SERVICES; k++) {
      // shortcut: semaines de 7 × 24 h ; une heure d'écart aux changements d'heure ne change rien ici.
      const start = window.start.getTime() - 7 * k * DAY_MS;
      const end = window.end.getTime() - 7 * k * DAY_MS;
      const rows = past.filter(
        (r) => r.reservedAt.getTime() >= start && r.reservedAt.getTime() < end,
      );
      if (rows.length === 0) continue;
      late.services++;
      const tardy = rows
        .filter((r) => r.reservedAt.getTime() - r.createdAt.getTime() < minLeadTimeMinutes * 60_000)
        .map(bookingChannel);
      for (const kind of ['web', 'other', 'unknown'] as const) {
        const found = tardy.filter((t) => t === kind).length;
        if (found === 0) continue;
        late[kind].services++;
        late[kind].reservations += found;
      }
      if (new Set(tardy).size > 1) late.overlap++;
      if (tardy.some((t) => t !== 'other')) late.webOrUnknown++;
    }
    return result('REFUS_DELAI', late.web.services >= LATE_HABIT_MIN);
  });
}

/**
 * Invitations déjà envoyées, programmées ou en route, tous canaux confondus. `since` borne la lecture :
 * avant cette date, seuls les envois encore à venir comptent.
 */
export async function loadMarketingContacts(
  restaurantId: string,
  since?: Date,
  /** `sentOnly` : ignore les envois seulement prévus. `campaignId` : la campagne en cours d'envoi. */
  options: {
    sentOnly?: boolean;
    campaignId?: string;
    customerIds?: string[];
    /** La transaction qui tient le verrou d'envoi. */
    database?: Pick<Prisma.TransactionClient, 'marketingCampaign'>;
  } = {},
): Promise<Contact[]> {
  const recent: Prisma.MarketingCampaignWhereInput = since
    ? {
        OR: [
          { status: { in: ['SCHEDULED', 'SENDING'] } },
          { status: { in: ['READY', 'PAUSED'] }, updatedAt: { gte: since } },
          { messages: { some: { sentAt: { gte: since } } } },
          {
            messages: {
              some: { status: { in: ['SENDING', 'FAILED'] }, updatedAt: { gte: since } },
            },
          },
        ],
      }
    : {};
  const campaigns = await (options.database ?? db).marketingCampaign.findMany({
    where: { restaurantId, ...recent },
    select: {
      id: true,
      status: true,
      scheduledAt: true,
      automationDispatches: { select: { id: true }, take: 1 },
      legacyReactivation: { select: { id: true } },
      audienceMembers: {
        where: {
          ...(options.customerIds && { customerId: { in: options.customerIds } }),
          // En `sentOnly`, seul un message parti, en départ ou en échec peut compter : inutile de
          // relire les milliers de destinataires encore en attente.
          ...(options.sentOnly && {
            message: {
              is: { OR: [{ sentAt: { not: null } }, { status: { in: ['SENDING', 'FAILED'] } }] },
            },
          }),
        },
        select: {
          customerId: true,
          inclusionReason: true,
          message: {
            select: {
              status: true,
              sentAt: true,
              acceptedAt: true,
              errorCode: true,
              updatedAt: true,
            },
          },
        },
      },
    },
  });
  // Un échec dont on ignore s'il est parti compte comme un message peut-être reçu.
  const maybeReceived = (
    message: (typeof campaigns)[number]['audienceMembers'][number]['message'],
  ) =>
    !!since &&
    message?.status === 'FAILED' &&
    message.updatedAt >= since &&
    messageOutcome(message) === 'toVerify';
  const contacts: Contact[] = [];
  for (const campaign of campaigns) {
    const approvedWithoutTime =
      campaign.status === 'SENDING' ||
      campaign.status === 'PAUSED' ||
      (campaign.status === 'READY' &&
        ((campaign.automationDispatches?.length ?? 0) > 0 || !!campaign.legacyReactivation));
    for (const member of campaign.audienceMembers) {
      if (member.inclusionReason === 'HOLDOUT') continue;
      const sentAt = member.message?.sentAt ?? null;
      const customerId = member.customerId;
      if (sentAt) contacts.push({ customerId, at: sentAt, kind: 'ENVOYE' });
      else if (options.sentOnly) {
        if (member.message?.status === 'SENDING' || maybeReceived(member.message)) {
          contacts.push({ customerId, at: null, kind: 'PROGRAMME' });
        }
      } else if (campaign.status === 'SCHEDULED') {
        contacts.push({ customerId, at: campaign.scheduledAt, kind: 'PROGRAMME' });
      } else if (
        approvedWithoutTime ||
        member.message?.status === 'SENDING' ||
        maybeReceived(member.message)
      ) {
        contacts.push({ customerId, at: null, kind: 'PROGRAMME' });
      }
    }
  }
  return contacts;
}

/** Contacts joignables et autorisés, moins ceux qu'un envoi passé ou approuvé protège. */
export function readAudience(args: {
  restaurantId: string;
  sendAt: Date;
  /** Instant de la décision : une présence apprise après ne compte pas. */
  knownAt: Date;
  /** Service visé : sert à reconnaître ses habitués. */
  slot: { date: string; service: TonightService };
  houseGapHours?: number;
}): Promise<Read<Audience>> {
  const { restaurantId, sendAt, knownAt } = args;
  return attempt(restaurantId, async () => {
    // Autorisations, exclusions et désinscriptions : la règle existante, canal par canal.
    const eligible = new Set<string>();
    for (const channel of ['EMAIL', 'SMS', 'WHATSAPP'] as const) {
      const audience = await buildAudience({
        restaurantId,
        channel,
        allCustomers: true,
        now: sendAt,
      });
      for (const member of audience.members) eligible.add(member.customerId);
    }

    const contacts = await loadMarketingContacts(restaurantId);

    // Deux fiches avec la même adresse ou le même numéro : le recoupement entre canaux n'est pas sûr.
    const customers = await db.customer.findMany({
      where: { restaurantId, archivedAt: null, mergedIntoId: null },
      select: { id: true, phone: true, emailNormalized: true },
    });
    const owners = new Map<string, string[]>();
    for (const customer of customers) {
      for (const address of [customer.emailNormalized, customer.phone]) {
        if (address) owners.set(address, [...(owners.get(address) ?? []), customer.id]);
      }
    }
    const unreliableIds = [...owners.values()].filter((ids) => ids.length > 1).flat();

    const pressure = contactPressure({
      eligibleIds: [...eligible],
      contacts,
      sendAt,
      houseGapHours: args.houseGapHours,
      unreliableIds,
    });

    const restaurant = await db.restaurant.findUnique({
      where: { id: restaurantId },
      select: { timezone: true },
    });
    const zone = normalizeRestaurantTimeZone(restaurant?.timezone);
    const booked = await db.reservation.findMany({
      where: {
        restaurantId,
        isTest: false,
        customerId: { in: [...eligible] },
        state: { in: [...COUNTED_RESERVATION_STATES] },
        reservedAt: { gte: new Date(knownAt.getTime() - 365 * DAY_MS), lt: knownAt },
        createdAt: { lte: knownAt },
      },
      select: { id: true, customerId: true, reservedAt: true, state: true },
    });
    // Une présence n'est établie que si l'équipe l'a saisie, et à une date antérieure à la décision.
    const closed = booked.filter((r) => PRESENCE_STATES.includes(r.state));
    const logs = await db.reservationAuditLog.findMany({
      where: {
        reservationId: { in: closed.map((r) => r.id) },
        toState: { in: PRESENCE_STATES },
        createdAt: { lte: knownAt },
      },
      select: { reservationId: true },
    });
    const dated = new Set(logs.map((log) => log.reservationId));
    const visits = closed.filter((r) => dated.has(r.id));
    const came = new Set(visits.map((v) => v.customerId));
    const reserved = new Set(booked.map((v) => v.customerId));
    const free = new Set(pressure.free);
    const history = {
      attested: came.size,
      bookedOnly: [...reserved].filter((id) => !came.has(id)).length,
      none: eligible.size - reserved.size,
      protectedAttested: [...came].filter((id) => !free.has(id!)).length,
    };

    // Public pertinent : sans présence établie chez les libres, l'affinité reste inconnue.
    let slotRegulars: number | null = null;
    if (pressure.free.some((id) => came.has(id))) {
      const targetDay = new Date(`${args.slot.date}T12:00:00Z`).getUTCDay();
      slotRegulars = pressure.free.filter((id) => {
        const mine = visits.filter((v) => v.customerId === id);
        const slot = mine.filter(
          (v) =>
            isInService(v.reservedAt, args.slot.service, zone) &&
            clockPartsInTimeZone(v.reservedAt, zone).weekday === targetDay,
        );
        const last = (list: typeof mine) => Math.max(0, ...list.map((v) => v.reservedAt.getTime()));
        return (
          tierOf(
            {
              slotVisits: slot.length,
              visits: mine.length,
              lastSlotAt: last(slot),
              lastAt: last(mine),
            },
            sendAt,
          ) === 'CRENEAU'
        );
      }).length;
    }

    return {
      eligible: eligible.size,
      free: pressure.free.length,
      protected: pressure.protected,
      uncertain: pressure.uncertain,
      slotRegulars,
      freeAgainAt: pressure.freeAgainAt,
      freeSince: pressure.freeSince,
      history,
    };
  });
}

/** Relevés J−2 du carnet et leurs fins H−2, à configuration identique. */
export async function readSnapshots(args: { restaurantId: string; serviceId: string }) {
  const { restaurantId, serviceId } = args;
  const found = await attempt(restaurantId, async () =>
    db.serviceBookSnapshot.findFirst({
      where: { restaurantId, serviceId, deadline: 'J_MINUS_2' },
    }),
  );
  const target: Read<{ confirmed: number; pending: number } | null> = found.ok
    ? {
        ...found,
        value: found.value
          ? { confirmed: found.value.confirmedCovers, pending: found.value.pendingCovers }
          : null,
      }
    : found;
  const comparables = await attempt(restaurantId, async (): Promise<Comparable[]> => {
    if (!found.ok) throw new Error(found.error);
    if (!found.value) return [];
    const { operatingDate, comparisonFingerprint } = found.value;
    const rows = await db.serviceBookSnapshot.findMany({
      where: {
        restaurantId,
        comparisonFingerprint,
        deadline: { in: ['J_MINUS_2', 'H_MINUS_2'] },
        operatingDate: {
          gte: addDaysToDateKey(operatingDate, -SERVICE_BOOK_COMPARISON_WINDOW_WEEKS * 7),
          lt: operatingDate,
        },
      },
    });
    return rows
      .filter((row) => row.deadline === 'J_MINUS_2')
      .sort((a, b) => a.operatingDate.localeCompare(b.operatingDate))
      .slice(-SERVICE_BOOK_COMPARISON_MAX_OCCURRENCES)
      .map((row) => ({
        date: row.operatingDate,
        confirmed: row.confirmedCovers,
        h2:
          rows.find((o) => o.deadline === 'H_MINUS_2' && o.serviceId === row.serviceId)
            ?.confirmedCovers ?? null,
        origin: 'RELEVE' as const,
      }));
  });
  return { target, comparables };
}
