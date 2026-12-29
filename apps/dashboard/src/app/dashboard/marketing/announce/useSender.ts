'use client';

import { useEffect, useState } from 'react';
import { useSiteSelection } from '@/features/sites/site-context';
import { useApi } from '@/lib/api';

type Sender = {
  name?: string;
  formattedAddress?: string | null;
  onlineReservationsActive?: boolean;
};

/** Le nom et l'adresse du pied de l'e-mail, tels que l'API les écrira. */
export function useSender(fallback?: string) {
  const { get, orgId } = useApi();
  const { activeSite } = useSiteSelection();
  const [record, setRecord] = useState<Sender>();
  useEffect(() => {
    if (!orgId) return;
    get<Sender>(`restaurants/${orgId}`)
      .then(setRecord)
      // Sans réponse, l'aperçu garde le nom de l'établissement, sans adresse.
      .catch(() => {});
  }, [get, orgId]);

  return {
    name: record?.name || activeSite?.name || fallback || 'Votre restaurant',
    formattedAddress: record?.formattedAddress,
    /** `undefined` tant que ce n'est pas lu. */
    bookable: record?.onlineReservationsActive,
  };
}
