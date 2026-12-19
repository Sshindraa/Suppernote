'use client';

import { useEffect, useState } from 'react';
import { Gift, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSiteSelection } from '@/features/sites/site-context';
import { useApi } from '@/lib/api';
import { featureLockFromError } from '@/lib/api-error';
import { formatPercent } from '@/lib/format';
import { getErrorMessage } from '@/types/api';
import { BenefitEditor } from './BenefitEditor';
import { IssueDialog, RedeemDialog } from './GrantDialogs';
import {
  benefitRuleSummary,
  formatDate,
  formatEur,
  grantStatusLabel,
  grantStatusLevel,
  unwrapList,
  type Benefit,
  type Grant,
  type ListResponse,
  type MutationResponse,
} from './loyalty';

export default function LoyaltyPage() {
  const { orgId } = useApi();
  const { activeSite } = useSiteSelection();
  const role = activeSite?.role;
  // Le sélecteur d’un site démo historique renvoie ORG_MEMBER, l’API démo lui attribue OWNER.
  const demoOwner =
    role === 'ORG_MEMBER' &&
    Boolean(process.env.NEXT_PUBLIC_DEMO_RESTAURANT_ID && process.env.NEXT_PUBLIC_DEMO_STAGING);
  const canManage = !role || role === 'OWNER' || role === 'MANAGER' || demoOwner;
  return <Loyalty key={orgId} canManage={canManage} />;
}

function Loyalty({ canManage }: { canManage: boolean }) {
  const { get, patch, post } = useApi();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [benefits, setBenefits] = useState<Benefit[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState(canManage ? 'benefits' : 'issued');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [offering, setOffering] = useState<Benefit>();
  const [redeeming, setRedeeming] = useState<Grant>();
  const [canceling, setCanceling] = useState<Grant>();
  useEffect(() => {
    let current = true;
    Promise.all([
      get<ListResponse<Benefit>>('loyalty/benefits?limit=100'),
      get<ListResponse<Grant>>('loyalty/grants?limit=100'),
    ])
      .then(([rules, items]) => {
        if (!current) return;
        setBenefits(unwrapList(rules));
        const now = Date.now();
        setGrants(
          unwrapList(items).map((grant) =>
            grant.status === 'ISSUED' && Date.parse(grant.expiresAt) <= now
              ? { ...grant, status: 'EXPIRED' }
              : grant,
          ),
        );
      })
      .catch((err) => {
        if (current) setError(err || new Error('Chargement impossible.'));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [get, revision]);

  function refresh() {
    setLoading(true);
    setError(undefined);
    setRevision((value) => value + 1);
  }
  async function toggle(benefit: Benefit) {
    const status = benefit.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setBusy(true);
    try {
      const { data } = await patch<MutationResponse<Benefit>>('loyalty/benefits/' + benefit.id, {
        status,
      });
      if (data?.id !== benefit.id || data.status !== status)
        throw new Error('Modification non confirmée. Actualisez la liste.');
      setBenefits((items) => items.map((item) => (item.id === data.id ? data : item)));
      toast.success(
        status === 'ACTIVE'
          ? 'Avantage réactivé.'
          : 'Avantage en pause. Les codes déjà attribués restent valables.',
      );
    } catch (err) {
      toast.error(getErrorMessage(err, 'Impossible de modifier cet avantage.'));
    } finally {
      setBusy(false);
    }
  }
  function finishGrant(updated: Grant) {
    setGrants((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    setRedeeming(undefined);
    setCanceling(undefined);
    toast.success(updated.status === 'VOID' ? 'Attribution annulée.' : 'Avantage validé en salle.');
  }
  async function voidGrant() {
    if (!canceling || busy) return;
    setBusy(true);
    try {
      const { data } = await post<MutationResponse<Grant>>(
        'loyalty/grants/' + canceling.id + '/void',
        {},
      );
      if (data?.id !== canceling.id || data.status !== 'VOID')
        throw new Error('Annulation non confirmée. Actualisez la liste.');
      finishGrant(data);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Impossible d’annuler cette attribution.'));
    } finally {
      setBusy(false);
    }
  }
  function changeTab(value: string) {
    setTab(value);
    setSearch('');
  }
  const lock = featureLockFromError(error);
  const first = !benefits.length && !grants.length;
  const issued = grants.filter((item) => item.status === 'ISSUED');
  const history = grants.filter((item) => item.status !== 'ISSUED');
  const redeemed = history.filter((item) => item.status === 'REDEEMED').length;
  const budget = issued.some((item) => item.benefit.costCents === null)
    ? null
    : issued.reduce((total, item) => total + (item.benefit.costCents ?? 0), 0);
  const query = search.trim().toLowerCase();
  const stats = [
    ['À utiliser', issued.length],
    ['Utilisés', redeemed],
    ['Coût restant estimé', formatEur(budget)],
    ['Taux d’utilisation', formatPercent(redeemed / (issued.length + redeemed))],
  ];
  return (
    <div className="w-full space-y-6 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Fidélité</h1>
        {!editing && !first && !error && !loading && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Actualiser"
              title="Actualiser"
              disabled={busy}
              onClick={refresh}
            >
              <RefreshCw aria-hidden />
            </Button>
            {canManage && (
              <Button disabled={busy} onClick={() => setEditing(true)}>
                <Plus aria-hidden />
                Créer un avantage
              </Button>
            )}
          </div>
        )}
      </header>
      {loading ? (
        <Skeleton className="h-52 rounded-2xl" aria-label="Chargement des avantages" />
      ) : lock ? (
        <FeatureLockCard lock={lock} feature="Fidélité" />
      ) : error ? (
        <DataFetchError
          message={getErrorMessage(error, 'Impossible de charger les avantages.')}
          onRetry={refresh}
          retrying={loading}
        />
      ) : canManage && (first || editing) ? (
        <BenefitEditor
          first={first}
          onCancel={() => setEditing(false)}
          onCreated={(benefit) => {
            setBenefits((items) => [benefit, ...items.filter((item) => item.id !== benefit.id)]);
            setEditing(false);
            changeTab('benefits');
            toast.success('Avantage créé. Vous pouvez maintenant l’offrir à un client.');
          }}
        />
      ) : first ? (
        <Card className="space-y-3 p-6 text-center">
          <Gift className="mx-auto size-6" aria-hidden />
          <h2 className="font-semibold">Aucun avantage à valider</h2>
          <p className="text-sm text-muted-foreground">
            Les avantages attribués par un responsable apparaîtront ici.
          </p>
          <Button variant="outline" onClick={refresh}>
            <RefreshCw aria-hidden />
            Actualiser
          </Button>
        </Card>
      ) : (
        <>
          {(grants.length >= 100 || benefits.length >= 100) && (
            <p className="text-sm text-muted-foreground">
              Affichage limité à 100 éléments par liste. Les chiffres et la recherche portent sur
              les éléments chargés.
            </p>
          )}
          {grants.length > 0 && (
            <Card className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-4">
              {stats.map(([label, value]) => (
                <div key={label} className="space-y-1">
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className="text-lg font-semibold tabular-nums">{value}</p>
                </div>
              ))}
            </Card>
          )}
          <Tabs value={tab} onValueChange={changeTab}>
            <TabsList aria-label="Suivi de la fidélité" className="gap-4 sm:gap-6">
              <TabsTrigger value="benefits">
                Avantages <span className="text-muted-foreground">{benefits.length}</span>
              </TabsTrigger>
              <TabsTrigger value="issued">
                À utiliser <span className="text-muted-foreground">{issued.length}</span>
              </TabsTrigger>
              <TabsTrigger value="history">Historique</TabsTrigger>
            </TabsList>
            <TabsContent value="benefits">
              <Card className="divide-y divide-border">
                {!benefits.length && (
                  <p className="p-6 text-sm text-muted-foreground">Aucun avantage configuré.</p>
                )}
                {benefits.map((benefit) => {
                  const active = benefit.status === 'ACTIVE';
                  return (
                    <article
                      key={benefit.id}
                      className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6"
                    >
                      <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
                        <div className="flex flex-wrap items-center gap-3">
                          <h2 className="font-semibold">{benefit.name}</h2>
                          <StatusBadge level={active ? 'progress' : 'neutral'}>
                            {active ? 'Actif' : 'En pause'}
                          </StatusBadge>
                        </div>
                        <p className="text-sm">
                          {benefitRuleSummary(benefit)} · {benefit.validityDays}{' '}
                          {benefit.validityDays > 1 ? 'jours' : 'jour'} · {benefit.grantCount}{' '}
                          {benefit.grantCount > 1 ? 'attributions' : 'attribution'}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {benefit.maxUsesPerCustomer}{' '}
                          {benefit.maxUsesPerCustomer > 1 ? 'utilisations' : 'utilisation'} par
                          client
                          {benefit.costCents !== null &&
                            ' · ' + formatEur(benefit.costCents) + ' par avantage'}
                        </p>
                        {benefit.description && (
                          <p className="text-sm text-muted-foreground">{benefit.description}</p>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void toggle(benefit)}
                          >
                            {active ? 'Mettre en pause' : 'Réactiver'}
                          </Button>
                          {active && (
                            <Button disabled={busy} onClick={() => setOffering(benefit)}>
                              <Gift aria-hidden />
                              Offrir à un client
                            </Button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </Card>
            </TabsContent>
            {['issued', 'history'].map((view) => {
              const list = view === 'issued' ? issued : history;
              const filtered = list.filter((item) =>
                [item.customerName, item.phoneLast4, item.benefit.name].some((value) =>
                  value?.toLowerCase().includes(query),
                ),
              );
              return (
                <TabsContent key={view} value={view} className="space-y-4">
                  {(list.length > 4 || search) && (
                    <Input
                      aria-label="Rechercher une attribution"
                      placeholder="Nom, 4 derniers chiffres du téléphone ou avantage"
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  )}
                  <Card className="divide-y divide-border">
                    {!filtered.length && (
                      <p role="status" className="p-6 text-sm text-muted-foreground">
                        {query
                          ? 'Aucun résultat pour cette recherche.'
                          : view === 'issued'
                            ? 'Aucun code en attente de validation.'
                            : 'Les avantages utilisés, expirés ou annulés apparaîtront ici.'}
                      </p>
                    )}
                    {filtered.map((item) => (
                      <article
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6"
                      >
                        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                          <h2 className="font-semibold">
                            {item.customerName || 'Client'}{' '}
                            <span className="text-sm font-normal text-muted-foreground">
                              · •••• {item.phoneLast4}
                            </span>
                          </h2>
                          <p className="text-sm">{item.benefit.name}</p>
                          <p className="text-sm text-muted-foreground">
                            Attribué le {formatDate(item.issuedAt)} ·{' '}
                            {item.redeemedAt
                              ? 'Utilisé le ' + formatDate(item.redeemedAt)
                              : item.voidedAt
                                ? 'Annulé le ' + formatDate(item.voidedAt)
                                : item.status === 'EXPIRED'
                                  ? 'Expiré le ' + formatDate(item.expiresAt)
                                  : 'Valable jusqu’au ' + formatDate(item.expiresAt)}
                          </p>
                          {item.redemptionNote && (
                            <p className="text-sm text-muted-foreground">{item.redemptionNote}</p>
                          )}
                        </div>
                        {view === 'issued' ? (
                          <div className="flex items-center gap-2">
                            <Button disabled={busy} onClick={() => setRedeeming(item)}>
                              Valider en salle
                            </Button>
                            {canManage && (
                              <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    disabled={busy}
                                    size="icon"
                                    variant="outline"
                                    aria-label={
                                      'Autres actions pour ' +
                                      item.benefit.name +
                                      ' · ' +
                                      (item.customerName || 'Client')
                                    }
                                  >
                                    <MoreHorizontal aria-hidden />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onSelect={() => setCanceling(item)}>
                                    Annuler l’attribution
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        ) : (
                          <StatusBadge level={grantStatusLevel(item.status)}>
                            {grantStatusLabel(item.status)}
                          </StatusBadge>
                        )}
                      </article>
                    ))}
                  </Card>
                </TabsContent>
              );
            })}
          </Tabs>
        </>
      )}
      {offering && canManage && (
        <IssueDialog
          benefit={offering}
          onClose={() => setOffering(undefined)}
          onIssued={(grant, replayed) => {
            if (!replayed)
              setBenefits((items) =>
                items.map((item) =>
                  item.id === grant.benefitId ? { ...item, grantCount: item.grantCount + 1 } : item,
                ),
              );
            setGrants((items) => [grant, ...items.filter((item) => item.id !== grant.id)]);
            changeTab(grant.status === 'ISSUED' ? 'issued' : 'history');
          }}
        />
      )}
      {redeeming && (
        <RedeemDialog
          grant={redeeming}
          onClose={() => setRedeeming(undefined)}
          onRedeemed={finishGrant}
        />
      )}
      {canceling && canManage && (
        <ConfirmDialog
          open
          onCancel={() => setCanceling(undefined)}
          onConfirm={() => void voidGrant()}
          title="Annuler cette attribution ?"
          description={
            'L’avantage « ' +
            canceling.benefit.name +
            ' » de ' +
            (canceling.customerName || 'ce client') +
            ' ne pourra plus être utilisé. L’historique restera consultable.'
          }
          confirmLabel="Annuler l’attribution"
          cancelLabel="Conserver"
          variant="destructive"
          pending={busy}
        />
      )}
    </div>
  );
}
