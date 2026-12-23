import { describe, expect, it } from 'vitest';
import { buildReportScenarios } from './report-scenarios';

describe('rapport — 7 réponses JSON produites par le code réel', () => {
  const scenarios = buildReportScenarios();
  const byKey = new Map(scenarios.map((scenario) => [scenario.key, scenario]));

  it('produit les sept scénarios attendus, sérialisables et sans donnée personnelle', () => {
    expect(scenarios.map((scenario) => scenario.key)).toEqual([
      'carmelo-avant-dejeuner',
      'carmelo-avant-diner',
      'carmelo-pendant-diner',
      'brasserie-continue',
      'service-02h-0030',
      'restaurant-ferme',
      'sans-horaires-fiables',
    ]);
    for (const scenario of scenarios) {
      const json = JSON.stringify(scenario.response);
      expect(() => JSON.parse(json)).not.toThrow();
      expect(json).not.toMatch(/customerName|customerPhone|customerEmail|\+33\d{8,}/);
      expect(scenario.response.reliability.seatingTracking).toBe('MANUAL_NOT_LIVE');
      if (scenario.response.service) {
        expect(scenario.response.service.indicators.balanced, scenario.key).toBe(true);
        // Lot B — l'entrée du service sélectionné dans `services[]` est strictement identique.
        const selected = scenario.response.services.find(
          (service) => service.id === scenario.response.service?.id,
        );
        expect(selected, scenario.key).toEqual(scenario.response.service);
      }
      for (const service of scenario.response.services) {
        expect(service.indicators.balanced, `${scenario.key}:${service.id}`).toBe(true);
        expect(service.arrivals.windowMinutes, `${scenario.key}:${service.id}`).toBe(30);
      }
    }
  });

  it('1. Carmelo avant le déjeuner : avant premier service, déjeuner sélectionné, hors horaires signalé', () => {
    const response = byKey.get('carmelo-avant-dejeuner')!.response;
    expect(response.operationalContext).toBe('BEFORE_FIRST_SERVICE');
    expect(response.consultedDate).toBe('2026-12-22');
    expect(response.operatingDate).toBe('2026-12-22');
    expect(response.selection).toEqual({
      mode: 'AUTO',
      reason: 'NEXT_SERVICE',
      serviceId: 'svc:2026-12-22:0',
    });
    expect(response.service?.openingTime).toBe('12:00');
    expect(response.service?.indicators.covers).toMatchObject({
      confirmedForService: 13,
      stillExpected: 6,
      alreadyWelcomed: 7,
      pending: 2,
    });
    expect(response.service?.indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 2,
    });
    expect(response.unassigned).toMatchObject({
      reason: 'OUTSIDE_OPENING_HOURS',
      reservations: 1,
      covers: 2,
    });
  });

  it('2. Carmelo avant le dîner : entre deux services, dîner sélectionné', () => {
    const response = byKey.get('carmelo-avant-diner')!.response;
    expect(response.operationalContext).toBe('BETWEEN_SERVICES');
    expect(response.selection).toEqual({
      mode: 'AUTO',
      reason: 'NEXT_SERVICE',
      serviceId: 'svc:2026-12-22:1',
    });
    expect(response.nextTransition).toMatchObject({
      type: 'SERVICE_START',
      localDateTime: '2026-12-22T19:00',
      serviceId: 'svc:2026-12-22:1',
    });
    expect(response.service?.indicators.covers).toMatchObject({
      confirmedForService: 14,
      stillExpected: 14,
      pending: 6,
    });
    expect(response.service?.indicators.categories.awaitingCardGuarantee).toEqual({
      reservations: 1,
      covers: 4,
    });
    expect(response.service?.indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 2,
    });
  });

  it('3. Carmelo pendant le dîner : service en cours, 9 couverts sur 19h00–19h30, pic et arrivées restantes', () => {
    const response = byKey.get('carmelo-pendant-diner')!.response;
    expect(response.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(response.currentService?.id).toBe('svc:2026-12-22:1');
    expect(response.selection).toEqual({
      mode: 'AUTO',
      reason: 'CURRENT_SERVICE',
      serviceId: 'svc:2026-12-22:1',
    });
    expect(response.nextTransition).toMatchObject({
      type: 'SERVICE_END',
      localDateTime: '2026-12-22T23:00',
    });
    const arrivals = response.service!.arrivals;
    expect(arrivals.windows[0]).toMatchObject({
      startLocal: '2026-12-22T19:00',
      arrivals: 3,
      covers: 9,
    });
    expect(arrivals.windows[1]).toMatchObject({
      startLocal: '2026-12-22T19:30',
      arrivals: 2,
      covers: 6,
    });
    expect(arrivals.peak).toMatchObject({ covers: 9, tied: false });
    expect(arrivals.nextArrival).toMatchObject({
      localDateTime: '2026-12-22T21:00',
      arrivals: 1,
      covers: 2,
    });
    expect(arrivals.remaining).toEqual({
      arrivals: 4,
      covers: 14,
      pendingArrivals: 1,
      pendingCovers: 4,
    });
    expect(arrivals.nextTwoHours).toMatchObject({
      arrivals: 2,
      covers: 8,
      pendingArrivals: 1,
      pendingCovers: 4,
    });

    const indicators = response.service!.indicators;
    expect(indicators.covers).toEqual({
      confirmedForService: 23,
      stillExpected: 14,
      seated: 6,
      honored: 3,
      alreadyWelcomed: 9,
      pending: 4,
      walkInSeated: 2,
      installedNow: 8,
    });
    expect(indicators.categories.cancelled).toEqual({ reservations: 1, covers: 2 });
    expect(indicators.categories.noShow).toEqual({ reservations: 1, covers: 2 });
    expect(indicators.categories.awaitingHumanValidation).toEqual({ reservations: 1, covers: 4 });
  });

  it('4. Brasserie continue : un seul service, pic ex æquo, transitions après minuit', () => {
    const response = byKey.get('brasserie-continue')!.response;
    expect(response.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(response.services.map((service) => service.id)).toEqual(['svc:2026-12-23:0']);
    expect(response.service).toMatchObject({
      openingTime: '08:00',
      closingTime: '24:00',
      crossesMidnight: false,
      durationMinutes: 960,
    });
    expect(response.service!.arrivals.peak).toMatchObject({ covers: 4, tied: true });
    expect(response.service!.arrivals.nextArrival).toMatchObject({
      localDateTime: '2026-12-23T13:00',
      covers: 2,
    });
    expect(response.nextTransition).toMatchObject({
      type: 'SERVICE_END',
      localDateTime: '2026-12-24T00:00',
    });
    expect(response.service!.indicators.categories.awaitingHumanValidation).toEqual({
      reservations: 1,
      covers: 2,
    });
  });

  it('5. Service se terminant à 02h consulté à 00h30 : rattaché à la date d’exploitation du vendredi', () => {
    const response = byKey.get('service-02h-0030')!.response;
    expect(response.civilDate).toBe('2026-12-19');
    expect(response.operatingDate).toBe('2026-12-18');
    expect(response.consultedDate).toBe('2026-12-18');
    expect(response.operationalContext).toBe('SERVICE_IN_PROGRESS');
    expect(response.currentService).toMatchObject({
      id: 'svc:2026-12-18:0',
      operatingDate: '2026-12-18',
      openingTime: '18:00',
      closingTime: '02:00',
      crossesMidnight: true,
    });
    expect(response.selection.serviceId).toBe('svc:2026-12-18:0');
    expect(response.nextService?.id).toBe('svc:2026-12-19:0');
    expect(response.service!.arrivals.windows.map((window) => window.startLocal)).toEqual([
      '2026-12-18T22:00',
      '2026-12-18T23:30',
      '2026-12-19T00:00',
      '2026-12-19T00:30',
      '2026-12-19T01:00',
    ]);
    expect(response.service!.arrivals.nextArrival).toMatchObject({
      localDateTime: '2026-12-19T00:45',
      covers: 2,
    });
    expect(response.service!.indicators.categories.awaitingCardGuarantee).toEqual({
      reservations: 1,
      covers: 2,
    });
    expect(response.service!.indicators.covers.confirmedForService).toBe(12);
    expect(response.service!.indicators.covers.installedNow).toBe(6);
    expect(response.unassigned.reservations).toBe(0);
  });

  it('6. Restaurant fermé : contexte fermé, prochain jour ouvert, réservation hors horaires visible', () => {
    const response = byKey.get('restaurant-ferme')!.response;
    expect(response.operationalContext).toBe('CLOSED_DAY');
    expect(response.hoursStatus).toBe('CONFIGURED');
    expect(response.services).toEqual([]);
    expect(response.service).toBeNull();
    expect(response.selection).toEqual({ mode: 'AUTO', reason: 'NO_SERVICE', serviceId: null });
    expect(response.nextService).toMatchObject({
      id: 'svc:2026-12-23:0',
      startLocal: '2026-12-23T12:00',
    });
    expect(response.previousService?.id).toBe('svc:2026-12-20:1');
    expect(response.nextTransition).toMatchObject({
      type: 'SERVICE_START',
      localDateTime: '2026-12-23T12:00',
    });
    expect(response.unassigned).toEqual({
      date: '2026-12-22',
      reason: 'CLOSED_DAY',
      reservations: 1,
      covers: 4,
      pending: { reservations: 0, covers: 0 },
    });
  });

  it('7. Restaurant sans horaires fiables : état inconnu explicite, aucune invention, réservations exposées', () => {
    const response = byKey.get('sans-horaires-fiables')!.response;
    expect(response.operationalContext).toBe('HOURS_UNKNOWN');
    expect(response.hoursStatus).toBe('MISSING');
    expect(response.services).toEqual([]);
    expect(response.service).toBeNull();
    expect(response.nextService).toBeNull();
    expect(response.previousService).toBeNull();
    expect(response.nextTransition).toBeNull();
    expect(response.unassigned).toEqual({
      date: '2026-12-22',
      reason: 'HOURS_UNKNOWN',
      reservations: 2,
      covers: 6,
      pending: { reservations: 1, covers: 4 },
    });
    expect(response.reliability.level).toBe('UNKNOWN');
    expect(response.reliability.issues.map((issue) => issue.code)).toEqual([
      'OPENING_HOURS_MISSING',
    ]);
  });
});
