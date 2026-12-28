import { toast } from 'sonner';
import { ApiError } from '@/lib/api-error';

/** Vrai si l'absence a été refusée car un collègue a dit « Venu » : la corriger reste un choix. */
export function offerPresenceCorrection(error: unknown, who: string, markAnyway: () => unknown) {
  if (!(error instanceof ApiError) || error.code !== 'PRESENCE_ATTESTED') return false;
  toast.error(`${who} : un collègue a indiqué sa venue. L’absence n’a pas été enregistrée.`, {
    duration: 15_000,
    action: { label: 'Marquer quand même absent', onClick: () => void markAnyway() },
  });
  return true;
}
