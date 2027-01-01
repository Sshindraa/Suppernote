'use client';

import type { staleInvitation } from '@suppernote/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { StatusBadge, type StatusLevel } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { LaunchCampaignDialog, recipientsLabel } from './LaunchCampaignDialog';
import { ResumeDialog, type ResumeChanges } from './ResumeDialog';
import { ServiceFillReport } from './ServiceFillReport';
import { Atelier } from './atelier/Atelier';
import { useStudioAccess } from './studio-access';
import { campaignErrorLabel } from './campaign-labels';
import { AutomationRules, channelLabel, formatDate, type Automation } from './Automations';
import { CampaignResults, type CampaignReport } from './CampaignResults';
import { SERVICE_ENDED, serviceEnded } from './campaigns/new/campaign';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type MarketingChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

type Campaign = {
  id: string;
  name: string;
  objective: string;
  channel: MarketingChannel;
  status: string;
  subject: string | null;
  bodyTemplate: string;
  targetServiceStart: string | null;
  targetServiceEnd?: string | null;
  /** Mentions qui contredisent le service annoncé, jugées par le serveur. */
  stale?: ReturnType<typeof staleInvitation>;
  audienceCount: number;
  acceptedCount: number;
  deliveredCount: number;
  failedCount: number;
  conversionCount: number;
  timezone?: string;
  scheduledAt: string | null;
  completedAt: string | null;
  lastErrorCode: string | null;
  updatedAt: string;
  /** Présent seulement quand l'envoi a été arrêté à cause de l'heure du service. */
  sendOutcome?: { accepted: number; toVerify: number; notSent: number };
};

type ProviderReadiness = {
  sendsEnabled: boolean;
  sendGate: { enabled: boolean; missing: string[] };
  sms: {
    configured: boolean;
    callbackConfigured: boolean;
    missing: string[];
    callbackMissing: string[];
  };
  email: {
    configured: boolean;
    callbackConfigured: boolean;
    missing: string[];
    callbackMissing: string[];
  };
  whatsapp: {
    configured: boolean;
    callbackConfigured: boolean;
    missing: string[];
    callbackMissing: string[];
  };
};

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    DRAFT: 'Brouillon',
    READY: 'Prête',
    SCHEDULED: 'Programmée',
    SENDING: 'Envoi en cours',
    SENT: 'Envoyée',
    FAILED: 'Échec',
    CANCELLED: 'Annulée',
    PAUSED: 'En pause',
  };
  return labels[status] ?? status;
}

// Niveau par sens : envoyée = terminée ; programmée ou en envoi = en cours ; prête ou en pause = action ; échec = erreur ; annulée = neutre.
function campaignStatusLevel(status: string): StatusLevel {
  if (status === 'CANCELLED') return 'neutral';
  if (status === 'SENT') return 'done';
  if (status === 'SCHEDULED' || status === 'SENDING') return 'progress';
  if (status === 'READY' || status === 'PAUSED') return 'action';
  if (status === 'FAILED') return 'error';
  return 'neutral';
}

/**
 * Statut vu par le restaurateur. Deux cas où le statut interne dit l'inverse de la réalité : une
 * campagne arrêtée parce que le service s'est rempli, et un envoi où seuls quelques messages ont échoué.
 */
function campaignState(campaign: Campaign): { label: string; level: StatusLevel } {
  if (campaign.status === 'PAUSED' && campaign.lastErrorCode === 'TARGET_SERVICE_FULL') {
    return { label: 'Service complet', level: 'done' };
  }
  if (campaign.status === 'FAILED' && campaign.acceptedCount > 0) {
    return { label: 'Envoyée en partie', level: 'action' };
  }
  return { label: statusLabel(campaign.status), level: campaignStatusLevel(campaign.status) };
}

/** Invitation arrêtée pour son service : jamais relancée, seulement reprise en brouillon. */
function serviceStop(
  campaign: Campaign,
): { message: string; counts: string | null; resumable: number } | null {
  const resumed = campaign.lastErrorCode === 'TARGET_SERVICE_RESUMED';
  if (campaign.status !== 'PAUSED' && !resumed) return null;
  const reason = {
    TARGET_SERVICE_ENDED: 'Le service est terminé.',
    TARGET_SERVICE_CLOSED: 'Le restaurant est fermé pour ce service.',
    TARGET_SERVICE_BOOKING_CLOSED: 'Les réservations pour ce service sont closes.',
    TARGET_SERVICE_FULL: 'Aucune table pour 2 personnes n’a été trouvée sur ce service.',
    TARGET_SERVICE_NO_FLOOR_PLAN:
      'Votre page de réservation ne propose aucun créneau : aucun plan de salle n’est enregistré.',
    TARGET_SERVICE_SEND_INTERRUPTED: 'L’envoi n’a pas pu se terminer après plusieurs essais.',
    CAMPAIGN_OUTSIDE_HOURS: 'Les campagnes partent entre 8 h et 20 h.',
    HOUSE_MAIL_OUTDATED: 'La date annoncée dans l’e-mail est passée ou le message a changé.',
    LIEN_HORS_LIGNE: 'Votre page de réservation n’est pas en ligne.',
    REPLY_ADDRESS_UNVERIFIED: 'Confirmez l’adresse de réponse de vos annonces dans les réglages',
    PHOTO_RIGHTS: 'La photo de cette annonce n’est plus autorisée.',
    MARKETING_DAILY_BUDGET_EXCEEDED: 'Le plafond d’e-mails marketing du jour est atteint.',
    TARGET_SERVICE_RESUMED: 'Reprise dans un nouveau brouillon.',
  }[campaign.lastErrorCode ?? ''];
  if (!reason) return null;
  const outcome = campaign.sendOutcome;
  if (!outcome) {
    return { message: `${reason} Envoi arrêté.`, counts: null, resumable: campaign.audienceCount };
  }
  const { accepted, toVerify, notSent } = outcome;
  const reached = accepted + toVerify > 0;
  const resumable = resumed ? 0 : reached ? notSent : campaign.audienceCount;
  if (accepted === 0 && toVerify === 0) {
    const item = campaign.channel === 'EMAIL' ? 'e-mail' : 'message';
    return { message: `${reason} Aucun ${item} n’a été envoyé.`, counts: null, resumable };
  }
  const s = (count: number) => (count > 1 ? 's' : '');
  return {
    resumable,
    message: resumed ? reason : `${reason} Envoi interrompu.`,
    counts: `${accepted} accepté${s(accepted)} par le fournisseur · ${toVerify} à vérifier · ${notSent} non envoyé${s(notSent)}`,
  };
}

function launchable(campaign: Campaign): boolean {
  return campaign.status === 'DRAFT' || campaign.status === 'READY';
}

function ClassicMarketing() {
  const { get, post, orgId } = useApi();
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [reports, setReports] = useState<Record<string, CampaignReport>>({});
  const [providerReadiness, setProviderReadiness] = useState<ProviderReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Le chargement initial a échoué : on n'affiche ni règles par défaut, ni « 0/3 », ni liste vide.
  const [loadError, setLoadError] = useState<{ message: string; lock: FeatureLock | null } | null>(
    null,
  );
  const [campaignToLaunch, setCampaignToLaunch] = useState<Campaign | null>(null);
  const [campaignToCancel, setCampaignToCancel] = useState<Campaign | null>(null);
  const [campaignToResume, setCampaignToResume] = useState<Campaign | null>(null);
  const [resumeError, setResumeError] = useState('');
  // Campagne créée depuis le remplissage de service : mise en évidence et amenée à l'écran.
  const [highlightedCampaign, setHighlightedCampaign] = useState<string | null>(null);

  useEffect(() => {
    setHighlightedCampaign(new URLSearchParams(window.location.search).get('campaign'));
  }, []);

  useEffect(() => {
    if (!highlightedCampaign) return;
    document.getElementById(`campaign-${highlightedCampaign}`)?.scrollIntoView({ block: 'center' });
  }, [highlightedCampaign, campaigns.length]);

  const load = useCallback(async () => {
    if (!orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setLoadError(null);
    try {
      const [automationResponse, campaignResponse, providerResponse] = await Promise.all([
        get<{ data: Automation[] }>('marketing/automations'),
        get<{ data: Campaign[] }>('marketing/campaigns?limit=20'),
        get<{ data: ProviderReadiness }>('marketing/providers/readiness').catch(() => null),
      ]);
      const loadedAutomations = Array.isArray(automationResponse.data)
        ? automationResponse.data
        : [];
      setAutomations(loadedAutomations);
      setCampaigns(Array.isArray(campaignResponse.data) ? campaignResponse.data : []);
      const readiness = providerResponse?.data;
      setProviderReadiness(
        readiness && typeof readiness.sendsEnabled === 'boolean' ? readiness : null,
      );
    } catch (err: unknown) {
      setLoadError({
        message: getErrorMessage(err, 'Impossible de charger le marketing.'),
        lock: featureLockFromError(err),
      });
    } finally {
      setLoading(false);
    }
  }, [get, orgId]);

  useEffect(() => {
    void load();
  }, [load]);

  function replaceCampaign(updated: Campaign) {
    setCampaigns((previous) => previous.map((item) => (item.id === updated.id ? updated : item)));
  }

  async function campaignAction(campaign: Campaign, operation: 'unschedule' | 'cancel') {
    setAction(`${operation}:${campaign.id}`);
    setError('');
    try {
      const response = await post<{ data: Campaign }>(
        `marketing/campaigns/${campaign.id}/${operation}`,
      );
      if (response.data) replaceCampaign(response.data);
      toast.success(operation === 'cancel' ? 'Campagne annulée.' : 'Campagne déprogrammée.');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Impossible de modifier la campagne.'));
    } finally {
      setAction(null);
    }
  }

  async function confirmCancelCampaign() {
    if (!campaignToCancel) return;
    await campaignAction(campaignToCancel, 'cancel');
    setCampaignToCancel(null);
  }

  async function resumeCampaign(source: Campaign, changes: ResumeChanges) {
    setAction(`resume:${source.id}`);
    setResumeError('');
    try {
      const { data } = await post<{ data: Campaign }>(
        `marketing/campaigns/${source.id}/resume`,
        changes,
      );
      if (!data) return;
      setCampaigns((previous) => [
        data,
        ...previous.map((item) =>
          item.id === source.id
            ? { ...item, status: 'CANCELLED', lastErrorCode: 'TARGET_SERVICE_RESUMED' }
            : item,
        ),
      ]);
      setCampaignToResume(null);
      setHighlightedCampaign(data.id);
      toast.success(
        serviceEnded(data.targetServiceEnd)
          ? 'Brouillon créé, rien n’a été envoyé. Il reste à choisir un nouveau service.'
          : 'Brouillon créé, rien n’a été envoyé.',
      );
    } catch (err: unknown) {
      setResumeError(getErrorMessage(err, 'Impossible de reprendre la campagne'));
    } finally {
      setAction(null);
    }
  }

  async function loadReport(campaignId: string) {
    setAction(`report:${campaignId}`);
    setError('');
    try {
      const response = await get<{ data: CampaignReport }>(
        `marketing/campaigns/${campaignId}/report`,
      );
      if (response.data) setReports((previous) => ({ ...previous, [campaignId]: response.data! }));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Impossible de charger le rapport'));
    } finally {
      setAction(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64 rounded-xl" />
        <div className="grid gap-4 xl:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-[410px] rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        <header>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Marketing</h1>
          </div>
        </header>
        {loadError.lock ? (
          <FeatureLockCard lock={loadError.lock} feature="Marketing" />
        ) : (
          <DataFetchError
            message={`${loadError.message} Vos règles enregistrées n’ont pas été modifiées.`}
            onRetry={() => void load()}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Marketing</h1>
          </div>
          {providerReadiness?.email.configured && (
            <p className="mt-1 text-sm text-muted-foreground">E-mail prêt</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Envois coupés ou non, l'annonce se garde en brouillon : c'est le premier geste. */}
          <Button asChild size="sm" className="transition-all duration-200">
            <Link href="/dashboard/marketing/announce">Annoncer un plat</Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="transition-all duration-200">
            <Link href="/dashboard/marketing/fill-service">Remplir un service</Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="transition-all duration-200">
            <Link href="/dashboard/marketing/campaigns/new">Nouvelle campagne</Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="transition-all duration-200">
            <Link href="/dashboard/marketing/segments">Segments</Link>
          </Button>
        </div>
      </header>

      {providerReadiness && !providerReadiness.sendsEnabled && (
        <p className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-muted-foreground">
          Envois désactivés : aucun message ne part pour l&apos;instant.
        </p>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}

      <section aria-labelledby="campaigns-title" className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="campaigns-title" className="text-lg font-semibold">
              Campagnes et résultats
            </h2>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            className="transition-all duration-200"
          >
            Actualiser
          </Button>
        </div>
        {campaigns.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
              <p className="text-sm font-medium">Aucune campagne préparée</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {campaigns.map((campaign) => {
              const report = reports[campaign.id];
              const stop = serviceStop(campaign);
              const ended = launchable(campaign) && serviceEnded(campaign.targetServiceEnd);
              const stale = (launchable(campaign) && !ended && campaign.stale) || [];
              const composer = `/dashboard/marketing/campaigns/new?id=${encodeURIComponent(campaign.id)}`;
              return (
                <Card
                  key={campaign.id}
                  id={`campaign-${campaign.id}`}
                  className={cn(highlightedCampaign === campaign.id && 'ring-2 ring-primary')}
                >
                  <CardContent className="flex flex-col gap-4 p-4 md:flex-row md:items-center md:justify-between md:p-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">{campaign.name}</p>
                        <StatusBadge
                          level={
                            stop && campaign.lastErrorCode !== 'TARGET_SERVICE_FULL'
                              ? 'neutral'
                              : campaignState(campaign).level
                          }
                        >
                          {!stop || campaign.lastErrorCode === 'TARGET_SERVICE_FULL'
                            ? campaignState(campaign).label
                            : campaign.status === 'PAUSED'
                              ? 'Arrêtée'
                              : 'Reprise'}
                        </StatusBadge>
                        <span className="text-xs text-muted-foreground">
                          {channelLabel(campaign.channel)} ·{' '}
                          {recipientsLabel(campaign.audienceCount)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {campaign.status === 'SCHEDULED' && campaign.scheduledAt
                          ? `Départ le ${formatDate(campaign.scheduledAt, campaign.timezone)}`
                          : `Mise à jour ${formatDate(campaign.updatedAt)}`}
                        {campaign.lastErrorCode && !stop
                          ? ` · ${campaignErrorLabel(campaign.lastErrorCode)}`
                          : ''}
                      </p>
                      {stop && (
                        <div className="mt-2 text-sm">
                          <p className="text-foreground">{stop.message}</p>
                          {stop.counts && (
                            <p className="mt-1 text-xs text-muted-foreground">{stop.counts}</p>
                          )}
                        </div>
                      )}
                      {!['DRAFT', 'READY', 'SCHEDULED'].includes(campaign.status) && !stop && (
                        <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
                          <span>
                            <strong className="text-foreground">{campaign.acceptedCount}</strong>{' '}
                            {campaign.acceptedCount > 1 ? 'acceptés' : 'accepté'}
                          </span>
                          {/* Sans retour du fournisseur, « 0 livré » laisserait croire à un échec. */}
                          {campaign.deliveredCount > 0 ? (
                            <span>
                              <strong className="text-foreground">{campaign.deliveredCount}</strong>{' '}
                              {campaign.deliveredCount > 1
                                ? 'livraisons confirmées'
                                : 'livraison confirmée'}
                            </span>
                          ) : (
                            campaign.acceptedCount > 0 && <span>Livraison non confirmée</span>
                          )}
                          <span>
                            <strong className="text-foreground">{campaign.failedCount}</strong>{' '}
                            {campaign.failedCount > 1 ? 'échecs' : 'échec'}
                          </span>
                          <span>
                            <strong className="text-foreground">{campaign.conversionCount}</strong>{' '}
                            {campaign.conversionCount > 1
                              ? 'réservations associées'
                              : 'réservation associée'}
                          </span>
                        </div>
                      )}
                      {ended && <p className="mt-2 text-sm">{SERVICE_ENDED}</p>}
                      {stale.length > 0 && (
                        <p className="mt-2 text-sm">
                          Envoi bloqué :{' '}
                          {[...new Set(stale.flatMap(({ mentions }) => mentions))]
                            .map((mention) => `« ${mention} »`)
                            .join(', ')}{' '}
                          ne correspond pas au service annoncé.
                        </p>
                      )}
                      {launchable(campaign) && campaign.audienceCount === 0 && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Aucun destinataire consentant pour le moment : rien à envoyer.
                        </p>
                      )}
                      {launchable(campaign) && campaign.channel !== 'EMAIL' && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          L’envoi de campagnes par {channelLabel(campaign.channel)} n’est pas encore
                          ouvert : créez-la en e-mail pour l’envoyer.
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 md:justify-end">
                      {stop && stop.resumable > 0 && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setResumeError('');
                            setCampaignToResume(campaign);
                          }}
                        >
                          Reprendre en brouillon
                        </Button>
                      )}
                      {ended ? (
                        <Button asChild size="sm" className="transition-all duration-200">
                          <Link
                            href={`/dashboard/marketing/campaigns/new?id=${encodeURIComponent(campaign.id)}`}
                          >
                            Choisir un nouveau service
                          </Link>
                        </Button>
                      ) : stale.length > 0 ? (
                        <Button asChild size="sm" className="transition-all duration-200">
                          {/* Le titre seul ne se modifie pas à l'étape Message. */}
                          <Link
                            href={
                              stale.every(({ field }) => field === 'headline')
                                ? composer
                                : `${composer}&step=message`
                            }
                          >
                            Revoir le message
                          </Link>
                        </Button>
                      ) : launchable(campaign) ? (
                        <>
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="transition-all duration-200"
                          >
                            <Link
                              href={`/dashboard/marketing/campaigns/new?id=${encodeURIComponent(campaign.id)}`}
                            >
                              Modifier
                            </Link>
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => setCampaignToLaunch(campaign)}
                            disabled={
                              campaign.audienceCount === 0 ||
                              campaign.channel !== 'EMAIL' ||
                              providerReadiness?.sendsEnabled === false
                            }
                            className="transition-all duration-200"
                          >
                            Envoyer
                          </Button>
                        </>
                      ) : campaign.status === 'SCHEDULED' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void campaignAction(campaign, 'unschedule')}
                          disabled={action === `unschedule:${campaign.id}`}
                          className="transition-all duration-200"
                        >
                          Déprogrammer
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void loadReport(campaign.id)}
                          disabled={action === `report:${campaign.id}`}
                          className="transition-all duration-200"
                        >
                          Rapport
                        </Button>
                      )}
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-9 w-9 transition-all duration-200"
                            aria-label={`Autres actions pour ${campaign.name}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem asChild>
                            <a
                              href={`/api/proxy/marketing/campaigns/${encodeURIComponent(campaign.id)}/report.csv${orgId ? `?siteId=${encodeURIComponent(orgId)}` : ''}`}
                              download
                            >
                              CSV
                            </a>
                          </DropdownMenuItem>
                          {['DRAFT', 'READY', 'SCHEDULED'].includes(campaign.status) && (
                            <DropdownMenuItem
                              disabled={action === `cancel:${campaign.id}`}
                              onSelect={() => setCampaignToCancel(campaign)}
                            >
                              Annuler la campagne
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </CardContent>
                  {report && (
                    <CardContent className="p-4 pt-0 md:p-5 md:pt-0">
                      <CampaignResults report={report} sending={campaign.status === 'SENDING'} />
                      {/* Sans clients gardés à part, il n'y a rien à comparer. */}
                      {!!report.serviceFill?.holdout.customers && (
                        <ServiceFillReport fill={report.serviceFill} />
                      )}
                    </CardContent>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="automations-title" className="space-y-3">
        <div>
          <h2 id="automations-title" className="text-lg font-semibold">
            Messages automatiques
          </h2>
        </div>
        <AutomationRules initial={automations} />
      </section>

      {campaignToResume && (
        <ResumeDialog
          campaign={campaignToResume}
          recipients={serviceStop(campaignToResume)?.resumable ?? campaignToResume.audienceCount}
          pending={action === `resume:${campaignToResume.id}`}
          error={resumeError}
          onConfirm={(changes) => void resumeCampaign(campaignToResume, changes)}
          onCancel={() => setCampaignToResume(null)}
        />
      )}

      {campaignToLaunch && (
        <LaunchCampaignDialog
          key={campaignToLaunch.id}
          campaign={campaignToLaunch}
          onClose={() => setCampaignToLaunch(null)}
          onLaunched={replaceCampaign}
        />
      )}
      <ConfirmDialog
        open={campaignToCancel !== null}
        title="Annuler cette campagne ?"
        description="Les messages non envoyés ne partiront pas. Cette action est définitive."
        confirmLabel="Annuler la campagne"
        cancelLabel="Garder la campagne"
        pending={campaignToCancel !== null && action === `cancel:${campaignToCancel.id}`}
        onConfirm={() => void confirmCancelCampaign()}
        onCancel={() => setCampaignToCancel(null)}
      />
    </div>
  );
}

/** La nouvelle page pour l'établissement pilote ; l'ancienne pour tous les autres. */
export default function MarketingPage() {
  const { orgId } = useApi();
  const studio = useStudioAccess();
  if (studio === undefined) return <Skeleton className="h-64 rounded-2xl" />;
  if (!studio) return <ClassicMarketing />;
  // Comparaison avec la disposition précédente, en développement seulement : `?v1`.
  const previous =
    process.env.NODE_ENV !== 'production' &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has('v1');
  return <Atelier key={orgId} version={previous ? 'v1' : 'v2'} />;
}
