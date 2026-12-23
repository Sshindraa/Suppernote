import { describe, expect, it } from 'vitest';
import { buildPilotageScenarios } from '../__fixtures__/scenarios';
import type { DecisionSummary } from '../decisions';
import type { ServiceContextResponse } from '../service-context';
import { dinnerInProgressContext, baseContext } from './fixtures';
import { impactContext, reservationDecision } from './decision-fixtures';
import {
  BUSY_WINDOWS,
  busySheetReservations,
  referenceSheetContext,
  referenceSheetReservations,
} from './sheet-fixtures';

const scenarios = buildPilotageScenarios();

/** Une fixture impossible en salle masque de vrais défauts : ces règles valent pour toutes. */
function incoherences(context: ServiceContextResponse, summary?: DecisionSummary): string[] {
  const found: string[] = [];
  const now = Date.parse(context.generatedAt);
  for (const service of context.services) {
    const { arrivals, indicators } = service;
    if (!arrivals || !indicators) continue;
    const covers = arrivals.windows.reduce((sum, window) => sum + window.covers, 0);
    const pending = arrivals.windows.reduce((sum, window) => sum + window.pendingCovers, 0);
    if (arrivals.windows.length > 0 && covers !== indicators.covers.confirmedForService)
      found.push(`${service.id} fenêtres ${covers} ≠ ${indicators.covers.confirmedForService}`);
    if (arrivals.windows.length > 0 && pending !== indicators.covers.pending)
      found.push(`${service.id} attente ${pending} ≠ ${indicators.covers.pending}`);
    if (arrivals.windows.length === 0 && indicators.covers.confirmedForService > 0)
      found.push(`${service.id} vide à ${indicators.covers.confirmedForService} couverts`);
    if (arrivals.nextArrival && Date.parse(arrivals.nextArrival.at) < now)
      found.push(`${service.id} prochaine arrivée passée`);
  }
  for (const decision of summary?.priorities ?? []) {
    if (decision.type === 'manual_validation' && Date.parse(decision.serviceAt!) <= now)
      found.push(`${decision.id} demande déjà passée`);
    if (decision.type !== 'manual_validation') continue;
    const at = Date.parse(decision.serviceAt!);
    const window = context.services
      .flatMap((service) => service.arrivals?.windows ?? [])
      .find((slot) => at >= Date.parse(slot.start) && at < Date.parse(slot.end));
    if (window && window.pendingCovers < Number(decision.context?.partySize ?? 0))
      found.push(`${decision.id} absente de l’attente de son créneau`);
  }
  return found;
}

describe('fixtures de Pilotage — cohérence', () => {
  it.each(Object.keys(scenarios))('scénario %s', (id) => {
    const summary = scenarios[id].routes['decisions/summary'] as DecisionSummary | undefined;
    const context = scenarios[id].routes['dashboard/service-context'] as
      | ServiceContextResponse
      | undefined;
    expect(context ? incoherences(context, summary) : []).toEqual([]);
  });

  it.each([
    ['journée', baseContext()],
    ['dîner en cours', dinnerInProgressContext()],
    ['impact', impactContext()],
    ['référence', referenceSheetContext()],
    ['vide avec demande', referenceSheetContext({ empty: true })],
    ['vide', referenceSheetContext({ empty: true, noRequest: true })],
    ['chargé', referenceSheetContext({ windows: BUSY_WINDOWS, rows: busySheetReservations() })],
  ])('contexte %s', (_, context) => {
    expect(incoherences(context)).toEqual([]);
  });

  it('le dîner vide compte zéro couvert et la demande de référence est encore à venir', () => {
    expect(
      referenceSheetContext({ empty: true }).services[0].indicators?.covers.confirmedForService,
    ).toBe(0);
    expect(Date.parse(reservationDecision().serviceAt!)).toBeGreaterThan(
      Date.parse(referenceSheetContext().generatedAt),
    );
    const confirmed = referenceSheetReservations().filter((row) => row.state !== 'PENDING');
    expect(confirmed.reduce((sum, row) => sum + row.partySize, 0)).toBe(34);
  });
});
