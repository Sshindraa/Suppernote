'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';

/**
 * La nouvelle page Marketing est-elle ouverte à cet établissement ? `undefined` tant qu'on l'ignore ;
 * au moindre doute, non : l'ancienne page reste celle par défaut.
 */
export function useStudioAccess(): boolean | undefined {
  const { get, orgId } = useApi();
  const [access, setAccess] = useState<{ site: string; enabled: boolean }>();
  useEffect(() => {
    if (!orgId) return;
    let current = true;
    const answer = (enabled: boolean) => {
      if (current) setAccess({ site: orgId, enabled });
    };
    get<{ data: { enabled: boolean } }>('marketing/studio/access')
      .then(({ data }) => answer(data?.enabled === true))
      .catch(() => answer(false));
    return () => {
      current = false;
    };
  }, [get, orgId]);
  if (!orgId) return false;
  return access?.site === orgId ? access.enabled : undefined;
}
