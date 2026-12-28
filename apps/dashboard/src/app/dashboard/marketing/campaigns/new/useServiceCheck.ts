import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { NO_FLOOR_PLAN, SERVICE_OVER, type Meal } from './campaign';

/** Pourquoi ce service ne peut pas être annoncé ; vide s'il peut l'être ou si rien n'est encore su. */
export function useServiceCheck(date: string, meal: Meal, active: boolean): string {
  const { post } = useApi();
  const [unavailable, setUnavailable] = useState({ service: '', reason: '' });
  useEffect(() => {
    if (!active) return;
    let current = true;
    post<{ data: { status: string; over?: boolean } }>('marketing/fill-service/preview', {
      date,
      service: meal,
      channel: 'EMAIL',
    })
      .then(({ data }) => {
        if (!current) return;
        const reason =
          data.status === 'SERVICE_CLOSED'
            ? 'Le restaurant est fermé pour ce service.'
            : data.status === 'SERVICE_FULL'
              ? data.over
                ? SERVICE_OVER
                : 'Ce service est déjà complet.'
              : data.status === 'CAPACITY_UNKNOWN'
                ? NO_FLOOR_PLAN
                : '';
        setUnavailable({ service: `${date}|${meal}`, reason });
      })
      // Vérification de confort : l'envoi s'arrête de lui-même si le service est complet ou passé.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [post, date, meal, active]);
  return active && unavailable.service === `${date}|${meal}` ? unavailable.reason : '';
}
