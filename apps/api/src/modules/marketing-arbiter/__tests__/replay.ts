/** Reconstruit la base telle qu'elle était à un instant, puis lit avec les vrais adaptateurs. */
import { addDaysToDateKey } from '../../../shared/timezone/restaurant-day';
import { zonedTimeToUtc } from '../../../shared/timezone/restaurant-time';
import { serviceWindow } from '../../marketing/fill-forecast';
import { arbitrate } from '../arbiter';
import { probeBooking, readAudience, readSnapshots } from '../readers';
import type { HouseInput, ServiceInput } from '../types';
import type { Tables } from './fake-db';
import type { StudyHouse, Week } from './study';

export const TZ = 'Europe/Paris';
export const local = (iso: string) => {
  const [date, time] = iso.split('T') as [string, string];
  return zonedTimeToUtc(date, time, TZ);
};
export const tuesday = (w: Week) => addDaysToDateKey('2026-10-06', 7 * (w - 1));
export const thursday = (w: Week) => addDaysToDateKey(tuesday(w), 2);
export const evaluationAt = (w: Week) => local(`${tuesday(w)}T16:00`);

export function world(house: StudyHouse, w: Week): Tables {
  const now = evaluationAt(w);
  const restaurantId = house.id;
  const hour = house.service === 'midi' ? '12:30' : '19:30';
  const lead = house.leadChanges.filter(([at]) => local(at) <= now).at(-1)?.[1] ?? 30;
  const settings = {
    restaurantId,
    connectPublished: true,
    maxPartySize: 7,
    capacitySpecials: {},
    minLeadTimeMinutes: lead,
  };
  const reservation: Tables[string] = [];
  const book = (date: string, covers: number, createdAt: Date, state = 'CONFIRMED') => {
    for (let left = covers; left > 0; left -= 2) {
      reservation.push({
        id: `res-${reservation.length}`,
        restaurantId,
        isTest: false,
        state,
        partySize: Math.min(2, left),
        tableId: null,
        startsAt: null,
        endsAt: null,
        customerId: null,
        reservedAt: local(`${date}T${hour}`),
        createdAt,
      });
    }
  };
  const serviceBookSnapshot: Tables[string] = [];
  for (let k = 1; k <= w; k++) {
    const date = thursday(k);
    const j2 = house.j2[k - 1];
    const h2 = house.h2[k - 1];
    const past = k < w;
    if (house.fullDays.includes(date)) {
      book(date, house.seats, local(`${addDaysToDateKey(date, -20)}T11:00`));
      continue;
    }
    if (j2 === null || j2 === undefined) continue;
    const snapshot = (deadline: string, covers: number, pending = 0) =>
      serviceBookSnapshot.push({
        restaurantId,
        operatingDate: date,
        serviceId: `svc:${date}:0`,
        deadline,
        comparisonFingerprint: restaurantId,
        confirmedCovers: covers,
        pendingCovers: pending,
      });
    snapshot('J_MINUS_2', j2, house.pending[k] ?? 0);
    // L'étude ne dit rien de la présence : une réservation passée reste « confirmée ».
    book(date, j2, local(`${addDaysToDateKey(date, -3)}T11:00`));
    book(date, house.pending[k] ?? 0, local(`${addDaysToDateKey(date, -3)}T12:00`), 'PENDING');
    if (past && h2 !== null && h2 !== undefined) {
      snapshot('H_MINUS_2', h2);
      const late = house.service === 'midi' ? '09:30' : '12:00';
      book(date, h2 - j2, local(`${date}T${late}`));
    }
  }
  const ids = Array.from({ length: house.contacts }, (_, i) => `${restaurantId}-c${i}`);
  return {
    restaurant: [
      {
        id: restaurantId,
        name: house.label,
        timezone: TZ,
        // Hypothèse du rejeu : la page publique est publiée et ouverte aux clients.
        slug: restaurantId,
        publishedAt: local('2026-09-01T00:00'),
        agenticOptIn: true,
        siteStatus: 'PUBLISHED',
        openingHours: {
          thu:
            house.service === 'midi'
              ? { open: '12:00', close: '14:30', lastBooking: '13:00' }
              : { open: '19:00', close: '23:00', lastBooking: '20:00' },
        },
        closures: house.closures.map((d) => ({ startDate: d, endDate: d })),
        exposureSettings: settings,
      },
    ],
    restaurantExposureSettings: [settings],
    table: Array.from({ length: house.seats / house.tableSize }, (_, i) => ({
      id: `t${i}`,
      sectionId: null,
      capacity: house.tableSize,
      minCapacity: 1,
      isActive: true,
      floorPlan: { restaurantId, isActive: true },
    })),
    reservation,
    serviceBookSnapshot,
    customer: ids.map((id, i) => ({
      id,
      restaurantId,
      name: null,
      isVip: false,
      phone: `+33-fictif-${i}`,
      emailNormalized: `${id}@exemple.test`,
      archivedAt: null,
      mergedIntoId: null,
      updatedAt: local('2026-09-01T00:00'),
    })),
    marketingPermission: ids.map((customerId) => ({
      restaurantId,
      customerId,
      channel: 'EMAIL',
      status: 'OPTED_IN',
      source: 'FICTIF',
    })),
    marketingCampaign: house.sends
      .filter(([, , known]) => known <= w)
      // L'envoi prévu après l'évaluation de sa propre semaine n'existe pas encore.
      .filter(
        ([at, , known]) =>
          local(at) <= now || known < w || local(at) > local(`${thursday(w)}T23:59`),
      )
      .map(([at, count]) => {
        const sent = local(at) <= now;
        return {
          restaurantId,
          status: sent ? 'SENT' : 'SCHEDULED',
          scheduledAt: local(at),
          targetServiceStart: null,
          automationDispatches: [],
          legacyReactivation: null,
          audienceMembers: ids.slice(0, count).map((customerId) => ({
            customerId,
            inclusionReason: 'CHANNEL_OPT_IN',
            message: { status: sent ? 'SENT' : 'PENDING', sentAt: sent ? local(at) : null },
          })),
        };
      }),
  };
}

export type Declared = {
  bookingIntent?: HouseInput['bookingIntent'];
  /** `null` : heure d'envoi absente. Sans déclaration, le rejeu la suppose. */
  sendAt?: Date | null;
  approvedOfferWithdrawn?: boolean;
  objectiveUntil?: Date;
  /** Le gérant a explicitement suspendu le remplissage (l'objectif seul ne le fait pas). */
  fillSuspended?: boolean;
  requested?: boolean;
  offerConfirmed?: boolean;
};

export async function replay(house: StudyHouse, w: Week, declared: Declared = {}) {
  const now = evaluationAt(w);
  const restaurantId = house.id;
  const assumed =
    house.service === 'midi'
      ? local(`${thursday(w)}T10:30`)
      : local(`${addDaysToDateKey(tuesday(w), 1)}T10:00`);
  const send: ServiceInput['send'] =
    declared.sendAt === null
      ? { at: null, basis: 'ABSENTE' }
      : declared.sendAt
        ? { at: declared.sendAt, basis: 'DECLAREE' }
        : { at: assumed, basis: 'ESTIMEE' };
  const service = async (date: string, requested: boolean): Promise<ServiceInput> => {
    const snapshots = await readSnapshots({ restaurantId, serviceId: `svc:${date}:0` });
    // Sans la demande de la semaine, rien ne confirme d’offre.
    const offer =
      declared.offerConfirmed ?? (declared.requested !== false && house.offerConfirmed.includes(w));
    const probeAt = (customerAt: Date) =>
      probeBooking({
        restaurantId,
        date,
        window: serviceWindow(date, house.service),
        partySize: 2,
        customerAt,
        knownAt: now,
      });
    return {
      key: `${date}:${house.service}`,
      nextCheckpoint: local(`${addDaysToDateKey(date, -1)}T16:00`),
      booking: await probeAt(local(`${date}T${house.service === 'midi' ? '10:30' : '12:00'}`)),
      reception: send.at ? await probeAt(send.at) : { ok: false, error: 'HEURE_ABSENTE' },
      send,
      target: snapshots.target,
      comparables: snapshots.comparables,
      audience: await readAudience({
        restaurantId,
        sendAt: send.at ?? now,
        knownAt: now,
        slot: { date, service: house.service },
        houseGapHours: house.houseGapHours,
      }),
      offerConfirmed: offer,
      ...(declared.approvedOfferWithdrawn ? { approvedOfferWithdrawn: true } : {}),
      ...(requested ? { request: { offerConfirmed: offer || date !== thursday(w) } } : {}),
    };
  };
  const services = [await service(thursday(w), declared.requested ?? house.requests.includes(w))];
  if (house.extraRequest?.week === w) services.push(await service(house.extraRequest.date, true));
  const input: HouseInput = {
    restaurantId,
    now,
    bookingIntent: declared.bookingIntent ?? 'INCONNU',
    timezone: TZ,
    ...(house.objectiveFrom && w >= house.objectiveFrom
      ? {
          objective: {
            label: 'bons cadeaux',
            fillSuspended: declared.fillSuspended ?? false,
            until: declared.objectiveUntil ?? local('2026-12-24T23:59'),
          },
        }
      : {}),
  };
  return { ...arbitrate(input, services), services, input };
}
