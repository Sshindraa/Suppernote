'use client';

import { createContext, useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import type { BillingStatus } from '@/types/api';

/** Vrai : compte à essai obligatoire qui n'a encore démarré aucun essai. */
export const TrialNeededContext = createContext(false);

/**
 * `null` tant que l'état de facturation n'est pas lu. Relu quand la mise en route se termine : la
 * réponse d'avant ne vaut plus, sinon un essai démarré entre-temps serait redemandé.
 */
export function useTrialNeeded(enabled: boolean, setupDone: boolean): boolean | null {
  const { get } = useApi();
  const [read, setRead] = useState<{ setupDone: boolean; needed: boolean } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void (async () => {
      try {
        const status = await get<BillingStatus>('billing/status');
        if (alive)
          setRead({
            setupDone,
            needed: Boolean(status?.accessClosed && !status.subscriptionStatus),
          });
      } catch {
        // Statut illisible (rôle, panne) : le serveur refuse de toute façon les actions fermées.
        if (alive) setRead({ setupDone, needed: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled, setupDone, get]);
  return read?.setupDone === setupDone ? read.needed : null;
}
