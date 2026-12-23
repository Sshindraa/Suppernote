import { createHash } from 'node:crypto';
import {
  addDaysToDateKey,
  normalizeRestaurantTimeZone,
  weekdayOfDateKey,
} from '../../shared/timezone/restaurant-day';
import {
  restaurantWallTimeToInstant,
  type ResolvedService,
} from '../service-context/service-resolution';
import {
  H_MINUS_2_HOURS,
  J_MINUS_1_DAYS_BEFORE,
  J_MINUS_2_DAYS_BEFORE,
  J_MINUS_DEADLINE_LOCAL_TIME,
  SERVICE_BOOK_DEADLINES,
  type ServiceBookDeadline,
} from './service-book-memory.constants';

/**
 * Paramètres lisibles qui expliquent la comparabilité d'un service.
 * Volontairement sans date brute, sans index de service, sans fermetures ni configuration
 * complète du restaurant : deux vendredis soir 19 h–23 h dans le même fuseau partagent la même
 * empreinte, même si l'index a changé ou si une fermeture concernait un autre jour.
 */
export type ServiceComparisonParams = {
  weekday: number;
  openingTime: string;
  closingTime: string;
  crossesMidnight: boolean;
  durationMinutes: number;
  timezone: string;
};

export type ServiceBookDeadlineCandidate = {
  deadline: ServiceBookDeadline;
  plannedAt: Date;
};

export function buildServiceComparisonParams(
  service: Pick<
    ResolvedService,
    'operatingDate' | 'openingTime' | 'closingTime' | 'crossesMidnight' | 'durationMinutes'
  >,
  timeZone: string,
): ServiceComparisonParams {
  return {
    weekday: weekdayOfDateKey(service.operatingDate),
    openingTime: service.openingTime,
    closingTime: service.closingTime,
    crossesMidnight: service.crossesMidnight,
    durationMinutes: service.durationMinutes,
    timezone: normalizeRestaurantTimeZone(timeZone),
  };
}

export function buildServiceComparisonFingerprint(params: ServiceComparisonParams): string {
  const canonical = JSON.stringify([
    params.weekday,
    params.openingTime,
    params.closingTime,
    params.crossesMidnight,
    params.durationMinutes,
    params.timezone,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Instant prévu d'une échéance :
 * - J−2 à 16 h locales (deux jours civils avant la date d'exploitation) ;
 * - J−1 à 16 h locales (la veille civile, distincte de H−24) ;
 * - H−2 : deux heures réelles avant le début résolu du service.
 * Les conversions murales passent par `restaurantWallTimeToInstant` (deux passes, DST géré).
 */
export function plannedAtForDeadline(input: {
  service: Pick<ResolvedService, 'operatingDate' | 'start'>;
  deadline: ServiceBookDeadline;
  timeZone: string;
}): Date {
  const timeZone = normalizeRestaurantTimeZone(input.timeZone);
  switch (input.deadline) {
    case 'J_MINUS_2':
      return restaurantWallTimeToInstant(
        addDaysToDateKey(input.service.operatingDate, -J_MINUS_2_DAYS_BEFORE),
        J_MINUS_DEADLINE_LOCAL_TIME,
        timeZone,
      );
    case 'J_MINUS_1':
      return restaurantWallTimeToInstant(
        addDaysToDateKey(input.service.operatingDate, -J_MINUS_1_DAYS_BEFORE),
        J_MINUS_DEADLINE_LOCAL_TIME,
        timeZone,
      );
    case 'H_MINUS_2':
      return new Date(input.service.start.getTime() - H_MINUS_2_HOURS * 60 * 60 * 1000);
  }
}

export function deadlineCandidatesForService(input: {
  service: Pick<ResolvedService, 'operatingDate' | 'start'>;
  timeZone: string;
}): ServiceBookDeadlineCandidate[] {
  return SERVICE_BOOK_DEADLINES.map((deadline) => ({
    deadline,
    plannedAt: plannedAtForDeadline({
      service: input.service,
      deadline,
      timeZone: input.timeZone,
    }),
  }));
}
