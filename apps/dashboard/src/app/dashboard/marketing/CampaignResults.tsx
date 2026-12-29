import { formatEUR } from '@/lib/format';
import type { ServiceFillReportData } from './ServiceFillReport';

export type CampaignReport = {
  audience: { captured: number; excludedReasons?: Array<{ label: string; count: number }> };
  delivery: {
    clicked: number;
    unsubscribed: number;
    /** Chaque message une seule fois. */
    outcomes: {
      delivered: number;
      awaiting: number;
      untracked: number;
      rejected: number;
      complained: number;
      uncertain: number;
      refused: number;
      excluded: number;
      waiting: number;
    };
  };
  attribution: {
    reservationsCreated: number;
    covers: number;
    visitsHonored: number;
    revenueCoverage: {
      visits: number;
      pricedVisits: number;
      amount: number | null;
      status: 'NO_VISIT' | 'NOT_REPORTED' | 'PARTIAL' | 'COMPLETE';
    };
  };
  cost: { amount: number | string | null; status: string };
  /** Présent seulement pour une campagne de remplissage de service. */
  serviceFill?: ServiceFillReportData;
};

/** Un montant inconnu se dit inconnu ; un vrai zéro reste « 0,00 € ». */
export function revenueLabel(revenue: CampaignReport['attribution']['revenueCoverage']): string {
  if (revenue.status === 'NO_VISIT') return 'Aucune visite';
  if (revenue.status === 'NOT_REPORTED' || revenue.amount === null) return 'Non renseigné';
  const amount = formatEUR(revenue.amount, 'Non renseigné');
  return revenue.status === 'PARTIAL'
    ? `${amount} sur ${revenue.pricedVisits} des ${revenue.visits} visites`
    : amount;
}

function costLabel({ amount, status }: CampaignReport['cost']): string {
  if (amount === null || status === 'UNPRICED' || status === 'NOT_AVAILABLE') {
    return 'Non renseigné';
  }
  const value = formatEUR(amount, 'Non renseigné');
  return status === 'PARTIAL' ? `${value}, partiel` : value;
}

type Line = { label: string; value: number | string; detail?: string; always?: boolean };

function Lines({ title, lines }: { title: string; lines: Line[] }) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-medium">{title}</h3>
      <dl className="mt-2 space-y-1.5">
        {lines
          .filter(({ value, always }) => always || value !== 0)
          .map(({ label, value, detail }) => (
            <div key={label} className="flex items-baseline justify-between gap-4">
              <dt className="min-w-0 text-muted-foreground">
                {label}
                {detail && <span className="block text-xs">{detail}</span>}
              </dt>
              <dd className="shrink-0 text-right font-medium tabular-nums">{value}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

/** Ce que la campagne est devenue : les messages d'un côté, les réservations de l'autre. */
export function CampaignResults({ report, sending }: { report: CampaignReport; sending: boolean }) {
  const { outcomes, clicked, unsubscribed } = report.delivery;
  const { reservationsCreated, covers, visitsHonored, revenueCoverage } = report.attribution;
  const accepted =
    outcomes.delivered +
    outcomes.awaiting +
    outcomes.untracked +
    outcomes.rejected +
    outcomes.complained;
  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4 text-sm">
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-10">
        <Lines
          title="Messages"
          lines={[
            { label: 'Clients sélectionnés', value: report.audience.captured, always: true },
            {
              label: 'Gardés sans invitation, pour comparer',
              value: report.serviceFill?.holdout.customers ?? 0,
            },
            {
              label: 'Écartés au départ',
              value: outcomes.excluded,
              detail: report.audience.excludedReasons
                ?.map(({ label, count }) => `${label} (${count})`)
                .join(', '),
            },
            { label: 'Acceptés par le fournisseur', value: accepted, always: true },
            { label: 'Livraison confirmée', value: outcomes.delivered },
            { label: 'En attente de confirmation', value: outcomes.awaiting },
            {
              label: 'Suivi de livraison indisponible',
              value: outcomes.untracked,
              detail: 'Rien ne dit qu’ils ne les ont pas reçus.',
            },
            { label: 'Échec de livraison', value: outcomes.rejected },
            { label: 'Signalés comme indésirables', value: outcomes.complained },
            { label: 'Refusés par le fournisseur', value: outcomes.refused },
            {
              label: 'Envoi incertain',
              value: outcomes.uncertain,
              detail: 'Peut-être partis : ils ne seront pas renvoyés.',
            },
            { label: sending ? 'En attente' : 'Non envoyés', value: outcomes.waiting },
            { label: 'Clics', value: clicked },
            { label: 'Désinscriptions', value: unsubscribed },
          ]}
        />
        <Lines
          title="Réservations associées"
          lines={[
            { label: 'Réservations', value: reservationsCreated, always: true },
            { label: 'Couverts', value: covers, always: true },
            { label: 'Visites honorées', value: visitsHonored, always: true },
            {
              label: 'Chiffre d’affaires associé',
              value: revenueLabel(revenueCoverage),
              always: true,
            },
            { label: 'Coût des messages', value: costLabel(report.cost), always: true },
          ]}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Associées à cette campagne, sans preuve qu’elle les a provoquées. Un même ticket peut
        figurer dans plusieurs campagnes : n’additionnez pas leurs montants.
      </p>
    </div>
  );
}
