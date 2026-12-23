/** Contrats de l'arbitre expérimental (lot B). Lecture seule : aucune de ces formes n'écrit. */

/** Un passé reconstruit depuis les réservations reste descriptif : il ne déclenche rien. */
export type Origin = 'RELEVE' | 'RECONSTITUE';

/** Une erreur de lecture n'est jamais une valeur : ni zéro, ni liste vide. */
export type Read<T> = { ok: true; restaurantId: string; value: T } | { ok: false; error: string };

export type Comparable = { date: string; confirmed: number; h2: number | null; origin: Origin };

export type Count = { services: number; reservations: number };

/** Réservations tardives sur les derniers mêmes services, selon ce que l'on sait de leur canal. */
export type LateHistory = {
  /** Services passés observés, avec au moins une réservation. */
  services: number;
  /** Réservées par le client sur un lien web. */
  web: Count;
  /** Autre canal établi : appel, assistant, saisie par l'équipe, sur place, liste d'attente. */
  other: Count;
  /** Canal absent, ou `PHONE` posé par défaut sans appel rattaché. */
  unknown: Count;
  /** Services comptés dans plus d'une de ces trois catégories. */
  overlap: number;
  /** Services où la réservation tardive est web, ou pourrait l'être. */
  webOrUnknown: number;
};

/** Ce que verrait un client en ligne à l'instant `at`. Une simulation, jamais une garantie. */
export type BookingProbe = {
  /** `INCERTAIN` : le résultat dépend de réservations temporaires lues à l'heure réelle. */
  state: 'RESERVABLE' | 'COMPLET' | 'FERME' | 'REFUS_DELAI' | 'RESTRICTION' | 'INCERTAIN';
  minLeadTimeMinutes: number;
  /** Au moins 4 des 8 derniers mêmes services ont eu une réservation tardive sur un lien web. */
  habitual: boolean;
  at: Date;
  date: string;
  partySize: number;
  /** Créneaux vérifiés, en heure du restaurant : « 12:00 à 13:00 ». */
  slots: string;
  /** Dernier instant où le délai laisse réserver en ligne ce service. */
  closesAt: Date | null;
  late: LateHistory;
};

/** `ESTIMEE` : heure supposée. `ABSENTE` : aucune heure d'envoi connue. */
export type SendTime = { at: Date | null; basis: 'DECLAREE' | 'ESTIMEE' | 'ABSENTE' };

export type Audience = {
  eligible: number;
  free: number;
  protected: number;
  uncertain: number;
  /** Public pertinent : habitués du créneau parmi les libres. `null` : affinité inconnue. */
  slotRegulars: number | null;
  freeAgainAt: Date | null;
  /** Instant depuis lequel tous les contacts comptés libres le sont. */
  freeSince: Date | null;
  /** Contacts autorisés, selon ce que leurs réservations passées établissent. */
  history: {
    /** Au moins une présence établie et datée avant la décision. */
    attested: number;
    /** Des réservations, aucune présence établie. */
    bookedOnly: number;
    /** Aucune réservation passée rattachée. */
    none: number;
    /** Parmi `attested`, ceux qui sont protégés ou incertains. */
    protectedAttested: number;
  };
};

export type ServiceInput = {
  /** `AAAA-MM-JJ:midi|soir` */
  key: string;
  nextCheckpoint: Date | null;
  /** Réservation à l'heure habituelle des clients. */
  booking: Read<BookingProbe>;
  /** Réservation à l'heure où le message serait reçu. */
  reception: Read<BookingProbe>;
  send: SendTime;
  target: Read<{ confirmed: number; pending: number } | null>;
  /** Du plus ancien au plus récent, même jour et même service. */
  comparables: Read<Comparable[]>;
  audience: Read<Audience>;
  offerConfirmed: boolean;
  request?: { offerConfirmed: boolean };
  declined?: boolean;
  approvedOfferWithdrawn?: boolean;
};

export type HouseInput = {
  restaurantId: string;
  now: Date;
  bookingIntent: 'VOULU' | 'INCONNU';
  timezone?: string;
  /** Objectif déclaré avec échéance ; ignoré après `until`. */
  objective?: { label: string; fillSuspended: boolean; until: Date };
};

export type Choice = 'SOLLICITER' | 'ATTENDRE' | 'VERIFIER_PARCOURS' | 'SILENCE';
export type Category =
  | 'OCCASION'
  | 'ATTENTE'
  | 'PAS_D_OCCASION'
  | 'REFUS_GERANT'
  | 'DONNEES_INSUFFISANTES';

/** Peut-on mettre le lien de réservation dans le message ? */
export type Link = 'UTILISABLE' | 'BLOQUE' | 'INVERIFIABLE';

export type Fact = { label: string; value: string; origin: string };

export type Decision = {
  serviceKey: string;
  choice: Choice;
  category: Category;
  reason: string;
  facts: Fact[];
  unknowns: string[];
  discarded: { option: string; why: string };
  nextCheck: Date | null;
  question?: string;
  link: Link;
  /** Contacts pertinents pour une invitation spontanée. */
  publicCible?: number;
  /** Invitation spontanée : consignée, jamais proposée pendant l'essai. */
  observation?: boolean;
  /** Note interne : la décision dépend d'une heure supposée. */
  condition?: string;
  /** Hypothèse descriptive à vérifier après coup, jamais une prévision. */
  hypothesis?: { estimateH2: number; minH2: number; pairs: number };
  /** Pourquoi le verdict tient à peu de chose. */
  fragile?: string;
};
