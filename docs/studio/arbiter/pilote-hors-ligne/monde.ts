/**
 * Monde FICTIF du banc hors ligne. Aucune maison, réservation, personne ni mesure réelle.
 * Une maison, un jeudi (18 mars 2027), déjeuner à 12 h et dîner à 19 h, huit jeudis de référence.
 */
import type { ResolvedService } from '../../../../apps/api/src/modules/service-context/service-resolution';
import { resolveOperatingDay } from '../../../../apps/api/src/modules/service-context/service-resolution';
import {
  buildServiceComparisonFingerprint,
  buildServiceComparisonParams,
} from '../../../../apps/api/src/modules/service-book-memory/service-book-memory.deadlines';
import type { Tables } from '../../../../apps/api/src/modules/marketing-arbiter/__tests__/fake-db';
import { addDaysToDateKey } from '../../../../apps/api/src/shared/timezone/restaurant-day';

export const MAISON = '3f6a1b2c-9d4e-4a7b-8c1d-2e3f4a5b6c7d';
export const FUSEAU = 'Europe/Paris';
export const JEUDI = '2027-03-18';
export type Service = 'midi' | 'soir';
export type Echeance = 'J_MINUS_2' | 'J_MINUS_1' | 'H_MINUS_2';

export const d = (iso: string) => new Date(iso);
/** Heure de Paris en mars 2027, avant le passage à l’heure d’été. */
export const paris = (jour: string, heure: string) => d(`${jour}T${heure}:00+01:00`);
export const MARDI_16H = paris('2027-03-16', '16:00');
export const MERCREDI_16H = paris('2027-03-17', '16:00');
export const MERCREDI_1614 = paris('2027-03-17', '16:14');
export const MERCREDI_1615 = paris('2027-03-17', '16:15');

export const HORAIRES = {
  thu: {
    open: '12:00',
    close: '23:00',
    services: [
      { open: '12:00', close: '14:30' },
      { open: '19:00', close: '23:00' },
    ],
  },
};

export function serviceDu(date: string, service: Service, now: Date): ResolvedService {
  const jour = resolveOperatingDay({
    date,
    timeZone: FUSEAU,
    openingHours: HORAIRES,
    closures: [],
    now,
  });
  const trouve = jour.services[service === 'midi' ? 0 : 1];
  if (!trouve) throw new Error(`service fermé : ${date} ${service}`);
  return trouve;
}

/** Couverts confirmés des huit jeudis précédents, du plus ancien au plus récent. */
export const REFERENCES: Record<Service, Record<Echeance, number[]>> = {
  midi: {
    J_MINUS_2: [8, 10, 9, 12, 11, 10, 13, 9],
    J_MINUS_1: [12, 14, 13, 16, 15, 14, 17, 13],
    H_MINUS_2: [14, 20, 19, 22, 21, 20, 23, 19],
  },
  soir: {
    J_MINUS_2: [14, 16, 15, 18, 17, 16, 19, 15],
    J_MINUS_1: [18, 20, 19, 22, 21, 20, 23, 19],
    H_MINUS_2: [22, 24, 23, 27, 25, 24, 28, 23],
  },
};

export const jeudisPrecedents = (n: number) =>
  Array.from({ length: n }, (_, i) => addDaysToDateKey(JEUDI, -7 * (n - i)));

/** Les relevés de référence, avec les empreintes calculées par les règles existantes. */
export function releves(restaurantId = MAISON) {
  return jeudisPrecedents(8).flatMap((date, i) =>
    (['midi', 'soir'] as const).flatMap((service) => {
      const resolu = serviceDu(date, service, MARDI_16H);
      const params = buildServiceComparisonParams(resolu, FUSEAU);
      return (['J_MINUS_2', 'J_MINUS_1', 'H_MINUS_2'] as const).map((deadline) => ({
        id: `${restaurantId}-${date}-${service}-${deadline}`,
        restaurantId,
        operatingDate: date,
        serviceId: resolu.id,
        deadline: deadline as string,
        definitionVersion: 1,
        comparisonFingerprint: buildServiceComparisonFingerprint(params),
        comparisonParams: params as Record<string, unknown>,
        plannedAt: resolu.start,
        measuredAt: resolu.start,
        delaySeconds: 0,
        confirmedReservations: REFERENCES[service][deadline][i]! / 2,
        confirmedCovers: REFERENCES[service][deadline][i]!,
        pendingReservations: 0,
        pendingCovers: 0,
        createdAt: d('2027-01-01T00:00:00Z'),
      }));
    }),
  );
}

export type Ligne = {
  id: string;
  restaurantId: string;
  reservedAt: Date;
  createdAt: Date;
  partySize: number;
  state: string;
  source: string | null;
  isTest: boolean;
  customerId: string | null;
};

/** Réservations de deux couverts pour le jeudi visé, toutes connues à partir de `creeLe`. */
export function reservations(
  service: Service,
  couverts: number,
  creeLe: Date,
  state = 'CONFIRMED',
): Ligne[] {
  const heures = service === 'midi' ? ['12:00', '12:30', '13:00'] : ['19:00', '20:00', '21:00'];
  return Array.from({ length: Math.ceil(couverts / 2) }, (_, i) => ({
    id: `${service}-${state}-${creeLe.getTime()}-${i}`,
    restaurantId: MAISON,
    reservedAt: paris(JEUDI, heures[i % heures.length]!),
    createdAt: creeLe,
    partySize: Math.min(2, couverts - 2 * i),
    state,
    source: null,
    isTest: false,
    customerId: null,
  }));
}

const CLIENTS = ['01', '02', '03'];

/** Tables de la base de lecture : maison publiée, 8 tables de 2, 4 tables de 4, 3 clients inscrits. */
export function base(args: {
  delaiMinutes: number;
  lignes?: Ligne[];
  relevesLus?: ReturnType<typeof releves>;
  campagnes?: Array<Record<string, unknown>>;
}): Tables {
  // Deux jeudis passés par client : l'arbitre les reconnaît comme habitués du créneau.
  const visites = CLIENTS.flatMap((client) =>
    ['2027-02-18', '2027-03-04']
      .flatMap((jour) => (['12:30', '19:30'] as const).map((heure) => ({ jour, heure })))
      .map(({ jour, heure }) => ({
        id: `visite-${client}-${jour}-${heure}`,
        restaurantId: MAISON,
        reservedAt: paris(jour, heure),
        createdAt: paris('2027-02-01', '10:00'),
        partySize: 2,
        state: 'HONORED',
        source: null,
        isTest: false,
        customerId: client,
        channel: 'ADMIN',
      })),
  );
  return {
    restaurant: [
      {
        id: MAISON,
        timezone: FUSEAU,
        slug: 'maison-fictive',
        publishedAt: d('2027-01-01T00:00:00Z'),
        agenticOptIn: true,
        siteStatus: 'ACTIVE',
        openingHours: HORAIRES,
        closures: [],
        exposureSettings: { connectPublished: true, maxPartySize: 8, capacitySpecials: {} },
      },
    ],
    restaurantExposureSettings: [{ restaurantId: MAISON, minLeadTimeMinutes: args.delaiMinutes }],
    table: Array.from({ length: 12 }, (_, i) => ({
      id: `t${i}`,
      capacity: i < 8 ? 2 : 4,
      minCapacity: 1,
      isActive: true,
      floorPlan: { restaurantId: MAISON, isActive: true },
    })),
    reservation: [...visites, ...(args.lignes ?? [])],
    reservationAuditLog: visites.map((v) => ({
      reservationId: v.id,
      toState: 'HONORED',
      createdAt: v.reservedAt,
    })),
    customer: CLIENTS.map((id) => ({
      id,
      restaurantId: MAISON,
      name: `Client fictif ${id}`,
      isVip: false,
      phone: `+3360000${id}`,
      emailNormalized: `${id}@exemple.test`,
      archivedAt: null,
      mergedIntoId: null,
      updatedAt: d('2027-01-01T00:00:00Z'),
    })),
    marketingPermission: CLIENTS.map((customerId) => ({
      restaurantId: MAISON,
      customerId,
      channel: 'EMAIL',
      status: 'OPTED_IN',
      source: 'TEST',
    })),
    serviceBookSnapshot: args.relevesLus ?? releves(),
    marketingCampaign: args.campagnes ?? [],
  };
}

/** Une campagne déjà envoyée aux trois clients, pour le cas « pression commerciale ». */
export function campagneRecente(envoyeeLe: Date) {
  return {
    restaurantId: MAISON,
    status: 'SENT',
    scheduledAt: null,
    automationDispatches: [],
    legacyReactivation: null,
    audienceMembers: CLIENTS.map((customerId) => ({
      customerId,
      inclusionReason: 'CHANNEL_OPT_IN',
      message: { status: 'SENT', sentAt: envoyeeLe },
    })),
  };
}
