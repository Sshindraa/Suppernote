/**
 * Sept scénarios de rapport produits par le code réel (`buildServiceContext`), avec horloge
 * injectée et fixtures synthétiques. Aucune donnée réelle, aucun nom ni téléphone.
 */
import {
  resolveConfirmationConditions,
  type ConfirmationConditions,
} from '../../reservations/reservation-confirmation-conditions';
import { restaurantWallTimeToInstant } from '../service-resolution';
import type { ServiceContextReservationRow } from '../service-context.service';
import { buildServiceContext, type ServiceContextResponse } from '../service-context.service';
import { fixtureByKey } from './fixtures';

const PARIS = 'Europe/Paris';

function local(date: string, time: string, timezone = PARIS): Date {
  return restaurantWallTimeToInstant(date, time, timezone);
}

function res(
  id: string,
  date: string,
  time: string,
  partySize: number,
  state = 'CONFIRMED',
  source: string | null = null,
  timezone = PARIS,
): ServiceContextReservationRow {
  return { id, reservedAt: local(date, time, timezone), partySize, state, source };
}

function conditionsAt(now: Date): Map<string, ConfirmationConditions> {
  const manual = resolveConfirmationConditions({
    auditMetadata: { requiresManualValidation: true },
    payments: [],
    now,
  });
  const card = resolveConfirmationConditions({
    auditMetadata: { awaitingCardGuarantee: true },
    payments: [],
    now,
  });
  const doubleSatisfied = resolveConfirmationConditions({
    auditMetadata: { requiresManualValidation: true, awaitingCardGuarantee: true },
    payments: [
      { status: 'AUTHORIZED', expiresAt: null, policySnapshot: { type: 'CARD_GUARANTEE' } },
    ],
    now,
  });
  return new Map([
    ['demo-pending-manual', manual],
    ['demo-pending-double-satisfied', doubleSatisfied],
    ['demo-pending-card', card],
  ]);
}

export type ReportScenario = {
  key: string;
  title: string;
  response: ServiceContextResponse;
};

export function buildReportScenarios(): ReportScenario[] {
  const carmeloFixture = fixtureByKey('deuxServices');
  const carmelo = {
    timezone: carmeloFixture.timezone,
    openingHours: carmeloFixture.openingHours,
    closures: carmeloFixture.closures,
  };

  const brasserieFixture = fixtureByKey('brasserieContinue');
  const brasserie = {
    timezone: brasserieFixture.timezone,
    openingHours: brasserieFixture.openingHours,
    closures: brasserieFixture.closures,
  };

  const nuitFixture = fixtureByKey('apresMinuit');
  const nuit = {
    timezone: nuitFixture.timezone,
    openingHours: nuitFixture.openingHours,
    closures: nuitFixture.closures,
  };

  const fermeFixture = fixtureByKey('fermetureExceptionnelle');
  const ferme = {
    timezone: fermeFixture.timezone,
    openingHours: fermeFixture.openingHours,
    closures: fermeFixture.closures,
  };

  const sansHorairesFixture = fixtureByKey('horairesAbsents');
  const sansHoraires = {
    timezone: sansHorairesFixture.timezone,
    openingHours: sansHorairesFixture.openingHours,
    closures: sansHorairesFixture.closures,
  };

  const carmeloDay = [
    res('demo-l1', '2026-12-22', '12:00', 2, 'CONFIRMED'),
    res('demo-l2', '2026-12-22', '12:30', 4, 'SEATED'),
    res('demo-l3', '2026-12-22', '13:00', 3, 'HONORED'),
    res('demo-pending-manual', '2026-12-22', '13:15', 2, 'PENDING'),
    res('demo-l5', '2026-12-22', '13:30', 4, 'CONFIRMED'),
    res('demo-d1', '2026-12-22', '19:00', 2, 'CONFIRMED'),
    res('demo-d2', '2026-12-22', '19:30', 4, 'CONFIRMED'),
    res('demo-pending-double-satisfied', '2026-12-22', '20:00', 2, 'PENDING'),
    res('demo-pending-card', '2026-12-22', '20:30', 4, 'PENDING'),
    res('demo-d5', '2026-12-22', '21:00', 2, 'CONFIRMED'),
    res('demo-d6', '2026-12-22', '21:30', 6, 'CONFIRMED'),
    res('demo-hors-horaires', '2026-12-22', '16:00', 2, 'CONFIRMED'),
  ];

  const carmeloBeforeLunchNow = local('2026-12-22', '10:30');
  const carmeloBeforeDinnerNow = local('2026-12-22', '17:30');
  const carmeloDuringDinnerNow = local('2026-12-22', '20:15');

  const dinnerServiceRows = [
    res('demo-dn-1', '2026-12-22', '19:00', 2, 'SEATED'),
    res('demo-dn-2', '2026-12-22', '19:10', 4, 'SEATED'),
    res('demo-dn-3', '2026-12-22', '19:25', 3, 'HONORED'),
    res('demo-dn-4', '2026-12-22', '19:30', 4, 'CONFIRMED'),
    res('demo-dn-5', '2026-12-22', '19:50', 2, 'CONFIRMED'),
    res('demo-dn-walkin', '2026-12-22', '20:05', 2, 'SEATED', 'WALK_IN'),
    res('demo-pending-manual', '2026-12-22', '20:30', 4, 'PENDING'),
    res('demo-dn-6', '2026-12-22', '21:00', 2, 'CONFIRMED'),
    res('demo-dn-7', '2026-12-22', '21:30', 6, 'CONFIRMED'),
    res('demo-dn-cancel', '2026-12-22', '19:45', 2, 'CANCELLED'),
    res('demo-dn-noshow', '2026-12-22', '19:15', 2, 'NO_SHOW'),
  ];

  const brasserieNow = local('2026-12-23', '12:30');
  const brasserieRows = [
    res('demo-b1', '2026-12-23', '08:30', 2, 'HONORED'),
    res('demo-b2', '2026-12-23', '12:00', 2, 'SEATED'),
    res('demo-b3', '2026-12-23', '12:30', 4, 'SEATED'),
    res('demo-b4', '2026-12-23', '13:00', 2, 'CONFIRMED'),
    res('demo-b5', '2026-12-23', '19:30', 4, 'CONFIRMED'),
    res('demo-pending-manual', '2026-12-23', '20:00', 2, 'PENDING'),
  ];

  const nuitNow = local('2026-12-19', '00:30');
  const nuitRows = [
    res('demo-n1', '2026-12-18', '22:00', 2, 'HONORED'),
    res('demo-n2', '2026-12-18', '23:30', 2, 'SEATED'),
    res('demo-n3', '2026-12-19', '00:10', 4, 'SEATED'),
    res('demo-n4', '2026-12-19', '00:45', 2, 'CONFIRMED'),
    res('demo-n5', '2026-12-19', '01:00', 2, 'CONFIRMED'),
    res('demo-pending-card', '2026-12-19', '01:15', 2, 'PENDING'),
  ];

  const fermeNow = local('2026-12-22', '12:00');
  const fermeRows = [res('demo-f2', '2026-12-22', '19:00', 4, 'CONFIRMED')];

  const sansHorairesNow = local('2026-12-22', '19:00');
  const sansHorairesRows = [
    res('demo-s1', '2026-12-22', '19:00', 2, 'CONFIRMED'),
    res('demo-s2', '2026-12-22', '19:30', 4, 'PENDING'),
  ];

  const scenarios: Array<
    Omit<ReportScenario, 'response'> & { build: () => ServiceContextResponse }
  > = [
    {
      key: 'carmelo-avant-dejeuner',
      title: '1. Carmelo avant le déjeuner (mardi 22 décembre 2026, 10h30)',
      build: () =>
        buildServiceContext({
          restaurant: carmelo,
          now: carmeloBeforeLunchNow,
          reservations: carmeloDay,
          conditions: conditionsAt(carmeloBeforeLunchNow),
        }),
    },
    {
      key: 'carmelo-avant-diner',
      title: '2. Carmelo avant le dîner (mardi 22 décembre 2026, 17h30)',
      build: () =>
        buildServiceContext({
          restaurant: carmelo,
          now: carmeloBeforeDinnerNow,
          reservations: carmeloDay,
          conditions: conditionsAt(carmeloBeforeDinnerNow),
        }),
    },
    {
      key: 'carmelo-pendant-diner',
      title: '3. Carmelo pendant le dîner (mardi 22 décembre 2026, 20h15)',
      build: () =>
        buildServiceContext({
          restaurant: carmelo,
          now: carmeloDuringDinnerNow,
          reservations: dinnerServiceRows,
          conditions: conditionsAt(carmeloDuringDinnerNow),
        }),
    },
    {
      key: 'brasserie-continue',
      title: '4. Brasserie ouverte en continu (mercredi 23 décembre 2026, 12h30)',
      build: () =>
        buildServiceContext({
          restaurant: brasserie,
          now: brasserieNow,
          reservations: brasserieRows,
          conditions: conditionsAt(brasserieNow),
        }),
    },
    {
      key: 'service-02h-0030',
      title: '5. Service se terminant à 02h, consulté le samedi 19 décembre 2026 à 00h30',
      build: () =>
        buildServiceContext({
          restaurant: nuit,
          now: nuitNow,
          reservations: nuitRows,
          conditions: conditionsAt(nuitNow),
        }),
    },
    {
      key: 'restaurant-ferme',
      title:
        '6. Restaurant fermé le mardi 22 décembre 2026 (fermeture exceptionnelle), consulté à 12h00',
      build: () =>
        buildServiceContext({
          restaurant: ferme,
          now: fermeNow,
          reservations: fermeRows,
          conditions: conditionsAt(fermeNow),
        }),
    },
    {
      key: 'sans-horaires-fiables',
      title: '7. Restaurant sans horaires fiables (mardi 22 décembre 2026, 19h00)',
      build: () =>
        buildServiceContext({
          restaurant: sansHoraires,
          now: sansHorairesNow,
          reservations: sansHorairesRows,
          conditions: conditionsAt(sansHorairesNow),
        }),
    },
  ];

  return scenarios.map(({ build, ...rest }) => ({ ...rest, response: build() }));
}
