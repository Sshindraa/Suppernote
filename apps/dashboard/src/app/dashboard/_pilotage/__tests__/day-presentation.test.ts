import { coversReserved } from '../service-context';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { guaranteeStateNote, resolveDayPresentation } from '../day-presentation';
import { buildPilotageScenarios } from '../__fixtures__/scenarios';
import type { ServiceContextResponse } from '../service-context';
import {
  baseContext,
  dinnerInProgressContext,
  iso,
  makeArrivals,
  makeIndicators,
  makeService,
} from './fixtures';

const scenarios = Object.fromEntries(
  Object.entries(buildPilotageScenarios()).map(([id, scenario]) => [
    id,
    {
      ...scenario,
      context: scenario.routes['dashboard/service-context'] as ServiceContextResponse,
    },
  ]),
);

function headlineText(presentation: ReturnType<typeof resolveDayPresentation>): string {
  return presentation.headline.kind === 'count'
    ? `${presentation.headline.value} ${presentation.headline.label}`
    : `${presentation.headline.title} ${presentation.headline.note ?? ''}`.trim();
}

describe('resolveDayPresentation — les 7 contextes de référence', () => {
  it.each([
    [
      'avant-dejeuner',
      'prepare',
      'before_opening',
      'Avant l’ouverture',
      '13 couverts réservés aujourd’hui',
    ],
    [
      'avant-diner',
      'anticipate',
      'between_services',
      'Entre deux services',
      '14 couverts réservés pour le service de 19 h – 23 h',
    ],
    ['pendant-diner', 'accompany', 'in_service', 'Service en cours', '14 couverts encore attendus'],
    [
      'brasserie-continue',
      'accompany',
      'in_service',
      'Service en cours',
      '6 couverts encore attendus',
    ],
    ['apres-minuit', 'accompany', 'in_service', 'Service en cours', '4 couverts encore attendus'],
    [
      'restaurant-ferme',
      'understand',
      'closed',
      'Fermé aujourd’hui',
      'Fermé aujourd’hui Prochaine ouverture : demain à 12 h.',
    ],
    [
      'sans-horaires-fiables',
      'understand',
      'hours_unknown',
      'Horaires indisponibles',
      'Horaires indisponibles Les horaires d’ouverture ne permettent pas de déterminer les services du jour.',
    ],
  ] as const)(
    '%s → posture %s, état %s, chiffre exact',
    (id, posture, state, stateLabel, expectedHeadline) => {
      const presentation = resolveDayPresentation(scenarios[id].context);
      expect(presentation.posture).toBe(posture);
      expect(presentation.banner.state).toBe(state);
      expect(presentation.banner.stateLabel).toBe(stateLabel);
      expect(headlineText(presentation)).toBe(expectedHeadline);
    },
  );
});

describe('resolveDayPresentation — bandeau, observations et priorisation', () => {
  it('Préparer : premier service réel, première arrivée et attente humaine', () => {
    const presentation = resolveDayPresentation(scenarios['avant-dejeuner'].context);
    expect(presentation.banner.detail).toBe('Premier service : 12 h – 14 h 30.');
    expect(presentation.observations).toEqual([
      'Première arrivée à 12 h · 2 couverts.',
      '2 couverts en attente de votre réponse.',
    ]);
    expect(presentation.unassignedNote).toBe(
      '2 couverts réservés hors des horaires d’ouverture (1 réservation).',
    );
    expect(presentation.warnings).toEqual([]);
    expect(presentation.emphasis.opportunities).toBe('standard');
  });

  it('Anticiper : bilan réel du service précédent puis demande en attente du prochain service', () => {
    const presentation = resolveDayPresentation(scenarios['avant-diner'].context);
    expect(presentation.banner.detail).toBe('Prochain service : 19 h – 23 h.');
    expect(presentation.observations).toEqual([
      'Service de 12 h – 14 h 30 terminé : 16 couverts réservés.',
      '2 couverts en attente de votre réponse · 4 couverts en attente d’empreinte bancaire.',
    ]);
    expect(presentation.emphasis.opportunities).toBe('standard');
  });

  it('Accompagner : prochaine arrivée, attente urgente et opportunités atténuées', () => {
    const presentation = resolveDayPresentation(scenarios['pendant-diner'].context);
    expect(presentation.banner.detail).toBe('19 h – 23 h');
    expect(presentation.observations).toEqual([
      'Prochaine arrivée à 21 h · 2 couverts.',
      '4 couverts en attente de votre réponse.',
    ]);
    expect(presentation.emphasis.opportunities).toBe('attenuated');
  });

  it('Service continu : un seul service 8 h–0 h, sans postulat midi/soir', () => {
    const presentation = resolveDayPresentation(scenarios['brasserie-continue'].context);
    expect(presentation.banner.detail).toBe('8 h – 0 h');
    expect(presentation.observations[0]).toBe('Prochaine arrivée à 13 h · 2 couverts.');
    expect(presentation.banner.afterMidnightNote).toBeNull();
  });

  it('Après minuit : service rattaché à la veille d’exploitation et mention explicite', () => {
    const presentation = resolveDayPresentation(scenarios['apres-minuit'].context);
    expect(presentation.banner.detail).toBe('18 h – 2 h');
    expect(presentation.banner.afterMidnightNote).toBe(
      'Service du vendredi 18 décembre (après minuit).',
    );
    expect(presentation.observations).toEqual([
      'Prochaine arrivée à 0 h 45 · 2 couverts.',
      '2 couverts en attente d’empreinte bancaire.',
    ]);
  });

  it('Comprendre : total du jour, bilan réel, prochain service demain et demandes restantes', () => {
    const presentation = resolveDayPresentation(scenarios['journee-complete'].context);
    expect(presentation.headline).toEqual({
      kind: 'count',
      value: 105,
      label: 'couverts réservés aujourd’hui',
    });
    expect(presentation.banner.detail).toBe('Dernier service terminé à 22 h 45.');
    expect(presentation.observations).toEqual([
      'Service de 18 h 15 – 22 h 45 terminé : 47 couverts réservés.',
      'Prochain service demain : 11 h 45 – 14 h.',
    ]);
    expect(presentation.remainingNote).toBe(
      'Demandes restantes : 4 couverts en attente de votre réponse.',
    );
  });

  it('Fermé aujourd’hui : prochaine ouverture demain + réservations hors fermeture', () => {
    const presentation = resolveDayPresentation(scenarios['restaurant-ferme'].context);
    expect(presentation.observations).toEqual([]);
    expect(presentation.banner.detail).toBeNull();
    expect(presentation.unassignedNote).toBe(
      '4 couverts réservés hors le jour de fermeture (1 réservation).',
    );
  });

  it('Horaires indisponibles : aucune frise, avertissement réel et action utile', () => {
    const presentation = resolveDayPresentation(scenarios['sans-horaires-fiables'].context);
    expect(presentation.banner.detail).toBeNull();
    expect(presentation.banner.action).toEqual({
      label: 'Renseigner les horaires',
      href: '/dashboard/settings#settings-hours',
    });
    expect(presentation.observations).toEqual([]);
    expect(presentation.warnings).toEqual([
      'Horaires d’ouverture non configurés : les services ne peuvent pas être déterminés.',
    ]);
    expect(presentation.unassignedNote).toBe(
      '6 couverts réservés hors des horaires inconnus (2 réservations).',
    );
  });

  it('Horaires partiels : avertissement + action Vérifier les horaires', () => {
    const presentation = resolveDayPresentation(scenarios['horaires-partiels'].context);
    expect(presentation.banner.state).toBe('before_opening');
    expect(presentation.banner.action?.label).toBe('Vérifier les horaires');
    expect(presentation.warnings).toContain(
      'Une partie des horaires d’ouverture n’a pas pu être lue.',
    );
  });

  it('Données partielles : indicateurs partiels signalés sans casser le service en cours', () => {
    const presentation = resolveDayPresentation(scenarios['donnees-partielles'].context);
    expect(presentation.headline).toEqual({
      kind: 'count',
      value: 14,
      label: 'couverts encore attendus',
    });
    expect(presentation.warnings).toEqual([
      'Les conditions de confirmation n’ont pas pu être lues pour certaines demandes.',
      'Indicateurs partiels : certains services n’ont pas fourni leurs couverts.',
    ]);
  });

  it('Indicateurs absents : état honnête, jamais un faux zéro', () => {
    const presentation = resolveDayPresentation(scenarios['indicateurs-indisponibles'].context);
    expect(presentation.headline).toEqual({
      kind: 'state',
      title: 'Indicateurs indisponibles',
      note: 'Les indicateurs des services ne sont pas disponibles pour le moment.',
    });
    expect(presentation.observations).toEqual([]);
  });

  it('Très chargée : chiffre exact et posture Accompagner', () => {
    const presentation = resolveDayPresentation(scenarios['tres-charge'].context);
    expect(presentation.headline).toEqual({
      kind: 'count',
      value: 126,
      label: 'couverts encore attendus',
    });
    expect(presentation.emphasis.opportunities).toBe('attenuated');
    expect(presentation.observations[0]).toBe('Prochaine arrivée à 20 h 30 · 30 couverts.');
  });

  it('Une seule réservation : singulier exact', () => {
    const presentation = resolveDayPresentation(scenarios['une-seule-reservation'].context);
    expect(presentation.headline).toEqual({
      kind: 'count',
      value: 1,
      label: 'couvert réservé aujourd’hui',
    });
    expect(presentation.observations).toEqual(['Première arrivée à 19 h · 1 couvert.']);
  });

  it('Aucune réservation : zéro factuel et formulation non culpabilisante', () => {
    const presentation = resolveDayPresentation(scenarios['aucune-reservation'].context);
    expect(presentation.headline).toEqual({
      kind: 'count',
      value: 0,
      label: 'couvert réservé aujourd’hui',
    });
    expect(presentation.observations).toEqual(['Aucune arrivée prévue aujourd’hui.']);
    expect(JSON.stringify(presentation)).not.toMatch(/félicitations|bravo|excellent/i);
  });

  it('Empreinte expirée / échouée : fait affiché à partir des catégories réelles', () => {
    expect(
      guaranteeStateNote(makeIndicators({ confirmedForService: 47, expired: 2, failed: 1 })),
    ).toBe('Empreinte bancaire expirée pour 2 couverts · échouée pour 1 couvert.');
    const presentation = resolveDayPresentation(scenarios['empreinte-expiree-echouee'].context);
    expect(presentation.observations[1]).toBe(
      'Empreinte bancaire expirée pour 2 couverts · échouée pour 1 couvert.',
    );
  });
});

describe('resolveDayPresentation — cas réels de fuseau, DST et lendemain', () => {
  it('changement d’heure printemps : bornes murales réelles du contrat (fin décalée)', () => {
    const service = makeService({
      id: 'svc:2026-03-29:0',
      startLocal: '2026-03-29T18:00',
      endLocal: '2026-03-30T03:00',
      crossesMidnight: true,
      status: 'IN_PROGRESS',
      indicators: makeIndicators({ confirmedForService: 12, stillExpected: 4 }),
      arrivals: makeArrivals([]),
    });
    const context = baseContext({
      generatedAt: iso('2026-03-29T22:30'),
      civilDate: '2026-03-30',
      civilTime: '00:30',
      weekday: 1,
      operatingDate: '2026-03-29',
      consultedDate: '2026-03-29',
      operationalContext: 'SERVICE_IN_PROGRESS',
      services: [service],
      currentService: service,
      nextService: null,
      previousService: null,
      selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: service.id },
      service,
    });
    const presentation = resolveDayPresentation(context);
    expect(presentation.banner.detail).toBe('18 h – 3 h');
    expect(presentation.banner.afterMidnightNote).toBe(
      'Service du dimanche 29 mars (après minuit).',
    );
  });

  it('changement d’heure automne : bornes murales 18 h–2 h et service de la veille', () => {
    const service = makeService({
      id: 'svc:2026-10-25:0',
      startLocal: '2026-10-25T18:00',
      endLocal: '2026-10-26T02:00',
      crossesMidnight: true,
      status: 'IN_PROGRESS',
      indicators: makeIndicators({ confirmedForService: 10, stillExpected: 2 }),
      arrivals: makeArrivals([]),
    });
    const context = baseContext({
      generatedAt: iso('2026-10-25T23:30'),
      civilDate: '2026-10-26',
      civilTime: '00:30',
      weekday: 1,
      operatingDate: '2026-10-25',
      consultedDate: '2026-10-25',
      operationalContext: 'SERVICE_IN_PROGRESS',
      services: [service],
      currentService: service,
      nextService: null,
      previousService: null,
      selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: service.id },
      service,
    });
    const presentation = resolveDayPresentation(context);
    expect(presentation.banner.detail).toBe('18 h – 2 h');
    expect(presentation.banner.afterMidnightNote).toBe(
      'Service du dimanche 25 octobre (après minuit).',
    );
  });

  it('fuseau étranger : heures murales du restaurant, jamais celles du navigateur', () => {
    const service = makeService({
      id: 'svc:2026-12-22:0',
      startLocal: '2026-12-22T19:00',
      endLocal: '2026-12-22T23:00',
      status: 'IN_PROGRESS',
      indicators: makeIndicators({ confirmedForService: 20, stillExpected: 8 }),
      arrivals: makeArrivals([]),
    });
    const context = baseContext({
      timeZone: 'America/New_York',
      generatedAt: '2026-12-22T23:30:00.000Z',
      civilDate: '2026-12-22',
      civilTime: '18:30',
      operatingDate: '2026-12-22',
      operationalContext: 'SERVICE_IN_PROGRESS',
      services: [service],
      currentService: service,
      service,
      nextService: null,
      previousService: null,
    });
    const presentation = resolveDayPresentation(context);
    expect(presentation.banner.detail).toBe('19 h – 23 h');
    expect(presentation.headline).toMatchObject({ kind: 'count', value: 8 });
  });

  it('demain vs date réelle : prochaine ouverture formulée sans invention', () => {
    const tomorrow = resolveDayPresentation(scenarios['restaurant-ferme'].context);
    expect(tomorrow.headline).toMatchObject({
      kind: 'state',
      note: 'Prochaine ouverture : demain à 12 h.',
    });
    const laterService = makeService({
      id: 'svc:2026-12-27:0',
      operatingDate: '2026-12-27',
      startLocal: '2026-12-27T19:00',
      endLocal: '2026-12-27T23:00',
    });
    const later = resolveDayPresentation(
      baseContext({
        operationalContext: 'CLOSED_DAY',
        services: [],
        service: null,
        nextService: laterService,
        civilDate: '2026-12-22',
      }),
    );
    expect(later.headline).toMatchObject({
      kind: 'state',
      note: 'Prochaine ouverture : dimanche 27 décembre à 19 h.',
    });
  });

  it('aucune formulation interdite : ni servis, ni accueillis, ni estimés', () => {
    for (const [id, scenario] of Object.entries(scenarios)) {
      const presentation = resolveDayPresentation(scenario.context);
      expect(JSON.stringify(presentation), id).not.toMatch(
        /\b(servis|accueillis|encaiss[ée]s?|estim[ée]s?)\b/i,
      );
    }
  });

  it('aucune plage horaire codée en dur dans le moteur de présentation', () => {
    const root = path.join(__dirname, '..');
    for (const file of ['day-presentation.ts', 'ContextualHeadline.tsx']) {
      const source = readFileSync(path.join(root, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(source, file).not.toMatch(/\b(?:[01]?\d|2[0-3]) ?h ?(?:[0-5]\d)?(?![\w-])/);
      expect(source, file).not.toMatch(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/);
    }
  });

  it('après le service sans indicateur du dernier service : état honnête ou repli réel', () => {
    const base = dinnerInProgressContext();
    const partial = baseContext({
      operationalContext: 'AFTER_LAST_SERVICE',
      services: base.services.map((service) =>
        service.status === 'IN_PROGRESS' ? { ...service, indicators: undefined } : service,
      ),
      service: base.service ? { ...base.service, indicators: undefined } : null,
      currentService: null,
      previousService: base.services[1],
      nextService: null,
    });
    const presentation = resolveDayPresentation(partial);
    // Le déjeuner a encore ses indicateurs (58) mais la journée est incomplète : repli réel, pas de total faux.
    expect(presentation.headline).toMatchObject({
      kind: 'state',
      title: 'Indicateurs indisponibles',
    });
  });
});

it('accorde « réservé » avec le nombre de couverts', () => {
  expect(coversReserved(0)).toBe('0 couvert réservé');
  expect(coversReserved(16)).toBe('16 couverts réservés');
});
