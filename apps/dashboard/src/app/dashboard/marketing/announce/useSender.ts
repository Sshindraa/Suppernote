'use client';

import { useEffect, useState } from 'react';
import { useSiteSelection } from '@/features/sites/site-context';
import { useApi } from '@/lib/api';

type Sender = {
  name?: string;
  formattedAddress?: string | null;
  slug?: string | null;
  publishedAt?: string | null;
  agenticOptIn?: boolean;
  siteStatus?: string;
  exposureSettings?: { connectPublished?: boolean } | null;
};

/** shortcut: la règle de `isPublicConnectPage` (API), recopiée ; à lire du serveur s'il l'expose. */
const online = (r: Sender) =>
  Boolean(r.slug && r.publishedAt && r.agenticOptIn && r.exposureSettings?.connectPublished) &&
  !['ARCHIVED', 'SUSPENDED'].includes(r.siteStatus ?? '');

/** Le nom et l'adresse du pied de l'e-mail, tels que l'API les écrira. */
export function useSender(fallback?: string, active = true) {
  const { get, orgId } = useApi();
  const { activeSite } = useSiteSelection();
  const [record, setRecord] = useState<Sender>();
  useEffect(() => {
    if (!orgId || !active) return;
    get<Sender>(`restaurants/${orgId}`)
      .then(setRecord)
      // Sans réponse, l'aperçu garde le nom de l'établissement, sans adresse.
      .catch(() => {});
  }, [get, orgId, active]);

  return {
    name: record?.name || activeSite?.name || fallback || 'Votre restaurant',
    formattedAddress: record?.formattedAddress,
    /** `undefined` tant que ce n'est pas lu. */
    bookable: record?.exposureSettings === undefined ? undefined : online(record),
  };
}
