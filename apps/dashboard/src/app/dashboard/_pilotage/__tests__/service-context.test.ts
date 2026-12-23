import { describe, expect, it, vi } from 'vitest';
import {
  buildObservations,
  buildReliabilityWarnings,
  buildTimelineModel,
  buildUnassignedNote,
  computeHeadline,
  coversCount,
  fetchServiceContext,
  formatLocalDateLong,
  formatLocalDateTimeLong,
  formatWeekdayDate,
  mergeServiceDetails,
  missingServiceDetailsIds,
  serviceRange,
  slotAriaLabel,
  timeFromLocal,
  type ServiceContextResponse,
  type ServiceDay,
} from '../service-context';
import {
  baseContext,
  closedContext,
  dinnerInProgressContext,
  iso,
  makeArrivals,
  makeIndicators,
  makeService,
  makeWindow,
} from './fixtures';

describe('formatage', () => {
  it('formate les heures et dates murales du restaurant sans fuseau navigateur', () => {
    expect(timeFromLocal('2026-11-13T18:15')).toBe('18 h 15');
    expect(timeFromLocal(null)).toBe('—');
    expect(serviceRange({ startLocal: '2026-11-13T18:15', endLocal: '2026-11-13T22:45' })).toBe(
      '18 h 15 – 22 h 45',
    );
    expect(formatWeekdayDate('2026-11-13')).toBe('vendredi 13 novembre');
    expect(formatLocalDateLong('2026-12-23')).toBe('mercredi 23 décembre');
    expect(formatLocalDateTimeLong('2026-12-23T12:00')).toBe('mercredi 23 décembre à 12 h');
    expect(coversCount(0)).toBe('0 couvert');
    expect(coversCount(1)).toBe('1 couvert');
    expect(coversCount(17)).toBe('17 couverts');
  });
});

describe('computeHeadline', () => {
  it('avant le premier service : total des couverts réservés de la journée', () => {
    const context = baseContext();
    const headline = computeHeadline(context);
    expect(headline).toEqual({
      kind: 'count',
      value: 23,
      label: 'couverts réservés aujourd’hui',
    });
  });

  it('singulier et zéro : accord exact du libellé', () => {
    const one = baseContext({
      services: [
        makeService({
          id: 'svc:2026-12-22:0',
          startLocal: '2026-12-22T12:00',
          endLocal: '2026-12-22T14:30',
          indicators: makeIndicators({ confirmedForService: 1 }),
        }),
        makeService({
          id: 'svc:2026-12-22:1',
          startLocal: '2026-12-22T19:00',
          endLocal: '2026-12-22T23:00',
          indicators: makeIndicators({ confirmedForService: 0 }),
        }),
      ],
    });
    expect(computeHeadline(one)).toMatchObject({
      kind: 'count',
      value: 1,
      label: 'couvert réservé aujourd’hui',
    });
    const zero = baseContext({
      services: one.services.map((service) => ({
        ...service,
        indicators: makeIndicators({ confirmedForService: 0 }),
      })),
    });
    expect(computeHeadline(zero)).toMatchObject({
      kind: 'count',
      value: 0,
      label: 'couvert réservé aujourd’hui',
    });
  });

  it('avant un service imminent avant le premier service : total du jour', () => {
    const context = baseContext({
      operationalContext: 'BEFORE_UPCOMING_SERVICE',
      nextService: baseContext().services[0],
    });
    expect(computeHeadline(context)).toMatchObject({
      kind: 'count',
      value: 23,
      label: 'couverts réservés aujourd’hui',
    });
  });

  it('entre deux services : couverts réservés pour le prochain service, libellé horaire réel', () => {
    const base = baseContext();
    const context = baseContext({
      operationalContext: 'BETWEEN_SERVICES',
      currentService: null,
      nextService: base.services[1],
      previousService: base.services[0],
      selection: { mode: 'AUTO', reason: 'NEXT_SERVICE', serviceId: base.services[1].id },
      service: base.services[1],
    });
    expect(computeHeadline(context)).toEqual({
      kind: 'count',
      value: 11,
      label: 'couverts réservés pour le service de 19 h – 23 h',
    });
  });

  it('service en cours : couverts encore attendus (jamais servis ni accueillis)', () => {
    const context = dinnerInProgressContext();
    const headline = computeHeadline(context);
    expect(headline).toEqual({
      kind: 'count',
      value: 47,
      label: 'couverts encore attendus',
    });
    expect(JSON.stringify(headline)).not.toMatch(/servis|accueillis|encaissé/i);
  });

  it('après la fermeture : total réservé de la journée, jamais « servis »', () => {
    const base = baseContext();
    const context = baseContext({
      operationalContext: 'AFTER_LAST_SERVICE',
      currentService: null,
      previousService: base.services[1],
      nextService: null,
      selection: { mode: 'AUTO', reason: 'LAST_SERVICE', serviceId: base.services[1].id },
      service: base.services[1],
    });
    const headline = computeHeadline(context);
    expect(headline).toEqual({
      kind: 'count',
      value: 23,
      label: 'couverts réservés aujourd’hui',
    });
    expect(JSON.stringify(headline)).not.toMatch(/servis|accueillis/i);
  });

  it('indicateurs absents : état explicite, jamais un faux zéro', () => {
    const base = baseContext();
    const withoutIndicators = {
      ...base,
      services: base.services.map((service) => ({
        ...service,
        indicators: undefined,
        arrivals: undefined,
      })),
      service: base.service
        ? { ...base.service, indicators: undefined, arrivals: undefined }
        : null,
    };
    expect(computeHeadline(withoutIndicators)).toEqual({
      kind: 'state',
      title: 'Indicateurs indisponibles',
      note: 'Les indicateurs des services ne sont pas disponibles pour le moment.',
    });
    const inProgressBase = dinnerInProgressContext();
    const inProgressNoIndicators = {
      ...inProgressBase,
      services: inProgressBase.services.map((service) => ({
        ...service,
        indicators: undefined,
        arrivals: undefined,
      })),
      service: inProgressBase.service
        ? { ...inProgressBase.service, indicators: undefined, arrivals: undefined }
        : null,
    };
    expect(computeHeadline(inProgressNoIndicators)).toMatchObject({
      kind: 'state',
      title: 'Indicateurs indisponibles',
      note: 'Les indicateurs du service de 18 h 15 – 22 h 45 ne sont pas disponibles pour le moment.',
    });
  });

  it('journée fermée : état explicite et prochaine ouverture (demain ou date réelle)', () => {
    const closed = closedContext();
    expect(computeHeadline(closed)).toEqual({
      kind: 'state',
      title: 'Fermé aujourd’hui',
      note: 'Prochaine ouverture : demain à 12 h.',
    });
    const later = closedContext({
      nextService: makeService({
        id: 'svc:2026-12-27:0',
        operatingDate: '2026-12-27',
        startLocal: '2026-12-27T12:00',
        endLocal: '2026-12-27T14:30',
      }),
    });
    expect(computeHeadline(later)).toEqual({
      kind: 'state',
      title: 'Fermé aujourd’hui',
      note: 'Prochaine ouverture : dimanche 27 décembre à 12 h.',
    });
    const noNext = closedContext({ nextService: null });
    expect(computeHeadline(noNext)).toMatchObject({
      kind: 'state',
      title: 'Fermé aujourd’hui',
      note: 'Aucune ouverture n’est prévue dans les prochains jours.',
    });
  });

  it('horaires inconnus : aucun chiffre inventé', () => {
    const unknown = baseContext({
      operationalContext: 'HOURS_UNKNOWN',
      services: [],
      service: null,
    });
    expect(computeHeadline(unknown)).toEqual({
      kind: 'state',
      title: 'Horaires indisponibles',
      note: 'Les horaires d’ouverture ne permettent pas de déterminer les services du jour.',
    });
  });
});

describe('buildObservations', () => {
  it('pendant le service : prochaine arrivée puis couverts en attente', () => {
    const observations = buildObservations(dinnerInProgressContext());
    expect(observations).toEqual([
      'Prochaine arrivée à 20 h 30 · 10 couverts.',
      '4 couverts en attente de votre réponse.',
    ]);
  });

  it('avant le premier service : première arrivée et pics ex æquo', () => {
    expect(buildObservations(baseContext())).toEqual([
      'Première arrivée à 12 h · 6 couverts.',
      'Pics prévus à 12 h et 12 h 30 · 6 couverts.',
    ]);
  });

  it('après le dernier service : formulation au passé', () => {
    const base = baseContext();
    const context = baseContext({
      operationalContext: 'AFTER_LAST_SERVICE',
      previousService: base.services[1],
      nextService: null,
      selection: { mode: 'AUTO', reason: 'LAST_SERVICE', serviceId: base.services[1].id },
      service: base.services[1],
    });
    expect(buildObservations(context)).toEqual([
      'Première arrivée à 19 h · 7 couverts.',
      'Pic à 19 h · 7 couverts.',
    ]);
  });

  it('aucune arrivée : message factuel, jamais de graphique vide', () => {
    const empty = baseContext({
      services: [
        makeService({
          id: 'svc:2026-12-22:0',
          startLocal: '2026-12-22T12:00',
          endLocal: '2026-12-22T14:30',
          indicators: makeIndicators(),
          arrivals: makeArrivals([]),
        }),
        makeService({
          id: 'svc:2026-12-22:1',
          startLocal: '2026-12-22T19:00',
          endLocal: '2026-12-22T23:00',
          indicators: makeIndicators(),
          arrivals: makeArrivals([]),
        }),
      ],
    });
    expect(buildObservations(empty)).toEqual(['Aucune arrivée prévue aujourd’hui.']);
  });

  it('service en cours sans arrivée à venir : pic ou message factuel', () => {
    const base = dinnerInProgressContext();
    const dinner = base.services[1];
    const withoutNextDinner = {
      ...dinner,
      indicators: makeIndicators({ confirmedForService: 47, stillExpected: 47 }),
      arrivals: { ...dinner.arrivals!, nextArrival: null },
    };
    const withoutNext = baseContext({
      operationalContext: 'SERVICE_IN_PROGRESS',
      currentService: withoutNextDinner,
      service: withoutNextDinner,
      services: [base.services[0], withoutNextDinner],
    });
    expect(buildObservations(withoutNext)[0]).toBe('Pic à 20 h · 17 couverts.');
    const noWindows = baseContext({
      operationalContext: 'SERVICE_IN_PROGRESS',
      currentService: dinner,
      service: {
        ...dinner,
        arrivals: makeArrivals([]),
      },
    });
    expect(buildObservations(noWindows)[0]).toBe('Aucune arrivée prévue pour ce service.');
  });

  it('signale les trois catégories en attente séparément du volume confirmé', () => {
    const base = dinnerInProgressContext();
    const dinner = base.services[1];
    const context = baseContext({
      operationalContext: 'SERVICE_IN_PROGRESS',
      currentService: dinner,
      services: [
        base.services[0],
        {
          ...dinner,
          indicators: makeIndicators({
            confirmedForService: 20,
            awaitingHumanValidation: 2,
            awaitingCardGuarantee: 4,
            otherPending: 1,
          }),
        },
      ],
    });
    const observations = buildObservations(context);
    expect(observations[1]).toBe(
      '2 couverts en attente de votre réponse · 4 couverts en attente d’empreinte bancaire · 1 couvert en attente, non classé.',
    );
  });

  it('journée fermée ou horaires inconnus : aucune observation', () => {
    expect(buildObservations(closedContext())).toEqual([]);
    expect(buildObservations(baseContext({ operationalContext: 'HOURS_UNKNOWN' }))).toEqual([]);
  });
});

describe('notes et avertissements', () => {
  it('réservations hors horaires signalées sans être rattachées', () => {
    const context = baseContext({
      unassigned: {
        date: '2026-12-22',
        reason: 'OUTSIDE_OPENING_HOURS',
        reservations: 3,
        covers: 12,
        pending: { reservations: 0, covers: 0 },
      },
    });
    expect(buildUnassignedNote(context)).toBe(
      '12 couverts réservés hors des horaires d’ouverture (3 réservations).',
    );
    expect(buildUnassignedNote(baseContext())).toBeNull();
  });

  it('avertissements de fiabilité repris tels quels, jamais masqués', () => {
    expect(buildReliabilityWarnings(baseContext())).toEqual([]);
    const partial = baseContext({
      reliability: {
        level: 'PARTIAL',
        issues: [
          { code: 'CONFIRMATION_CONDITIONS_UNAVAILABLE', message: 'Conditions illisibles.' },
        ],
        seatingTracking: 'MANUAL_NOT_LIVE',
      },
    });
    expect(buildReliabilityWarnings(partial)).toEqual(['Conditions illisibles.']);
    const partialNoIssue = baseContext({
      reliability: { level: 'PARTIAL', issues: [], seatingTracking: 'MANUAL_NOT_LIVE' },
    });
    expect(buildReliabilityWarnings(partialNoIssue)).toEqual([
      'Les données de la journée sont partielles.',
    ]);
  });
});

describe('buildTimelineModel', () => {
  it('construit un bloc par service, une colonne par fenêtre, fenêtres vides conservées', () => {
    const model = buildTimelineModel(dinnerInProgressContext());
    expect(model.windowMinutes).toBe(30);
    expect(model.blocks).toHaveLength(2);
    const [lunch, dinner] = model.blocks;
    expect(lunch.slots.map((slot) => slot.label)).toEqual([
      '11 h 30',
      '12 h',
      '12 h 30',
      '13 h',
      '13 h 30',
    ]);
    expect(lunch.slots[0].window).toBeNull();
    expect(lunch.slots[1].window?.covers).toBe(17);
    expect(dinner.slots.map((slot) => slot.label)).toEqual([
      '18 h',
      '18 h 30',
      '19 h',
      '19 h 30',
      '20 h',
      '20 h 30',
      '21 h',
      '21 h 30',
      '22 h',
      '22 h 30',
    ]);
    expect(model.windows).toHaveLength(6);
    expect(model.peakCovers).toBe(17);
  });

  it('distingue passé et futur à la fenêtre contenant l’instant courant', () => {
    const model = buildTimelineModel(dinnerInProgressContext());
    const dinner = model.blocks[1];
    const tones = Object.fromEntries(
      dinner.slots.filter((slot) => slot.window).map((slot) => [slot.label, slot.tone]),
    );
    expect(tones).toEqual({
      '19 h': 'past',
      '19 h 30': 'past',
      '20 h': 'past', // fenêtre mixte traversée par le repère
      '20 h 30': 'future',
      '21 h': 'future',
    });
  });

  it('place le repère d’heure courante : dans un service, entre deux services, avant, après', () => {
    const inService = buildTimelineModel(dinnerInProgressContext());
    expect(inService.marker).toMatchObject({
      placement: 'service',
      serviceId: 'svc:2026-11-13:1',
      label: '20 h 15',
    });
    if (inService.marker?.placement === 'service') {
      expect(inService.marker.ratio).toBeCloseTo(120 / 270, 5);
    }

    const between = baseContext({
      generatedAt: iso('2026-12-22T15:00'),
      civilTime: '15:00',
      operationalContext: 'BETWEEN_SERVICES',
    });
    expect(buildTimelineModel(between).marker).toEqual({
      placement: 'between',
      afterServiceId: 'svc:2026-12-22:0',
      beforeServiceId: 'svc:2026-12-22:1',
      label: '15 h',
    });

    expect(buildTimelineModel(baseContext()).marker).toEqual({
      placement: 'before',
      label: '10 h',
    });

    const after = baseContext({
      generatedAt: iso('2026-12-22T23:30'),
      civilTime: '23:30',
    });
    expect(buildTimelineModel(after).marker).toEqual({ placement: 'after', label: '23 h 30' });
  });

  it('gère un service après minuit : créneaux continus et repère dans le service', () => {
    const afterMidnight = makeService({
      id: 'svc:2026-12-18:0',
      index: 0,
      startLocal: '2026-12-18T18:00',
      endLocal: '2026-12-19T02:00',
      status: 'IN_PROGRESS',
      arrivals: makeArrivals([makeWindow('2026-12-19T00:30', 4, { arrivals: 2 })]),
    });
    const context = baseContext({
      generatedAt: iso('2026-12-19T00:30'),
      civilTime: '00:30',
      civilDate: '2026-12-19',
      operatingDate: '2026-12-18',
      consultedDate: '2026-12-18',
      operationalContext: 'SERVICE_IN_PROGRESS',
      services: [afterMidnight],
      currentService: afterMidnight,
      service: afterMidnight,
      selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: afterMidnight.id },
    });
    const model = buildTimelineModel(context);
    expect(model.blocks).toHaveLength(1);
    expect(model.blocks[0].slots).toHaveLength(16);
    expect(model.blocks[0].slots[0].label).toBe('18 h');
    expect(model.blocks[0].slots[13].label).toBe('0 h 30');
    expect(model.blocks[0].slots[13].window?.covers).toBe(4);
    expect(model.marker).toMatchObject({
      placement: 'service',
      serviceId: 'svc:2026-12-18:0',
      label: '0 h 30',
    });
  });

  it('ignore un service sans fenêtres fiables et ne plante pas sur une réponse sans service', () => {
    const service = makeService({
      id: 'svc:2026-12-22:0',
      startLocal: '2026-12-22T12:00',
      endLocal: '2026-12-22T14:30',
    });
    const withoutArrivals: ServiceDay = { ...service, arrivals: undefined };
    const context = baseContext({ services: [withoutArrivals], service: withoutArrivals });
    const model = buildTimelineModel(context);
    expect(model.blocks).toEqual([]);
    expect(model.windows).toEqual([]);
    expect(model.peakCovers).toBeNull();

    const closed = buildTimelineModel(closedContext());
    expect(closed.blocks).toEqual([]);
    expect(closed.marker).toBeNull();
  });

  it('libellés accessibles d’un créneau : couverts, réservations, attente distincte', () => {
    const model = buildTimelineModel(dinnerInProgressContext());
    const slot = model.windows.find((candidate) => candidate.label === '20 h')!;
    expect(slotAriaLabel(slot)).toBe('20 h · 17 couverts · 4 réservations');
    const withPending = {
      ...slot,
      window: { ...slot.window!, pendingCovers: 2, pendingArrivals: 1 },
    };
    expect(slotAriaLabel(withPending)).toBe(
      '20 h · 17 couverts · 4 réservations · 2 couverts en attente',
    );
  });
});

describe('fetchServiceContext et repli rétro-compatible', () => {
  const legacyContext = (): ServiceContextResponse => {
    const full = baseContext();
    return {
      ...full,
      services: full.services.map((service) => ({
        ...service,
        indicators: undefined,
        arrivals: undefined,
      })),
    };
  };

  it('un seul appel quand l’API expose services[].indicators et services[].arrivals', async () => {
    const full = baseContext();
    const get = vi.fn().mockResolvedValue(full);
    const result = await fetchServiceContext(get);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('dashboard/service-context', undefined);
    expect(result).toBe(full);
    expect(missingServiceDetailsIds(full)).toEqual([]);
  });

  it('repli : un appel parallèle par service manquant, fusionné dans la journée', async () => {
    const full = baseContext();
    const legacy = legacyContext();
    const get = vi.fn(async (path: string) => {
      if (path === 'dashboard/service-context') return legacy;
      const match = /serviceId=([^&]+)/.exec(path);
      const serviceId = decodeURIComponent(match?.[1] ?? '');
      const service = full.services.find((candidate) => candidate.id === serviceId);
      if (!service) throw new Error('service inconnu');
      return { ...legacy, service };
    });
    const result = await fetchServiceContext(get);
    expect(get).toHaveBeenCalledTimes(3);
    expect(get).toHaveBeenNthCalledWith(
      2,
      `dashboard/service-context?date=2026-12-22&serviceId=${encodeURIComponent('svc:2026-12-22:0')}`,
      undefined,
    );
    expect(get).toHaveBeenNthCalledWith(
      3,
      `dashboard/service-context?date=2026-12-22&serviceId=${encodeURIComponent('svc:2026-12-22:1')}`,
      undefined,
    );
    expect(result.services[0].indicators?.covers.confirmedForService).toBe(12);
    expect(result.services[1].arrivals?.windows).toHaveLength(2);
    expect(result.service).toEqual(result.services[0]);
  });

  it('repli partiel : un échec isolé n’annule pas les autres services', async () => {
    const full = baseContext();
    const legacy = legacyContext();
    const get = vi.fn(async (path: string) => {
      if (path === 'dashboard/service-context') return legacy;
      if (path.includes(encodeURIComponent('svc:2026-12-22:0'))) {
        return { ...legacy, service: full.services[0] };
      }
      throw new Error('panne');
    });
    const result = await fetchServiceContext(get);
    expect(result.services[0].indicators?.covers.confirmedForService).toBe(12);
    expect(result.services[1].indicators).toBeUndefined();
    expect(result.service).toEqual(result.services[0]);
  });

  it('réponse inattendue : erreur explicite, jamais un crash silencieux', async () => {
    const get = vi.fn().mockResolvedValue({ unexpected: true });
    await expect(fetchServiceContext(get)).rejects.toThrow(
      'Réponse du contexte de service inattendue.',
    );
  });

  it('mergeServiceDetails sans détail retourne la même réponse', () => {
    const context = baseContext();
    expect(mergeServiceDetails(context, new Map())).toBe(context);
  });
});
