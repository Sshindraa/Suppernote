import { Star } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { formatPercent } from '@/lib/format';

export function ReviewSummary({ reviews }: { reviews: { score: number }[] }) {
  const count = reviews.length;
  const average = count ? reviews.reduce((sum, review) => sum + review.score, 0) / count : 0;
  const positive = reviews.filter((review) => review.score >= 4).length;
  return (
    <Card className="grid grid-cols-2 items-center gap-3 p-4 sm:grid-cols-[1fr_1.7fr_1fr] sm:gap-6 sm:px-6 sm:py-5">
      <div className="space-y-1 sm:space-y-2">
        <div>
          <h2 className="text-sm font-medium">Note moyenne</h2>
          <p className="mt-1 flex items-baseline gap-1 text-3xl sm:text-4xl font-semibold tracking-tight tabular-nums">
            {count
              ? average.toLocaleString('fr-FR', {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })
              : '—'}
            <span className="text-lg font-normal text-muted-foreground">/5</span>
          </p>
        </div>
        <p className="text-xs text-muted-foreground sm:text-sm">
          {count === 100
            ? '100 derniers avis privés'
            : count === 1
              ? '1 avis privé'
              : count + ' avis privés'}
        </p>
      </div>
      <div
        className="space-y-1 sm:space-y-1.5 sm:border-x sm:border-border sm:px-6"
        role="group"
        aria-label="Répartition des notes"
      >
        {[5, 4, 3, 2, 1].map((score) => {
          const total = reviews.filter((item) => item.score === score).length;
          return (
            <div
              key={score}
              className="flex items-center gap-1.5 sm:gap-3 text-xs tabular-nums"
              aria-label={score + ' sur 5, ' + total + ' avis'}
              role="img"
            >
              <span className="flex items-center gap-1">
                {score}
                <Star className="size-3 fill-current text-warning" aria-hidden />
              </span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full rounded-full bg-foreground/80"
                  style={{ width: (count ? (total / count) * 100 : 0) + '%' }}
                />
              </div>
              <span className="w-6 text-right text-muted-foreground">{total}</span>
            </div>
          );
        })}
      </div>
      <div className="col-span-2 flex items-center justify-between gap-3 border-t border-border pt-2 sm:col-span-1 sm:block sm:space-y-1 sm:border-0 sm:pt-0">
        <h2 className="text-sm font-medium">Notes de 4 ou 5 étoiles</h2>
        <p className="text-lg font-semibold tabular-nums sm:text-3xl">
          {count ? formatPercent(positive / count) : '—'}
        </p>
        {!!count && (
          <p className="hidden text-sm text-muted-foreground sm:block">
            {positive} sur {count} avis
          </p>
        )}
      </div>
    </Card>
  );
}
