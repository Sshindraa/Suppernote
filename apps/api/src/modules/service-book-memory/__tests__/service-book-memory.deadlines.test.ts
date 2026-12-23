import { describe, expect, it } from 'vitest';
import {
  buildServiceComparisonFingerprint,
  buildServiceComparisonParams,
  deadlineCandidatesForService,
  plannedAtForDeadline,
} from '../service-book-memory.deadlines';
import { PARIS, restaurantFixture, serviceFor } from './fixtures';

describe('service-book-memory deadlines', () => {
  it('calcule J−2 16 h, J−1 16 h et H−2 réelles en heure locale du restaurant', () => {
    const restaurant = restaurantFixture();
    const service = serviceFor('2026-12-25', restaurant);
    expect(service.start.toISOString()).toBe('2026-12-25T18:00:00.000Z');

    expect(
      plannedAtForDeadline({ service, deadline: 'J_MINUS_2', timeZone: PARIS }).toISOString(),
    ).toBe('2026-12-23T15:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'J_MINUS_1', timeZone: PARIS }).toISOString(),
    ).toBe('2026-12-24T15:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'H_MINUS_2', timeZone: PARIS }).toISOString(),
    ).toBe('2026-12-25T16:00:00.000Z');

    const candidates = deadlineCandidatesForService({ service, timeZone: PARIS });
    expect(candidates.map((entry) => entry.deadline)).toEqual([
      'J_MINUS_2',
      'J_MINUS_1',
      'H_MINUS_2',
    ]);
    expect(new Set(candidates.map((entry) => entry.plannedAt.toISOString())).size).toBe(3);
  });

  it('gère le passage à l’heure d’été : les échéances restent distinctes et exactes', () => {
    const restaurant = restaurantFixture({
      openingHours: { sun: { open: '19:00', close: '23:00' } },
      timezone: PARIS,
    });
    const service = serviceFor('2026-03-29', restaurant);
    expect(service.start.toISOString()).toBe('2026-03-29T17:00:00.000Z');

    const jMinus2 = plannedAtForDeadline({
      service,
      deadline: 'J_MINUS_2',
      timeZone: PARIS,
    }).toISOString();
    const jMinus1 = plannedAtForDeadline({
      service,
      deadline: 'J_MINUS_1',
      timeZone: PARIS,
    }).toISOString();
    const hMinus2 = plannedAtForDeadline({
      service,
      deadline: 'H_MINUS_2',
      timeZone: PARIS,
    }).toISOString();
    expect(jMinus2).toBe('2026-03-27T15:00:00.000Z');
    expect(jMinus1).toBe('2026-03-28T15:00:00.000Z');
    expect(hMinus2).toBe('2026-03-29T15:00:00.000Z');
    expect(jMinus1).not.toBe(hMinus2);
  });

  it('gère le retour à l’heure d’hiver', () => {
    const restaurant = restaurantFixture({
      openingHours: { sun: { open: '19:00', close: '23:00' } },
      timezone: PARIS,
    });
    const service = serviceFor('2026-10-25', restaurant);
    expect(service.start.toISOString()).toBe('2026-10-25T18:00:00.000Z');
    expect(service.durationMinutes).toBe(240);
    expect(
      plannedAtForDeadline({ service, deadline: 'J_MINUS_2', timeZone: PARIS }).toISOString(),
    ).toBe('2026-10-23T14:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'J_MINUS_1', timeZone: PARIS }).toISOString(),
    ).toBe('2026-10-24T14:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'H_MINUS_2', timeZone: PARIS }).toISOString(),
    ).toBe('2026-10-25T16:00:00.000Z');
  });

  it('gère un service après minuit rattaché à sa date d’exploitation', () => {
    const restaurant = restaurantFixture({
      openingHours: { fri: { open: '18:00', close: '02:00' } },
    });
    const service = serviceFor('2026-12-25', restaurant);
    expect(service.crossesMidnight).toBe(true);
    expect(service.start.toISOString()).toBe('2026-12-25T17:00:00.000Z');
    expect(service.end.toISOString()).toBe('2026-12-26T01:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'H_MINUS_2', timeZone: PARIS }).toISOString(),
    ).toBe('2026-12-25T15:00:00.000Z');
    const params = buildServiceComparisonParams(service, PARIS);
    expect(params.crossesMidnight).toBe(true);
    expect(params.weekday).toBe(5);
  });

  it('gère un service continu sans découpage midi/soir arbitraire', () => {
    const restaurant = restaurantFixture({
      openingHours: { fri: { open: '08:00', close: '00:00' } },
    });
    const service = serviceFor('2026-12-25', restaurant);
    expect(service.start.toISOString()).toBe('2026-12-25T07:00:00.000Z');
    expect(service.end.toISOString()).toBe('2026-12-25T23:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'J_MINUS_1', timeZone: PARIS }).toISOString(),
    ).toBe('2026-12-24T15:00:00.000Z');
    expect(
      plannedAtForDeadline({ service, deadline: 'H_MINUS_2', timeZone: PARIS }).toISOString(),
    ).toBe('2026-12-25T05:00:00.000Z');
  });

  it('utilise le fuseau du restaurant et non celui du serveur', () => {
    const restaurant = restaurantFixture({ timezone: 'America/New_York' });
    const service = serviceFor('2026-12-25', restaurant);
    expect(service.start.toISOString()).toBe('2026-12-26T00:00:00.000Z');
    expect(
      plannedAtForDeadline({
        service,
        deadline: 'J_MINUS_2',
        timeZone: 'America/New_York',
      }).toISOString(),
    ).toBe('2026-12-23T21:00:00.000Z');
    expect(
      plannedAtForDeadline({
        service,
        deadline: 'J_MINUS_1',
        timeZone: 'America/New_York',
      }).toISOString(),
    ).toBe('2026-12-24T21:00:00.000Z');
    expect(
      plannedAtForDeadline({
        service,
        deadline: 'H_MINUS_2',
        timeZone: 'America/New_York',
      }).toISOString(),
    ).toBe('2026-12-25T22:00:00.000Z');
  });

  it('construit une empreinte stable sans date ni index, et distingue le fonctionnement effectif', () => {
    const restaurant = restaurantFixture();
    const friday1 = serviceFor('2026-12-25', restaurant);
    const friday2 = serviceFor('2026-12-18', restaurant);
    const params1 = buildServiceComparisonParams(friday1, PARIS);
    const params2 = buildServiceComparisonParams(friday2, PARIS);
    expect(params1).toEqual(params2);
    const fp1 = buildServiceComparisonFingerprint(params1);
    const fp2 = buildServiceComparisonFingerprint(params2);
    expect(fp1).toHaveLength(64);
    expect(fp1).toBe(fp2);

    // Un index différent avec les mêmes horaires effectifs ne change pas l'empreinte.
    const sameHoursOtherIndex = { ...friday2, id: 'svc:2026-12-18:7', index: 7 };
    expect(
      buildServiceComparisonFingerprint(buildServiceComparisonParams(sameHoursOtherIndex, PARIS)),
    ).toBe(fp1);

    expect(
      buildServiceComparisonFingerprint(
        buildServiceComparisonParams(
          { ...friday1, closingTime: '22:30', durationMinutes: 210 },
          PARIS,
        ),
      ),
    ).not.toBe(fp1);
    expect(
      buildServiceComparisonFingerprint(
        buildServiceComparisonParams({ ...friday1, crossesMidnight: true }, PARIS),
      ),
    ).not.toBe(fp1);
    expect(
      buildServiceComparisonFingerprint(
        buildServiceComparisonParams({ ...friday1, operatingDate: '2026-12-24' }, PARIS),
      ),
    ).not.toBe(fp1);
    expect(
      buildServiceComparisonFingerprint(
        buildServiceComparisonParams({ ...friday1, durationMinutes: 180 }, PARIS),
      ),
    ).not.toBe(fp1);
    expect(
      buildServiceComparisonFingerprint(
        buildServiceComparisonParams({ ...friday1, closingTime: '23:00' }, 'America/New_York'),
      ),
    ).not.toBe(fp1);
  });
});
