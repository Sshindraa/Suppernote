import type { staleInvitation } from '@suppernote/shared';

const FIELD = { subject: 'Objet', headline: 'Titre de l’e-mail', body: 'Message' };

/** Contradictions certaines avec le service annoncé : le serveur refuse l'envoi tant qu'il en reste. */
export function StaleInvitation({ found }: { found: ReturnType<typeof staleInvitation> }) {
  if (!found.length) return null;
  return (
    <div role="alert" className="space-y-1 rounded-xl border border-destructive/40 p-4 text-sm">
      <p className="font-medium">Ce message cite une autre date que le service annoncé.</p>
      <ul>
        {found.map(({ field, mentions }) => (
          <li key={field}>
            {FIELD[field]} : {mentions.map((mention) => `« ${mention} »`).join(', ')}
          </li>
        ))}
      </ul>
      <p>
        Corrigez-le avant de l’envoyer. Le brouillon peut être enregistré tel quel.
        {found.some(({ field }) => field === 'headline') &&
          ' Le titre ne se modifie pas ici : préparez une nouvelle annonce.'}
      </p>
    </div>
  );
}
