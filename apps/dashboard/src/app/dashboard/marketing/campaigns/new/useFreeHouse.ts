'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  composeFreeMessage,
  followFreeMessage,
  hasMailVersion,
  readConnectDesign,
  usable,
  type ConnectDesign,
  type HouseSnapshot,
} from '@suppernote/shared';
import { useApi } from '@/lib/api';
import { toEmailImage } from '../../announce/announce';
import type { House } from '../../announce/AdjustPresentation';
import { serialize } from './campaign';

/**
 * La présentation qu'aura un message libre, composée par le même moteur que le serveur. `saved` :
 * l'habillage d'un brouillon enregistré, qui reste le sien pendant qu'on le modifie.
 */
export function useFreeHouse({
  libre,
  saved,
  subject,
  body,
}: {
  libre: boolean;
  saved: unknown;
  subject: string;
  body: string;
}) {
  const { get, orgId } = useApi();
  const kept = hasMailVersion(saved) ? (saved as HouseSnapshot) : null;
  const needed = libre || kept?.occasion === 'annonce';
  // `null` : illisible, l'écran garde alors la présentation simple et n'en demande pas d'autre.
  const [house, setHouse] = useState<House | null>();
  const [logo, setLogo] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!orgId || !needed) return;
    let current = true;
    get<{ data: House }>('marketing/house')
      .then(({ data }) => current && setHouse(data?.profile ? data : null))
      .catch(() => current && setHouse(null));
    get<{ published: ConnectDesign | null }>(`restaurants/${orgId}/connect/site`)
      .then(async (site) => {
        const source = readConnectDesign(site.published)?.logo;
        const data = source ? await toEmailImage(source, 'png') : '';
        if (current) setLogo(data);
      })
      // Sans logo lisible, l'e-mail écrit le nom de la maison.
      .catch(() => current && setLogo(''));
    return () => {
      current = false;
    };
  }, [get, orgId, needed, attempt]);

  const message = { subject: serialize(subject), body: serialize(body) };
  const online = !!usable(house?.profile.info.bookingUrl);
  const snapshot = kept
    ? kept.occasion === 'annonce' && house
      ? followFreeMessage(kept, message, online)
      : kept
    : libre && house
      ? composeFreeMessage(house.profile, { ...message, logo })
      : null;

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    snapshot,
    /** La présentation est encore en lecture : enregistrer maintenant ne la montrerait pas. */
    pending: libre && !kept && (house === undefined || logo === undefined),
    offline: !!snapshot && !!house && !online,
    /** Ce que la création envoie au serveur : le choix du gérant et ce qu'il a vu. */
    request:
      libre && house
        ? {
            kind: 'libre' as const,
            ...(snapshot && {
              houseSeen: { fingerprint: house.fingerprint, ...(logo && { logo }) },
            }),
          }
        : {},
    reload,
  };
}
