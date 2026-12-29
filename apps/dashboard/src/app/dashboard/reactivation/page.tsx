'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, RefreshCw, Send } from 'lucide-react';
import { formatDate } from '@suppernote/shared';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { StatusBadge as StatusPill } from '@/components/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmailPreview, VipSummary, type Overview } from './VipOverview';

interface ReactivationCustomer {
  id: string;
  name: string;
  visitCount: number;
  lastSeenAt: string | null;
  lastSeenConfirmed?: boolean;
}

interface ReactivationCampaign {
  id: string;
  status: string;
  sentCount: number;
  sentAt: string | null;
  createdAt: string;
  customerCount: number;
  marketingCampaignId?: string | null;
  customers: ReactivationCustomer[];
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'PENDING') return <StatusPill level="action">En attente</StatusPill>;
  if (status === 'SENT') return <StatusPill level="done">Envoyée</StatusPill>;
  if (status === 'DISMISSED') return <StatusPill level="neutral">Ignorée</StatusPill>;
  if (status === 'MIGRATED') return <StatusPill level="progress">En préparation</StatusPill>;
  if (status === 'FAILED') return <StatusPill level="error">Échec</StatusPill>;
  if (status === 'CANCELLED') return <StatusPill level="error">Annulée</StatusPill>;
  return <StatusPill level="neutral">Statut inconnu</StatusPill>;
}

function clients(count: number) {
  return count + ' client' + (count > 1 ? 's' : '');
}

function CampaignCustomers({ campaign }: { campaign: ReactivationCampaign }) {
  return (
    <details className="group border-y border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium transition-all duration-200 hover:text-muted-foreground [&::-webkit-details-marker]:hidden">
        Clients concernés
        <ChevronDown
          className="size-4 transition-all duration-200 group-open:rotate-180"
          aria-hidden
        />
      </summary>
      {campaign.customers.length < campaign.customerCount && (
        <p className="pb-3 text-sm text-muted-foreground">
          Certaines fiches ne sont plus disponibles.
        </p>
      )}
      <ul className="max-h-80 divide-y divide-border overflow-y-auto">
        {campaign.customers.map((customer) => (
          <li
            key={customer.id}
            className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
          >
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="font-medium">{customer.name}</p>
            </div>
            <div className="sm:text-right">
              <p>
                {customer.visitCount} {customer.visitCount > 1 ? 'visites' : 'visite'}
              </p>
              <p className="text-muted-foreground">
                {customer.lastSeenAt
                  ? (customer.lastSeenConfirmed === false
                      ? 'Dernière réservation le '
                      : 'Dernière visite le ') + formatDate(customer.lastSeenAt)
                  : 'Aucune visite enregistrée'}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

function History({ campaigns }: { campaigns: ReactivationCampaign[] }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Historique</h2>
      <Card className="divide-y divide-border">
        {campaigns.map((campaign) => (
          <div
            key={campaign.id}
            className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6"
          >
            <div className="space-y-1 text-sm">
              <p className="font-medium">{formatDate(campaign.sentAt || campaign.createdAt)}</p>
              <p className="text-muted-foreground">
                {clients(campaign.customerCount)} VIP
                {campaign.status === 'SENT' &&
                  ' · ' +
                    campaign.sentCount +
                    (campaign.sentCount > 1 ? ' messages acceptés' : ' message accepté') +
                    ' par le prestataire'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {campaign.marketingCampaignId && (
                <Button asChild variant="link" className="px-0">
                  <Link
                    href={
                      '/dashboard/marketing?campaign=' +
                      encodeURIComponent(campaign.marketingCampaignId)
                    }
                  >
                    Voir la campagne
                  </Link>
                </Button>
              )}
              <StatusBadge status={campaign.status} />
            </div>
          </div>
        ))}
      </Card>
    </section>
  );
}

type Action = { kind: 'send' | 'dismiss'; campaign: ReactivationCampaign };

export default function ReactivationPage() {
  const { orgId } = useApi();
  return <Reactivation key={orgId} />;
}

function Reactivation() {
  const { get, post, orgId } = useApi();
  const [campaigns, setCampaigns] = useState<ReactivationCampaign[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [emails, setEmails] = useState<Partial<Record<string, { subject: string; body: string }>>>(
    {},
  );

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    Promise.all([
      get<ReactivationCampaign[]>('dashboard/reactivation'),
      get<Overview>('dashboard/reactivation/overview').catch(() => null),
    ])
      .then(([items, summary]) => {
        if (!current) return;
        if (!Array.isArray(items)) throw new Error('Impossible de charger les relances.');
        setCampaigns(items);
        setOverview(summary?.counts && summary.emailExample ? summary : null);
      })
      .catch((err) => {
        if (current) setError(err || new Error('Impossible de charger les relances.'));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [get, orgId, revision]);

  function refresh() {
    setError(undefined);
    setLoading(true);
    setNotice('');
    setRevision((n) => n + 1);
  }

  async function confirm() {
    if (!action || busy || !overview?.canManage) return;
    const { campaign, kind } = action;
    const path = 'dashboard/reactivation/' + campaign.id + '/' + kind;
    setBusy(true);
    setNotice('');
    try {
      if (kind === 'send') {
        const result = await post<{
          campaignId: string;
          audienceCount: number;
          droppedCustomerCount: number;
        }>(path, emails[campaign.id]);
        setCampaigns((items) =>
          items.map((item) =>
            item.id === campaign.id
              ? {
                  ...item,
                  status: 'MIGRATED',
                  marketingCampaignId: result.campaignId,
                  customerCount: result.audienceCount,
                }
              : item,
          ),
        );
        // Recompute the next selection with the messages reserved by this approval.
        const summary = await get<Overview>('dashboard/reactivation/overview').catch(() => null);
        setOverview(summary);
        const dropped = result.droppedCustomerCount;
        setNotice(
          'Relance mise en attente d’envoi pour ' +
            clients(result.audienceCount) +
            '. Les consentements seront vérifiés avant envoi.' +
            (dropped
              ? ' ' +
                clients(dropped) +
                (dropped === 1
                  ? ' retiré de la liste après vérification.'
                  : ' retirés de la liste après vérification.')
              : ''),
        );
      } else {
        await post(path);
        setCampaigns((items) =>
          items.map((item) => (item.id === campaign.id ? { ...item, status: 'DISMISSED' } : item)),
        );
        setNotice('Relance ignorée. Aucun e-mail envoyé.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REACTIVATION_AUDIENCE_EMPTY') refresh();
      toast.error(
        getErrorMessage(
          err,
          kind === 'send' ? 'Impossible de lancer la relance.' : 'Impossible d’ignorer la relance.',
        ),
      );
    } finally {
      setBusy(false);
      setAction(null);
    }
  }

  const pending = campaigns.filter((c) => c.status === 'PENDING');
  const past = campaigns.filter((c) => c.status !== 'PENDING');
  const lock = featureLockFromError(error);
  const sending = action?.kind === 'send';
  return (
    <div className="w-full space-y-6 pb-8">
      <header className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Relances VIP</h1>
          {!loading && !error && overview?.sendsEnabled === false && (
            <StatusPill level="neutral">Envoi d’e-mails désactivé</StatusPill>
          )}
        </div>
        {!lock && !error && (
          <Button
            variant="outline"
            aria-label="Actualiser"
            disabled={loading || busy}
            onClick={refresh}
          >
            <RefreshCw aria-hidden className={loading ? 'animate-spin' : undefined} />
            <span className="hidden sm:inline">Actualiser</span>
          </Button>
        )}
      </header>
      {loading ? (
        <div
          className="grid gap-5 md:grid-cols-2"
          role="status"
          aria-label="Chargement des relances"
        >
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : lock ? (
        <FeatureLockCard lock={lock} feature="Relances VIP" />
      ) : error ? (
        <DataFetchError
          message={getErrorMessage(error, 'Impossible de charger les relances.')}
          onRetry={refresh}
        />
      ) : (
        <>
          {notice && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/5 p-3 text-sm text-success"
            >
              <Check aria-hidden className="size-4 shrink-0" />
              {notice}
            </p>
          )}
          {!overview && (
            <DataFetchError
              message="Le bilan des VIP est indisponible. Actualisez la page pour vérifier les options d’envoi."
              onRetry={refresh}
            />
          )}
          <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-6">
            <div className="min-w-0 space-y-5">
              {pending.map((campaign) => {
                const email = emails[campaign.id];
                const updateEmail = (change: Partial<{ subject: string; body: string }>) =>
                  setEmails((items) => ({
                    ...items,
                    [campaign.id]: {
                      subject: overview?.emailExample.subject ?? '',
                      body: overview?.editableEmailBody ?? '',
                      ...items[campaign.id],
                      ...change,
                    },
                  }));
                return (
                  <Card key={campaign.id} className="space-y-4 p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h2 className="text-lg font-semibold">
                        {clients(campaign.customerCount)} VIP à vérifier
                      </h2>
                      <StatusPill level="action">À valider</StatusPill>
                    </div>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Liste du {formatDate(campaign.createdAt)}. Un seul e-mail par VIP depuis sa
                      dernière visite.
                    </p>
                    <CampaignCustomers campaign={campaign} />
                    {overview?.canManage && !overview.automationActive && (
                      <Button
                        variant="outline"
                        aria-expanded={editing === campaign.id}
                        onClick={() => {
                          if (editing === campaign.id) setEditing(null);
                          else {
                            updateEmail({});
                            setEditing(campaign.id);
                          }
                        }}
                      >
                        {editing === campaign.id ? 'Replier l’éditeur' : 'Modifier l’e-mail'}
                      </Button>
                    )}
                    {overview?.canManage &&
                      !overview.automationActive &&
                      editing === campaign.id &&
                      email && (
                        <div className="space-y-4">
                          <label className="block space-y-1 text-sm">
                            <span>Objet de l’e-mail</span>
                            <input
                              className="block w-full rounded-md border border-border bg-background px-3 py-2"
                              value={email.subject}
                              maxLength={200}
                              onChange={(event) => updateEmail({ subject: event.target.value })}
                            />
                          </label>
                          <label className="block space-y-1 text-sm">
                            <span>Texte de l’e-mail</span>
                            <textarea
                              className="block w-full rounded-md border border-border bg-background px-3 py-2"
                              value={email.body}
                              rows={7}
                              maxLength={8000}
                              onChange={(event) => updateEmail({ body: event.target.value })}
                            />
                          </label>
                          <p className="text-sm text-muted-foreground">
                            [Prénom] et [Restaurant] sont personnalisés à l’envoi. Les liens de
                            réservation et de désinscription sont ajoutés automatiquement.
                          </p>
                        </div>
                      )}
                    {overview && email && (
                      <EmailPreview
                        overview={{
                          ...overview,
                          emailExample: {
                            subject: email.subject,
                            body:
                              email.body
                                .trim()
                                .replaceAll('[Prénom]', 'Camille')
                                .replaceAll('[Restaurant]', () => overview.restaurantName) +
                              '\n\n[Lien de réservation]\n\n[Lien de désinscription]',
                          },
                        }}
                      />
                    )}
                    {overview && !overview.canManage && (
                      <p className="text-sm text-muted-foreground">
                        Seul un responsable peut valider ou ignorer cette relance.
                      </p>
                    )}
                    {overview?.canManage && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setAction({ campaign, kind: 'dismiss' })}
                        >
                          Ignorer
                        </Button>
                        {!overview.automationActive && (
                          <Button
                            className="min-h-11 rounded-full"
                            disabled={
                              busy ||
                              !overview.sendsEnabled ||
                              !campaign.customers.length ||
                              Boolean(email && (!email.body.trim() || !email.subject.trim()))
                            }
                            onClick={() => setAction({ campaign, kind: 'send' })}
                          >
                            <Send aria-hidden />
                            Envoyer la campagne
                          </Button>
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
              {overview && (!pending.length || overview.automationActive) && (
                <VipSummary overview={overview} />
              )}
            </div>
            {overview &&
              !overview.automationActive &&
              !pending.some((campaign) => emails[campaign.id]) && (
                <EmailPreview overview={overview} />
              )}
          </div>
          {past.length > 0 && <History campaigns={past} />}
          {campaigns.length >= 20 && (
            <p className="text-xs text-muted-foreground">
              Les 20 dernières relances sont affichées.
            </p>
          )}
        </>
      )}
      {action && (
        <ConfirmDialog
          open
          title={sending ? 'Envoyer la campagne de réactivation ?' : 'Ignorer cette campagne ?'}
          description={
            sending
              ? 'Liste du ' +
                formatDate(action.campaign.createdAt) +
                ' · ' +
                clients(action.campaign.customerCount) +
                ' VIP. Nous vérifions leur accord pour les e-mails marketing et écartons les VIP déjà relancés depuis leur dernière visite. L’envoi est irréversible.'
              : 'La liste du ' +
                formatDate(action.campaign.createdAt) +
                ' passera dans l’historique. Aucun e-mail ne sera envoyé.'
          }
          confirmLabel={sending ? 'Confirmer l’envoi' : 'Ignorer la campagne'}
          pending={busy}
          onCancel={() => setAction(null)}
          onConfirm={() => void confirm()}
        />
      )}
    </div>
  );
}
