import { useApi } from '@/lib/api';
import { workKey } from './announce';

/** La saisie gardée sur l'appareil appartient à cet utilisateur, dans cet établissement. */
export function useWorkOwner() {
  const { orgId, userId } = useApi();
  if (!orgId) return undefined;
  if (!userId) return orgId;
  const owner = `${orgId}.${userId}`;
  try {
    // La saisie gardée avant ce cloisonnement revient à qui la rouvre.
    const before = window.localStorage.getItem(workKey(orgId));
    if (before && !window.localStorage.getItem(workKey(owner))) {
      window.localStorage.setItem(workKey(owner), before);
      window.localStorage.removeItem(workKey(orgId));
    }
  } catch {
    // Sans stockage, il n'y a rien à reprendre.
  }
  return owner;
}
