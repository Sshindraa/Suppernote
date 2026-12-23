import { formatDuration } from '@/lib/format';

/**
 * Dimension 3 de Pilotage — « Avec Suppernote ».
 * Faits uniquement : appels reçus aujourd’hui, réservations rattachées à un appel, messages
 * enregistrés par l’assistant vocal, et objets récents transformés en lignes de journal sans PII.
 * Aucun mérite attribué à Suppernote au-delà de ces faits, aucun temps économisé, aucun CA attribué.
 */

export const DEFAULT_ACTIVITY_TIME_ZONE = 'Europe/Paris';

export interface ActivityPerformanceSummary {
  callsReceived: number;
  linkedReservations: number;
  confirmedReservations: number;
  confirmedCovers: number;
  conversionRate: number | null;
}

export interface ActivityPerformancePayload {
  timeZone: string;
  summary: ActivityPerformanceSummary;
  messagesLeft: number | null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readTimeZone(record: Record<string, unknown>): string {
  const meta = record.meta as Record<string, unknown> | undefined;
  const period = record.period as Record<string, unknown> | undefined;
  if (meta && typeof meta.timeZone === 'string' && meta.timeZone.length > 0) return meta.timeZone;
  if (period && typeof period.timeZone === 'string' && period.timeZone.length > 0) {
    return period.timeZone;
  }
  return DEFAULT_ACTIVITY_TIME_ZONE;
}

/** Lit `GET /calls/performance?periode=today` (résumé + activité de l’assistant). */
export function parseActivityPerformance(raw: unknown): ActivityPerformancePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const summary = record.summary as Record<string, unknown> | undefined;
  if (!summary || typeof summary !== 'object') return null;
  if (
    !isFiniteNumber(summary.callsReceived) ||
    !isFiniteNumber(summary.linkedReservations) ||
    !isFiniteNumber(summary.confirmedReservations) ||
    !isFiniteNumber(summary.confirmedCovers)
  ) {
    return null;
  }
  const activity = record.activity as Record<string, unknown> | undefined;
  return {
    timeZone: readTimeZone(record),
    summary: {
      callsReceived: summary.callsReceived,
      linkedReservations: summary.linkedReservations,
      confirmedReservations: summary.confirmedReservations,
      confirmedCovers: summary.confirmedCovers,
      conversionRate: isFiniteNumber(summary.conversionRate) ? summary.conversionRate : null,
    },
    messagesLeft: activity && isFiniteNumber(activity.messagesLeft) ? activity.messagesLeft : null,
  };
}

export interface RecentReservationItem {
  id: string;
  createdAt: string;
  partySize: number;
  channel: string | null;
  source: string | null;
  callId: string | null;
}

export interface RecentCallItem {
  id: string;
  createdAt: string;
  outcome: string | null;
  durationSec: number | null;
}

export interface RecentActivityRaw {
  reservations: RecentReservationItem[];
  calls: RecentCallItem[];
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readValidDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : value;
}

/**
 * Lit `GET /dashboard/recent-activity` en ne conservant que les champs utiles au journal.
 * Les noms, téléphones et e-mails renvoyés par l’API ne sont jamais recopiés dans les entrées.
 */
export function parseRecentActivity(raw: unknown): RecentActivityRaw | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.reservations) || !Array.isArray(record.calls)) return null;

  const reservations: RecentReservationItem[] = [];
  for (const item of record.reservations) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = readString(row.id);
    const createdAt = readValidDate(row.createdAt);
    if (!id || !createdAt || !isFiniteNumber(row.partySize)) continue;
    reservations.push({
      id,
      createdAt,
      partySize: row.partySize,
      channel: readString(row.channel),
      source: readString(row.source),
      callId: readString(row.callId),
    });
  }

  const calls: RecentCallItem[] = [];
  for (const item of record.calls) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = readString(row.id);
    const createdAt = readValidDate(row.createdAt);
    if (!id || !createdAt) continue;
    calls.push({
      id,
      createdAt,
      outcome: readString(row.outcome),
      durationSec: isFiniteNumber(row.durationSec) ? row.durationSec : null,
    });
  }

  return { reservations, calls };
}

export interface ActivityFact {
  key: 'calls' | 'linked' | 'messages';
  value: number;
  label: string;
  caption: string;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return count > 1 ? pluralForm : singular;
}

/**
 * Faits de la synthèse du jour. Formulations strictement factuelles : « appels reçus »,
 * « réservations rattachées à un appel », « messages laissés ». Aucun « obtenues grâce à ».
 */
export function buildActivityFacts(performance: ActivityPerformancePayload): ActivityFact[] {
  const { summary, messagesLeft } = performance;
  if (summary.callsReceived <= 0) return [];
  const facts: ActivityFact[] = [
    {
      key: 'calls',
      value: summary.callsReceived,
      label: plural(summary.callsReceived, 'appel reçu', 'appels reçus'),
      caption: 'depuis minuit',
    },
    {
      key: 'linked',
      value: summary.linkedReservations,
      label: plural(
        summary.linkedReservations,
        'réservation rattachée à un appel',
        'réservations rattachées à un appel',
      ),
      caption: 'sur les appels du jour',
    },
  ];
  if (messagesLeft !== null && messagesLeft > 0) {
    facts.push({
      key: 'messages',
      value: messagesLeft,
      label: plural(messagesLeft, 'message laissé', 'messages laissés'),
      caption: 'enregistrés par l’assistant vocal',
    });
  }
  return facts;
}

export interface JournalEntry {
  id: string;
  kind: 'reservation' | 'call';
  at: string;
  title: string;
  detail: string | null;
}

const AI_WEB_SOURCES = new Set(['chatgpt', 'perplexity', 'bing']);

/** Canal factuel d’une réservation, dérivé des seuls champs `channel`, `source` et `callId`. */
export function reservationChannelLabel(item: {
  channel: string | null;
  source: string | null;
  callId: string | null;
}): string {
  switch (item.channel) {
    case 'PHONE':
      return item.callId ? 'par téléphone, rattachée à un appel' : 'par téléphone';
    case 'WEB': {
      const source = item.source?.toLowerCase() ?? '';
      if (source === 'google') return 'via Google';
      if (AI_WEB_SOURCES.has(source)) return 'via un assistant IA';
      return 'via le site ou un lien en ligne';
    }
    case 'MCP':
    case 'OPENAI_RESERVE':
      return 'via un assistant IA';
    case 'API':
      return 'via une intégration';
    case 'ADMIN':
      return 'par l’équipe';
    default:
      return 'canal non renseigné';
  }
}

const CALL_OUTCOME_LABELS: Record<string, string> = {
  RESERVED: 'Réservation enregistrée',
  MESSAGE: 'Message laissé',
  INFO: 'Renseignement',
  HANDOFF: 'Transfert au restaurant',
  NO_ACTION: 'Sans suite',
  ERROR: 'Erreur de traitement',
};

export function callOutcomeLabel(outcome: string | null): string {
  if (!outcome) return 'Résultat non renseigné';
  return CALL_OUTCOME_LABELS[outcome] ?? 'Résultat non renseigné';
}

function partyLabel(partySize: number): string {
  return `${partySize.toLocaleString('fr-FR')} ${plural(partySize, 'personne', 'personnes')}`;
}

function callDetail(call: RecentCallItem): string {
  const outcome = callOutcomeLabel(call.outcome);
  const duration = formatDuration(call.durationSec);
  return duration === '—' ? outcome : `${outcome} · ${duration}`;
}

/** Fusionne réservations et appels récents en lignes de journal datées, les plus récentes d’abord. */
export function buildJournalEntries(activity: RecentActivityRaw, limit = 12): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const reservation of activity.reservations) {
    entries.push({
      id: `reservation:${reservation.id}`,
      kind: 'reservation',
      at: reservation.createdAt,
      title: 'Réservation enregistrée',
      detail: `${partyLabel(reservation.partySize)} · ${reservationChannelLabel(reservation)}`,
    });
  }
  for (const call of activity.calls) {
    entries.push({
      id: `call:${call.id}`,
      kind: 'call',
      at: call.createdAt,
      title: 'Appel reçu',
      detail: callDetail(call),
    });
  }
  entries.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  return entries.slice(0, limit);
}

/** Horodatage lisible dans le fuseau du restaurant : « lun. 15 nov. · 20:25 ». */
export function formatActivityTime(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date indisponible';
  const day = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
  const time = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return `${day} · ${time}`;
}
