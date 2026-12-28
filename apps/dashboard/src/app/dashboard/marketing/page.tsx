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
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { LaunchCampaignDialog, recipientsLabel } from './LaunchCampaignDialog';
import { channelChoices } from './offered-channels';
import { ResumeDialog, type ResumeChanges } from './ResumeDialog';
import { ServiceFillReport } from './ServiceFillReport';
import { CampaignResults, type CampaignReport } from './CampaignResults';
import { SERVICE_ENDED, serviceEnded } from './campaigns/new/campaign';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type AutomationType = 'AFTER_FIRST_HONORED' | 'DORMANT' | 'BIRTHDAY';
type MarketingChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

type AutomationConfig = {
  bodyTemplate: string;
  subject: string | null;
  timezone: string;
  delayHours?: number;
  inactiveDays?: number;
  daysBefore?: number;
  sendHour?: number;
};

type Automation = {
  id: string;
  type: AutomationType;
  channel: MarketingChannel;
  config: AutomationConfig;
  version: number;
  enabled: boolean;
  lastEvaluatedAt: string | null;
};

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

type Draft = {
  enabled: boolean;
  channel: MarketingChannel;
  bodyTemplate: string;
  subject: string;
  timezone: string;
  delayHours: string;
  inactiveDays: string;
  daysBefore: string;
  sendHour: string;
};

const AUTOMATION_META: Record<AutomationType, { title: string; description: string }> = {
  AFTER_FIRST_HONORED: {
    title: 'Après la première visite',
    description: 'Remerciez un nouveau client après une visite honorée.',
  },
  DORMANT: {
    title: 'Client dormant',
    description: 'Relancez les clients sans visite récente et sans réservation future.',
  },
  BIRTHDAY: {
    title: 'Anniversaire',
    description: 'Proposez une attention avant la date anniversaire renseignée.',
  },
};

const AUTOMATION_ORDER: AutomationType[] = ['AFTER_FIRST_HONORED', 'DORMANT', 'BIRTHDAY'];

function emptyDraft(type: AutomationType): Draft {
  return {
    enabled: false,
    channel: 'EMAIL',
    bodyTemplate:
      type === 'AFTER_FIRST_HONORED'
        ? 'Merci {{customer.firstName}} pour votre visite. À bientôt, {{restaurant.name}}. {{unsubscribeUrl}}'
        : type === 'DORMANT'
          ? 'Bonjour {{customer.firstName}}, vous nous manquez. {{unsubscribeUrl}}'
          : 'Joyeux anniversaire {{customer.firstName}} ! {{unsubscribeUrl}}',
    subject:
      type === 'AFTER_FIRST_HONORED'
        ? 'Merci pour votre visite'
        : type === 'DORMANT'
          ? 'Au plaisir de vous revoir'
          : 'Joyeux anniversaire',
    timezone: 'Europe/Paris',
    delayHours: '24',
    inactiveDays: '90',
    daysBefore: '7',
    sendHour: '10',
  };
}

function draftFromAutomation(automation: Automation): Draft {
  const config = automation.config ?? emptyDraft(automation.type);
  return {
    enabled: automation.enabled,
    channel: automation.channel,
    bodyTemplate: config.bodyTemplate ?? '',
    subject: config.subject ?? '',
    timezone: config.timezone ?? 'Europe/Paris',
    delayHours: String(config.delayHours ?? 24),
    inactiveDays: String(config.inactiveDays ?? 90),
    daysBefore: String(config.daysBefore ?? 7),
    sendHour: String(config.sendHour ?? 10),
  };
}

function formatDate(value: string | null | undefined, timeZone?: string): string {
  if (!value) return 'Jamais';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone });
}

function channelLabel(channel: MarketingChannel): string {
  return channel === 'SMS' ? 'SMS' : channel === 'EMAIL' ? 'Email' : 'WhatsApp';
}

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

/** Explication lisible d'un incident de campagne : le code interne ne dit rien au restaurateur. */
function campaignErrorLabel(code: string): string {
  const labels: Record<string, string> = {
    MARKETING_QUEUE_ENQUEUE_UNKNOWN: 'Envoi non démarré, vous pouvez réessayer',
    STALE_CLAIM_MANUAL_REVIEW: 'Vérification manuelle en cours',
    LEASE_EXPIRED: 'Envoi interrompu, reprise automatique',
    WORKER_INTERRUPTED: 'Envoi interrompu, reprise automatique',
    AUTOMATION_ALREADY_DISPATCHED: 'Campagne déjà envoyée pour cette règle',
    NO_CONTACT_OR_UNAVAILABLE: 'Aucun destinataire consentant joignable',
    LEGACY_REACTIVATION_AUDIENCE_EMPTY: 'Aucun destinataire consentant joignable',
    TARGET_SERVICE_FULL: 'Votre service est complet : les messages restants ne sont pas partis',
    CAMPAIGN_OUTSIDE_HOURS: 'Les campagnes partent entre 8 h et 20 h : relancez dans ce créneau',
    MARKETING_EMAIL_FROM_MISSING: 'L’envoi d’e-mails n’est pas encore ouvert sur votre compte',
    MARKETING_DAILY_BUDGET_EXCEEDED: 'Budget d’e-mails du jour atteint : reprogrammez l’envoi',
  };
  return labels[code] ?? 'Un incident est survenu';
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

const TIMEZONES: Array<[string, string]> = [
  ['Europe/Paris', 'Paris (métropole)'],
  ['Europe/Brussels', 'Bruxelles'],
  ['Europe/Zurich', 'Zurich'],
  ['Europe/London', 'Londres'],
  ['America/Martinique', 'Martinique'],
  ['America/Guadeloupe', 'Guadeloupe'],
  ['America/Cayenne', 'Guyane'],
  ['Indian/Reunion', 'La Réunion'],
  ['Indian/Mayotte', 'Mayotte'],
  ['Pacific/Tahiti', 'Polynésie française'],
  ['Pacific/Noumea', 'Nouvelle-Calédonie'],
];

type DraftField =
  | 'bodyTemplate'
  | 'subject'
  | 'delayHours'
  | 'inactiveDays'
  | 'daysBefore'
  | 'sendHour';
type DraftErrors = Partial<Record<DraftField, string>>;

function integerInRange(raw: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(raw.trim())) return false;
  const value = Number(raw);
  return value >= min && value <= max;
}

/** Contrôle avant l'envoi à l'API : un message en français par champ, jamais un nombre vide envoyé comme 0. */
function validateDraft(type: AutomationType, draft: Draft): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.bodyTemplate.trim()) {
    errors.bodyTemplate = 'Écrivez le message à envoyer.';
  } else if (!draft.bodyTemplate.includes('{{unsubscribeUrl}}')) {
    errors.bodyTemplate =
      'Le message doit contenir {{unsubscribeUrl}} : le lien de désinscription est obligatoire.';
  }
  if (draft.channel === 'EMAIL' && !draft.subject.trim()) {
    errors.subject = 'Indiquez un objet pour l’e-mail.';
  }
  if (type === 'AFTER_FIRST_HONORED' && !integerInRange(draft.delayHours, 0, 168)) {
    errors.delayHours = 'Entre 0 et 168 heures.';
  }
  if (type === 'DORMANT' && !integerInRange(draft.inactiveDays, 30, 365)) {
    errors.inactiveDays = 'Entre 30 et 365 jours.';
  }
  if (type === 'BIRTHDAY') {
    if (!integerInRange(draft.daysBefore, 0, 30)) errors.daysBefore = 'Entre 0 et 30 jours.';
    if (!integerInRange(draft.sendHour, 8, 19)) errors.sendHour = 'Entre 8 et 19 h.';
  }
  return errors;
}

function draftsEqual(left: Draft, right: Draft): boolean {
  return (Object.keys(left) as Array<keyof Draft>).every((key) => left[key] === right[key]);
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs font-normal text-destructive">
      {message}
    </p>
  );
}

function launchable(campaign: Campaign): boolean {
  return campaign.status === 'DRAFT' || campaign.status === 'READY';
}

export default function MarketingPage() {
  const { get, put, post, orgId } = useApi();
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [drafts, setDrafts] = useState<Record<AutomationType, Draft>>({
    AFTER_FIRST_HONORED: emptyDraft('AFTER_FIRST_HONORED'),
    DORMANT: emptyDraft('DORMANT'),
    BIRTHDAY: emptyDraft('BIRTHDAY'),
  });
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [reports, setReports] = useState<Record<string, CampaignReport>>({});
  const [providerReadiness, setProviderReadiness] = useState<ProviderReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<AutomationType | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Le chargement initial a échoué : on n'affiche ni règles par défaut, ni « 0/3 », ni liste vide.
  const [loadError, setLoadError] = useState<{ message: string; lock: FeatureLock | null } | null>(
    null,
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AutomationType, DraftErrors>>>({});
  const [editingAutomation, setEditingAutomation] = useState<AutomationType | null>(null);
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
      setDrafts((previous) => {
        const next = { ...previous };
        for (const automation of loadedAutomations)
          next[automation.type] = draftFromAutomation(automation);
        return next;
      });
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

  function updateDraft(type: AutomationType, patch: Partial<Draft>) {
    setDrafts((previous) => ({ ...previous, [type]: { ...previous[type], ...patch } }));
    setFieldErrors((previous) => ({ ...previous, [type]: undefined }));
  }

  /** Brouillon enregistré (ou valeurs de départ) : sert à repérer les modifications en attente. */
  function baselineFor(type: AutomationType): Draft {
    const saved = automations.find((automation) => automation.type === type);
    return saved ? draftFromAutomation(saved) : emptyDraft(type);
  }

  const dirtyTypes = AUTOMATION_ORDER.filter(
    (type) => !draftsEqual(drafts[type], baselineFor(type)),
  );
  const hasUnsavedChanges = dirtyTypes.length > 0;

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges]);

  /**
   * L'interrupteur agit tout de suite : activer enregistre le message affiché, couper repart du dernier
   * message enregistré, pour toujours pouvoir arrêter une règle.
   */
  function toggleAutomation(type: AutomationType, enabled: boolean) {
    if (enabled && drafts[type].channel !== 'EMAIL') {
      toast.error(
        `L’envoi par ${channelLabel(drafts[type].channel)} n’est pas encore ouvert. Passez cette règle en e-mail pour l’activer.`,
      );
      return;
    }
    void saveAutomation(type, { ...(enabled ? drafts[type] : baselineFor(type)), enabled });
  }

  async function saveAutomation(type: AutomationType, draft = drafts[type]) {
    if (loadError) return;
    const stopping = !draft.enabled && baselineFor(type).enabled;
    const problems = stopping ? {} : validateDraft(type, draft);
    setError('');
    setFieldErrors((previous) => ({ ...previous, [type]: problems }));
    if (Object.keys(problems).length > 0) {
      setEditingAutomation(type);
      return;
    }
    setSaving(type);
    const config: Record<string, unknown> = {
      bodyTemplate: draft.bodyTemplate,
      subject: draft.channel === 'EMAIL' ? draft.subject || null : null,
      timezone: draft.timezone,
    };
    if (type === 'AFTER_FIRST_HONORED') config.delayHours = Number(draft.delayHours);
    if (type === 'DORMANT') config.inactiveDays = Number(draft.inactiveDays);
    if (type === 'BIRTHDAY') {
      config.daysBefore = Number(draft.daysBefore);
      config.sendHour = Number(draft.sendHour);
    }
    try {
      const response = await put<{ data: Automation }>(`marketing/automations/${type}`, {
        enabled: draft.enabled,
        channel: draft.channel,
        config,
      });
      if (response.data) {
        setAutomations((previous) => {
          const without = previous.filter((item) => item.type !== type);
          return [...without, response.data!].sort(
            (left, right) =>
              AUTOMATION_ORDER.indexOf(left.type) - AUTOMATION_ORDER.indexOf(right.type),
          );
        });
        setDrafts((previous) => ({
          ...previous,
          [type]: stopping
            ? { ...previous[type], enabled: false }
            : draftFromAutomation(response.data!),
        }));
      }
      toast.success(
        draft.enabled === baselineFor(type).enabled
          ? 'Modifications enregistrées.'
          : draft.enabled
            ? 'Automation activée.'
            : 'Automation désactivée.',
      );
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Impossible d’enregistrer cette automation.'));
    } finally {
      setSaving(null);
    }
  }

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
        <div className="grid gap-4 xl:grid-cols-3">
          {AUTOMATION_ORDER.map((type) => {
            const draft = drafts[type];
            const saved = automations.find((automation) => automation.type === type);
            const dirty = dirtyTypes.includes(type);
            return (
              <Card key={type} className="flex flex-col">
                <CardHeader className="pb-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle className="text-base">{AUTOMATION_META[type].title}</CardTitle>
                      <CardDescription className="mt-1">
                        {AUTOMATION_META[type].description}
                      </CardDescription>
                    </div>
                    <Switch
                      checked={draft.enabled}
                      onCheckedChange={(enabled) => toggleAutomation(type, enabled)}
                      disabled={saving === type}
                      aria-label={`Activer ${AUTOMATION_META[type].title}`}
                    />
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <Button
                    size="sm"
                    variant="outline"
                    className="self-start transition-all duration-200"
                    aria-expanded={editingAutomation === type}
                    onClick={() => setEditingAutomation(editingAutomation === type ? null : type)}
                  >
                    Modifier
                  </Button>
                  {dirty && editingAutomation !== type && (
                    <p className="text-xs font-medium text-foreground">
                      Modifications non enregistrées
                    </p>
                  )}
                  {editingAutomation === type && (
                    <div className="flex flex-col gap-3">
                      {channelChoices(draft.channel).length > 1 && (
                        <label className="space-y-1 text-xs font-medium">
                          Canal
                          <select
                            value={draft.channel}
                            onChange={(event) =>
                              updateDraft(type, { channel: event.target.value as MarketingChannel })
                            }
                            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                          >
                            {channelChoices(draft.channel).map((value) => (
                              <option key={value} value={value}>
                                {channelLabel(value)}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {draft.channel === 'EMAIL' && (
                        <label className="space-y-1 text-xs font-medium">
                          Objet
                          <input
                            value={draft.subject}
                            onChange={(event) => updateDraft(type, { subject: event.target.value })}
                            placeholder="Une attention pour vous"
                            aria-invalid={Boolean(fieldErrors[type]?.subject)}
                            aria-describedby={`${type}-subject-error`}
                            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                          />
                          <FieldError
                            id={`${type}-subject-error`}
                            message={fieldErrors[type]?.subject}
                          />
                        </label>
                      )}
                      <label className="space-y-1 text-xs font-medium">
                        Message
                        <textarea
                          value={draft.bodyTemplate}
                          onChange={(event) =>
                            updateDraft(type, { bodyTemplate: event.target.value })
                          }
                          rows={4}
                          aria-invalid={Boolean(fieldErrors[type]?.bodyTemplate)}
                          aria-describedby={`${type}-body-error`}
                          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                        />
                        <FieldError
                          id={`${type}-body-error`}
                          message={fieldErrors[type]?.bodyTemplate}
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        {type === 'AFTER_FIRST_HONORED' && (
                          <label className="space-y-1 text-xs font-medium">
                            Délai (heures)
                            <input
                              type="number"
                              min={0}
                              max={168}
                              value={draft.delayHours}
                              onChange={(event) =>
                                updateDraft(type, { delayHours: event.target.value })
                              }
                              aria-invalid={Boolean(fieldErrors[type]?.delayHours)}
                              aria-describedby={`${type}-delayHours-error`}
                              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                            />
                            <FieldError
                              id={`${type}-delayHours-error`}
                              message={fieldErrors[type]?.delayHours}
                            />
                          </label>
                        )}
                        {type === 'DORMANT' && (
                          <label className="space-y-1 text-xs font-medium">
                            Inactivité (jours)
                            <input
                              type="number"
                              min={30}
                              max={365}
                              value={draft.inactiveDays}
                              onChange={(event) =>
                                updateDraft(type, { inactiveDays: event.target.value })
                              }
                              aria-invalid={Boolean(fieldErrors[type]?.inactiveDays)}
                              aria-describedby={`${type}-inactiveDays-error`}
                              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                            />
                            <FieldError
                              id={`${type}-inactiveDays-error`}
                              message={fieldErrors[type]?.inactiveDays}
                            />
                          </label>
                        )}
                        {type === 'BIRTHDAY' && (
                          <>
                            <label className="space-y-1 text-xs font-medium">
                              Jours avant
                              <input
                                type="number"
                                min={0}
                                max={30}
                                value={draft.daysBefore}
                                onChange={(event) =>
                                  updateDraft(type, { daysBefore: event.target.value })
                                }
                                aria-invalid={Boolean(fieldErrors[type]?.daysBefore)}
                                aria-describedby={`${type}-daysBefore-error`}
                                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                              />
                              <FieldError
                                id={`${type}-daysBefore-error`}
                                message={fieldErrors[type]?.daysBefore}
                              />
                            </label>
                            <label className="space-y-1 text-xs font-medium">
                              Heure locale
                              <input
                                type="number"
                                min={8}
                                max={19}
                                value={draft.sendHour}
                                onChange={(event) =>
                                  updateDraft(type, { sendHour: event.target.value })
                                }
                                aria-invalid={Boolean(fieldErrors[type]?.sendHour)}
                                aria-describedby={`${type}-sendHour-error`}
                                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                              />
                              <FieldError
                                id={`${type}-sendHour-error`}
                                message={fieldErrors[type]?.sendHour}
                              />
                            </label>
                          </>
                        )}
                        <label className="col-span-2 space-y-1 text-xs font-medium">
                          Fuseau horaire
                          <select
                            value={draft.timezone}
                            onChange={(event) =>
                              updateDraft(type, { timezone: event.target.value })
                            }
                            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                          >
                            {TIMEZONES.some(([value]) => value === draft.timezone) ? null : (
                              <option value={draft.timezone}>{draft.timezone}</option>
                            )}
                            {TIMEZONES.map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                        <span
                          className={cn(
                            'text-xs',
                            dirty ? 'font-medium text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          {dirty
                            ? 'Modifications non enregistrées'
                            : saved
                              ? saved.lastEvaluatedAt
                                ? `Exécutée le ${formatDate(saved.lastEvaluatedAt)}`
                                : 'Jamais exécutée'
                              : 'Pas encore enregistrée'}
                        </span>
                        <Button
                          size="sm"
                          variant={dirty ? 'default' : 'outline'}
                          onClick={() => void saveAutomation(type)}
                          disabled={saving === type}
                          className="transition-all duration-200"
                        >
                          {saving === type ? 'Enregistrement…' : 'Enregistrer'}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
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
