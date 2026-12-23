/**
 * Banc hors ligne : rejoue la décision du pilote avec les lecteurs et les règles EXISTANTS.
 * Ce qui n'existe pas dans le produit est marqué SIMULÉ. Rien n'est envoyé ni écrit.
 */
import { decideService } from '../../../../apps/api/src/modules/marketing-arbiter/arbiter';
import {
  probeBooking,
  readAudience,
  readSnapshots,
} from '../../../../apps/api/src/modules/marketing-arbiter/readers';
import type {
  Comparable,
  Decision,
  Read,
} from '../../../../apps/api/src/modules/marketing-arbiter/types';
import { CapacityAwareAvailabilityService } from '../../../../apps/api/src/modules/floor-plan/availability-capacity-aware.service';
import { ServiceBookMemoryCaptureService } from '../../../../apps/api/src/modules/service-book-memory/service-book-memory.capture';
import { ServiceBookMemoryReadService } from '../../../../apps/api/src/modules/service-book-memory/service-book-memory.read';
import {
  computeServiceIndicators,
  isWalkInReservation,
} from '../../../../apps/api/src/modules/service-context/service-indicators';
import type { Tables } from '../../../../apps/api/src/modules/marketing-arbiter/__tests__/fake-db';
import { db } from '../../../../apps/api/src/shared/db/client';
import { zonedTimeToUtc } from '../../../../apps/api/src/shared/timezone/restaurant-time';
import { FakeServiceBookPrisma } from '../../../../apps/api/src/modules/service-book-memory/__tests__/fixtures';
import {
  d,
  FUSEAU,
  HORAIRES,
  JEUDI,
  MAISON,
  serviceDu,
  type Echeance,
  type Ligne,
  type Service,
} from './monde';

const minutes = (ms: number) => Math.round(ms / 60_000);
export const duree = (min: number) =>
  min <= 0 ? 'aucune' : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;

/** Temps restant pour réserver en ligne, créneau par créneau, avec la disponibilité existante. */
export async function fenetre(args: {
  service: Service;
  personnes: number;
  delaiMinutes: number;
  instant: Date;
}) {
  const resolu = serviceDu(JEUDI, args.service, args.instant);
  const lire = (lead: number) =>
    new CapacityAwareAvailabilityService(db).getAvailability(
      {
        restaurantId: MAISON,
        date: JEUDI,
        partySize: args.personnes,
        now: args.instant,
        minLeadTimeMinutes: lead,
      },
      db,
    );
  const creneaux = (await lire(args.delaiMinutes)).slots
    .map((s) => ({ ...s, debut: zonedTimeToUtc(JEUDI, s.time, FUSEAU) }))
    .filter((s) => s.debut >= resolu.start && s.debut < resolu.end);
  const ouverts = creneaux
    .filter((s) => s.available)
    .map((s) => ({
      heure: s.time,
      // SIMULÉ : le produit ne calcule pas ce reste par créneau ; même règle que le délai en ligne.
      resteMinutes: minutes(
        s.debut.getTime() - args.delaiMinutes * 60_000 - args.instant.getTime(),
      ),
    }));
  return {
    total: creneaux.length,
    ouverts,
    premier: ouverts[0] ?? null,
    dernier: ouverts.at(-1) ?? null,
  };
}

/** Le relevé de 16 h du jeudi visé, pris par la capture existante sur les lignes déjà créées. */
export async function capturer(args: {
  service: Service;
  echeance: Echeance;
  lignes: Ligne[];
  horloge: Date;
}) {
  const faux = new FakeServiceBookPrisma({
    restaurants: [],
    reservations: args.lignes.filter((l) => l.createdAt <= args.horloge),
  });
  const resultat = await new ServiceBookMemoryCaptureService(faux as never, {
    clock: () => args.horloge,
    recordCollection: () => undefined,
  }).captureObservation({
    restaurant: { id: MAISON, timezone: FUSEAU, openingHours: HORAIRES, closures: [] },
    service: serviceDu(JEUDI, args.service, args.horloge),
    deadline: args.echeance,
  });
  return { resultat, releve: faux.snapshots[0] ?? null };
}

/**
 * Références à J−1 : lecture existante `compare`, à la même échéance uniquement.
 * SIMULÉ : l'arbitre ne sait lire que J−2 (`readSnapshots`) ; cet adaptateur n'existe pas.
 */
async function lireJ1(service: Service, cible: any, tous: any[]) {
  const resolu = serviceDu(JEUDI, service, d('2027-03-17T15:00:00Z'));
  const faux = new FakeServiceBookPrisma({
    restaurants: [],
    reservations: [],
    snapshots: [...tous, ...(cible ? [cible] : [])] as never,
  });
  const lu = await new ServiceBookMemoryReadService(faux as never).compare({
    restaurantId: MAISON,
    operatingDate: JEUDI,
    serviceId: resolu.id,
    deadline: 'J_MINUS_1',
    now: d('2027-03-17T15:14:00Z'),
  });
  const fin = lu.progression.find((p) => p.fromDeadline === 'J_MINUS_1');
  const comparables: Comparable[] = [...lu.comparables.values].reverse().map((v) => ({
    date: v.operatingDate,
    confirmed: v.confirmedCovers,
    h2: fin?.deltas.find((x) => x.operatingDate === v.operatingDate)?.toConfirmedCovers ?? null,
    origin: 'RELEVE',
  }));
  const ok = <T>(value: T): Read<T> => ({ ok: true, restaurantId: MAISON, value });
  return {
    statut: lu.status,
    target: ok(
      lu.target ? { confirmed: lu.target.confirmedCovers, pending: lu.target.pendingCovers } : null,
    ),
    comparables: ok(comparables),
  };
}

/** Rythme à l'échéance de référence : la règle existante de l'arbitre, en observation. */
export async function rythme(args: {
  /** La base de lecture montée par l'appelant : le relevé visé y est ajouté. */
  tables: Tables;
  service: Service;
  echeance: 'J_MINUS_2' | 'J_MINUS_1';
  /** `null` : relevé visé absent. */
  confirmes: number | null;
  attente?: number;
  instant: Date;
}): Promise<{ decision: Decision; minimum: number | null; nombre: number }> {
  const resolu = serviceDu(JEUDI, args.service, args.instant);
  const tous = args.tables.serviceBookSnapshot!;
  const modele = tous.find(
    (r) => r.deadline === args.echeance && r.serviceId.endsWith(resolu.id.slice(-2)),
  )!;
  const cible =
    args.confirmes === null
      ? null
      : {
          ...modele,
          id: 'cible',
          operatingDate: JEUDI,
          serviceId: resolu.id,
          confirmedCovers: args.confirmes,
          pendingCovers: args.attente ?? 0,
        };
  let lecture;
  if (args.echeance === 'J_MINUS_2') {
    // Lecteur existant de l'arbitre. La date de cible évite qu'elle serve de référence.
    if (cible) args.tables.serviceBookSnapshot = [...tous, cible];
    lecture = await readSnapshots({ restaurantId: MAISON, serviceId: resolu.id });
    args.tables.serviceBookSnapshot = tous;
  } else {
    lecture = await lireJ1(args.service, cible, tous);
  }

  const probe = await probeBooking({
    restaurantId: MAISON,
    date: JEUDI,
    window: { start: resolu.start, end: resolu.end },
    partySize: 2,
    customerAt: args.instant,
    knownAt: args.instant,
  });
  const audience = await readAudience({
    restaurantId: MAISON,
    sendAt: args.instant,
    knownAt: args.instant,
    slot: { date: JEUDI, service: args.service },
  });
  const decision = decideService(
    { restaurantId: MAISON, now: args.instant, bookingIntent: 'VOULU', timezone: FUSEAU },
    {
      key: `${JEUDI}:${args.service}`,
      nextCheckpoint: d('2027-03-17T15:00:00Z'),
      booking: probe,
      reception: probe,
      send: { at: args.instant, basis: 'DECLAREE' },
      target: lecture.target,
      comparables: lecture.comparables,
      audience,
      offerConfirmed: true,
    },
  );
  const values = lecture.comparables.ok ? lecture.comparables.value.map((c) => c.confirmed) : [];
  return {
    decision,
    minimum: values.length ? Math.min(...values) : null,
    nombre: values.length,
  };
}

/** SIMULÉ : aucun module produit ne relit le carnet avant un envoi. Comptage : règle existante. */
export function relire(lignes: Ligne[] | null, service: Service, instant: Date) {
  if (!lignes) return null;
  const resolu = serviceDu(JEUDI, service, instant);
  const connues = lignes.filter(
    (l) =>
      l.createdAt <= instant &&
      l.reservedAt >= resolu.start &&
      l.reservedAt < resolu.end &&
      !l.isTest &&
      !isWalkInReservation(l) &&
      ['CONFIRMED', 'SEATED', 'HONORED', 'PENDING'].includes(l.state),
  );
  const totaux = computeServiceIndicators({ rows: connues.map((l) => ({ ...l, id: '' })) }).totals;
  return { confirmes: totaux.confirmedForService.covers, attente: totaux.pending.covers };
}

export type Envoi = {
  type: 'invitation' | 'annonce';
  canal: 'EMAIL';
  public: string[];
  heure: string;
  /** Minimum observé à l'échéance de référence ; seulement pour une invitation de remplissage. */
  minimum?: number;
};

export type Faits = {
  complet?: boolean;
  prixChange?: boolean;
  droitPhotoRetire?: boolean;
  lienIndisponible?: boolean;
  publicDejaSollicite?: boolean;
  repriseApresInterruption?: boolean;
  carnet?: { confirmes: number; attente: number } | null;
};

/**
 * Motifs de suspension juste avant l'envoi. SIMULÉ en entier : la règle reprend F.1, le produit ne
 * contrôle aujourd'hui que le service complet, le consentement et le budget.
 * Une liste vide veut dire « aucun veto », jamais « retard prouvé à cette heure ».
 */
export function vetos(envoi: Envoi, faits: Faits): string[] {
  const motifs: string[] = [];
  if (faits.repriseApresInterruption) motifs.push('heure validée dépassée');
  if (faits.complet) motifs.push('service complet');
  if (faits.prixChange) motifs.push('prix modifié');
  if (faits.droitPhotoRetire) motifs.push('droit photo retiré');
  if (faits.lienIndisponible) motifs.push('lien indisponible');
  if (faits.publicDejaSollicite) motifs.push('public sollicité depuis moins de 168 h');
  if (envoi.type === 'invitation') {
    if (!faits.carnet) motifs.push('lecture récente absente');
    else if (envoi.minimum === undefined) motifs.push('retard jamais établi');
    else if (faits.carnet.confirmes >= envoi.minimum) motifs.push('retard disparu');
    else if (faits.carnet.confirmes + faits.carnet.attente >= envoi.minimum) {
      motifs.push('demandes en attente couvrant l’écart');
    }
  }
  return motifs;
}
