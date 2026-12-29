import { Button } from '@/components/ui/button';
import type { Difference } from './rebase';

/** Deux versions d'une même annonce : rien n'est écrit tant que le gérant n'a pas choisi. */
export function Conflict({
  differences,
  onMine,
  onTheirs,
}: {
  differences: Difference[];
  onMine: () => void;
  onTheirs: () => void;
}) {
  return (
    <section className="max-w-2xl space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-6">
      <div role="alert" className="space-y-1">
        <h2 className="text-lg font-semibold">
          Cette annonce a été modifiée sur un autre appareil
        </h2>
        <p className="text-sm text-muted-foreground">
          Votre saisie est gardée ici. Rien n’est enregistré ni envoyé tant que vous n’avez pas
          choisi.
        </p>
      </div>
      {differences.length ? (
        <dl className="divide-y divide-border text-sm">
          {differences.map((item) => (
            <div key={item.label} className="space-y-1 py-3">
              <dt className="font-semibold">{item.label}</dt>
              <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
                <span className="text-muted-foreground">La vôtre : </span>
                {item.mine}
              </dd>
              <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
                <span className="text-muted-foreground">L’autre : </span>
                {item.theirs}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm">Vos changements se retrouvent déjà dans l’autre version.</p>
      )}
      <div className="flex flex-wrap gap-3">
        {!!differences.length && (
          <Button size="lg" className="rounded-full px-5" onClick={onMine}>
            Reprendre mes modifications
          </Button>
        )}
        <Button
          size="lg"
          variant={differences.length ? 'outline' : 'default'}
          className="rounded-full px-5"
          onClick={onTheirs}
        >
          Voir l’autre version
        </Button>
      </div>
    </section>
  );
}
