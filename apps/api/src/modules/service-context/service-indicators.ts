/**
 * Agrégation des indicateurs d'un service à partir de l'état canonique `Reservation.state` et
 * des conditions de confirmation du résolveur P0.
 *
 * Une réservation appartient à exactement une catégorie (partition sans double comptage) :
 * les totaux par catégorie reconstituent toujours le total du service. Les couverts confirmés
 * du service restent comptés après passage CONFIRMED → SEATED → HONORED ; les couverts en
 * attente (PENDING) sont toujours exposés à part.
 */
import type { ConfirmationConditions } from '../reservations/reservation-confirmation-conditions';

export type IndicatorCategoryKey =
  | 'confirmedAwaiting'
  | 'awaitingHumanValidation'
  | 'awaitingCardGuarantee'
  | 'otherPending'
  | 'seated'
  | 'honored'
  | 'cancelled'
  | 'noShow'
  | 'failed'
  | 'expired';

export const INDICATOR_CATEGORIES: readonly IndicatorCategoryKey[] = [
  'confirmedAwaiting',
  'awaitingHumanValidation',
  'awaitingCardGuarantee',
  'otherPending',
  'seated',
  'honored',
  'cancelled',
  'noShow',
  'failed',
  'expired',
];

export type IndicatorRow = {
  id: string;
  reservedAt: Date;
  partySize: number;
  state: string;
  /** `WALK_IN` pour un client sans réservation installé depuis la Salle. */
  source?: string | null;
};

export type IndicatorCounts = { reservations: number; covers: number };

export type ServiceReservationIndicators = {
  total: number;
  confirmedForService: number;
  stillExpected: number;
  seated: number;
  honored: number;
  pending: number;
  walkInSeated: number;
};

export type ServiceIndicators = {
  categories: Record<IndicatorCategoryKey, IndicatorCounts>;
  totals: {
    reservations: number;
    covers: number;
    confirmedForService: IndicatorCounts;
    pending: IndicatorCounts;
    walkInSeated: IndicatorCounts;
  };
  covers: {
    /** Couverts de réservations (hors clients sans réservation) CONFIRMED + SEATED + HONORED. */
    confirmedForService: number;
    /** Sous-ensemble CONFIRMED : encore attendus. */
    stillExpected: number;
    /** Sous-ensemble SEATED (réservations seulement). */
    seated: number;
    /** Sous-ensemble HONORED. */
    honored: number;
    /** SEATED + HONORED : déjà accueillis. */
    alreadyWelcomed: number;
    /** PENDING, toutes sous-catégories confondues. */
    pending: number;
    /** Clients sans réservation actuellement installés (walk-ins SEATED). */
    walkInSeated: number;
    /** Couverts actuellement en salle : réservations SEATED + walk-ins SEATED. */
    installedNow: number;
  };
  reservations: ServiceReservationIndicators;
  walkIns: IndicatorCounts;
  conditionsUnavailable: boolean;
  /** Vrai si toutes les égalités de partition sont vérifiées par le calcul. */
  balanced: boolean;
};

export const WALK_IN_SOURCE = 'WALK_IN';

export function isWalkInReservation(row: { source?: string | null }): boolean {
  return row.source === WALK_IN_SOURCE;
}

/** Catégorie unique d'une réservation ; `conditions` n'est lu que pour une réservation PENDING. */
export function categorizeReservation(
  row: Pick<IndicatorRow, 'id' | 'state'>,
  conditions: ReadonlyMap<string, ConfirmationConditions>,
): IndicatorCategoryKey {
  switch (row.state) {
    case 'CONFIRMED':
      return 'confirmedAwaiting';
    case 'SEATED':
      return 'seated';
    case 'HONORED':
      return 'honored';
    case 'CANCELLED':
      return 'cancelled';
    case 'NO_SHOW':
      return 'noShow';
    case 'FAILED':
      return 'failed';
    case 'EXPIRED':
      return 'expired';
    case 'PENDING': {
      const resolved = conditions.get(row.id);
      if (resolved?.awaitingGuarantee) return 'awaitingCardGuarantee';
      if (resolved?.awaitingManualValidation) return 'awaitingHumanValidation';
      return 'otherPending';
    }
    default:
      // État inconnu ou futur : jamais perdu, classé « non classifiable ».
      return 'otherPending';
  }
}

function emptyCounts(): IndicatorCounts {
  return { reservations: 0, covers: 0 };
}

function add(counts: IndicatorCounts, partySize: number): void {
  counts.reservations += 1;
  counts.covers += partySize;
}

export function computeServiceIndicators(input: {
  rows: readonly IndicatorRow[];
  conditions?: ReadonlyMap<string, ConfirmationConditions>;
  /** Vrai si la lecture des conditions de confirmation a échoué (erreur partielle). */
  conditionsUnavailable?: boolean;
}): ServiceIndicators {
  const conditions = input.conditions ?? new Map<string, ConfirmationConditions>();
  const conditionsUnavailable = input.conditionsUnavailable === true;

  const categories = Object.fromEntries(
    INDICATOR_CATEGORIES.map((key) => [key, emptyCounts()]),
  ) as Record<IndicatorCategoryKey, IndicatorCounts>;

  const totals = {
    reservations: 0,
    covers: 0,
    confirmedForService: emptyCounts(),
    pending: emptyCounts(),
    walkInSeated: emptyCounts(),
  };
  const walkIns = emptyCounts();
  const reservationConfirmed = {
    stillExpected: emptyCounts(),
    seated: emptyCounts(),
    honored: emptyCounts(),
  };

  for (const row of input.rows) {
    const category = categorizeReservation(row, conditions);
    add(categories[category], row.partySize);
    totals.reservations += 1;
    totals.covers += row.partySize;

    const walkIn = isWalkInReservation(row);
    if (walkIn) add(walkIns, row.partySize);

    if (row.state === 'PENDING') add(totals.pending, row.partySize);

    if (walkIn) {
      if (row.state === 'SEATED') add(totals.walkInSeated, row.partySize);
      continue;
    }

    switch (row.state) {
      case 'CONFIRMED':
        add(reservationConfirmed.stillExpected, row.partySize);
        add(totals.confirmedForService, row.partySize);
        break;
      case 'SEATED':
        add(reservationConfirmed.seated, row.partySize);
        add(totals.confirmedForService, row.partySize);
        break;
      case 'HONORED':
        add(reservationConfirmed.honored, row.partySize);
        add(totals.confirmedForService, row.partySize);
        break;
      default:
        break;
    }
  }

  const covers = {
    confirmedForService: totals.confirmedForService.covers,
    stillExpected: reservationConfirmed.stillExpected.covers,
    seated: reservationConfirmed.seated.covers,
    honored: reservationConfirmed.honored.covers,
    alreadyWelcomed: reservationConfirmed.seated.covers + reservationConfirmed.honored.covers,
    pending: totals.pending.covers,
    walkInSeated: totals.walkInSeated.covers,
    installedNow: reservationConfirmed.seated.covers + totals.walkInSeated.covers,
  };

  const reservations = {
    total: totals.reservations,
    confirmedForService: totals.confirmedForService.reservations,
    stillExpected: reservationConfirmed.stillExpected.reservations,
    seated: reservationConfirmed.seated.reservations,
    honored: reservationConfirmed.honored.reservations,
    pending: totals.pending.reservations,
    walkInSeated: totals.walkInSeated.reservations,
  };

  const categorySum = INDICATOR_CATEGORIES.reduce(
    (sum, key) => ({
      reservations: sum.reservations + categories[key].reservations,
      covers: sum.covers + categories[key].covers,
    }),
    { reservations: 0, covers: 0 },
  );
  const pendingCategories = [
    categories.awaitingHumanValidation,
    categories.awaitingCardGuarantee,
    categories.otherPending,
  ].reduce(
    (sum, entry) => ({
      reservations: sum.reservations + entry.reservations,
      covers: sum.covers + entry.covers,
    }),
    { reservations: 0, covers: 0 },
  );

  const balanced =
    categorySum.reservations === totals.reservations &&
    categorySum.covers === totals.covers &&
    totals.confirmedForService.reservations ===
      reservationConfirmed.stillExpected.reservations +
        reservationConfirmed.seated.reservations +
        reservationConfirmed.honored.reservations &&
    totals.confirmedForService.covers ===
      reservationConfirmed.stillExpected.covers +
        reservationConfirmed.seated.covers +
        reservationConfirmed.honored.covers &&
    totals.pending.reservations === pendingCategories.reservations &&
    totals.pending.covers === pendingCategories.covers &&
    categories.seated.reservations ===
      reservationConfirmed.seated.reservations + totals.walkInSeated.reservations &&
    categories.seated.covers === reservationConfirmed.seated.covers + totals.walkInSeated.covers &&
    covers.installedNow === covers.seated + covers.walkInSeated &&
    covers.alreadyWelcomed === covers.seated + covers.honored &&
    covers.confirmedForService === covers.stillExpected + covers.seated + covers.honored;

  return {
    categories,
    totals,
    covers,
    reservations,
    walkIns,
    conditionsUnavailable,
    balanced,
  };
}
