import { THEFORK_COMMISSION_PER_PAX } from '@suppernote/config';
import { COUNTED_RESERVATION_STATES } from '../../shared/reservations/reservation-state';

type ReservationForEstimate = {
  channel: string;
  source?: string | null;
  state: string;
  partySize: number;
  isTest?: boolean;
};

export function estimateOnlineCommissions(reservations: ReservationForEstimate[]): number {
  const onlineChannels = ['WEB', 'MCP', 'OPENAI_RESERVE', 'API'];
  const couverts = reservations.reduce(
    (sum, reservation) =>
      onlineChannels.includes(reservation.channel) &&
      reservation.source?.toUpperCase() !== 'WALK_IN' &&
      !reservation.isTest &&
      (COUNTED_RESERVATION_STATES as readonly string[]).includes(reservation.state)
        ? sum + reservation.partySize
        : sum,
    0,
  );
  return couverts * THEFORK_COMMISSION_PER_PAX;
}
