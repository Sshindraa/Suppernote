import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../../shared/db/client';
import { requireOrg } from '../../plugins/clerk';
import { normalizeOpeningHours } from '@suppernote/shared';
import { summarizeReservationChannels } from './reservation-channels';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';
import { DEFAULT_RESTAURANT_TIMEZONE } from '../../shared/timezone/restaurant-time';
import {
  addDaysToDateKey,
  dayKeyInRestaurantTimeZone,
  normalizeRestaurantTimeZone,
  resolveRestaurantPeriod,
  restaurantClockParts,
  restaurantDayRange,
  startOfRestaurantDay,
  weekdayOfDateKey,
} from '../../shared/timezone/restaurant-day';

const PeriodSchema = z.enum(['today', '7d', '30d']).default('7d');

const ActivityQuerySchema = z.object({
  // restaurantId is injected by requireOrg() from the Clerk orgId — never trust
  // a client-supplied value. The handler scopes on req.restaurantId.
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

const AnalyticsQuerySchema = z.object({
  period: PeriodSchema,
});

interface AnalyticsBucket {
  label: string;
  calls: number;
  reservations: number;
  covers: number;
  revenue: number;
}

/** Fuseau configuré du restaurant ; repli Europe/Paris si absent ou invalide. */
export async function loadRestaurantTimeZone(restaurantId: string): Promise<string> {
  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: { timezone: true },
  });
  return normalizeRestaurantTimeZone(restaurant?.timezone);
}

/**
 * Début (inclus) de la période, dans le fuseau du restaurant. Signature historique conservée :
 * `timeZone` est le troisième argument optionnel (défaut Europe/Paris).
 */
export function periodStart(
  period: z.infer<typeof PeriodSchema>,
  now: Date = new Date(),
  timeZone: string = DEFAULT_RESTAURANT_TIMEZONE,
): Date {
  return resolveRestaurantPeriod(period, now, timeZone).from;
}

function formatDayBucketLabel(dayKey: string, period: z.infer<typeof PeriodSchema>): string {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: period === '30d' ? '2-digit' : undefined,
    weekday: period === '7d' ? 'short' : undefined,
  }).format(new Date(`${dayKey}T12:00:00.000Z`));
}

function buildBuckets(
  period: z.infer<typeof PeriodSchema>,
  timeZone: string,
  now: Date,
): AnalyticsBucket[] {
  const range = resolveRestaurantPeriod(period, now, timeZone);
  if (period === 'today') {
    return Array.from({ length: 24 }, (_, hour) => ({
      label: `${String(hour).padStart(2, '0')}h`,
      calls: 0,
      reservations: 0,
      covers: 0,
      revenue: 0,
    }));
  }
  return range.dayKeys.map((dayKey) => ({
    label: formatDayBucketLabel(dayKey, period),
    calls: 0,
    reservations: 0,
    covers: 0,
    revenue: 0,
  }));
}

function bucketIndexForInstant(
  date: Date,
  timeZone: string,
  period: z.infer<typeof PeriodSchema>,
  range: ReturnType<typeof resolveRestaurantPeriod>,
): number | undefined {
  if (period === 'today') {
    const parts = restaurantClockParts(date, timeZone);
    return parts.dayKey === range.startKey ? parts.hour : undefined;
  }
  const index = range.dayKeys.indexOf(dayKeyInRestaurantTimeZone(date, timeZone));
  return index >= 0 ? index : undefined;
}

/**
 * Une réservation acquise reste comptée tout au long du service : confirmée, puis installée à table
 * (SEATED), puis honorée (HONORED). Ne compter que CONFIRMED faisait baisser les chiffres du Pilotage à
 * mesure que l'équipe marquait les tables installées, et faussait le ticket moyen (les réservations
 * passées et bien menées finissent HONORED).
 */
function isCountedReservation(reservation: { state: string }): boolean {
  return (COUNTED_RESERVATION_STATES as readonly string[]).includes(reservation.state);
}

/** Jour AAAA-MM-JJ dans le fuseau du restaurant (défaut Europe/Paris, compatibilité). */
export function toLocalDateKey(date: Date, timeZone: string = DEFAULT_RESTAURANT_TIMEZONE): string {
  return dayKeyInRestaurantTimeZone(date, normalizeRestaurantTimeZone(timeZone));
}

function numberFromDecimal(value: unknown): number {
  if (value === null || value === undefined) return 0;
  return Number(value);
}

/**
 * Chiffres de `/dashboard/stats`. Les réservations comptées sont celles PRISES pendant la période
 * (date de création), pas celles prévues ce jour-là.
 */
export async function computeDashboardStats(
  restaurantId: string,
  period: z.infer<typeof PeriodSchema>,
  now: Date = new Date(),
) {
  const timeZone = await loadRestaurantTimeZone(restaurantId);
  const range = resolveRestaurantPeriod(period, now, timeZone);
  // Les réservations de test ne comptent jamais dans les indicateurs métier.
  const where = { restaurantId, createdAt: { gte: range.from, lt: range.to } };
  const reservationWhere = { ...where, isTest: false };

  const [totalCalls, reservations, answeredCalls, recoverableCalls, linkedCallReservations] =
    await Promise.all([
      db.call.count({ where: { ...where, restaurantId } }),
      db.reservation.findMany({
        where: reservationWhere,
        select: {
          partySize: true,
          estimatedRevenue: true,
          confirmedRevenue: true,
          state: true,
          createdAt: true,
          channel: true,
          source: true,
          callId: true,
          isTest: true,
        },
      }),
      db.call.count({ where: { ...where, outcome: { not: null } } }),
      db.call.count({
        where: {
          ...where,
          outcome: { in: ['NO_ACTION', 'HANDOFF', 'ERROR'] },
        },
      }),
      // Appels DISTINCTS de la période dont la réservation réelle liée est encore valable
      // (confirmée, installée ou honorée) : le numérateur reste un sous-ensemble du
      // dénominateur, ce qui rend un taux > 100 % impossible sans plafonnement.
      db.call.count({
        where: {
          ...where,
          reservation: {
            is: { isTest: false, state: { in: [...COUNTED_RESERVATION_STATES] } },
          },
        },
      }),
    ]);

  // Défense en profondeur (les lectures en base filtrent déjà `isTest: false`).
  const realReservations = reservations.filter((reservation) => reservation.isTest !== true);
  const confirmedReservations = realReservations.filter(isCountedReservation);
  const totalReservations = confirmedReservations.length;
  const covers = confirmedReservations.reduce((sum, reservation) => sum + reservation.partySize, 0);
  const estimatedRevenue = confirmedReservations.reduce(
    (sum, reservation) =>
      sum + numberFromDecimal(reservation.confirmedRevenue ?? reservation.estimatedRevenue),
    0,
  );
  // Appels qui ont abouti à une réservation réellement liée et encore valable.
  const callReservations = linkedCallReservations;
  const conversionRate = totalCalls > 0 ? Math.round((callReservations / totalCalls) * 100) : 0;
  const answeredRate = totalCalls > 0 ? Math.round((answeredCalls / totalCalls) * 100) : 0;

  // ─── Revenue Engine: revenue_recovered ──────────────────────────────
  // Approximation: the average revenue of a confirmed reservation in the
  // period × the number of recoverable calls (non-RESERVED, non-INFO).
  // This is the gross opportunity value sitting in the recovery queue —
  // i.e. the revenue at risk if the recovery SMS / follow-up never lands.
  // When we add a CallOutcome=RECOVERED state in a future phase this
  // becomes the actual realized value, but for now it's a stable proxy
  // that gives the merchant a meaningful single number.
  const avgReservationValue = totalReservations > 0 ? estimatedRevenue / totalReservations : 0;
  const revenueRecovered = Math.round(avgReservationValue * recoverableCalls);

  return {
    period,
    total_calls: totalCalls,
    call_reservations: callReservations,
    total_reservations: totalReservations,
    covers,
    conversion_rate: conversionRate,
    answered_rate: answeredRate,
    estimated_revenue: Math.round(estimatedRevenue),
    revenue_recovered: revenueRecovered,
    by_channel: summarizeReservationChannels(confirmedReservations),
  };
}

// ─── Empty slots analysis : jours sous-réservés sur 7 jours ───────────
// Montre le gap entre "restaurant ouvert" et "réservations effectives".
// Estimation du CA non réalisé basée sur l'historique du restaurant
// (pas un chiffre inventé).
export async function computeEmptySlots(restaurantId: string, now: Date = new Date()) {
  const restaurant = await db.restaurant.findUniqueOrThrow({
    where: { id: restaurantId },
    select: { openingHours: true, timezone: true },
  });
  const timeZone = normalizeRestaurantTimeZone(restaurant.timezone);

  const rawOpeningHours = restaurant.openingHours;
  if (!rawOpeningHours || typeof rawOpeningHours !== 'object') {
    return {
      days: [],
      summary: {
        underbookedDays: 0,
        totalOpenDays: 0,
        revenueAtRisk: 0,
        avgRevenuePerReservation: 0,
        threshold: 3,
      },
    };
  }
  const openingHours = normalizeOpeningHours(rawOpeningHours);

  // Fenêtre : 7 prochains jours civils du restaurant, aujourd'hui inclus.
  const todayKey = dayKeyInRestaurantTimeZone(now, timeZone);
  const weekStart = startOfRestaurantDay(todayKey, timeZone);
  const weekEnd = startOfRestaurantDay(addDaysToDateKey(todayKey, 7), timeZone);

  // Historique : 30 jours civils précédant aujourd'hui pour le ticket moyen.
  const historyStart = startOfRestaurantDay(addDaysToDateKey(todayKey, -30), timeZone);
  const [upcomingReservations, historicalReservations] = await Promise.all([
    db.reservation.findMany({
      where: {
        restaurantId,
        isTest: false,
        state: { in: [...COUNTED_RESERVATION_STATES] },
        reservedAt: { gte: weekStart, lt: weekEnd },
      },
      select: { reservedAt: true, partySize: true },
    }),
    db.reservation.findMany({
      where: {
        restaurantId,
        isTest: false,
        state: { in: [...COUNTED_RESERVATION_STATES] },
        reservedAt: { gte: historyStart, lt: weekStart },
      },
      select: { estimatedRevenue: true, confirmedRevenue: true },
    }),
  ]);

  // Ticket moyen par réservation sur l'historique
  const avgRevenuePerReservation =
    historicalReservations.length > 0
      ? historicalReservations.reduce(
          (sum, r) => sum + numberFromDecimal(r.confirmedRevenue ?? r.estimatedRevenue),
          0,
        ) / historicalReservations.length
      : 0;

  // Seuil "sous-réservé" : moins de 3 réservations sur une journée d'ouverture
  const UNDERBOOKED_THRESHOLD = 3;

  const dayLabels = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];
  const days: Array<{
    date: string;
    dayName: string;
    isOpen: boolean;
    openTime: string | null;
    closeTime: string | null;
    reservationCount: number;
    covers: number;
    isUnderbooked: boolean;
    revenueAtRisk: number;
  }> = [];

  for (let i = 0; i < 7; i++) {
    const dateKey = addDaysToDateKey(todayKey, i);
    const weekday = weekdayOfDateKey(dateKey);
    const periods = openingHours.filter((period) => period.dayIndex === weekday);

    if (periods.length === 0) {
      days.push({
        date: dateKey,
        dayName: dayLabels[weekday],
        isOpen: false,
        openTime: null,
        closeTime: null,
        reservationCount: 0,
        covers: 0,
        isUnderbooked: false,
        revenueAtRisk: 0,
      });
      continue;
    }

    // Réservations pour cette journée civile du restaurant, bornes [début, fin).
    const dayRange = restaurantDayRange(dateKey, timeZone);
    const dayReservations = upcomingReservations.filter(
      (r) => r.reservedAt >= dayRange.gte && r.reservedAt < dayRange.lt,
    );

    const reservationCount = dayReservations.length;
    const covers = dayReservations.reduce((sum, r) => sum + r.partySize, 0);
    const isUnderbooked = reservationCount < UNDERBOOKED_THRESHOLD;

    // CA non réalisé = (seuil - réservations) × ticket moyen
    // Plafonné à 0 si au-dessus du seuil
    const revenueAtRisk = isUnderbooked
      ? Math.round((UNDERBOOKED_THRESHOLD - reservationCount) * avgRevenuePerReservation)
      : 0;

    days.push({
      date: dateKey,
      dayName: dayLabels[weekday],
      isOpen: true,
      openTime: periods[0].open,
      closeTime: periods[periods.length - 1].close,
      reservationCount,
      covers,
      isUnderbooked,
      revenueAtRisk,
    });
  }

  const openDays = days.filter((d) => d.isOpen);
  const underbookedDays = openDays.filter((d) => d.isUnderbooked);
  const totalRevenueAtRisk = underbookedDays.reduce((sum, d) => sum + d.revenueAtRisk, 0);

  return {
    days,
    summary: {
      underbookedDays: underbookedDays.length,
      totalOpenDays: openDays.length,
      revenueAtRisk: totalRevenueAtRisk,
      avgRevenuePerReservation: Math.round(avgRevenuePerReservation),
      threshold: UNDERBOOKED_THRESHOLD,
    },
  };
}

// ─── No-show tracking : taux de no-show et impact du rappel SMS ────────
// Compare les SMS dont l'envoi est attesté aux réservations sans rappel connu.
// Le gérant doit marquer les no-shows dans le dashboard pour que ça marche.
export async function computeNoShowStats(restaurantId: string, now: Date = new Date()) {
  const timeZone = await loadRestaurantTimeZone(restaurantId);
  // Fenêtre : 90 derniers jours civils du restaurant (assez large pour avoir du volume).
  const todayKey = dayKeyInRestaurantTimeZone(now, timeZone);
  const since = startOfRestaurantDay(addDaysToDateKey(todayKey, -90), timeZone);

  const reservations = await db.reservation.findMany({
    where: {
      restaurantId,
      // Les réservations de test ne comptent jamais dans les indicateurs métier.
      isTest: false,
      createdAt: { gte: since },
      // On ne compte que les réservations qui ont eu le temps d'arriver
      // (reservedAt dans le passé)
      reservedAt: { lt: now },
      // ... et qui étaient réellement attendues : les annulées, échouées ou expirées gonflaient le
      // dénominateur et faisaient paraître le taux de no-show artificiellement bas.
      state: { in: ['CONFIRMED', 'SEATED', 'HONORED', 'NO_SHOW'] },
    },
    select: {
      id: true,
      state: true,
      confirmationStatus: true,
      confirmationSentAt: true,
      partySize: true,
      estimatedRevenue: true,
      confirmedRevenue: true,
    },
  });

  if (reservations.length === 0) {
    return {
      total: 0,
      noShows: 0,
      noShowRate: 0,
      revenueLost: 0,
      withSms: { total: 0, noShows: 0, rate: 0 },
      withoutSms: { total: 0, noShows: 0, rate: 0 },
      impact: null,
    };
  }

  const reminderEvents = await db.usageEvent.findMany({
    where: {
      restaurantId,
      sourceType: 'reservation_reminder',
      category: { in: ['SMS_SEGMENTS', 'WHATSAPP_MESSAGES'] },
      occurredAt: { gte: since },
    },
    select: { sourceId: true, category: true },
  });
  const smsIds = new Set(
    reminderEvents
      .filter((event) => event.category === 'SMS_SEGMENTS')
      .map((event) => event.sourceId),
  );
  const remindedIds = new Set(reminderEvents.map((event) => event.sourceId));
  const withSms = reservations.filter((r) => smsIds.has(r.id));
  // shortcut: legacy reminders without a durable channel are excluded, until channel evidence is backfilled.
  const withoutSms = reservations.filter(
    (r) =>
      r.confirmationStatus === 'NOT_REQUIRED' && !r.confirmationSentAt && !remindedIds.has(r.id),
  );

  const noShowsTotal = reservations.filter((r) => r.state === 'NO_SHOW');
  const noShowsWithSms = withSms.filter((r) => r.state === 'NO_SHOW');
  const noShowsWithoutSms = withoutSms.filter((r) => r.state === 'NO_SHOW');

  const rateWithSms = withSms.length > 0 ? (noShowsWithSms.length / withSms.length) * 100 : 0;
  const rateWithoutSms =
    withoutSms.length > 0 ? (noShowsWithoutSms.length / withoutSms.length) * 100 : 0;

  // CA perdu = somme des estimatedRevenue des no-shows
  const revenueLost = noShowsTotal.reduce(
    (sum, r) => sum + numberFromDecimal(r.confirmedRevenue ?? r.estimatedRevenue),
    0,
  );

  // Impact : réduction absolue du taux de no-show grâce au SMS
  // null si pas assez de données dans un des deux groupes
  const impact =
    withSms.length >= 5 && withoutSms.length >= 5
      ? Math.round((rateWithoutSms - rateWithSms) * 10) / 10
      : null;

  return {
    total: reservations.length,
    noShows: noShowsTotal.length,
    noShowRate: Math.round((noShowsTotal.length / reservations.length) * 1000) / 10,
    revenueLost: Math.round(revenueLost),
    withSms: {
      total: withSms.length,
      noShows: noShowsWithSms.length,
      rate: Math.round(rateWithSms * 10) / 10,
    },
    withoutSms: {
      total: withoutSms.length,
      noShows: noShowsWithoutSms.length,
      rate: Math.round(rateWithoutSms * 10) / 10,
    },
    impact, // points de pourcentage de réduction (peut être négatif si SMS inefficace)
  };
}

export async function dashboardRoutes(app: FastifyInstance) {
  app.get('/dashboard/stats', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId as string;
    const query = AnalyticsQuerySchema.parse(req.query);
    return reply.send(await computeDashboardStats(restaurantId, query.period));
  });

  app.get('/dashboard/analytics', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId as string;
    const query = AnalyticsQuerySchema.parse(req.query);
    const timeZone = await loadRestaurantTimeZone(restaurantId);
    const now = new Date();
    const range = resolveRestaurantPeriod(query.period, now, timeZone);
    const buckets = buildBuckets(query.period, timeZone, now);

    const [calls, reservations] = await Promise.all([
      db.call.findMany({
        where: { restaurantId, createdAt: { gte: range.from, lt: range.to } },
        select: { createdAt: true },
      }),
      db.reservation.findMany({
        where: {
          restaurantId,
          isTest: false,
          createdAt: { gte: range.from, lt: range.to },
          state: { in: [...COUNTED_RESERVATION_STATES] },
        },
        select: {
          createdAt: true,
          partySize: true,
          estimatedRevenue: true,
          confirmedRevenue: true,
        },
      }),
    ]);

    for (const call of calls) {
      const bucketIndex = bucketIndexForInstant(call.createdAt, timeZone, query.period, range);
      if (bucketIndex !== undefined) buckets[bucketIndex].calls++;
    }

    for (const reservation of reservations) {
      const bucketIndex = bucketIndexForInstant(
        reservation.createdAt,
        timeZone,
        query.period,
        range,
      );
      if (bucketIndex === undefined) continue;

      buckets[bucketIndex].reservations++;
      buckets[bucketIndex].covers += reservation.partySize;
      buckets[bucketIndex].revenue += numberFromDecimal(
        reservation.confirmedRevenue ?? reservation.estimatedRevenue,
      );
    }

    return reply.send({
      period: query.period,
      data: buckets.map((bucket) => ({
        ...bucket,
        revenue: Math.round(bucket.revenue),
      })),
    });
  });

  app.get('/dashboard/weekly-calls', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId as string;
    const timeZone = await loadRestaurantTimeZone(restaurantId);
    const range = resolveRestaurantPeriod('7d', new Date(), timeZone);
    const calls = await db.call.findMany({
      where: {
        restaurantId,
        createdAt: { gte: range.from, lt: range.to },
      },
      select: { createdAt: true },
    });

    const counts = [0, 0, 0, 0, 0, 0, 0];
    // 0 = dimanche dans restaurantClockParts ; la liste affichée commence le lundi.
    for (const c of calls) {
      const weekday = restaurantClockParts(c.createdAt, timeZone).weekday;
      counts[(weekday + 6) % 7]++;
    }

    const max = Math.max(...counts, 1);
    const labels = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
    const data = counts.map((callsCount, i) => ({
      day: labels[i],
      calls: callsCount,
      height: Math.round((callsCount / max) * 88),
    }));

    return reply.send({ data, total: calls.length });
  });

  app.get('/dashboard/recent-activity', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId;
    const query = ActivityQuerySchema.parse(req.query);
    const { limit } = query;

    const [recentReservations, recentCalls] = await Promise.all([
      db.reservation.findMany({
        where: { restaurantId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      db.call.findMany({
        where: { restaurantId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
    ]);

    return reply.send({
      reservations: recentReservations,
      calls: recentCalls,
    });
  });

  app.get('/dashboard/empty-slots', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId as string;
    return reply.send(await computeEmptySlots(restaurantId));
  });

  app.get('/dashboard/no-show-stats', { preHandler: requireOrg() }, async (req, reply) => {
    const restaurantId = req.restaurantId as string;
    return reply.send(await computeNoShowStats(restaurantId));
  });
}
