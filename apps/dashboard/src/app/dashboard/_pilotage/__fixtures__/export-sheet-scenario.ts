/**
 * Exporte les fixtures isolées de la feuille de service pour la recette navigateur.
 * Outil de test uniquement — aucune donnée réelle, aucune PII.
 *
 * Commande :
 *   pnpm --filter @suppernote/api exec tsx \
 *     apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/export-sheet-scenario.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeDecisionSummary } from '../__tests__/decision-fixtures';
import {
  BUSY_WINDOWS,
  busySheetReservations,
  referenceDecision,
  referenceSheetContext,
  referenceSheetReservations,
} from '../__tests__/sheet-fixtures';

const ROOT = '/Users/hamza/Projects/Suppernote';
const OUT_DIR = path.join(ROOT, 'docs/design/reviews/pilotage-v2/preuves/feuille-de-service');
const OUT_FILE = path.join(OUT_DIR, 'scenario.json');

const context = referenceSheetContext();
const reservations = referenceSheetReservations();
const busy = busySheetReservations();
const accepted = reservations.map((row) =>
  row.state === 'PENDING'
    ? { ...row, status: 'CONFIRMED' as const, state: 'CONFIRMED' as const }
    : row,
);
const referenceSummary = makeDecisionSummary({
  generatedAt: context.generatedAt,
  timeZone: context.timeZone,
  actionRequiredCount: 1,
  priorities: [referenceDecision()],
  sources: [
    {
      key: 'reservations',
      availability: 'available',
      actionRequiredCount: 1,
      reason: null,
      partial: false,
    },
  ],
});
const emptySummary = {
  ...referenceSummary,
  actionRequiredCount: 0,
  priorities: [],
  sources: referenceSummary.sources.map((source) => ({
    ...source,
    availability: 'empty',
    actionRequiredCount: 0,
  })),
};

const payload = {
  generatedBy: 'apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/export-sheet-scenario.ts',
  note: 'Fixtures isolées feuille de service — aucune donnée réelle, aucune PII.',
  scenarios: {
    reference: {
      label:
        'Dîner de référence 19 h–23 h, 34 couverts, il est 19 h 45, demande 8 personnes à 20 h',
      serviceContext: context,
      reservations,
      decisionsSummary: referenceSummary,
    },
    empty: {
      label: 'Carnet vide avec une demande à 20 h',
      serviceContext: referenceSheetContext({ empty: true }),
      reservations: reservations.filter((row) => row.state === 'PENDING'),
      decisionsSummary: referenceSummary,
    },
    emptyNoRequest: {
      label: 'Dîner vide sans demande',
      serviceContext: referenceSheetContext({ empty: true, noRequest: true }),
      reservations: [],
      decisionsSummary: emptySummary,
    },
    calm: {
      label: 'Dîner de référence sans demande',
      serviceContext: referenceSheetContext({ noRequest: true }),
      reservations: reservations.filter((row) => row.state !== 'PENDING'),
      decisionsSummary: emptySummary,
    },
    busy: {
      label: 'Service chargé, 126 couverts',
      serviceContext: referenceSheetContext({ windows: BUSY_WINDOWS, rows: busy }),
      reservations: busy,
      decisionsSummary: referenceSummary,
    },
    partial: {
      label: 'Détail incomplet : des groupes manquent à 20 h et à 20 h 30',
      serviceContext: context,
      reservations: reservations.filter((row) => !['g-2000b', 'g-2030a'].includes(row.id)),
      decisionsSummary: referenceSummary,
    },
    detailError: {
      label: 'Détail des réservations en erreur',
      serviceContext: context,
      reservations: [],
      reservationsError: { status: 500, body: { message: 'Lecture indisponible' } },
      decisionsSummary: referenceSummary,
    },
    readOnly: {
      label: 'Droits de confirmation absents',
      serviceContext: context,
      reservations,
      decisionsSummary: referenceSummary,
      canManageReservations: false,
    },
    confirmed: {
      label: 'Après confirmation de la demande de 20 h',
      serviceContext: referenceSheetContext({
        noRequest: true,
        windows: [4, 6, 12, 2, 8, 6, 2, 2],
        generatedAt: '2026-12-21T19:46',
        rows: accepted,
      }),
      reservations: accepted,
      decisionsSummary: { ...emptySummary, generatedAt: '2026-12-21T18:46:00.000Z' },
    },
    finished: {
      label: 'Service terminé',
      serviceContext: referenceSheetContext({
        status: 'PAST',
        noRequest: true,
        generatedAt: '2026-12-21T23:30',
      }),
      reservations: reservations.filter((row) => row.state !== 'PENDING'),
      decisionsSummary: emptySummary,
    },
  },
};

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
// eslint-disable-next-line no-console
console.log(`écrit ${OUT_FILE}`);
