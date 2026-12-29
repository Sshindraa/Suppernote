import { toast } from 'sonner';
import { ApiError } from '@/lib/api-error';

/** Les responsables seuls corrigent une venue ; le serveur le vérifie aussi. */
export function mayContradictPresence(role: string | null | undefined) {
  return role === 'OWNER' || role === 'MANAGER' || role === 'ORG_MEMBER';
}

/** Vrai si l'absence a été refusée car un collègue a dit « Venu » : la corriger reste un choix. */
export function offerPresenceCorrection(
  error: unknown,
  who: string,
  role: string | null | undefined,
  markAnyway: () => unknown,
) {
  if (!(error instanceof ApiError) || error.code !== 'PRESENCE_ATTESTED') return false;
  const refused = `${who} : un collègue a indiqué sa venue. L’absence n’a pas été enregistrée.`;
  const allowed = mayContradictPresence(role);
  toast.error(allowed ? refused : `${refused} Un responsable peut la corriger.`, {
    duration: 15_000,
    ...(allowed && {
      // Bouton sous le texte : côte à côte, le message se réduit à une colonne de trois mots.
      // En style direct : les règles de sonner l'emportent sur les classes.
      style: { flexWrap: 'wrap' as const },
      actionButtonStyle: { width: '100%', height: '2.75rem', justifyContent: 'center', margin: 0 },
      action: { label: 'Marquer quand même absent', onClick: () => void markAnyway() },
    }),
  });
  return true;
}
