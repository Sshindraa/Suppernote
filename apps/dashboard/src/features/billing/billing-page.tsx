'use client';

import Link from 'next/link';
import { ANNUAL_DISCOUNT_PERCENT, VAT_MENTION } from '@suppernote/shared';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CreditCard,
  Download,
  FileText,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { PLANS, DISPLAY_PRICE, billingAmount } from '@/app/constants';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { DataFetchError } from '@/components/DataFetchError';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useSiteSelection } from '@/features/sites/site-context';
import { useBillingStatus, TrialRecap, TrialTrack } from './trial';
import type { BillingDetails, BillingInterval, BillingPlan, BillingStatus } from '@/types/api';

const LABELS = { essential: 'Essential', pro: 'Pro', 'multi-site': 'Multi-restaurant' };
const SLUGS: BillingPlan[] = ['essential', 'pro', 'multi-site'];
const STATUS: Record<string, string> = {
  active: 'Abonnement actif',
  trialing: 'Essai gratuit',
  past_due: 'Paiement à régulariser',
  canceled: 'Abonnement terminé',
  unpaid: 'Paiement impayé',
  paused: 'Abonnement en pause',
  incomplete: 'Souscription à finaliser',
  incomplete_expired: 'Souscription expirée',
};
const INVOICE_STATUS: Record<string, string> = {
  paid: 'Payée',
  open: 'À régler',
  void: 'Annulée',
  uncollectible: 'Impayée',
};
const date = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const money = (cents: number, currency = 'eur') =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(cents / 100);
const SUPPORT = 'hello@suppernote.com';

/** Ce qui est dû maintenant, puis le montant et la date du prochain débit. */
function paymentSummary(details: BillingDetails) {
  const current = details.subscription!;
  const due = details.invoices
    .filter((invoice) => invoice.status === 'open')
    .reduce((total, invoice) => total + invoice.total, 0);
  const overdue = ['past_due', 'unpaid', 'incomplete'].includes(current.status);
  const today = !overdue
    ? 'Rien à payer'
    : due
      ? `${money(due, current.currency)} à régler`
      : 'Un paiement à régulariser';

  const billedAgain =
    !current.cancelAtPeriodEnd && ['trialing', 'active', 'past_due'].includes(current.status);
  if (!billedAgain) return { today, next: 'Aucun prélèvement à venir', detail: '' };
  const payment = current.nextPayment;
  if (!payment)
    return {
      today,
      next: current.currentPeriodEnd
        ? `Le ${date(current.currentPeriodEnd)}`
        : 'Échéance indisponible',
      detail: '',
    };
  const when = `le ${date(payment.date)}`;
  const usual = current.recurringAmount;
  const detail =
    current.status === 'trialing' && !details.hasPaymentMethod
      ? `${when}, si vous ajoutez une carte. Sans carte, l’essai s’arrête et rien n’est débité.`
      : !current.scheduledChange && usual != null && usual !== payment.amount
        ? `${when}, puis ${money(usual, current.currency)} par ${current.interval === 'year' ? 'an' : 'mois'}`
        : when;
  return { today, next: money(payment.amount, current.currency), detail };
}
// Invoice URLs are credentials scoped to the owner's invoice, supplied by Stripe only.
export function stripeDocumentUrl(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      ['invoice.stripe.com', 'pay.stripe.com'].includes(url.hostname)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export function BillingPage() {
  const { orgId } = useApi();
  const { accountId, activeSite, status } = useSiteSelection();
  if (!orgId || status === 'loading' || status === 'idle') return <BillingLoading />;
  if (status === 'error')
    return <p role="alert">Impossible de vérifier vos accès. Rechargez la page pour réessayer.</p>;
  const owner = activeSite?.role === 'OWNER';
  return <BillingWorkspace key={`${orgId}:${accountId ?? ''}:${owner}`} owner={owner} />;
}

function BillingLoading() {
  return (
    <div role="status" aria-label="Chargement de la facturation" className="space-y-6 p-6">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-52 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

/** Remount per tenant: no invoice, URL or pending response survives a site/account switch. */
function BillingWorkspace({ owner }: { owner: boolean }) {
  const { get, post } = useApi();
  const { refresh: refreshShell } = useBillingStatus();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [details, setDetails] = useState<BillingDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [detailsError, setDetailsError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [billing, setBilling] = useState<BillingInterval>('monthly');
  const [siteCount, setSiteCount] = useState(2);
  const [notice] = useState(() => {
    const result =
      typeof window === 'undefined'
        ? null
        : new URLSearchParams(window.location.search).get('billing');
    return !result
      ? ''
      : result === 'canceled'
        ? 'La souscription n’a pas été finalisée.'
        : 'Vos informations sont à jour. Un changement de formule peut mettre quelques instants à apparaître.';
  });
  const live = useRef(true);
  const actionPending = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('billing');
    if (!result) return;
    params.delete('billing');
    params.delete('session_id');
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${params.size ? `?${params}` : ''}`,
    );
    if (result === 'canceled') return;
    // Read-only polling after hosted actions; URL parameters never grant entitlements.
    let attempts = 0;
    const timer = window.setInterval(() => {
      setVersion((value) => value + 1);
      refreshShell();
      if (++attempts >= 5) window.clearInterval(timer);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [refreshShell]);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    void get<BillingStatus>('billing/status', { signal: controller.signal })
      .then((summary) => {
        if (!alive) return;
        setLoadError('');
        setStatus(summary);
        setBilling((value) => (version === 0 ? (summary.billingInterval ?? value) : value));
      })
      .catch(() => {
        if (alive) setLoadError('Impossible de charger votre abonnement.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    void (
      owner
        ? get<BillingDetails>('billing/details', { signal: controller.signal })
        : Promise.resolve(null)
    )
      .then((extra) => {
        if (alive) {
          setDetails(extra);
          setDetailsError('');
        }
      })
      .catch(() => {
        if (alive) {
          setDetails(null);
          setDetailsError('Vos informations de paiement sont momentanément indisponibles.');
        }
      })
      .finally(() => {
        if (alive) setDetailsLoading(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [get, owner, version]);

  const retry = () => setVersion((value) => value + 1);
  const current = details?.subscription;
  const state = current?.status ?? status?.subscriptionStatus;
  const plan = current?.plan ?? status?.plan;
  const periodEnd = current?.currentPeriodEnd ?? status?.currentPeriodEnd;
  const canceling = current?.cancelAtPeriodEnd ?? status?.cancelAtPeriodEnd;
  const subscribed = Boolean(state && !['canceled', 'incomplete_expired'].includes(state));
  const trial = state === 'trialing' ? status?.trial : undefined;
  const summary = details?.subscription ? paymentSummary(details) : null;
  const scheduled = current?.scheduledChange;

  async function openPortal(
    intent: 'manage' | 'payment_method' | 'subscription_update' | 'subscription_cancel',
  ) {
    if (actionPending.current || !owner) return;
    actionPending.current = true;
    setBusy(intent);
    setActionError('');
    try {
      const result = await post<{ url: string }>('billing/portal-session', {
        intent,
        returnTo: 'billing',
      });
      if (!live.current) return;
      if (!result.url.startsWith('https://billing.stripe.com/'))
        throw new Error('Adresse de paiement inattendue.');
      window.location.assign(result.url);
    } catch {
      if (live.current)
        setActionError('Impossible d’ouvrir la page de paiement. Réessayez dans un instant.');
    } finally {
      actionPending.current = false;
      if (live.current) setBusy(null);
    }
  }

  async function checkout(selected: BillingPlan) {
    if (actionPending.current || !owner) return;
    actionPending.current = true;
    setBusy(selected);
    setActionError('');
    try {
      const result = await post<{ url: string }>('billing/checkout-session', {
        plan: selected,
        billing,
        returnTo: 'billing',
        ...(selected === 'multi-site' ? { siteCount } : {}),
      });
      if (!live.current) return;
      if (!result.url.startsWith('https://checkout.stripe.com/'))
        throw new Error('Adresse de paiement inattendue.');
      window.location.assign(result.url);
    } catch (reason) {
      const { code, message } = reason as { code?: string; message?: string };
      if (live.current)
        setActionError(
          code === 'BILLING_SETUP_INCOMPLETE' && message
            ? message
            : 'Impossible de préparer la souscription. Actualisez les informations avant de réessayer.',
        );
    } finally {
      actionPending.current = false;
      if (live.current) setBusy(null);
    }
  }

  if (loading) return <BillingLoading />;
  if (loadError && !status) return <DataFetchError message={loadError} onRetry={retry} />;
  return (
    <div className="mx-auto max-w-6xl space-y-8 p-4 sm:p-6 lg:p-8">
      <header className="space-y-3">
        <Link
          href="/dashboard/settings"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-all duration-200 hover:text-foreground"
        >
          <ArrowLeft size={14} />
          Réglages
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-3xl font-semibold tracking-tight">Mon abonnement</h1>
          <Button variant="outline" onClick={retry} disabled={Boolean(busy)}>
            Actualiser
          </Button>
        </div>
      </header>
      {notice && (
        <p role="status" className="rounded-2xl border border-border bg-muted/40 p-4 text-sm">
          {notice}
        </p>
      )}
      {loadError && <DataFetchError message={loadError} onRetry={retry} />}
      {!owner && (
        <p className="rounded-2xl border border-border bg-muted/40 p-4 text-sm">
          Seul le propriétaire du compte peut consulter les factures et gérer l’abonnement.
        </p>
      )}
      {actionError && (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          {actionError}
        </p>
      )}
      <section aria-label="Abonnement actuel" className="grid gap-6 lg:grid-cols-3">
        <Card className="overflow-hidden rounded-3xl lg:col-span-2">
          <CardContent className="space-y-6 p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">Votre formule</p>
              <span
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium',
                  ['active', 'trialing'].includes(state ?? '')
                    ? 'bg-success/10 text-success'
                    : 'bg-muted text-foreground',
                )}
              >
                {state ? (STATUS[state] ?? 'Statut à vérifier') : 'Aucun abonnement'}
              </span>
            </div>
            <div>
              <h2 className="text-3xl font-semibold tracking-tight">
                {plan ? LABELS[plan] : 'Choisissez votre formule'}
              </h2>
              {current?.recurringAmount != null && (
                <p className="mt-3 text-2xl font-medium">
                  {money(current.recurringAmount, current.currency)}
                  <span className="ml-1 text-sm font-normal text-muted-foreground">
                    /{' '}
                    {current.intervalCount && current.intervalCount > 1
                      ? `${current.intervalCount} `
                      : ''}
                    {current.interval === 'year'
                      ? 'an'
                      : current.interval === 'month'
                        ? 'mois'
                        : 'période'}
                  </span>
                </p>
              )}
            </div>
            <dl className="grid gap-4 border-t border-border pt-5 sm:grid-cols-3">
              {summary ? (
                <>
                  <div>
                    <dt className="text-xs text-muted-foreground">Aujourd’hui</dt>
                    <dd className="mt-1 text-sm font-medium">{summary.today}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Prochain paiement</dt>
                    <dd className="mt-1 text-sm font-medium">{summary.next}</dd>
                    {summary.detail && (
                      <dd className="mt-1 text-xs text-muted-foreground">{summary.detail}</dd>
                    )}
                  </div>
                </>
              ) : (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">
                    {canceling
                      ? 'Fin de l’accès'
                      : state === 'trialing'
                        ? 'Fin de l’essai'
                        : 'Fin de période en cours'}
                  </dt>
                  <dd className="mt-1 text-sm font-medium">
                    {periodEnd ? date(periodEnd) : 'Aucune échéance disponible'}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-muted-foreground">Établissements inclus</dt>
                <dd className="mt-1 text-sm font-medium">{status?.entitledSiteCount ?? 1}</dd>
              </div>
            </dl>
            {trial && (
              <>
                <TrialTrack trial={trial} />
                <TrialRecap trial={trial} />
              </>
            )}
            {state === 'past_due' && (
              <p role="alert" className="text-sm text-destructive">
                Le dernier paiement a échoué. Mettez à jour votre moyen de paiement pour conserver
                votre accès.
              </p>
            )}
            {status?.suspended && !['active', 'trialing'].includes(state ?? '') && (
              <p role="alert" className="text-sm text-destructive">
                {status.numberAfterPayment ? (
                  <>
                    Votre abonnement est terminé : les réservations en ligne sont fermées. Vos
                    réservations déjà prises, vos réglages, votre salle et votre fichier client sont
                    conservés.{' '}
                    {owner
                      ? 'Choisissez une formule pour rouvrir votre espace.'
                      : 'Le propriétaire du compte doit choisir une formule pour le rouvrir.'}
                  </>
                ) : (
                  <>
                    Votre abonnement est terminé : Suppernote ne prend plus les réservations par
                    téléphone. Pendant les 7 jours suivant la fin de votre abonnement, les appels
                    renvoyés vers Suppernote sont transférés vers votre ligne de restaurant. Si le
                    transfert échoue ou après ces 7 jours, vos clients entendent un court message
                    indiquant que la prise de réservation par téléphone est momentanément
                    indisponible et leur demandant de rappeler un peu plus tard. Vos réservations
                    déjà prises, vos réglages, votre salle et votre fichier client sont conservés.{' '}
                    {owner
                      ? 'Choisissez une formule pour réactiver immédiatement l’assistant.'
                      : 'Le propriétaire du compte doit choisir une formule pour le réactiver.'}{' '}
                    Votre ligne est-elle encore renvoyée vers Suppernote ? Si vous ne souhaitez pas
                    continuer, désactivez le renvoi chez votre opérateur pour que vos clients vous
                    joignent directement.
                  </>
                )}
              </p>
            )}
            {canceling && (
              <p className="text-sm text-muted-foreground">
                Votre résiliation est programmée : votre accès reste ouvert
                {periodEnd ? ` jusqu’au ${date(periodEnd)}` : ' jusqu’à l’échéance'}, sans autre
                prélèvement.
              </p>
            )}
            {scheduled && (
              <p className="text-sm text-muted-foreground">
                Votre formule passera à {scheduled.plan ? LABELS[scheduled.plan] : 'une autre'},{' '}
                {scheduled.interval === 'year' ? 'payée à l’année' : 'payée au mois'}, le{' '}
                {date(scheduled.date)}.
              </p>
            )}
            {owner && details?.hasCustomer && (
              <div className="flex flex-wrap gap-3">
                <Button disabled={Boolean(busy)} onClick={() => void openPortal('manage')}>
                  Gérer l’abonnement
                  <ArrowUpRight size={14} />
                </Button>
                {subscribed && current?.canUpdatePlan && (
                  <Button
                    variant="outline"
                    disabled={Boolean(busy)}
                    onClick={() => void openPortal('subscription_update')}
                  >
                    Modifier la formule
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
        <Card className="rounded-3xl">
          <CardHeader>
            <CreditCard size={22} className="mb-2 text-muted-foreground" />
            <CardTitle className="text-lg">Moyen de paiement</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {!owner ? (
              <p className="text-sm text-muted-foreground">
                Informations réservées au propriétaire.
              </p>
            ) : detailsLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : detailsError ? (
              <DataFetchError message={detailsError} onRetry={retry} />
            ) : (
              <>
                {details?.paymentMethod ? (
                  <div>
                    <p className="font-medium capitalize">
                      {details.paymentMethod.brand} ···· {details.paymentMethod.last4}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Expire le {String(details.paymentMethod.expMonth).padStart(2, '0')}/
                      {details.paymentMethod.expYear}
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {details?.hasPaymentMethod
                      ? 'Un moyen de paiement est enregistré.'
                      : 'Aucun moyen de paiement enregistré.'}
                  </p>
                )}
                {details?.hasCustomer && (
                  <Button
                    className="w-full"
                    variant="outline"
                    disabled={Boolean(busy)}
                    onClick={() => void openPortal('payment_method')}
                  >
                    {details.hasPaymentMethod ? 'Mettre à jour' : 'Ajouter un moyen de paiement'}
                    <ArrowUpRight size={14} />
                  </Button>
                )}
              </>
            )}
            <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
              <ShieldCheck size={16} className="shrink-0" />
              Vos données bancaires sont saisies et conservées chez Stripe, notre prestataire de
              paiement.
            </p>
          </CardContent>
        </Card>
      </section>
      {owner && (
        <section aria-labelledby="invoices-title">
          <Card className="rounded-3xl">
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <CardTitle id="invoices-title" className="text-lg">
                Vos factures
              </CardTitle>
              <FileText size={20} className="text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {detailsLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : detailsError ? (
                <DataFetchError message={detailsError} onRetry={retry} />
              ) : details?.invoices.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">Vos 20 dernières factures au maximum</caption>
                    <thead className="border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th scope="col" className="py-3 pr-4 font-medium">
                          Facture
                        </th>
                        <th scope="col" className="px-3 font-medium">
                          Date
                        </th>
                        <th scope="col" className="px-3 font-medium">
                          Montant
                        </th>
                        <th scope="col" className="px-3 font-medium">
                          Statut
                        </th>
                        <th scope="col">
                          <span className="sr-only">Document</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.invoices.map((invoice, index) => (
                        <tr
                          key={`${invoice.createdAt}:${index}`}
                          className="border-b border-border last:border-0"
                        >
                          <th scope="row" className="py-4 pr-4 font-medium">
                            {invoice.number ?? 'Facture'}
                          </th>
                          <td className="whitespace-nowrap px-3 text-muted-foreground">
                            {date(invoice.createdAt)}
                          </td>
                          <td className="whitespace-nowrap px-3 font-medium">
                            {money(invoice.total, invoice.currency)}
                          </td>
                          <td className="whitespace-nowrap px-3">
                            {INVOICE_STATUS[invoice.status ?? ''] ?? 'À vérifier'}
                          </td>
                          <td className="py-3 text-right">
                            {stripeDocumentUrl(invoice.pdfUrl) ? (
                              <a
                                href={stripeDocumentUrl(invoice.pdfUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Télécharger la facture ${invoice.number ?? index + 1}`}
                                className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-2 transition-all duration-200 hover:bg-accent"
                              >
                                <Download size={14} />
                                PDF
                              </a>
                            ) : stripeDocumentUrl(invoice.hostedUrl) ? (
                              <a
                                href={stripeDocumentUrl(invoice.hostedUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline"
                              >
                                Consulter
                              </a>
                            ) : (
                              'Indisponible'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-2xl bg-muted/40 p-6 text-sm text-muted-foreground">
                  Vos factures apparaîtront ici dès leur émission.
                </p>
              )}
              {details?.hasMoreInvoices && (
                <Button
                  variant="outline"
                  className="mt-4"
                  disabled={Boolean(busy)}
                  onClick={() => void openPortal('manage')}
                >
                  Voir toutes les factures
                  <ArrowUpRight size={14} />
                </Button>
              )}
            </CardContent>
          </Card>
        </section>
      )}
      <section aria-labelledby="plans-title" className="space-y-5">
        {subscribed && current && !current.canUpdatePlan && !scheduled && (
          <p className="rounded-2xl bg-muted/40 p-4 text-sm text-muted-foreground">
            Pour changer de formule ou de nombre d’établissements, écrivez à{' '}
            <a className="underline" href={`mailto:${SUPPORT}`}>
              {SUPPORT}
            </a>
            .
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="plans-title" className="text-xl font-semibold">
            Les formules
          </h2>
          <div
            role="group"
            aria-label="Cadence de facturation"
            className="inline-flex rounded-full bg-muted p-1"
          >
            {(['monthly', 'annual'] as const).map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={billing === value}
                onClick={() => setBilling(value)}
                className={cn(
                  'rounded-full px-4 py-2 text-sm transition-all duration-200',
                  billing === value
                    ? 'bg-background font-medium shadow-sm'
                    : 'text-muted-foreground',
                )}
              >
                {value === 'monthly' ? 'Mensuel' : `Annuel · −${ANNUAL_DISCOUNT_PERCENT} %`}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {PLANS.map((item, index) => {
            const slug = SLUGS[index];
            return (
              <Card
                key={slug}
                className={cn(
                  'flex min-w-0 flex-col rounded-3xl',
                  slug === plan && 'border-foreground/40',
                )}
              >
                <CardContent className="flex flex-1 flex-col gap-4 p-6">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-semibold">{item.label}</h3>
                    {slug === plan && (
                      <span className="rounded-full bg-muted px-2 py-1 text-xs">
                        Formule actuelle
                      </span>
                    )}
                  </div>
                  <p className="min-h-10 text-sm text-muted-foreground">{item.description}</p>
                  <div>
                    <p className="text-2xl font-semibold">
                      {DISPLAY_PRICE(item.price, billing === 'annual')} €
                      <span className="text-sm font-normal text-muted-foreground">/mois</span>
                    </p>
                    {billing === 'annual' && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {money(Math.round(billingAmount(item.price, true, true) * 100))} facturés
                        par an
                      </p>
                    )}
                    {item.sitePrice && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        + {DISPLAY_PRICE(item.sitePrice, billing === 'annual')} €/mois par
                        établissement supplémentaire
                      </p>
                    )}
                  </div>
                  <ul className="flex-1 space-y-2 text-sm">
                    {[
                      ...(item.inherits ? [item.inherits] : []),
                      ...item.features
                        .filter((feature) => feature.status === 'disponible')
                        .map((feature) => feature.label),
                    ]
                      .slice(0, 4)
                      .map((feature) => (
                        <li key={feature} className="flex gap-2">
                          <Check size={14} className="mt-1 shrink-0 text-muted-foreground" />
                          {feature}
                        </li>
                      ))}
                  </ul>
                  {slug === 'multi-site' && owner && !subscribed && (
                    <label className="flex items-center justify-between gap-2 text-sm">
                      Établissements
                      <input
                        aria-label="Nombre d’établissements"
                        type="number"
                        min={1}
                        max={100}
                        value={siteCount}
                        onChange={(event) =>
                          setSiteCount(
                            Math.min(100, Math.max(1, Math.trunc(Number(event.target.value)) || 1)),
                          )
                        }
                        className="w-16 rounded-lg border border-border bg-background p-2"
                      />
                    </label>
                  )}
                  {owner && !subscribed && (
                    <Button
                      variant={slug === 'pro' ? 'default' : 'outline'}
                      disabled={Boolean(busy) || detailsLoading || Boolean(detailsError) || !status}
                      onClick={() => void checkout(slug)}
                    >
                      {busy === slug ? <Loader2 size={14} className="animate-spin" /> : null}
                      Choisir {item.label}
                      <ArrowUpRight size={14} />
                    </Button>
                  )}
                  {owner && subscribed && slug !== plan && slug === 'multi-site' && (
                    <Button asChild variant="outline">
                      <a href={`mailto:${SUPPORT}`}>Nous écrire</a>
                    </Button>
                  )}
                  {owner &&
                    subscribed &&
                    current?.canUpdatePlan &&
                    slug !== plan &&
                    slug !== 'multi-site' && (
                      <Button
                        variant="outline"
                        disabled={Boolean(busy)}
                        onClick={() => void openPortal('subscription_update')}
                      >
                        Passer à {item.label}
                        <ArrowUpRight size={14} />
                      </Button>
                    )}
                </CardContent>
              </Card>
            );
          })}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {VAT_MENTION}. Le paiement annuel engage douze mois. Le montant à payer est affiché avant
          toute confirmation.
        </p>
      </section>
      {owner && details?.hasCustomer && subscribed && (
        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6 text-sm text-muted-foreground">
          <p>La résiliation prend effet à la fin de la période en cours.</p>
          <Button
            variant="ghost"
            disabled={Boolean(busy)}
            onClick={() => void openPortal('subscription_cancel')}
          >
            Gérer la résiliation
            <ArrowUpRight size={14} />
          </Button>
        </footer>
      )}
    </div>
  );
}
