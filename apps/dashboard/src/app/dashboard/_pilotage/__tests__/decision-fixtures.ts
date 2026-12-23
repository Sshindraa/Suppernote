import type {
  Decision,
  DecisionActor,
  DecisionList,
  DecisionSummary,
  DecisionSourceStatus,
} from '../decisions';
import type { ServiceContextResponse } from '../service-context';
import {
  baseContext,
  iso,
  makeArrivals,
  makeIndicators,
  makeService,
  makeWindow,
} from './fixtures';

/** Fixtures synthétiques Lot C (aucune donnée réelle, aucun appel réseau). */

export const OWNER_ACTOR: DecisionActor = {
  role: 'OWNER',
  capabilities: {
    'reservations.manage': true,
    'reputation.feedback': true,
    'marketing.campaigns': true,
    'floorPlan.copilot': true,
  },
};

export const RESERVATION_ID = 'res-1';
export const MESSAGE_ID = 'msg-1';
export const REPUTATION_TASK_ID = 'rep-1';

export function reservationDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: `reservations:manual_validation:${RESERVATION_ID}`,
    domain: 'reservations',
    type: 'manual_validation',
    category: 'ACTION_REQUIRED',
    priority: 'high',
    title: 'Réservation à valider (8 pers.)',
    summary: null,
    reason: 'Empreinte enregistrée, validation humaine attendue.',
    createdAt: iso('2026-12-21T14:00'),
    serviceAt: iso('2026-12-21T20:00'),
    dueAt: iso('2026-12-21T20:00'),
    expiresAt: iso('2026-12-21T20:00'),
    source: { type: 'reservation', id: RESERVATION_ID },
    actions: [
      {
        type: 'api',
        label: 'Confirmer la réservation',
        method: 'PATCH',
        path: `/reservations/${RESERVATION_ID}`,
        body: { status: 'CONFIRMED' },
        requiresConfirmation: true,
      },
      {
        type: 'link',
        label: 'Ouvrir la réservation',
        href: `/dashboard/reservations?reservation=${RESERVATION_ID}&date=2026-12-21`,
      },
    ],
    context: {
      partySize: 8,
      channel: 'PHONE',
      reservedAt: iso('2026-12-21T14:00'),
      awaitingCardGuarantee: false,
      guaranteeSatisfied: true,
    },
    ...overrides,
  };
}

export function messageDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: `calls:message_pending:${MESSAGE_ID}`,
    domain: 'calls',
    type: 'message_pending',
    category: 'ACTION_REQUIRED',
    priority: 'medium',
    title: 'Demande laissée par téléphone',
    summary: 'Merci de rappeler pour une demande spéciale.',
    reason: 'Un message laissé par un client attend un traitement humain.',
    createdAt: iso('2026-12-21T15:00'),
    serviceAt: null,
    dueAt: null,
    expiresAt: null,
    source: { type: 'message', id: MESSAGE_ID },
    actions: [
      {
        type: 'api',
        label: 'Marquer comme traitée',
        method: 'PATCH',
        path: `/calls/messages/${MESSAGE_ID}`,
        body: { status: 'DONE' },
        requiresConfirmation: false,
      },
      {
        type: 'link',
        label: 'Ouvrir les appels',
        href: '/dashboard/calls?appel=call-1',
      },
    ],
    context: { callId: 'call-1' },
    ...overrides,
  };
}

export function reputationDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: `reputation:recovery_task:${REPUTATION_TASK_ID}`,
    domain: 'reputation',
    type: 'recovery_task',
    category: 'ACTION_REQUIRED',
    priority: 'high',
    title: 'Avis 1/5 à traiter',
    summary: null,
    reason: 'Un avis négatif a créé une tâche de récupération ouverte.',
    createdAt: iso('2026-12-21T13:00'),
    serviceAt: null,
    dueAt: null,
    expiresAt: null,
    source: { type: 'reputation_recovery_task', id: REPUTATION_TASK_ID },
    actions: [{ type: 'link', label: 'Ouvrir la réputation', href: '/dashboard/reputation' }],
    context: { taskStatus: 'OPEN', score: 1, feedbackId: 'fb-1' },
    ...overrides,
  };
}

export function campaignSuggestion(overrides: Partial<Decision> = {}): Decision {
  return {
    id: 'marketing:campaign_ready:camp-1',
    domain: 'marketing',
    type: 'campaign_ready',
    category: 'SUGGESTION',
    priority: 'low',
    title: 'Campagne prête : Soirée test',
    summary: 'E-mail · 24 destinataires · Remplir un service',
    reason:
      'Campagne préparée pour un service à venir ; elle peut être envoyée ou planifiée si le restaurant le décide.',
    createdAt: iso('2026-12-21T12:00'),
    serviceAt: iso('2026-12-22T19:00'),
    dueAt: null,
    expiresAt: iso('2026-12-22T19:00'),
    source: { type: 'marketing_campaign', id: 'camp-1' },
    actions: [{ type: 'link', label: 'Ouvrir les campagnes', href: '/dashboard/marketing' }],
    context: { campaignId: 'camp-1', channel: 'EMAIL', audienceCount: 24 },
    ...overrides,
  };
}

function source(
  key: string,
  availability: DecisionSourceStatus['availability'] = 'available',
  count: number | null = 0,
): DecisionSourceStatus {
  return { key, availability, actionRequiredCount: count, reason: null, partial: false };
}

export function makeDecisionSummary(overrides: Partial<DecisionSummary> = {}): DecisionSummary {
  return {
    generatedAt: iso('2026-12-21T19:45'),
    timeZone: 'Europe/Paris',
    complete: true,
    actionRequiredCount: 0,
    priorities: [],
    sources: [
      source('calls', 'empty', 0),
      source('reservations', 'empty', 0),
      source('reputation', 'empty', 0),
      source('marketing', 'disabled', null),
      source('floor_plan', 'empty', 0),
    ],
    ...overrides,
  };
}

export function makeDecisionList(
  data: Decision[],
  overrides: Partial<DecisionList> = {},
): DecisionList {
  return {
    generatedAt: iso('2026-12-21T19:45'),
    timeZone: 'Europe/Paris',
    complete: true,
    total: data.length,
    count: data.length,
    data,
    pageInfo: { limit: 10, hasMore: false, nextCursor: null },
    sources: [],
    ...overrides,
  };
}

/** Contexte du 21/12 : dîner 18:15–22:15, 34 couverts réservés, demande 8 pers. à 20:00. */
export function impactContext(): ServiceContextResponse {
  const windows = [
    makeWindow('2026-12-21T18:30', 6, { arrivals: 1 }),
    makeWindow('2026-12-21T19:00', 8, { arrivals: 2 }),
    makeWindow('2026-12-21T19:30', 10, { arrivals: 2 }),
    makeWindow('2026-12-21T20:00', 4, {
      arrivals: 1,
      pendingCovers: 8,
      pendingArrivals: 1,
    }),
    makeWindow('2026-12-21T20:30', 6, { arrivals: 1 }),
  ];
  const dinner = makeService({
    id: 'svc:2026-12-21:1',
    index: 1,
    operatingDate: '2026-12-21',
    startLocal: '2026-12-21T18:15',
    endLocal: '2026-12-21T22:15',
    status: 'IN_PROGRESS',
    lastBookingTime: '21:15',
    indicators: makeIndicators({ confirmedForService: 34, awaitingHumanValidation: 8 }),
    arrivals: makeArrivals(windows, {
      firstWindow: windows[0],
      peak: {
        covers: 10,
        windows: [
          {
            start: windows[1].start,
            end: windows[1].end,
            startLocal: windows[1].startLocal,
            endLocal: windows[1].endLocal,
            arrivals: windows[1].arrivals,
            covers: windows[1].covers,
          },
        ],
        tied: false,
      },
      nextArrival: {
        at: iso('2026-12-21T20:00'),
        localDateTime: '2026-12-21T20:00',
        arrivals: 1,
        covers: 4,
      },
      remaining: { arrivals: 4, covers: 16, pendingArrivals: 1, pendingCovers: 8 },
    }),
  });
  const lunch = makeService({
    id: 'svc:2026-12-21:0',
    index: 0,
    operatingDate: '2026-12-21',
    startLocal: '2026-12-21T11:45',
    endLocal: '2026-12-21T14:00',
    status: 'PAST',
    indicators: makeIndicators({ confirmedForService: 12 }),
    arrivals: makeArrivals([makeWindow('2026-12-21T12:00', 12, { arrivals: 2 })]),
  });
  return baseContext({
    generatedAt: iso('2026-12-21T19:45'),
    civilDate: '2026-12-21',
    civilTime: '19:45',
    operatingDate: '2026-12-21',
    consultedDate: '2026-12-21',
    operationalContext: 'SERVICE_IN_PROGRESS',
    weekday: 1,
    services: [lunch, dinner],
    currentService: dinner,
    nextService: null,
    previousService: lunch,
    selection: { mode: 'AUTO', reason: 'CURRENT_SERVICE', serviceId: dinner.id },
    service: dinner,
    unassigned: {
      date: '2026-12-21',
      reason: null,
      reservations: 0,
      covers: 0,
      pending: { reservations: 0, covers: 0 },
    },
  });
}
