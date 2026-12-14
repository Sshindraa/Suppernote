'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { takeCampaignDraft } from '@/features/companion/campaign-draft';
import { useApi } from '@/lib/api';
import { featureLockFromError, type FeatureLock } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';
import { LaunchCampaignDialog } from '../../LaunchCampaignDialog';

type MarketingChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

type Segment = {
  id: string;
  name: string;
  definitionVersion: number;
  isSystem: boolean;
  systemDescription?: string | null;
  lastCount?: number | null;
};

type AudiencePreview = {
  channel: MarketingChannel;
  audienceVersion: number;
  candidateCount: number;
  eligibleCount: number;
  excludedByReason: Record<string, number>;
  sample: Array<{ id: string; name: string | null; isVip: boolean; inclusionReason: string }>;
};

type CampaignPreview = {
  campaign: {
    id: string;
    name: string;
    objective: string;
    channel: MarketingChannel;
    status: string;
    subject: string | null;
    bodyTemplate: string;
    scheduledAt: string | null;
    timezone: string;
  };
  audience: { captured: number; eligible: number; sampleCustomer: string | null };
  render: { subject: string | null; body: string; usedFallbackCustomer: boolean };
  usage: {
    category: 'SMS_SEGMENTS' | 'WHATSAPP_MESSAGES' | 'EMAIL_MESSAGES';
    unitsPerMessage: number;
    totalUnits: number;
    encoding: 'gsm7' | 'ucs2' | 'message';
  };
  costEstimate: {
    amount: number | string | null;
    currency: string;
    status: string;
    reason: string;
    tariffId?: string;
    pricePerUnit?: string;
  };
};

type SavedCampaign = {
  id: string;
  name: string;
  objective: string;
  channel: MarketingChannel;
  status: string;
  segmentId: string | null;
  subject: string | null;
  bodyTemplate: string;
  timezone: string;
  scheduledAt: string | null;
  audienceCount: number;
};

type Draft = {
  name: string;
  objective: string;
  channel: MarketingChannel;
  segmentId: string;
  subject: string;
  bodyTemplate: string;
  timezone: string;
};

const CHANNEL_LABELS: Record<MarketingChannel, string> = {
  SMS: 'SMS',
  EMAIL: 'Email',
  WHATSAPP: 'WhatsApp',
};

const DEFAULT_BODY: Record<MarketingChannel, string> = {
  SMS: 'Bonjour {{customer.firstName}}, réservez chez {{restaurant.name}} : {{reservationLink}} {{unsubscribeUrl}}',
  EMAIL:
    'Bonjour {{customer.firstName}},\n\nNous serions heureux de vous revoir chez {{restaurant.name}}.\nRéservez ici : {{reservationLink}}\n\n{{unsubscribeUrl}}',
  WHATSAPP:
    'Bonjour {{customer.firstName}}, vous nous manquez chez {{restaurant.name}}. Réservez ici : {{reservationLink}} {{unsubscribeUrl}}',
};

function formatEur(value: number | string | null): string {
  if (value === null) return '—';
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return '—';
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(numeric);
}

function channelUsageLabel(category: CampaignPreview['usage']['category']): string {
  if (category === 'SMS_SEGMENTS') return 'segments SMS';
  if (category === 'WHATSAPP_MESSAGES') return 'messages WhatsApp';
  return 'emails';
}

/** Motifs d'exclusion de l'aperçu d'audience, en français. */
const EXCLUSION_LABELS: Record<string, string> = {
  NO_CONTACT: 'Sans coordonnées pour ce canal',
  NO_CONSENT: 'Consentement non recueilli',
  OPTED_OUT: 'Désinscrits',
  OPTED_OUT_REGISTER: 'Désinscrits',
  FREQUENCY_CAP: 'Déjà contactés récemment',
};

function exclusionLabel(reason: string): string {
  if (reason.startsWith('SUPPRESSED:')) return 'Liste d’opposition';
  return EXCLUSION_LABELS[reason] ?? 'Autre motif';
}

function encodingLabel(encoding: CampaignPreview['usage']['encoding']): string {
  if (encoding === 'gsm7') return 'SMS standard';
  if (encoding === 'ucs2') return 'SMS avec caractères spéciaux';
  return '1 message par destinataire';
}

const MAX_BODY_LENGTH: Record<MarketingChannel, number> = {
  SMS: 918,
  WHATSAPP: 918,
  EMAIL: 10_000,
};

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

function initialDraft(): Draft {
  return {
    name: '',
    objective: '',
    channel: 'EMAIL',
    segmentId: '',
    subject: '',
    bodyTemplate: DEFAULT_BODY.EMAIL,
    timezone: 'Europe/Paris',
  };
}

// Companion met entre crochets tout ce que le gérant doit compléter ou vérifier : aucun crochet ne part.
const PENDING_PLACEHOLDER = /\[[^\]]*\]/;

/** Contrôles avant l'appel API : on dit quoi corriger plutôt que d'attendre un refus en anglais. */
function draftProblem(draft: Draft, audienceLocked: boolean): string | null {
  if (
    [draft.name, draft.objective, draft.subject, draft.bodyTemplate].some((text) =>
      PENDING_PLACEHOLDER.test(text),
    )
  ) {
    return 'Le texte contient encore un passage entre crochets, comme « [à compléter] » ou « [à vérifier] ». Complétez-le avant l’envoi.';
  }
  if (!draft.name.trim() || !draft.objective.trim() || (!audienceLocked && !draft.segmentId)) {
    return 'Renseignez le nom, l’objectif et le segment de la campagne.';
  }
  if (draft.channel === 'EMAIL' && !draft.subject.trim()) return 'Ajoutez un objet à votre e-mail.';
  if (!draft.bodyTemplate.trim()) return 'Rédigez le message de la campagne.';
  if (!draft.bodyTemplate.includes('{{unsubscribeUrl}}')) {
    return 'Gardez {{unsubscribeUrl}} dans le message : le lien de désinscription est obligatoire.';
  }
  if (draft.bodyTemplate.length > MAX_BODY_LENGTH[draft.channel]) {
    return 'Votre message dépasse la longueur autorisée pour ce canal. Raccourcissez-le.';
  }
  return null;
}

const CAMPAIGN_ERRORS: Record<string, string> = {
  SEGMENT_NOT_FOUND: 'Ce segment n’existe plus. Choisissez-en un autre.',
  AUDIENCE_TOO_LARGE:
    'Cette audience dépasse la taille maximale d’une campagne. Choisissez un segment plus restreint.',
};

function campaignErrorMessage(err: unknown, fallback: string): string {
  const message = getErrorMessage(err, fallback);
  return CAMPAIGN_ERRORS[message] ?? message;
}

export default function NewMarketingCampaignPage() {
  const router = useRouter();
  const { get, post, patch, orgId } = useApi();
  const [segments, setSegments] = useState<Segment[]>([]);
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [audience, setAudience] = useState<AudiencePreview | null>(null);
  const [campaignPreview, setCampaignPreview] = useState<CampaignPreview | null>(null);
  const [campaign, setCampaign] = useState<SavedCampaign | null>(null);
  const [savedDraft, setSavedDraft] = useState<Draft | null>(null);
  const [sendsEnabled, setSendsEnabled] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<'audience' | 'save' | 'test' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Échec du chargement des segments : séparé de `error` (actions) pour rester affiché avec son « Réessayer ».
  const [segmentsError, setSegmentsError] = useState('');
  const [lock, setLock] = useState<FeatureLock | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const generatePreview = useCallback(
    async (id: string) => {
      setAction('save');
      setPreviewFailed(false);
      try {
        const previewResponse = await post<{ data: CampaignPreview }>(
          `marketing/campaigns/${id}/preview`,
        );
        setCampaignPreview(previewResponse.data ?? null);
      } catch {
        // Le brouillon existe déjà : on ne refait jamais « Créer », on propose de relancer l'aperçu.
        setPreviewFailed(true);
        setNotice('');
      } finally {
        setAction(null);
      }
    },
    [post],
  );

  const loadSegments = useCallback(async () => {
    if (!orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setSegmentsError('');
    setLock(null);
    try {
      const id = new URLSearchParams(window.location.search).get('id');
      const [response, existing, readiness] = await Promise.all([
        get<{ data: Segment[] }>('marketing/segments'),
        id ? get<{ data: SavedCampaign }>(`marketing/campaigns/${encodeURIComponent(id)}`) : null,
        get<{ data: { sendsEnabled: boolean } }>('marketing/providers/readiness').catch(() => null),
      ]);
      // Réglage illisible : on laisse le bouton, l'API refuse avec sa propre explication.
      setSendsEnabled(readiness?.data?.sendsEnabled !== false);
      const loaded = Array.isArray(response.data) ? response.data : [];
      setSegments(loaded);
      if (existing?.data) {
        const fields = existing.data;
        const opened: Draft = {
          name: fields.name,
          objective: fields.objective,
          channel: fields.channel,
          segmentId: fields.segmentId ?? '',
          subject: fields.subject ?? '',
          bodyTemplate: fields.bodyTemplate,
          timezone: fields.timezone,
        };
        setCampaign(existing.data);
        setDraft(opened);
        setSavedDraft(opened);
        void generatePreview(existing.data.id);
      } else {
        setDraft((previous) => ({
          ...previous,
          segmentId: previous.segmentId || loaded[0]?.id || '',
        }));
      }
    } catch (err: unknown) {
      setLock(featureLockFromError(err));
      setSegmentsError(getErrorMessage(err, 'Impossible de charger les segments marketing.'));
    } finally {
      setLoading(false);
    }
  }, [get, orgId, generatePreview]);

  useEffect(() => {
    void loadSegments();
  }, [loadSegments]);

  // Brouillon rédigé par Companion : repris une fois ; le segment reste à choisir.
  useEffect(() => {
    const stored = takeCampaignDraft();
    if (!stored) return;
    setDraft((previous) => ({
      ...previous,
      name: stored.name,
      objective: stored.objective,
      channel: stored.channel,
      subject: stored.channel === 'EMAIL' ? (stored.subject ?? '') : previous.subject,
      bodyTemplate: stored.body,
    }));
  }, []);

  // Une campagne prête, ou créée pour remplir un service, garde ses destinataires et son canal.
  const audienceLocked =
    campaign !== null && (campaign.status !== 'DRAFT' || campaign.segmentId === null);
  const editable = campaign === null || ['DRAFT', 'READY'].includes(campaign.status);
  const dirty =
    savedDraft !== null &&
    (Object.keys(draft) as Array<keyof Draft>).some((key) => draft[key] !== savedDraft[key]);

  const selectedSegment = useMemo(
    () => segments.find((segment) => segment.id === draft.segmentId) ?? null,
    [draft.segmentId, segments],
  );

  function updateDraft(patch: Partial<Draft>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setNotice('');
  }

  function updateChannel(channel: MarketingChannel) {
    setDraft((previous) => ({
      ...previous,
      channel,
      // Le message rédigé par le gérant est conservé ; seul le texte par défaut suit le canal.
      bodyTemplate:
        !previous.bodyTemplate.trim() || previous.bodyTemplate === DEFAULT_BODY[previous.channel]
          ? DEFAULT_BODY[channel]
          : previous.bodyTemplate,
    }));
    setNotice('');
    setAudience(null);
    setCampaignPreview(null);
  }

  async function previewAudience() {
    if (!draft.segmentId) {
      setError('Sélectionnez un segment avant de prévisualiser l’audience.');
      return;
    }
    setAction('audience');
    setError('');
    setNotice('');
    try {
      const response = await post<AudiencePreview>('marketing/campaigns/audience-preview', {
        channel: draft.channel,
        segmentId: draft.segmentId,
        sampleLimit: 5,
      });
      setAudience(response);
    } catch (err: unknown) {
      setError(campaignErrorMessage(err, 'Impossible de calculer cette audience.'));
      setAudience(null);
    } finally {
      setAction(null);
    }
  }

  async function saveCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = draftProblem(draft, audienceLocked);
    if (problem) {
      setError(problem);
      return;
    }
    setAction('save');
    setError('');
    setNotice('');
    const content = {
      name: draft.name.trim(),
      objective: draft.objective.trim(),
      subject: draft.channel === 'EMAIL' ? draft.subject.trim() || null : null,
      bodyTemplate: draft.bodyTemplate,
      timezone: draft.timezone,
      ...(audienceLocked ? {} : { channel: draft.channel, segmentId: draft.segmentId }),
    };
    let saved: SavedCampaign;
    try {
      const response = campaign
        ? await patch<{ data: SavedCampaign }>(`marketing/campaigns/${campaign.id}`, content)
        : await post<{ data: SavedCampaign }>('marketing/campaigns', content);
      saved = response.data;
      if (!saved?.id) throw new Error('La campagne n’a pas pu être enregistrée.');
      setCampaign(saved);
      setSavedDraft(draft);
      // Recharger la page doit rouvrir cette campagne, pas en commencer une autre.
      window.history.replaceState(null, '', `?id=${encodeURIComponent(saved.id)}`);
    } catch (err: unknown) {
      setError(campaignErrorMessage(err, 'Impossible d’enregistrer cette campagne.'));
      setAction(null);
      return;
    }
    setNotice('Campagne enregistrée. Vérifiez le rendu.');
    await generatePreview(saved.id);
  }

  async function sendTest() {
    if (!campaign) return;
    setAction('test');
    try {
      const response = await post<{ data: { sentTo: string } }>(
        `marketing/campaigns/${campaign.id}/test-send`,
      );
      toast.success(`Test envoyé à ${response.data.sentTo}.`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Le message de test n’est pas parti.'));
    } finally {
      setAction(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-72 rounded-xl" />
        <Skeleton className="h-[520px] rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="-ml-3 w-fit transition-all duration-200"
        >
          <Link href="/dashboard/marketing">
            <ArrowLeft className="h-4 w-4" />
            Retour au marketing
          </Link>
        </Button>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">
          {campaign ? 'Modifier la campagne' : 'Nouvelle campagne'}
        </h1>
      </header>

      {lock && <FeatureLockCard lock={lock} feature="Campagnes" />}
      {!lock && segmentsError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none" />
            <p>{segmentsError}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="transition-all duration-200"
            onClick={() => void loadSegments()}
          >
            Réessayer
          </Button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-none" />
          <p>{error}</p>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success">
          <Check className="h-4 w-4" /> {notice}
        </div>
      )}

      <form className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]" onSubmit={saveCampaign}>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Contenu et ciblage</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!editable && (
              <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
                {campaign?.status === 'SCHEDULED'
                  ? 'Cette campagne est programmée. Déprogrammez-la pour la modifier.'
                  : 'Cette campagne ne peut plus être modifiée.'}
              </p>
            )}
            <fieldset disabled={!editable || action === 'save'} className="space-y-4 border-0 p-0">
              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-1 text-sm font-medium">
                  Nom
                  <Input
                    value={draft.name}
                    onChange={(event) => updateDraft({ name: event.target.value })}
                    placeholder="Relance déjeuner de septembre"
                    maxLength={100}
                  />
                </label>
                <label className="space-y-1 text-sm font-medium">
                  Canal
                  <select
                    aria-label="Canal"
                    disabled={audienceLocked}
                    value={draft.channel}
                    onChange={(event) => updateChannel(event.target.value as MarketingChannel)}
                    className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                  >
                    {Object.entries(CHANNEL_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {draft.channel !== 'EMAIL' && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      L’envoi de campagnes par {CHANNEL_LABELS[draft.channel]} n’est pas encore
                      ouvert.
                    </span>
                  )}
                </label>
              </div>

              <label className="block space-y-1 text-sm font-medium">
                Objectif
                <Input
                  value={draft.objective}
                  onChange={(event) => updateDraft({ objective: event.target.value })}
                  placeholder="Remplir le service du midi"
                  maxLength={120}
                />
              </label>

              <label className="block space-y-1 text-sm font-medium">
                Segment
                <select
                  aria-label="Segment"
                  disabled={audienceLocked}
                  value={draft.segmentId}
                  onChange={(event) => {
                    updateDraft({ segmentId: event.target.value });
                    setAudience(null);
                    setCampaignPreview(null);
                  }}
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                >
                  <option value="">
                    {segmentsError
                      ? 'Segments indisponibles'
                      : campaign && !campaign.segmentId
                        ? 'Clients choisis pour ce service'
                        : 'Sélectionner un segment'}
                  </option>
                  {segments.map((segment) => (
                    <option key={segment.id} value={segment.id}>
                      {segment.name}
                      {segment.isSystem ? ' · système' : ''}
                    </option>
                  ))}
                </select>
                {selectedSegment?.systemDescription && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {selectedSegment.systemDescription}
                  </span>
                )}
              </label>

              {draft.channel === 'EMAIL' && (
                <label className="block space-y-1 text-sm font-medium">
                  Objet email
                  <Input
                    value={draft.subject}
                    onChange={(event) => updateDraft({ subject: event.target.value })}
                    placeholder="Une attention pour votre prochaine visite"
                    maxLength={200}
                  />
                </label>
              )}

              <label className="block space-y-1 text-sm font-medium">
                Message
                <textarea
                  value={draft.bodyTemplate}
                  onChange={(event) => updateDraft({ bodyTemplate: event.target.value })}
                  rows={9}
                  maxLength={MAX_BODY_LENGTH[draft.channel]}
                  className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
                />
                <span className="block text-xs font-normal text-muted-foreground">
                  Variables : {'{{customer.firstName}}'}, {'{{customer.name}}'},
                  {' {{restaurant.name}}'}, {' {{reservationLink}}'}, {' {{unsubscribeUrl}}'}.
                </span>
              </label>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-1 text-sm font-medium">
                  Fuseau horaire
                  <select
                    value={draft.timezone}
                    onChange={(event) => updateDraft({ timezone: event.target.value })}
                    className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition-all duration-200 focus:ring-2 focus:ring-ring"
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

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void previewAudience()}
                  disabled={action !== null || !draft.segmentId || audienceLocked}
                  className="transition-all duration-200"
                >
                  {action === 'audience' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  Prévisualiser l’audience
                </Button>
                <Button
                  type="submit"
                  disabled={action !== null || segmentsError !== ''}
                  className="transition-all duration-200"
                >
                  {action === 'save' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  {campaign ? 'Enregistrer et prévisualiser' : 'Créer et prévisualiser'}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Rien n&apos;est envoyé à cette étape.</p>
            </fieldset>
            {campaign && (
              <Button asChild variant="outline" className="transition-all duration-200">
                <Link href="/dashboard/marketing">Voir dans Marketing</Link>
              </Button>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          {audience && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Audience calculée</CardTitle>
              </CardHeader>
              <CardContent>
                {audience ? (
                  <div className="space-y-3 text-sm">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-border bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">Clients candidats</p>
                        <p className="mt-1 text-xl font-semibold">{audience.candidateCount}</p>
                      </div>
                      <div className="rounded-lg border border-border bg-muted/30 p-3">
                        <p className="text-xs text-muted-foreground">Éligibles</p>
                        <p className="mt-1 text-xl font-semibold">{audience.eligibleCount}</p>
                      </div>
                    </div>
                    {Object.keys(audience.excludedByReason).length > 0 && (
                      <div className="space-y-1 text-xs text-muted-foreground">
                        <p className="font-medium text-foreground">Exclusions</p>
                        {Object.entries(audience.excludedByReason).map(([reason, count]) => (
                          <p key={reason} className="flex justify-between gap-2">
                            <span>{exclusionLabel(reason)}</span>
                            <strong>{count}</strong>
                          </p>
                        ))}
                      </div>
                    )}
                    {audience.sample.length > 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Exemples :{' '}
                        {audience.sample.map((item) => item.name || 'Client sans nom').join(' · ')}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Aucun client éligible sur cet aperçu.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Lancez un aperçu pour vérifier la taille et les exclusions avant de créer le
                    brouillon.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {campaignPreview && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Aperçu du message</CardTitle>
              </CardHeader>
              <CardContent>
                {campaignPreview ? (
                  <div className="space-y-3 text-sm">
                    <div className="rounded-lg border border-border bg-muted/30 p-3">
                      {campaignPreview.render.subject && (
                        <p className="mb-2 font-medium">{campaignPreview.render.subject}</p>
                      )}
                      <p className="whitespace-pre-wrap">{campaignPreview.render.body}</p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                      <Badge variant="secondary">
                        {campaignPreview.audience.eligible} destinataires
                      </Badge>
                      <Badge variant="secondary">
                        {campaignPreview.usage.totalUnits}{' '}
                        {channelUsageLabel(campaignPreview.usage.category)}
                      </Badge>
                      <Badge variant="secondary">
                        {encodingLabel(campaignPreview.usage.encoding)}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {campaignPreview.costEstimate.amount === null
                        ? 'Coût : estimation indisponible pour le moment.'
                        : `Coût fournisseur estimé : ${formatEur(campaignPreview.costEstimate.amount)} (${campaignPreview.costEstimate.pricePerUnit ?? 'tarif indisponible'} / unité).`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {campaignPreview.render.usedFallbackCustomer
                        ? 'L’aperçu utilise un client fictif, faute de client dans l’audience.'
                        : `Exemple basé sur ${campaignPreview.audience.sampleCustomer ?? 'un client de l’audience'}.`}
                    </p>
                    {campaign && editable && campaign.channel === 'EMAIL' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void sendTest()}
                          disabled={action !== null || dirty}
                          className="transition-all duration-200"
                        >
                          {action === 'test' && (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          )}
                          M’envoyer un test
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setLaunching(true)}
                          disabled={
                            action !== null ||
                            dirty ||
                            campaign.audienceCount === 0 ||
                            !sendsEnabled
                          }
                          className="transition-all duration-200"
                        >
                          Envoyer
                        </Button>
                      </div>
                    )}
                    {campaign &&
                      editable &&
                      (dirty || !sendsEnabled || campaign.channel !== 'EMAIL') && (
                        <p className="text-xs text-muted-foreground">
                          {campaign.channel !== 'EMAIL'
                            ? `L’envoi de campagnes par ${CHANNEL_LABELS[campaign.channel]} n’est pas encore ouvert.`
                            : dirty
                              ? 'Enregistrez vos modifications avant d’envoyer.'
                              : 'Les envois ne sont pas encore ouverts sur votre compte.'}
                        </p>
                      )}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}
          {previewFailed && campaign && (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                Campagne enregistrée, mais l’aperçu n’a pas pu être généré.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void generatePreview(campaign.id)}
                disabled={action !== null}
                className="transition-all duration-200"
              >
                Réessayer l’aperçu
              </Button>
            </div>
          )}
        </div>
      </form>

      {campaign && launching && (
        <LaunchCampaignDialog
          campaign={campaign}
          onClose={() => setLaunching(false)}
          onLaunched={({ id }) =>
            router.push(`/dashboard/marketing?campaign=${encodeURIComponent(id)}`)
          }
        />
      )}
    </div>
  );
}
