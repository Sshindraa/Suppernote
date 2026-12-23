import { describe, expect, it } from 'vitest';
import {
  inspectOpeningHours,
  parseServiceId,
  resolveOperatingDay,
  resolveScheduleForInstant,
  restaurantLocalDateTime,
  restaurantWallTimeToInstant,
  selectServiceForDate,
} from '../service-resolution';
import { DEUX_SERVICES_HOURS, FIXTURE_COUNT, RESTAURANT_FIXTURES, fixtureByKey } from './fixtures';

const PARIS = 'Europe/Paris';

function local(date: string, time: string, timezone = PARIS): Date {
  return restaurantWallTimeToInstant(date, time, timezone);
}

function scheduleAt(
  fixtureKey: string,
  date: string,
  time: string,
  overrides: { closures?: unknown } = {},
) {
  const fixture = fixtureByKey(fixtureKey);
  return resolveScheduleForInstant({
    now: local(date, time, fixture.timezone),
    timeZone: fixture.timezone,
    openingHours: fixture.openingHours,
    closures: overrides.closures ?? fixture.closures,
  });
}

describe('fixtures synthétiques', () => {
  it('couvre au moins dix configurations de restaurant distinctes', () => {
    expect(FIXTURE_COUNT).toBeGreaterThanOrEqual(10);
    expect(new Set(RESTAURANT_FIXTURES.map((fixture) => fixture.key)).size).toBe(FIXTURE_COUNT);
  });
});

describe('inspectOpeningHours', () => {
  it('distingue configuré, absent, semaine fermée, invalide et partiel', () => {
    expect(inspectOpeningHours(DEUX_SERVICES_HOURS).status).toBe('CONFIGURED');
    expect(inspectOpeningHours({}).status).toBe('MISSING');
    expect(inspectOpeningHours(null).status).toBe('MISSING');
    expect(inspectOpeningHours([]).status).toBe('MISSING');
    expect(inspectOpeningHours(fixtureByKey('fermeSemaine').openingHours).status).toBe(
      'CLOSED_WEEK',
    );
    expect(inspectOpeningHours(fixtureByKey('horairesIllisibles').openingHours).status).toBe(
      'INVALID',
    );
    const partial = inspectOpeningHours(fixtureByKey('horairesPartiels').openingHours);
    expect(partial.status).toBe('PARTIAL');
    expect(partial.issues).toEqual(['OPENING_HOURS_PARTIAL']);
  });
});

describe('conversion heure murale → instant (changements d’heure)', () => {
  it('convertit exactement les heures normales et proches des transitions', () => {
    expect(local('2026-12-21', '19:00').toISOString()).toBe('2026-12-21T18:00:00.000Z');
    // 01:30 CET existe avant le saut de 02:00 → 03:00.
    expect(local('2026-03-29', '01:30').toISOString()).toBe('2026-03-29T00:30:00.000Z');
    // 02:30 n'existe pas le 29 mars : premier instant valide après le saut (03:00 CEST).
    expect(local('2026-03-29', '02:30').toISOString()).toBe('2026-03-29T01:00:00.000Z');
    expect(restaurantLocalDateTime(local('2026-03-29', '02:30'), PARIS)).toBe('2026-03-29T03:00');
    // 01:30 le 25 octobre (CEST) est unique ; 02:30 est ambigu → occurrence la plus tardive.
    expect(local('2026-10-25', '01:30').toISOString()).toBe('2026-10-24T23:30:00.000Z');
    expect(local('2026-10-25', '02:00').toISOString()).toBe('2026-10-25T01:00:00.000Z');
    expect(local('2026-10-25', '04:00').toISOString()).toBe('2026-10-25T03:00:00.000Z');
  });
});

describe('résolution des services — cas obligatoires A à F', () => {
  it('A — deux services le même jour (12h–14h30 et 19h–23h)', () => {
    const fixture = fixtureByKey('deuxServices');
    const day = resolveOperatingDay({
      date: '2026-12-22',
      timeZone: fixture.timezone,
      openingHours: fixture.openingHours,
      closures: fixture.closures,
      now: local('2026-12-22', '10:00'),
    });
    expect(day.hoursStatus).toBe('CONFIGURED');
    expect(day.services.map((service) => service.id)).toEqual([
      'svc:2026-12-22:0',
      'svc:2026-12-22:1',
    ]);
    const [lunch, dinner] = day.services;
    expect(lunch).toMatchObject({
      openingTime: '12:00',
      closingTime: '14:30',
      startLocal: '2026-12-22T12:00',
      endLocal: '2026-12-22T14:30',
      crossesMidnight: false,
      durationMinutes: 150,
      lastBookingTime: '14:00',
      status: 'UPCOMING',
    });
    expect(lunch!.start.toISOString()).toBe('2026-12-22T11:00:00.000Z');
    expect(lunch!.end.toISOString()).toBe('2026-12-22T13:30:00.000Z');
    expect(lunch!.lastBookingAt?.toISOString()).toBe('2026-12-22T13:00:00.000Z');
    expect(dinner).toMatchObject({
      openingTime: '19:00',
      closingTime: '23:00',
      crossesMidnight: false,
      durationMinutes: 240,
      lastBookingTime: '22:30',
    });
    expect(dinner!.start.toISOString()).toBe('2026-12-22T18:00:00.000Z');
    expect(dinner!.end.toISOString()).toBe('2026-12-22T22:00:00.000Z');
    // Le lundi est explicitement fermé, aucun service n'est inventé.
    const monday = resolveOperatingDay({
      date: '2026-12-21',
      timeZone: fixture.timezone,
      openingHours: fixture.openingHours,
      closures: fixture.closures,
      now: local('2026-12-21', '12:00'),
    });
    expect(monday.services).toEqual([]);
    expect(monday.closed).toBe(true);
  });

  it('B — service continu 08h–00h', () => {
    const day = resolveOperatingDay({
      date: '2026-12-23',
      timeZone: PARIS,
      openingHours: fixtureByKey('brasserieContinue').openingHours,
      closures: [],
      now: local('2026-12-23', '10:00'),
    });
    expect(day.services).toHaveLength(1);
    const [service] = day.services;
    expect(service!.id).toBe('svc:2026-12-23:0');
    expect(service).toMatchObject({
      openingTime: '08:00',
      closingTime: '24:00',
      crossesMidnight: false,
      durationMinutes: 960,
      lastBookingTime: '23:30',
    });
    expect(service!.start.toISOString()).toBe('2026-12-23T07:00:00.000Z');
    expect(service!.end.toISOString()).toBe('2026-12-23T23:00:00.000Z');
  });

  it('C — service unique le soir 19h–23h', () => {
    const day = resolveOperatingDay({
      date: '2026-12-24',
      timeZone: PARIS,
      openingHours: fixtureByKey('soirUnique').openingHours,
      closures: [],
      now: local('2026-12-24', '12:00'),
    });
    expect(day.services).toHaveLength(1);
    expect(day.services[0]).toMatchObject({
      id: 'svc:2026-12-24:0',
      openingTime: '19:00',
      closingTime: '23:00',
      durationMinutes: 240,
    });
  });

  it('E — service unique 10h–16h (brunch)', () => {
    const day = resolveOperatingDay({
      date: '2026-12-26',
      timeZone: PARIS,
      openingHours: fixtureByKey('brunchWeekend').openingHours,
      closures: [],
      now: local('2026-12-26', '09:00'),
    });
    expect(day.services).toHaveLength(1);
    expect(day.services[0]).toMatchObject({
      id: 'svc:2026-12-26:0',
      openingTime: '10:00',
      closingTime: '16:00',
      durationMinutes: 360,
    });
  });

  it('D — 18h–02h rattaché au jour de début ; 00h30 le samedi reste le service du vendredi', () => {
    const fixture = fixtureByKey('apresMinuit');
    const friday = resolveOperatingDay({
      date: '2026-12-18',
      timeZone: PARIS,
      openingHours: fixture.openingHours,
      closures: [],
      now: local('2026-12-18', '19:00'),
    });
    expect(friday.services).toHaveLength(1);
    expect(friday.services[0]).toMatchObject({
      id: 'svc:2026-12-18:0',
      openingTime: '18:00',
      closingTime: '02:00',
      crossesMidnight: true,
      durationMinutes: 480,
      lastBookingTime: '01:30',
    });
    expect(friday.services[0]!.start.toISOString()).toBe('2026-12-18T17:00:00.000Z');
    expect(friday.services[0]!.end.toISOString()).toBe('2026-12-19T01:00:00.000Z');
    expect(friday.services[0]!.lastBookingAt?.toISOString()).toBe('2026-12-19T00:30:00.000Z');

    const schedule = resolveScheduleForInstant({
      now: local('2026-12-19', '00:30'),
      timeZone: PARIS,
      openingHours: fixture.openingHours,
      closures: [],
    });
    expect(schedule.civilDate).toBe('2026-12-19');
    expect(schedule.operatingDate).toBe('2026-12-18');
    expect(schedule.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(schedule.currentService?.id).toBe('svc:2026-12-18:0');
    expect(schedule.services.map((service) => service.id)).toEqual(['svc:2026-12-18:0']);
    expect(schedule.nextService?.id).toBe('svc:2026-12-19:0');
    expect(schedule.nextTransition).toMatchObject({
      type: 'SERVICE_END',
      serviceId: 'svc:2026-12-18:0',
    });
    // La sélection automatique retombe sur le service en cours, donc le vendredi soir.
    const selection = selectServiceForDate(schedule.services, schedule.currentService!.start);
    expect(selection.service?.id).toBe('svc:2026-12-18:0');
  });

  it('F — fermeture exceptionnelle un mardi : prochain jour réellement ouvert', () => {
    const schedule = scheduleAt('fermetureExceptionnelle', '2026-12-22', '10:00');
    expect(schedule.operationalContext).toBe('CLOSED_DAY');
    expect(schedule.services).toEqual([]);
    expect(schedule.closedByClosure).toBe(true);
    expect(schedule.nextService).toMatchObject({
      id: 'svc:2026-12-23:0',
      operatingDate: '2026-12-23',
      openingTime: '12:00',
    });
    expect(schedule.nextService!.start.toISOString()).toBe('2026-12-23T11:00:00.000Z');
    expect(schedule.nextTransition).toEqual({
      type: 'SERVICE_START',
      at: new Date('2026-12-23T11:00:00.000Z'),
      serviceId: 'svc:2026-12-23:0',
    });
    // Le lundi précédent est aussi fermé : le service précédent est le dimanche soir.
    expect(schedule.previousService?.id).toBe('svc:2026-12-20:1');
  });
});

describe('cas limites de résolution', () => {
  it('plusieurs jours consécutifs de fermeture : le prochain service saute les jours fermés', () => {
    const schedule = scheduleAt('deuxServices', '2026-12-22', '10:00', {
      closures: [{ startDate: '2026-12-22', endDate: '2026-12-23' }],
    });
    expect(schedule.operationalContext).toBe('CLOSED_DAY');
    expect(schedule.nextService?.id).toBe('svc:2026-12-24:0');
    expect(schedule.nextService?.start.toISOString()).toBe('2026-12-24T11:00:00.000Z');
  });

  it('semaine sans horaires configurés : état inconnu explicite, aucun service inventé', () => {
    const schedule = scheduleAt('horairesAbsents', '2026-12-22', '12:00');
    expect(schedule.hoursStatus).toBe('MISSING');
    expect(schedule.issues).toContain('OPENING_HOURS_MISSING');
    expect(schedule.operationalContext).toBe('HOURS_UNKNOWN');
    expect(schedule.services).toEqual([]);
    expect(schedule.currentService).toBeNull();
    expect(schedule.nextService).toBeNull();
    expect(schedule.previousService).toBeNull();
    expect(schedule.nextTransition).toBeNull();
  });

  it('horaires incohérents : état inconnu ; horaires partiels : service valide + incertitude', () => {
    const invalid = scheduleAt('horairesIllisibles', '2026-12-21', '12:00');
    expect(invalid.hoursStatus).toBe('INVALID');
    expect(invalid.operationalContext).toBe('HOURS_UNKNOWN');
    expect(invalid.services).toEqual([]);

    const partial = scheduleAt('horairesPartiels', '2026-12-21', '20:00');
    expect(partial.hoursStatus).toBe('PARTIAL');
    expect(partial.issues).toContain('OPENING_HOURS_PARTIAL');
    expect(partial.services.map((service) => service.id)).toEqual(['svc:2026-12-21:0']);
    expect(partial.operationalContext).toBe('SERVICE_IN_PROGRESS');
  });

  it('semaine entièrement fermée : jour fermé, aucun prochain service', () => {
    const schedule = scheduleAt('fermeSemaine', '2026-12-22', '12:00');
    expect(schedule.hoursStatus).toBe('CLOSED_WEEK');
    expect(schedule.operationalContext).toBe('CLOSED_DAY');
    expect(schedule.services).toEqual([]);
    expect(schedule.nextService).toBeNull();
    expect(schedule.nextTransition).toBeNull();
  });

  it('dernier créneau de réservation avant fermeture et après minuit', () => {
    const friday = resolveOperatingDay({
      date: '2026-12-25',
      timeZone: PARIS,
      openingHours: fixtureByKey('dernierCreneau').openingHours,
      closures: [],
      now: local('2026-12-25', '12:00'),
    });
    expect(friday.services).toHaveLength(1);
    expect(friday.services[0]).toMatchObject({
      openingTime: '19:00',
      closingTime: '23:00',
      lastBookingTime: '21:30',
    });
    expect(friday.services[0]!.lastBookingAt?.toISOString()).toBe('2026-12-25T20:30:00.000Z');

    const thursday = resolveOperatingDay({
      date: '2026-12-24',
      timeZone: PARIS,
      openingHours: fixtureByKey('dernierCreneau').openingHours,
      closures: [],
      now: local('2026-12-24', '12:00'),
    });
    expect(thursday.services).toHaveLength(1);
    const service = thursday.services[0]!;
    expect(service).toMatchObject({
      openingTime: '18:00',
      closingTime: '02:00',
      lastBookingTime: '01:00',
      crossesMidnight: true,
    });
    expect(service.lastBookingAt?.toISOString()).toBe('2026-12-25T00:00:00.000Z');
    expect(service.bookingSlots.at(-1)).toEqual({ date: '2026-12-25', time: '01:00' });
    // Le vendredi 00h–13h : la queue du jeudi n'est pas un service du vendredi.
    const fridayMorning = resolveOperatingDay({
      date: '2026-12-25',
      timeZone: PARIS,
      openingHours: fixtureByKey('dernierCreneau').openingHours,
      closures: [],
      now: local('2026-12-25', '00:30'),
    });
    expect(fridayMorning.services.map((entry) => entry.id)).toEqual(['svc:2026-12-25:0']);
    expect(fridayMorning.services[0]!.openingTime).toBe('19:00');
  });

  it('lastBooking avant minuit sur un service qui dépasse minuit : la partie après minuit n’est pas réservable', () => {
    const day = resolveOperatingDay({
      date: '2026-12-18',
      timeZone: PARIS,
      openingHours: { fri: { open: '19:00', close: '02:00', lastBooking: '23:00' } },
      closures: [],
      now: local('2026-12-18', '12:00'),
    });
    expect(day.services).toHaveLength(1);
    const service = day.services[0]!;
    expect(service.closingTime).toBe('02:00');
    expect(service.lastBookingTime).toBe('23:00');
    expect(service.lastBookingAt?.toISOString()).toBe('2026-12-18T22:00:00.000Z');
    expect(service.bookingSlots.every((slot) => slot.date === '2026-12-18')).toBe(true);
  });

  it('services adjacents : deux services distincts, sans fusion ni chevauchement', () => {
    const day = resolveOperatingDay({
      date: '2026-12-23',
      timeZone: PARIS,
      openingHours: fixtureByKey('servicesAdjacents').openingHours,
      closures: [],
      now: local('2026-12-23', '12:30'),
    });
    expect(day.services.map((service) => service.id)).toEqual([
      'svc:2026-12-23:0',
      'svc:2026-12-23:1',
    ]);
    const [first, second] = day.services;
    expect(first).toMatchObject({
      openingTime: '12:00',
      closingTime: '14:30',
      status: 'IN_PROGRESS',
    });
    expect(second).toMatchObject({
      openingTime: '14:30',
      closingTime: '17:00',
      status: 'UPCOMING',
    });
    expect(first!.end.getTime()).toBe(second!.start.getTime());
  });

  it('changement d’heure été : le service 18h–02h finit à 03h locales et garde 8 h réelles', () => {
    const day = resolveOperatingDay({
      date: '2026-03-28',
      timeZone: PARIS,
      openingHours: fixtureByKey('transitionEte').openingHours,
      closures: [],
      now: local('2026-03-28', '12:00'),
    });
    expect(day.services).toHaveLength(1);
    const service = day.services[0]!;
    expect(service.start.toISOString()).toBe('2026-03-28T17:00:00.000Z');
    expect(service.end.toISOString()).toBe('2026-03-29T01:00:00.000Z');
    expect(service.endLocal).toBe('2026-03-29T03:00');
    expect(service.closingTime).toBe('02:00');
    expect(service.durationMinutes).toBe(480);
    expect(service.crossesMidnight).toBe(true);
    // Une réservation à 01h30 (CET) reste dans le service malgré le saut d'heure.
    const started = local('2026-03-29', '01:30');
    expect(started.toISOString()).toBe('2026-03-29T00:30:00.000Z');
    expect(started >= service.start && started < service.end).toBe(true);
    // Un créneau à 03h15 (CEST) est au-delà de la fermeture effective : l'orchestration le
    // signale en réservation non rattachée, jamais en perte silencieuse.
    const afterJump = local('2026-03-29', '03:15');
    expect(afterJump.toISOString()).toBe('2026-03-29T01:15:00.000Z');
    expect(afterJump.getTime() >= service.end.getTime()).toBe(true);
  });

  it('changement d’heure hiver : service 19h–04h, durée réelle +1 h, créneaux après minuit conservés', () => {
    const day = resolveOperatingDay({
      date: '2026-10-24',
      timeZone: PARIS,
      openingHours: fixtureByKey('transitionHiver').openingHours,
      closures: [],
      now: local('2026-10-24', '12:00'),
    });
    expect(day.services).toHaveLength(1);
    const service = day.services[0]!;
    expect(service.start.toISOString()).toBe('2026-10-24T17:00:00.000Z');
    expect(service.end.toISOString()).toBe('2026-10-25T03:00:00.000Z');
    expect(service.endLocal).toBe('2026-10-25T04:00');
    expect(service.durationMinutes).toBe(600);
    expect(service.crossesMidnight).toBe(true);
    expect(service.bookingSlots.at(-1)).toEqual({ date: '2026-10-25', time: '03:30' });
    expect(service.lastBookingAt?.toISOString()).toBe('2026-10-25T02:30:00.000Z');
    // 02h30 le 25 octobre (heure ambiguë) : occurrence la plus tardive, toujours dans le service.
    const ambiguous = local('2026-10-25', '02:30');
    expect(ambiguous.toISOString()).toBe('2026-10-25T01:30:00.000Z');
    expect(ambiguous >= service.start && ambiguous < service.end).toBe(true);
  });

  it('fuseau étranger : la journée est résolue dans le fuseau du restaurant, pas celui du serveur', () => {
    const fixture = fixtureByKey('fuseauEtranger');
    // 2026-12-25 00:30 UTC = 2026-12-24 19:30 à New York.
    const now = new Date('2026-12-25T00:30:00.000Z');
    const schedule = resolveScheduleForInstant({
      now,
      timeZone: fixture.timezone,
      openingHours: fixture.openingHours,
      closures: [],
    });
    expect(schedule.civilDate).toBe('2026-12-24');
    expect(schedule.operatingDate).toBe('2026-12-24');
    expect(schedule.civilTime).toBe('19:30');
    expect(schedule.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(schedule.currentService?.id).toBe('svc:2026-12-24:0');
    expect(schedule.currentService?.start.toISOString()).toBe('2026-12-24T23:00:00.000Z');
    expect(schedule.currentService?.end.toISOString()).toBe('2026-12-25T04:00:00.000Z');
  });

  it('contexte opérationnel : avant premier service, imminent, en cours, entre deux, après le dernier, fermé', () => {
    const cases = [
      ['2026-12-22', '10:00', 'BEFORE_FIRST_SERVICE'],
      ['2026-12-22', '11:15', 'BEFORE_UPCOMING_SERVICE'],
      ['2026-12-22', '13:00', 'SERVICE_IN_PROGRESS'],
      ['2026-12-22', '16:00', 'BETWEEN_SERVICES'],
      ['2026-12-22', '18:15', 'BEFORE_UPCOMING_SERVICE'],
      ['2026-12-22', '20:00', 'SERVICE_IN_PROGRESS'],
      ['2026-12-22', '23:30', 'AFTER_LAST_SERVICE'],
      ['2026-12-21', '12:00', 'CLOSED_DAY'],
    ] as const;
    for (const [date, time, expected] of cases) {
      const schedule = scheduleAt('deuxServices', date, time);
      expect(schedule.operationalContext, `${date} ${time}`).toBe(expected);
    }
  });

  it('prochaine transition utile : fin de service en cours, sinon début du prochain service', () => {
    const during = scheduleAt('deuxServices', '2026-12-22', '13:00');
    expect(during.nextTransition).toMatchObject({
      type: 'SERVICE_END',
      serviceId: 'svc:2026-12-22:0',
    });
    expect(during.nextTransition!.at.toISOString()).toBe('2026-12-22T13:30:00.000Z');

    const before = scheduleAt('deuxServices', '2026-12-22', '10:00');
    expect(before.nextTransition).toMatchObject({
      type: 'SERVICE_START',
      serviceId: 'svc:2026-12-22:0',
    });
    expect(before.nextTransition!.at.toISOString()).toBe('2026-12-22T11:00:00.000Z');

    // Après le dernier service, la transition utile est le premier service du lendemain.
    const after = scheduleAt('deuxServices', '2026-12-22', '23:30');
    expect(after.nextTransition).toMatchObject({
      type: 'SERVICE_START',
      serviceId: 'svc:2026-12-23:0',
    });
  });

  it('sélection automatique : en cours → prochain → dernier → aucun', () => {
    const fixture = fixtureByKey('deuxServices');
    const day = resolveOperatingDay({
      date: '2026-12-22',
      timeZone: PARIS,
      openingHours: fixture.openingHours,
      closures: fixture.closures,
      now: local('2026-12-22', '16:00'),
    });
    expect(selectServiceForDate(day.services, local('2026-12-22', '10:00')).reason).toBe(
      'NEXT_SERVICE',
    );
    expect(selectServiceForDate(day.services, local('2026-12-22', '13:00')).service?.id).toBe(
      'svc:2026-12-22:0',
    );
    expect(selectServiceForDate(day.services, local('2026-12-22', '16:00')).service?.id).toBe(
      'svc:2026-12-22:1',
    );
    expect(selectServiceForDate(day.services, local('2026-12-22', '23:30'))).toMatchObject({
      service: { id: 'svc:2026-12-22:1' },
      reason: 'LAST_SERVICE',
    });
    expect(selectServiceForDate([], local('2026-12-22', '12:00'))).toEqual({
      service: null,
      reason: 'NO_SERVICE',
    });
  });

  it('parseServiceId accepte le format décidé et refuse le reste', () => {
    expect(parseServiceId('svc:2026-12-19:0')).toEqual({ date: '2026-12-19', index: 0 });
    expect(parseServiceId('svc:2026-12-19:12')).toEqual({ date: '2026-12-19', index: 12 });
    expect(parseServiceId('svc:2026-12-19:01')).toBeNull();
    expect(parseServiceId('svc:2026-02-30:0')).toBeNull();
    expect(parseServiceId('2026-12-19:0')).toBeNull();
    expect(parseServiceId('svc:2026-12-19:-1')).toBeNull();
  });
});
