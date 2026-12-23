'use client';

import { useEffect, useState } from 'react';
import { useSiteSelection } from '@/features/sites/site-context';

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Fuseau IANA de l'établissement affiché, reçu avec la liste des établissements : il change avec
 * lui. `undefined` s'il manque : jamais de repli sur le fuseau de l'appareil.
 */
export function useRestaurantTimeZone(): string | undefined {
  const value = useSiteSelection().activeSite?.timezone;
  return value && isTimeZone(value) ? value : undefined;
}

/**
 * Instant courant, rafraîchi exactement quand le prochain créneau à venir est atteint (et au retour
 * sur l'onglet) : les gestes permis à partir du créneau apparaissent sans recharger l'écran.
 */
export function useNowAtSlots(times: number[]): number {
  const [now, setNow] = useState(() => Date.now());
  const next = Math.min(...times.filter((time) => time > now));
  useEffect(() => {
    const tick = () => setNow(Date.now());
    // setTimeout déborde au-delà de 2^31 ms : un créneau lointain est simplement revu plus tard.
    const timer = Number.isFinite(next)
      ? setTimeout(tick, Math.min(next - Date.now(), 2 ** 31 - 1))
      : undefined;
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [next, now]);
  return now;
}
