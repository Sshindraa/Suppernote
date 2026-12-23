import { zonedClock } from '@/lib/zoned-time';

/** Service d'une réservation : midi avant 16 h, soir ensuite (heure du restaurant si connue, sinon de l'écran). */
export const serviceOf = (reservedAt: string, timeZone?: string): 'Midi' | 'Soir' => {
  const date = new Date(reservedAt);
  const hour = timeZone ? Number(zonedClock(date, timeZone).slice(0, 2)) : date.getHours();
  return hour < 16 ? 'Midi' : 'Soir';
};
