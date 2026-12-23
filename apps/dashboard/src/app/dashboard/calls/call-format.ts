import { formatPhone } from '@/lib/utils';
import type {
  CallsHistoryItem,
  CallsIntentFilter,
  CallsPeriodKey,
  CallsResultFilter,
} from './types';

export const PERIOD_OPTIONS: Array<{ value: CallsPeriodKey; label: string }> = [
  { value: 'today', label: "Aujourd'hui" },
  { value: 'yesterday', label: 'Hier' },
  { value: '7d', label: '7 derniers jours' },
  { value: '30d', label: '30 derniers jours' },
  { value: 'custom', label: 'Période personnalisée' },
  { value: 'all', label: "Tout l'historique" },
];

export const PERIOD_VALUES = new Set<string>(PERIOD_OPTIONS.map((option) => option.value));

export function shiftDateKey(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function defaultCustomPeriod(todayKey: string): {
  periode: 'custom';
  du: string;
  au: string;
} {
  return {
    periode: 'custom',
    du: shiftDateKey(todayKey, -6),
    au: todayKey,
  };
}

export const INTENT_LABELS: Record<CallsIntentFilter, string> = {
  RESERVATION: 'Réservation',
  CANCEL: 'Annulation',
  HOURS: 'Horaires',
  MENU: 'Carte et menu',
  OTHER: 'Autre',
  unknown: 'Non renseigné',
};

export const RESULT_FILTER_LABELS: Record<CallsResultFilter, string> = {
  RESERVED: 'Réservation enregistrée',
  INFO: 'Renseignement',
  MESSAGE: 'Message laissé',
  HANDOFF: 'Transfert',
  NO_ACTION: 'Sans suite',
  ERROR: 'Erreur',
  unknown: 'Résultat indisponible',
};

export const HEATMAP_WEEKDAYS = ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'];

export function capitalize(value: string): string {
  return value ? `${value[0].toUpperCase()}${value.slice(1)}` : value;
}

function safeDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatTimeInZone(value: string | null | undefined, timeZone: string): string {
  const date = safeDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatFullDateTime(value: string | null | undefined, timeZone: string): string {
  const date = safeDate(value);
  if (!date) return 'Date indisponible';
  return capitalize(
    new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date),
  );
}

export function formatCompactDateTime(value: string | null | undefined, timeZone: string): string {
  const date = safeDate(value);
  if (!date) return 'Date indisponible';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDayHeading(dayKey: string, todayKey: string, yesterdayKey: string): string {
  if (dayKey === todayKey) return "Aujourd'hui";
  if (dayKey === yesterdayKey) return 'Hier';
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  const options: Intl.DateTimeFormatOptions = {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  };
  if (dayKey.slice(0, 4) !== todayKey.slice(0, 4)) options.year = 'numeric';
  return capitalize(new Intl.DateTimeFormat('fr-FR', options).format(date));
}

export function formatReservationSlot(value: string | null | undefined, timeZone: string): string {
  const date = safeDate(value);
  if (!date) return 'horaire indisponible';
  const day = new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
  return `${day} à ${formatTimeInZone(value, timeZone)}`;
}

export function formatReservationDate(value: string | null | undefined, timeZone: string): string {
  const date = safeDate(value);
  if (!date) return 'date indisponible';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatPhoneDisplay(phone: string | null | undefined): string {
  const trimmed = phone?.trim();
  if (!trimmed) return 'Numéro indisponible';
  return formatPhone(trimmed);
}

/** Estimation agrégée : euro sans centimes, espace insécable gérée par Intl. */
export function formatAggregateEUR(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatDateKeyShort(dayKey: string): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(date);
}

export function coversLabel(count: number): string {
  return `${count.toLocaleString('fr-FR')} couvert${count > 1 ? 's' : ''}`;
}

export interface CallResultDescription {
  primary: string;
  secondary?: string;
  pending: boolean;
  isError: boolean;
}

export function describeCallResult(
  item: Pick<CallsHistoryItem, 'reservation' | 'outcome' | 'message'>,
  timeZone: string,
): CallResultDescription {
  if (item.reservation) {
    const reservation = item.reservation;
    const slot = formatReservationSlot(reservation.startsAt ?? reservation.reservedAt, timeZone);
    const detail = `${coversLabel(reservation.partySize)} · ${slot}`;
    switch (reservation.status) {
      case 'CONFIRMED':
        return {
          primary: 'Réservation confirmée',
          secondary: detail,
          pending: false,
          isError: false,
        };
      case 'CANCELLED':
        return {
          primary: 'Réservation annulée',
          secondary: detail,
          pending: false,
          isError: false,
        };
      case 'NO_SHOW':
        return {
          primary: 'Réservation non honorée',
          secondary: detail,
          pending: false,
          isError: false,
        };
      case 'SEATED':
        return {
          primary: 'Réservation installée',
          secondary: detail,
          pending: false,
          isError: false,
        };
      default:
        return {
          primary: 'Réservation associée',
          secondary: detail,
          pending: false,
          isError: false,
        };
    }
  }

  switch (item.outcome) {
    case 'MESSAGE': {
      if (item.message.pending) {
        return { primary: 'Message laissé', secondary: 'À traiter', pending: true, isError: false };
      }
      if (item.message.hasMessage) {
        return { primary: 'Message laissé', secondary: 'Traité', pending: false, isError: false };
      }
      return {
        primary: 'Message laissé',
        secondary: 'Contenu indisponible',
        pending: false,
        isError: false,
      };
    }
    case 'INFO':
      return { primary: 'Renseignement', pending: false, isError: false };
    case 'HANDOFF':
      return { primary: 'Transféré au restaurant', pending: false, isError: false };
    case 'NO_ACTION':
      return { primary: 'Sans suite', pending: false, isError: false };
    case 'ERROR':
      return { primary: 'Erreur de traitement', pending: false, isError: true };
    case 'RESERVED':
      return { primary: 'Réservation introuvable', pending: false, isError: false };
    default:
      return { primary: 'Résultat indisponible', pending: false, isError: false };
  }
}

export function formatLongDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, '0')} min`;
  if (minutes > 0) return `${minutes} min${secs > 0 ? ` ${secs} s` : ''}`;
  return `${secs} s`;
}

export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toLocaleString('fr-FR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} %`;
}

export function formatDeltaPercent(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toLocaleString('fr-FR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} %`;
}

export function formatDeltaPoints(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toLocaleString('fr-FR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} pts`;
}

export const GRANULARITY_LABELS: Record<'hour' | 'day' | 'week' | 'month', string> = {
  hour: 'par heure',
  day: 'par jour',
  week: 'par semaine',
  month: 'par mois',
};
