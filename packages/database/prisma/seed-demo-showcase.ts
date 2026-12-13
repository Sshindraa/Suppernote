/**
 * Vitrine de démo « Chez Suppernote » (slug chez-suppernote-demo, créé par `pnpm db:seed`) :
 * 3 mois d'historique, 150 clients (VIP, habitués, absents répétés, occasionnels), carnet plein ce
 * soir et demain sur un plan à deux salles, liste d'attente, 2 cartes cadeaux, avis et appels.
 *
 * Garde-fou (`evaluateShowcaseTarget`) : base locale par défaut ; staging seulement avec `--staging`
 * et la base sokar_staging ; production toujours refusée (NODE_ENV, VPS, hôte distant).
 *
 * Aucun envoi : écriture Prisma directe (ni file, ni SMS, ni e-mail, ni webhook). Numéros dans la
 * plage fictive ARCEP (+33 6 39 98 3x xx), e-mails en @example.com. Les réservations à venir sont
 * déjà « confirmées » (confirmationSentAt rempli) pour que le rappel J-1 les ignore, et les appels
 * ont tous une issue, sans opérateur : le rattrapage de fin d'appel ne les voit pas.
 *
 * Rejouable : supprime d'abord ses lignes, puis recrée.
 * - Reservation.createdByClient (sauf celles modifiées à la main, gardées avec leur journal),
 *   WaitingListEntry.source, GiftCard.purchaseReference = MARKER ;
 * - Call.callSid et ReputationFeedbackRequest.tokenHash préfixés MARKER (avis par cascade) ;
 * - Customer.phone préfixé PHONE_PREFIX ; plans « Grande salle » et « Véranda » (tables par cascade).
 * Les autres plans du restaurant sont conservés, mais perdent `isDefault` au profit de la Grande salle.
 *
 * Usage : voir docs/runbooks/demo.md.
 */
import {
  PrismaClient,
  type Prisma,
  type ReservationChannel,
  type ReservationState,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { hostname } from 'os';
import { evaluateShowcaseTarget } from './seed-demo-guard';

const MARKER = 'seed-demo-showcase';
const SLUG = 'chez-suppernote-demo';
const PHONE_PREFIX = '+33639983'; // + 3 chiffres : 06 39 98 30 00 à 06 39 98 31 49
const SEED = 20261210;
const PAST_DAYS = 92;
const FUTURE_DAYS = 14;
const DURATION_MIN = 90;
const CUSTOMER_COUNT = 150;
const CHUNK = 300;

const staging = process.argv.includes('--staging');
const decision = evaluateShowcaseTarget(process.env, { staging, machineHostname: hostname() });
if (!decision.allowed) {
  console.error(`seed-demo-showcase refusé : ${decision.reason}`);
  process.exit(1);
}
const target = decision.target;
const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

// mulberry32 : même graine, mêmes clients et mêmes avis à chaque exécution.
let state = SEED;
const rnd = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const randInt = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));
const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)];
function weighted<T>(choices: ReadonlyArray<readonly [T, number]>): T {
  let roll = rnd() * choices.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of choices) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return choices[choices.length - 1][0];
}

// ─── Dates à Paris ──────────────────────────────────────────────────────────
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const clockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Paris',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});
const addDays = (dayKey: string, days: number) =>
  new Date(Date.parse(`${dayKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (dayKey: string) => new Date(`${dayKey}T12:00:00Z`).getUTCDay();
const toMinutes = (hhmm: string) => {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
};
/** Instant UTC d'une heure murale à Paris (CET ou CEST selon la date). */
function parisInstant(dayKey: string, minutes: number): Date {
  const wall = Date.parse(`${dayKey}T00:00:00Z`) + minutes * 60_000;
  const shown = Object.fromEntries(
    clockFormat.formatToParts(new Date(wall)).map(({ type, value }) => [type, Number(value)]),
  );
  const shownMs = Date.UTC(
    shown.year,
    shown.month - 1,
    shown.day,
    shown.hour,
    shown.minute,
    shown.second,
  );
  return new Date(wall - (shownMs - wall));
}

type Period = { open: string; close: string };
type OpeningHours = Record<string, (Period & { slots?: Period[] }) | undefined>;
/** Démo ouverte 7 j/7 : jours que le seed laisse fermés. Les horaires déjà saisis sont conservés. */
const EXTRA_HOURS = {
  sun: { open: '12:00', close: '22:00' },
  mon: { open: '12:00', close: '22:00' },
};
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const LUNCH = [12 * 60, 13 * 60 + 45];
const DINNER = [19 * 60, 21 * 60 + 30];

/** Créneaux du quart d'heure, midi et soir, compris dans les horaires du jour (repas d'1 h minimum). */
function slotsOn(dayKey: string, hours: OpeningHours, window: number[]): number[] {
  const day = hours[DAY_KEYS[weekdayOf(dayKey)]];
  if (!day) return [];
  const periods = day.slots?.length ? day.slots : [day];
  const slots: number[] = [];
  for (let minute = window[0]; minute <= window[1]; minute += 15) {
    if (periods.some((p) => toMinutes(p.open) <= minute && minute + 60 <= toMinutes(p.close))) {
      slots.push(minute);
    }
  }
  return slots;
}

// ─── Données fixes ──────────────────────────────────────────────────────────
const FIRST_NAMES = [
  'Camille',
  'Léa',
  'Hugo',
  'Manon',
  'Louis',
  'Chloé',
  'Nathan',
  'Inès',
  'Théo',
  'Sarah',
  'Julien',
  'Clara',
  'Antoine',
  'Emma',
  'Mathis',
  'Lucie',
  'Pierre',
  'Alice',
  'Maxime',
  'Zoé',
  'Vincent',
  'Julie',
  'Romain',
  'Élodie',
  'Adrien',
  'Margaux',
  'Quentin',
  'Océane',
  'Baptiste',
  'Noémie',
];
const LAST_NAMES = [
  'Martin',
  'Bernard',
  'Dubois',
  'Thomas',
  'Robert',
  'Richard',
  'Petit',
  'Durand',
  'Leroy',
  'Moreau',
  'Girard',
  'Roux',
  'Fournier',
  'Lambert',
  'Fontaine',
  'Mercier',
  'Blanc',
  'Garnier',
  'Faure',
  'Rousseau',
];
const VIP_NOTES = [
  'Table 3 près de la fenêtre si possible. Champagne à l’arrivée.',
  'Allergie aux fruits à coque. Vient souvent avec des clients.',
  'Préfère la véranda. Café serré en fin de repas.',
  'Anniversaire de mariage en juin. Aime le pinot noir.',
  'Végétarienne. Toujours en terrasse l’été.',
  'Habitué du vendredi midi, table 7.',
];
const REQUESTS = [
  'Anniversaire : bougie sur le dessert, s’il vous plaît.',
  'Allergie aux fruits à coque.',
  'Une chaise haute pour un enfant de 2 ans.',
  'Table au calme si possible.',
  'Deux convives végétariens.',
  'Arrivée possible avec 10 minutes de retard.',
];
const COMMENTS: Record<number, string[]> = {
  5: [
    'Accueil chaleureux, la blanquette était parfaite.',
    'Service attentionné du début à la fin. Nous reviendrons !',
    'Très belle soirée en véranda, merci à toute l’équipe.',
    'Le tartare au couteau est une merveille.',
    'Réservation par téléphone très simple, table prête à l’heure.',
  ],
  4: [
    'Très bon repas, un peu d’attente pour le dessert.',
    'Cuisine généreuse, salle un peu bruyante le samedi.',
    'Bon rapport qualité-prix, belle carte des vins.',
  ],
  3: [
    'Correct, mais la cuisson de la viande n’était pas celle demandée.',
    'Plats bons, service un peu lent ce soir-là.',
  ],
  2: ['Vingt-cinq minutes d’attente malgré la réservation.'],
  1: ['Table pas prête à notre arrivée et personne pour nous prévenir.'],
};
const CHANNELS: ReadonlyArray<readonly [ReservationChannel, number]> = [
  ['PHONE', 40],
  ['WEB', 32],
  ['MCP', 10],
  ['ADMIN', 18],
];
const WEB_SOURCES = ['restaurant_website', 'google', 'instagram', 'restaurant_website'];
const MCP_SOURCES = ['chatgpt', 'perplexity'];
const PARTY_SIZES: ReadonlyArray<readonly [number, number]> = [
  [2, 45],
  [3, 12],
  [4, 25],
  [5, 6],
  [6, 8],
  [8, 4],
];
const OTHER_CALLS = [
  { intent: 'HOURS', outcome: 'INFO' },
  { intent: 'MENU', outcome: 'INFO' },
  { intent: 'OTHER', outcome: 'MESSAGE' },
  { intent: 'CANCEL', outcome: 'MESSAGE' },
] as const;

// Deux salles. [nom, places, x, y, forme]. Toile 1400 × 900.
const ROOMS: ReadonlyArray<{
  name: string;
  tables: ReadonlyArray<[string, number, number, number, 'rect' | 'round']>;
}> = [
  {
    name: 'Grande salle',
    tables: [
      ['T1', 2, 160, 160, 'round'],
      ['T2', 2, 340, 160, 'round'],
      ['T3', 2, 520, 160, 'round'],
      ['T4', 4, 160, 380, 'rect'],
      ['T5', 4, 380, 380, 'rect'],
      ['T6', 4, 600, 380, 'rect'],
      ['T7', 4, 820, 380, 'rect'],
      ['T8', 6, 220, 620, 'rect'],
      ['T9', 6, 520, 620, 'rect'],
      ['T10', 8, 900, 620, 'rect'],
    ],
  },
  {
    name: 'Véranda',
    tables: [
      ['V1', 2, 180, 200, 'round'],
      ['V2', 2, 400, 200, 'round'],
      ['V3', 4, 620, 200, 'rect'],
      ['V4', 4, 180, 480, 'rect'],
      ['V5', 4, 420, 480, 'rect'],
      ['V6', 6, 700, 480, 'rect'],
    ],
  },
];

const legacyStatus = (s: ReservationState) =>
  s === 'CANCELLED' || s === 'NO_SHOW' || s === 'SEATED' ? s : 'CONFIRMED';
const chunks = <T>(rows: T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) =>
    rows.slice(i * CHUNK, (i + 1) * CHUNK),
  );
const ascii = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

async function main() {
  const restaurant = await prisma.restaurant.findUnique({
    where: { slug: SLUG },
    select: { id: true, name: true, openingHours: true },
  });
  if (!restaurant) {
    console.error(
      `seed-demo-showcase refusé : ${SLUG} absent de cette base (lancer pnpm db:seed d'abord).`,
    );
    process.exit(1);
  }
  const restaurantId = restaurant.id;
  const openingHours = { ...EXTRA_HOURS, ...((restaurant.openingHours ?? {}) as object) };
  const hours: OpeningHours = openingHours;
  const now = new Date();
  const today = dayFormat.format(now);
  const tomorrow = addDays(today, 1);

  // ─── Clients : 12 VIP, 30 habitués, 8 absents répétés, 100 occasionnels ───
  type Cohort = 'vip' | 'regular' | 'noshow' | 'occasional';
  const customers = Array.from({ length: CUSTOMER_COUNT }, (_, i) => {
    const first = FIRST_NAMES[i % FIRST_NAMES.length];
    // Décalage de 7 par tour de prénoms : 150 couples nom-prénom tous distincts.
    const last = LAST_NAMES[(i + 7 * Math.floor(i / FIRST_NAMES.length)) % LAST_NAMES.length];
    const cohort: Cohort = i < 12 ? 'vip' : i < 42 ? 'regular' : i < 50 ? 'noshow' : 'occasional';
    return {
      id: randomUUID(),
      restaurantId,
      name: `${first} ${last}`,
      phone: `${PHONE_PREFIX}${String(i).padStart(3, '0')}`,
      emailNormalized: `${ascii(first)}.${ascii(last)}@example.com`,
      isVip: cohort === 'vip',
      notes: cohort === 'vip' ? VIP_NOTES[i % VIP_NOTES.length] : null,
      cohort,
    };
  });
  const COHORT_WEIGHT: Record<Cohort, number> = {
    vip: 2.2,
    regular: 1,
    noshow: 0.6,
    occasional: 0.25,
  };
  const customerWeights = customers.map((c) => [c, COHORT_WEIGHT[c.cohort]] as const);

  // ─── Réservations ─────────────────────────────────────────────────────────
  const reservations: Prisma.ReservationCreateManyInput[] = [];
  const noShowTurns = new Map<string, number>();
  const bookedOn = new Set<string>(); // un client ne réserve qu'une fois par jour
  const book = (
    day: string,
    minute: number,
    overrides: Partial<Prisma.ReservationCreateManyInput> = {},
  ) => {
    let customer = weighted(customerWeights);
    while (bookedOn.has(`${day}-${customer.id}`)) customer = weighted(customerWeights);
    bookedOn.add(`${day}-${customer.id}`);
    const partySize = weighted(PARTY_SIZES);
    const channel = weighted(CHANNELS);
    const startsAt = parisInstant(day, minute);
    const createdAt = new Date(
      Math.min(
        startsAt.getTime() - randInt(2, 21 * 24) * 3_600_000,
        now.getTime() - randInt(1, 48) * 3_600_000,
      ),
    );
    const roll = rnd();
    // Absents répétés : une réservation sur trois, par compteur (un tirage corrèle avec le choix du client).
    const seen = (noShowTurns.get(customer.id) ?? 0) + 1;
    noShowTurns.set(customer.id, seen);
    const pastState: ReservationState =
      customer.cohort === 'noshow'
        ? seen % 3 === 2
          ? 'NO_SHOW'
          : 'HONORED'
        : roll < 0.04
          ? 'NO_SHOW'
          : roll < 0.12
            ? 'CANCELLED'
            : 'HONORED';
    const ended = startsAt.getTime() + DURATION_MIN * 60_000 <= now.getTime();
    const started = startsAt <= now;
    const st: ReservationState = ended ? pastState : started ? 'SEATED' : 'CONFIRMED';
    const future = !started;
    reservations.push({
      id: randomUUID(),
      restaurantId,
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone,
      customerEmail: customer.emailNormalized,
      reservedAt: startsAt,
      startsAt,
      endsAt: new Date(startsAt.getTime() + DURATION_MIN * 60_000),
      partySize,
      estimatedRevenue: partySize * randInt(32, 58),
      channel,
      source: channel === 'WEB' ? pick(WEB_SOURCES) : channel === 'MCP' ? pick(MCP_SOURCES) : null,
      state: st,
      status: legacyStatus(st),
      specialRequests: rnd() < 0.12 ? pick(REQUESTS) : null,
      // Déjà confirmée : le rappel J-1 (confirmationSentAt null) ne la prend jamais.
      confirmationStatus: future ? 'CONFIRMED' : 'NOT_REQUIRED',
      confirmationSentAt: future ? createdAt : null,
      confirmedAt: future ? createdAt : null,
      createdAt,
      createdByClient: MARKER,
      ...overrides,
    });
  };

  for (let offset = -PAST_DAYS; offset <= FUTURE_DAYS; offset++) {
    const day = addDays(today, offset);
    const lunch = slotsOn(day, hours, LUNCH);
    const dinner = slotsOn(day, hours, DINNER);
    if (lunch.length + dinner.length === 0) continue;
    const weekday = weekdayOf(day);
    const busy = weekday === 5 || weekday === 6;
    // Ce soir et demain : carnet plein. Plus loin : il se remplit à mesure qu'on approche.
    const full = day === today || day === tomorrow;
    const fill = offset > 1 ? Math.max(0.25, 1 - offset / 16) : 1;
    const lunchCount = full ? 10 : Math.round(randInt(busy ? 5 : 3, busy ? 8 : 6) * fill);
    const dinnerCount = full ? 26 : Math.round(randInt(busy ? 12 : 5, busy ? 16 : 9) * fill);
    if (lunch.length) for (let i = 0; i < lunchCount; i++) book(day, pick(lunch));
    if (dinner.length) for (let i = 0; i < dinnerCount; i++) book(day, pick(dinner));
  }

  // ─── Plan à deux salles, tables attribuées ce soir et demain ─────────────
  const plans = ROOMS.map((room, index) => ({
    id: randomUUID(),
    room,
    isDefault: index === 0,
    tables: room.tables.map(([name, capacity, x, y, shape]) => ({
      id: randomUUID(),
      name,
      capacity,
      minCapacity: capacity >= 6 ? 4 : 1,
      positionX: x,
      positionY: y,
      width: shape === 'round' ? 90 : capacity >= 6 ? 170 : 120,
      height: shape === 'round' ? 90 : 90,
      shape,
    })),
  }));
  const allTables = plans.flatMap((p) => p.tables).sort((a, b) => a.capacity - b.capacity);
  for (const day of [today, tomorrow]) {
    const busyUntil = new Map<string, number>();
    const dayRows = reservations
      .filter((r) => dayFormat.format(r.startsAt as Date) === day && r.state !== 'CANCELLED')
      .sort((a, b) => (a.startsAt as Date).getTime() - (b.startsAt as Date).getTime());
    let unplaced = 0;
    for (const row of dayRows) {
      const start = (row.startsAt as Date).getTime();
      const table = allTables.find(
        (t) => t.capacity >= (row.partySize as number) && (busyUntil.get(t.id) ?? 0) <= start,
      );
      if (table) {
        row.tableId = table.id;
        busyUntil.set(table.id, start + (DURATION_MIN + 15) * 60_000);
      } else if (row.state === 'CONFIRMED' && unplaced < 2) {
        unplaced++; // deux réservations « à placer » : le copilote les propose
      } else {
        reservations.splice(reservations.indexOf(row), 1); // salle pleine : on ne surbooke pas
      }
    }
  }

  // ─── Appels : chaque réservation par téléphone vient d'un appel abouti ────
  const calls: Prisma.CallCreateManyInput[] = [];
  for (const row of reservations) {
    if (row.channel !== 'PHONE' || (row.createdAt as Date) > now) continue;
    row.callId = randomUUID();
    calls.push({
      id: row.callId,
      restaurantId,
      callSid: `${MARKER}-${row.callId}`,
      callerPhone: row.customerPhone,
      durationSec: randInt(55, 180),
      intent: 'RESERVATION',
      outcome: 'RESERVED',
      createdAt: row.createdAt as Date,
    });
  }
  for (let offset = -PAST_DAYS; offset <= 0; offset++) {
    const day = addDays(today, offset);
    for (let i = 0; i < randInt(2, 6); i++) {
      const createdAt = parisInstant(day, randInt(10 * 60, 21 * 60));
      if (createdAt > now) continue;
      const kind = pick(OTHER_CALLS);
      calls.push({
        id: randomUUID(),
        restaurantId,
        callSid: `${MARKER}-${randomUUID()}`,
        callerPhone: pick(customers).phone,
        durationSec: randInt(25, 120),
        intent: kind.intent,
        outcome: kind.outcome,
        createdAt,
      });
    }
  }

  // ─── Liste d'attente : ce soir et demain soir, plus quelques demandes passées ──
  const waitlist: Prisma.WaitingListEntryCreateManyInput[] = [];
  const addWaiting = (
    day: string,
    minute: number,
    status: 'PENDING' | 'PROMOTED' | 'EXPIRED',
    position: number,
  ) => {
    const c = pick(customers.filter((x) => x.cohort === 'occasional'));
    const [firstName, ...rest] = c.name.split(' ');
    const slotStart = parisInstant(day, minute);
    waitlist.push({
      id: randomUUID(),
      restaurantId,
      partySize: weighted(PARTY_SIZES),
      customerFirstName: firstName,
      customerLastName: rest.join(' ') || null,
      customerPhone: c.phone,
      customerPhoneNormalized: c.phone,
      customerEmail: c.emailNormalized,
      slotStart,
      slotEnd: new Date(slotStart.getTime() + DURATION_MIN * 60_000),
      status,
      position,
      actionTokenHash: `${MARKER}-${randomUUID()}`,
      expiresAt: slotStart,
      promotedAt: status === 'PROMOTED' ? new Date(slotStart.getTime() - 45 * 60_000) : null,
      source: MARKER,
      createdAt: new Date(
        Math.min(slotStart.getTime() - randInt(3, 48) * 3_600_000, now.getTime() - 3_600_000),
      ),
    });
  };
  const evening = [20 * 60, 20 * 60 + 15, 20 * 60 + 30, 21 * 60];
  if (slotsOn(today, hours, DINNER).length && parisInstant(today, 20 * 60) > now) {
    evening.forEach((minute, i) => addWaiting(today, minute, 'PENDING', i + 1));
  }
  if (slotsOn(tomorrow, hours, DINNER).length) {
    evening.slice(0, 3).forEach((minute, i) => addWaiting(tomorrow, minute, 'PENDING', i + 1));
  }
  for (let offset = -30; offset < 0; offset++) {
    const day = addDays(today, offset);
    if (slotsOn(day, hours, DINNER).length && rnd() < 0.35) {
      addWaiting(day, pick(evening), rnd() < 0.5 ? 'PROMOTED' : 'EXPIRED', 1);
    }
  }

  // ─── Avis : une visite honorée sur trois, majoritairement positifs ─────────
  const requests: Prisma.ReputationFeedbackRequestCreateManyInput[] = [];
  const feedbacks: Prisma.ReputationFeedbackCreateManyInput[] = [];
  const recoveries: Prisma.ReputationRecoveryTaskCreateManyInput[] = [];
  for (const row of reservations) {
    if (row.state !== 'HONORED' || rnd() > 0.33) continue;
    const requestedAt = new Date((row.startsAt as Date).getTime() + 20 * 3_600_000);
    const submittedAt = new Date(requestedAt.getTime() + randInt(1, 40) * 3_600_000);
    if (submittedAt > now) continue;
    const score = weighted([
      [5, 55],
      [4, 28],
      [3, 9],
      [2, 5],
      [1, 3],
    ] as const);
    const requestId = randomUUID();
    const feedbackId = randomUUID();
    const base = {
      restaurantId,
      reservationId: row.id as string,
      customerId: row.customerId as string,
    };
    requests.push({
      ...base,
      id: requestId,
      channel: rnd() < 0.6 ? 'SMS' : 'EMAIL',
      status: 'SUBMITTED',
      tokenHash: `${MARKER}-${randomUUID()}`,
      expiresAt: new Date(requestedAt.getTime() + 7 * 86_400_000),
      requestedAt,
      sentAt: requestedAt,
      submittedAt,
    });
    feedbacks.push({
      ...base,
      id: feedbackId,
      requestId,
      score,
      comment: rnd() < 0.6 ? pick(COMMENTS[score]) : null,
      submittedAt,
    });
    if (score <= 2) {
      const resolved = submittedAt.getTime() < now.getTime() - 7 * 86_400_000;
      recoveries.push({
        ...base,
        feedbackId,
        status: resolved ? 'RESOLVED' : 'OPEN',
        priority: score === 1 ? 'HIGH' : 'NORMAL',
        resolvedAt: resolved ? new Date(submittedAt.getTime() + 2 * 86_400_000) : null,
      });
    }
  }

  // ─── Cartes cadeaux : une neuve, une entamée lors d'une visite récente ──────
  const vip = customers[0];
  const redeemedOn = reservations.find(
    (r) =>
      r.state === 'HONORED' && (r.startsAt as Date) > new Date(now.getTime() - 20 * 86_400_000),
  );
  const yearLater = (d: Date) => new Date(d.getTime() + 365 * 86_400_000);
  const giftBought = [
    new Date(now.getTime() - 9 * 86_400_000),
    new Date(now.getTime() - 41 * 86_400_000),
  ];
  const giftCards: Prisma.GiftCardCreateManyInput[] = [
    {
      id: randomUUID(),
      restaurantId,
      amount: 120,
      remainingAmount: 120,
      purchasedAt: giftBought[0],
      expiresAt: yearLater(giftBought[0]),
      senderName: customers[3].name,
      recipientName: customers[60].name,
      message: 'Joyeux Noël ! Un dîner pour deux chez Suppernote.',
      occasion: 'Noël',
      createdBy: 'DASHBOARD',
      stripePaymentStatus: 'succeeded',
      suppernoteCommissionAmount: 0,
      purchaseReference: MARKER,
    },
    {
      id: randomUUID(),
      restaurantId,
      amount: 150,
      remainingAmount: redeemedOn ? 62 : 150,
      purchasedAt: giftBought[1],
      expiresAt: yearLater(giftBought[1]),
      senderName: customers[20].name,
      recipientName: vip.name,
      customerId: vip.id,
      message: 'Bon anniversaire, profitez bien !',
      occasion: 'Anniversaire',
      createdBy: 'DASHBOARD',
      stripePaymentStatus: 'succeeded',
      suppernoteCommissionAmount: 0,
      purchaseReference: MARKER,
    },
  ];
  const redemptions: Prisma.GiftCardRedemptionCreateManyInput[] = redeemedOn
    ? [
        {
          giftCardId: giftCards[1].id as string,
          reservationId: redeemedOn.id as string,
          restaurantId,
          amount: 88,
          billAmount: 88,
          balanceAfter: 62,
          redeemedAt: new Date((redeemedOn.startsAt as Date).getTime() + 80 * 60_000),
          actor: 'Équipe en salle',
        },
      ]
    : [];

  // ─── Écriture : on efface les lignes de la vitrine, puis on recrée ──────────
  const exposure = await prisma.restaurantExposureSettings.findUnique({
    where: { restaurantId },
    select: { capacitySpecials: true },
  });
  const roomNames = ROOMS.map((r) => r.name);
  await prisma.$transaction([
    prisma.restaurant.update({ where: { id: restaurantId }, data: { openingHours } }),
    // Une réservation modifiée à la main a une trace dans le journal, en ajout seul : la base refuse
    // de la supprimer. On la garde, sinon toute relance échouerait.
    prisma.reservation.deleteMany({
      where: { restaurantId, createdByClient: MARKER, auditLog: { none: {} } },
    }),
    // La trace d'une fusion de doublons bloque la suppression du client fictif conservé.
    prisma.customerMergeAudit.deleteMany({
      where: { restaurantId, targetCustomer: { phone: { startsWith: PHONE_PREFIX } } },
    }),
    prisma.call.deleteMany({ where: { restaurantId, callSid: { startsWith: MARKER } } }),
    prisma.waitingListEntry.deleteMany({ where: { restaurantId, source: MARKER } }),
    prisma.giftCard.deleteMany({ where: { restaurantId, purchaseReference: MARKER } }),
    prisma.customer.deleteMany({ where: { restaurantId, phone: { startsWith: PHONE_PREFIX } } }),
    prisma.floorPlan.deleteMany({ where: { restaurantId, name: { in: roomNames } } }),
    prisma.floorPlan.updateMany({ where: { restaurantId }, data: { isDefault: false } }),
    ...plans.flatMap((p) => [
      prisma.floorPlan.create({
        data: {
          id: p.id,
          restaurantId,
          name: p.room.name,
          isDefault: p.isDefault,
          isActive: true,
          walls: {
            create: [
              { x1: 60, y1: 60, x2: 1340, y2: 60 },
              { x1: 1340, y1: 60, x2: 1340, y2: 840 },
              { x1: 1340, y1: 840, x2: 60, y2: 840 },
              { x1: 60, y1: 840, x2: 60, y2: 60 },
            ],
          },
          tables: { create: p.tables },
        },
      }),
    ]),
    ...chunks(customers.map(({ cohort: _cohort, ...c }) => c)).map((data) =>
      prisma.customer.createMany({ data }),
    ),
    ...chunks(calls).map((data) => prisma.call.createMany({ data })),
    ...chunks(reservations).map((data) => prisma.reservation.createMany({ data })),
    prisma.waitingListEntry.createMany({ data: waitlist }),
    ...chunks(requests).map((data) => prisma.reputationFeedbackRequest.createMany({ data })),
    ...chunks(feedbacks).map((data) => prisma.reputationFeedback.createMany({ data })),
    prisma.reputationRecoveryTask.createMany({ data: recoveries }),
    prisma.giftCard.createMany({ data: giftCards }),
    prisma.giftCardRedemption.createMany({ data: redemptions }),
    ...(exposure
      ? [
          prisma.restaurantExposureSettings.update({
            where: { restaurantId },
            data: {
              capacitySpecials: {
                ...((exposure.capacitySpecials ?? {}) as object),
                waitingListEnabled: true,
              },
            },
          }),
        ]
      : []),
  ]);

  const on = (day: string) =>
    reservations.filter((r) => dayFormat.format(r.startsAt as Date) === day);
  const covers = (rows: typeof reservations) =>
    rows.reduce((sum, r) => sum + (r.partySize as number), 0);
  // eslint-disable-next-line no-console -- bilan de la graine, lu dans le terminal
  console.log(
    `Vitrine ${restaurant.name} (${target}) : ${customers.length} clients, ${reservations.length} réservations, ` +
      `aujourd’hui ${on(today).length} (${covers(on(today))} couverts), demain ${on(tomorrow).length} (${covers(on(tomorrow))} couverts), ` +
      `${calls.length} appels, ${waitlist.filter((w) => w.status === 'PENDING').length} en liste d’attente, ` +
      `${feedbacks.length} avis, ${giftCards.length} cartes cadeaux, 2 salles.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
