import Link from 'next/link';
import { useState } from 'react';
import { ArrowUpRight, Loader2, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { StatusBadge } from '@/components/StatusBadge';
import { cn } from '@/lib/utils';

export type Review = {
  id: string;
  customerId?: string;
  score: number;
  comment: string | null;
  submittedAt: string;
  visit?: { reservedAt: string; partySize: number } | null;
  timezone?: string;
};
export type Task = Omit<Review, 'submittedAt'> & {
  submittedAt?: string;
  feedbackId: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'DISMISSED';
  priority: 'HIGH' | 'NORMAL';
  createdAt: string;
};
export type Entry = Review & { task?: Task };
export type Resolution = { resolutionCode: string; resolutionNote: string | null };

export function dateLabel(value: string, timezone?: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
  try {
    return date.toLocaleString('fr-FR', { ...options, timeZone: timezone });
  } catch {
    return date.toLocaleString('fr-FR', options);
  }
}

export function mealLabel(review: Review) {
  if (!review.visit) return null;
  const { reservedAt, partySize } = review.visit;
  return (
    'Repas du ' +
    dateLabel(reservedAt, review.timezone) +
    ' · ' +
    partySize +
    (partySize === 1 ? ' couvert' : ' couverts')
  );
}

export function Score({ score }: { score: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold tabular-nums">
      <Star className="size-4 fill-current text-warning" aria-hidden />
      {score}/5
    </span>
  );
}

const outcomes = [
  ['CONTACTED', 'Client contacté'],
  ['HANDLED_INTERNALLY', 'Problème réglé en interne'],
  ['NO_FURTHER_ACTION', 'Aucune autre action nécessaire'],
] as const;

export function ReviewDetail({
  entry,
  closing,
  pending,
  onClose,
  onTake,
  onResolve,
}: {
  entry: Entry;
  closing: boolean;
  pending: boolean;
  onClose: () => void;
  onTake: (task: Task) => void;
  onResolve: (task: Task, result: Resolution) => void;
}) {
  const [resolve, setResolve] = useState(closing);
  const [choice, choose] = useState('');
  const [note, setNote] = useState('');
  const { task } = entry;
  const meal = mealLabel(entry);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-lg rounded-2xl"
        showCloseButton={!pending}
      >
        <DialogHeader className="text-left">
          <DialogTitle>{resolve ? 'Clôturer le suivi' : 'Avis privé'}</DialogTitle>
          <DialogDescription>
            Reçu le {dateLabel(entry.submittedAt, entry.timezone)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3">
          <Score score={entry.score} />
          {task?.status === 'OPEN' && <StatusBadge level="action">À traiter</StatusBadge>}
          {task?.status === 'IN_PROGRESS' && <StatusBadge level="progress">En cours</StatusBadge>}
        </div>
        {meal && <p className="text-sm font-medium">{meal}</p>}
        <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl bg-muted/50 p-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {entry.comment?.trim() || 'Le client a laissé une note sans commentaire.'}
        </p>
        {!resolve && entry.customerId && (
          <Link
            className="inline-flex w-fit items-center gap-1.5 text-sm font-medium underline-offset-4 transition-all duration-200 hover:underline"
            href={'/dashboard/customers/crm/' + encodeURIComponent(entry.customerId)}
          >
            Voir la fiche client
            <ArrowUpRight className="size-4" />
          </Link>
        )}
        {resolve && task ? (
          <>
            <fieldset className="space-y-2" disabled={pending}>
              <legend className="mb-1 text-sm font-semibold">
                Quelle suite avez-vous donnée à cet avis ?
              </legend>
              {outcomes.map(([value, label]) => (
                <label
                  key={value}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition-all duration-200 hover:bg-muted/50',
                    value === choice ? 'border-foreground' : 'border-border',
                  )}
                >
                  <input
                    type="radio"
                    name="outcome"
                    value={value}
                    checked={value === choice}
                    onChange={() => choose(value)}
                    className="size-4 accent-foreground dark:[color-scheme:dark]"
                  />
                  {label}
                </label>
              ))}
              <label className="block pt-1 text-sm">
                Note interne (facultatif)
                <textarea
                  rows={2}
                  maxLength={2000}
                  className="mt-2 block w-full rounded-xl border border-input bg-background p-3 text-base transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
            </fieldset>
            <p className="text-sm text-muted-foreground">
              La clôture est définitive. Aucun message ne sera envoyé.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={pending} onClick={onClose}>
                Annuler
              </Button>
              <Button
                disabled={pending || !choice}
                onClick={() =>
                  onResolve(task, { resolutionCode: choice, resolutionNote: note.trim() || null })
                }
              >
                {pending && <Loader2 className="animate-spin" />}Confirmer la clôture
              </Button>
            </div>
          </>
        ) : (
          task && (
            <div className="flex justify-end">
              {task.status === 'OPEN' ? (
                <Button disabled={pending} onClick={() => onTake(task)}>
                  Prendre en charge
                </Button>
              ) : (
                <Button onClick={() => setResolve(true)}>Clôturer le suivi</Button>
              )}
            </div>
          )
        )}
      </DialogContent>
    </Dialog>
  );
}
