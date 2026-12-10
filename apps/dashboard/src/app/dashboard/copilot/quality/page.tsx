'use client';

import Link from 'next/link';
import { ServiceCopilotAccess } from '@/components/ServiceCopilotAccess';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { DataFetchError } from '@/components/DataFetchError';
import { InfoTip } from '@/components/InfoTip';
import { StatusBadge, type StatusLevel } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatPercent } from '@/lib/format';
import { useApi } from '@/lib/api';
import type {
  ServiceCopilotRecommendationKind,
  ServiceCopilotTelemetryReviewItem,
  ServiceCopilotTelemetryReviewResponse,
  ServiceCopilotTelemetryStatus,
  ServiceCopilotTelemetrySummary,
  ServiceCopilotTelemetryTotals,
} from '@/types/api';

const PERIODS = [
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
  { days: 90, label: '90 jours' },
] as const;

// Libellé singulier puis pluriel, accordé au nombre affiché.
const statusLabels: Record<ServiceCopilotTelemetryStatus, [string, string]> = {
  observed: ['à examiner', 'à examiner'],
  opened: ['ouverte', 'ouvertes'],
  applied: ['appliquée', 'appliquées'],
  reverted: ['annulée', 'annulées'],
  conflicted: ['en conflit', 'en conflit'],
  expired: ['expirée', 'expirées'],
  ignored: ['ignorée', 'ignorées'],
};

// Correspondance unique statut → niveau de StatusBadge pour cet écran.
const statusLevels: Record<ServiceCopilotTelemetryStatus, StatusLevel> = {
  observed: 'action',
  opened: 'progress',
  applied: 'done',
  reverted: 'neutral',
  conflicted: 'error',
  expired: 'neutral',
  ignored: 'neutral',
};

function statusLabel(status: ServiceCopilotTelemetryStatus, count: number): string {
  return statusLabels[status][count > 1 ? 1 : 0];
}

const kindLabels: Record<ServiceCopilotRecommendationKind, string> = {
  'reported-delay': 'Retard signalé',
  'late-reservation': 'Réservation en retard',
  'table-soon-free': 'Table bientôt libre',
  'waiting-list-compatible': 'Liste d’attente compatible',
  'server-rebalance': 'Rééquilibrage de service',
};

const statusOrder: ServiceCopilotTelemetryStatus[] = [
  'applied',
  'reverted',
  'conflicted',
  'opened',
  'observed',
  'expired',
  'ignored',
];

function total(totals: ServiceCopilotTelemetryTotals): number {
  return Object.values(totals).reduce((sum, count) => sum + count, 0);
}

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(date));
}

function QualityMetric({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string;
  value: number | string;
  detail: string;
  tone?: 'default' | 'success' | 'warning' | 'destructive';
}) {
  const toneClass = {
    default: 'text-foreground',
    success: 'text-success',
    warning: 'text-warning',
    destructive: 'text-destructive',
  }[tone];

  return (
    <article className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`mt-2 text-3xl font-semibold tabular-nums tracking-tight ${toneClass}`}>
        {value}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </article>
  );
}

function SummarySkeleton() {
  return (
    <div className="space-y-5" aria-label="Chargement de la qualité Copilot">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((item) => (
          <Skeleton key={item} className="h-32 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-56 rounded-2xl" />
    </div>
  );
}

function CopilotQualityContent() {
  const { get, post, orgId } = useApi();
  const [days, setDays] = useState<(typeof PERIODS)[number]['days']>(30);
  const [summary, setSummary] = useState<ServiceCopilotTelemetrySummary | null>(null);
  const [reviewItems, setReviewItems] = useState<ServiceCopilotTelemetryReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      get<ServiceCopilotTelemetrySummary>(
        `restaurants/${orgId}/service-copilot/telemetry-summary?days=${days}`,
        { signal: controller.signal },
      ),
      get<ServiceCopilotTelemetryReviewResponse>(
        `restaurants/${orgId}/service-copilot/telemetry-review?days=${days}`,
        { signal: controller.signal },
      ),
    ])
      .then(([summaryResult, reviewResult]) => {
        setSummary(summaryResult);
        setReviewItems(reviewResult.occurrences ?? []);
      })
      .catch((requestError: unknown) => {
        if ((requestError as { name?: string }).name !== 'AbortError') {
          setError('Impossible de charger les indicateurs Copilot pour le moment.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [days, get, orgId, refreshNonce]);

  const metrics = useMemo(() => {
    if (!summary) return null;
    const recommendations = total(summary.totals);
    const actions = summary.totals.applied + summary.totals.reverted;
    const withoutAction = summary.totals.ignored + summary.totals.expired;
    return {
      recommendations,
      actions,
      withoutAction,
      actionRate: recommendations > 0 ? actions / recommendations : 0,
    };
  }, [summary]);

  async function recordReviewOutcome(
    occurrence: ServiceCopilotTelemetryReviewItem,
    event: 'APPLIED' | 'IGNORED',
  ) {
    if (!orgId) return;
    setReviewingId(occurrence.id);
    try {
      await post(`restaurants/${orgId}/service-copilot/telemetry-review/${occurrence.id}`, {
        event,
      });
      setReviewItems((items) => items.filter((item) => item.id !== occurrence.id));
      setRefreshNonce((value) => value + 1);
    } catch {
      toast.error('Impossible d’enregistrer ce résultat. Réessayez dans un instant.');
    } finally {
      setReviewingId(null);
    }
  }

  return (
    <div className="w-full space-y-6 pb-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">
            Qualité des recommandations
          </h1>
          <InfoTip label="À propos de cette page">
            Une lecture après le service : aucune alerte ni action n’est ajoutée à la Salle.
          </InfoTip>
        </div>
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <Link href="/dashboard">
            <ArrowLeft /> Retour au Copilot
          </Link>
        </Button>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-xl border border-border bg-card p-1"
          aria-label="Période analysée"
        >
          {PERIODS.map((period) => (
            <button
              key={period.days}
              type="button"
              onClick={() => setDays(period.days)}
              aria-pressed={days === period.days}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition-all duration-200 ${
                days === period.days
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              }`}
            >
              {period.label}
            </button>
          ))}
        </div>
        {summary && (
          <p className="text-xs text-muted-foreground">
            Données du {formatDate(summary.from)} au {formatDate(summary.to)}
          </p>
        )}
      </div>

      {loading && !summary && <SummarySkeleton />}

      {!loading && error && (
        <DataFetchError message={error} onRetry={() => setRefreshNonce((value) => value + 1)} />
      )}

      {!error && summary && metrics && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <QualityMetric
              label="Recommandations reçues"
              value={metrics.recommendations}
              detail="proposées sur la période, suivies ou non"
            />
            <QualityMetric
              label="Mises en œuvre"
              value={metrics.actions}
              detail={`${summary.totals.applied} appliquées · ${summary.totals.reverted} annulées ensuite (${formatPercent(metrics.actionRate)} des recommandations)`}
              tone="success"
            />
            <QualityMetric
              label="Conflits"
              value={summary.totals.conflicted}
              detail="refusés car le service avait changé"
              tone={summary.totals.conflicted > 0 ? 'destructive' : 'default'}
            />
            <QualityMetric
              label="Sans suite"
              value={metrics.withoutAction}
              detail="ignorées ou expirées avant décision"
              tone={metrics.withoutAction > 0 ? 'warning' : 'default'}
            />
          </section>

          {metrics.recommendations === 0 ? (
            <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
              Aucune recommandation sur la période.
            </p>
          ) : (
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex items-center gap-2 border-b border-border px-5 py-4">
                <h2 className="font-semibold text-foreground">
                  Résultats par type de recommandation
                </h2>
                <InfoTip label="Lire les résultats">
                  Les statuts décrivent le dernier résultat connu pour chaque recommandation.
                </InfoTip>
              </div>
              <div className="divide-y divide-border">
                {summary.byKind.map((item) => (
                  <article
                    key={item.kind}
                    className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <h3 className="font-medium text-foreground">
                      {kindLabels[item.kind as ServiceCopilotRecommendationKind] ?? item.kind}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {statusOrder
                        .filter((status) => item.totals[status] > 0)
                        .map((status) => (
                          <StatusBadge key={status} level={statusLevels[status]}>
                            {item.totals[status]} {statusLabel(status, item.totals[status])}
                          </StatusBadge>
                        ))}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {reviewItems.length > 0 && (
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex items-center gap-2 border-b border-border px-5 py-4">
                <h2 className="font-semibold text-foreground">À qualifier après le service</h2>
                <InfoTip label="Pourquoi qualifier">
                  Pour les décisions terrain que Suppernote ne peut pas observer seul, indiquez le
                  résultat réel ici, jamais dans la Salle.
                </InfoTip>
              </div>
              <div className="divide-y divide-border">
                {reviewItems.map((occurrence) => (
                  <article
                    key={occurrence.id}
                    className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between"
                  >
                    <div>
                      <h3 className="font-medium text-foreground">
                        {kindLabels[occurrence.kind as ServiceCopilotRecommendationKind] ??
                          occurrence.kind}
                      </h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {occurrence.status === 'expired' ? 'Expirée' : 'Ouverte'} le{' '}
                        {formatDate(occurrence.createdAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void recordReviewOutcome(occurrence, 'APPLIED')}
                        disabled={reviewingId === occurrence.id}
                      >
                        Marquer appliquée
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void recordReviewOutcome(occurrence, 'IGNORED')}
                        disabled={reviewingId === occurrence.id}
                      >
                        Sans suite
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export default function CopilotQualityPage() {
  return (
    <ServiceCopilotAccess>
      <CopilotQualityContent />
    </ServiceCopilotAccess>
  );
}
