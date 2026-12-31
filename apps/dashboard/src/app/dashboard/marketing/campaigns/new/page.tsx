'use client';

import { staleInvitation } from '@suppernote/shared';
import { dayLabel } from '../../announce/announce';
import { StaleInvitation } from './StaleInvitation';
import { DateField } from '@/components/ui/date-field';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  Loader2,
  PenLine,
  UsersRound,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { takeCampaignDraft } from '@/features/companion/campaign-draft';
import { useSiteSelection } from '@/features/sites/site-context';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import { parisToday } from '@/lib/paris-date';
import { fromZonedInput, toZonedInput } from '@/lib/zoned-time';
import { getErrorMessage } from '@/types/api';
import { groupName, Recipients, useAudience } from './Audience';
import { ChannelPicker, MessageEditor, MessagePreview } from './Message';
import { SavedDraft } from './SavedDraft';
import { ServicePicker } from './ServicePicker';
import { useServiceCheck } from './useServiceCheck';
import { useFreeHouse } from './useFreeHouse';
import { useSender } from '../../announce/useSender';
import { MailPreview } from '../../announce/MailPreview';
import { Selection, SelectionNotices, useSelection } from './Selection';
import { channelChoices } from '../../offered-channels';
import {
  CHANNEL_LABELS,
  GOALS,
  NO_FLOOR_PLAN,
  SERVICE_ENDED,
  TIMEZONES,
  messageProblem,
  otherDates,
  readable,
  savedService,
  serialize,
  serviceEnded,
  suggestion,
  withOptOut,
  type Goal,
  type MarketingChannel,
  type Meal,
  type SavedCampaign,
  type Service,
} from './campaign';

const steps = ['Objectif', 'Clients', 'Message', 'Vérification'];
const choices = [
  { id: 'service', icon: CalendarDays, info: 'Proposer les tables disponibles.' },
  { id: 'return', icon: UsersRound, info: 'Retrouver ceux qui ne viennent plus.' },
  { id: 'menu', icon: BookOpen, info: 'Nouvelle carte, soirée, atelier.' },
  { id: 'custom', icon: PenLine, info: 'Préparer une invitation sur mesure.' },
] as const;

type KeyParts = {
  automatic: boolean;
  channel: MarketingChannel;
  subject: string | null;
  bodyTemplate: string;
  name: string;
  objective: string;
  timezone: string;
  schedule: string;
  date: string;
  meal: Meal;
  segmentId: string | null;
  manual: boolean;
};

function keyOf(parts: KeyParts) {
  return JSON.stringify(parts);
}

export default function NewMarketingCampaignPage() {
  const { orgId } = useApi();
  return <Composer key={orgId} />;
}

function Composer() {
  const router = useRouter();
  const { get, post, patch, orgId } = useApi();
  const { activeSite } = useSiteSelection();
  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState<Goal>('service');
  const [channel, setChannel] = useState<MarketingChannel>('EMAIL');
  const [meal, setMeal] = useState<Meal>('soir');
  const [date, setDate] = useState(parisToday);
  const [eventDate, setEventDate] = useState('');
  const [manual, setManual] = useState(false);
  /** « Écrire un message libre » choisi par le gérant : jamais déduit du texte ou du public. */
  const [libre, setLibre] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [edits, setEdits] = useState<
    Partial<Record<Goal, { body?: string; subject?: string; name?: string; objective?: string }>>
  >({});
  const [timezonePick, setTimezone] = useState('');
  /** Fuseau du restaurant, tel que l'aperçu des destinataires le donne. */
  const [restaurantZone, setRestaurantZone] = useState('Europe/Paris');
  const timezone = timezonePick || restaurantZone;
  const [schedule, setSchedule] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const [campaign, setCampaign] = useState<SavedCampaign | null>(null);
  const [loadingCampaign, setLoadingCampaign] = useState(false);
  const [loadError, setLoadError] = useState<unknown>();
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isNew, setIsNew] = useState(true);
  const [created, setCreated] = useState(false);
  const [reload, setReload] = useState(0);
  const top = useRef<HTMLHeadingElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const savedRef = useRef<HTMLDivElement>(null);
  const [saveCount, setSaveCount] = useState(0);
  /** Autre service choisi pour une campagne enregistrée ; le message est à relire pour lui. */
  const [moved, setMoved] = useState<Service | null>(null);
  const [reviewed, setReviewed] = useState(false);
  /** L'e-mail composé par le serveur pour la campagne enregistrée. */
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null);

  useEffect(() => {
    if (saveCount) savedRef.current?.scrollIntoView?.({ block: 'start' });
  }, [saveCount]);

  useEffect(() => {
    if (!orgId) return;
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id) return;
    let current = true;
    setLoadingCampaign(true);
    setLoadError(undefined);
    get<{ data: SavedCampaign }>(`marketing/campaigns/${encodeURIComponent(id)}`)
      .then((response) => {
        if (!current) return;
        const existing = response.data;
        const tz = existing.timezone || 'Europe/Paris';
        const zoned = existing.scheduledAt ? toZonedInput(new Date(existing.scheduledAt), tz) : '';
        const bodyText = readable(existing.bodyTemplate);
        const subjectText = readable(existing.subject ?? '');
        setCampaign(existing);
        setIsNew(false);
        setGoal('custom');
        setManual(true);
        setChannel(existing.channel);
        setTimezone(tz);
        setSchedule(zoned);
        setSelectedId(existing.segmentId ?? '');
        setEdits({
          custom: {
            name: existing.name,
            objective: existing.objective,
            subject: existing.channel === 'EMAIL' ? subjectText : '',
            body: bodyText,
          },
        });
        setSavedKey(
          keyOf({
            automatic: false,
            channel: existing.channel,
            subject: existing.channel === 'EMAIL' ? serialize(subjectText) : null,
            bodyTemplate: withOptOut(bodyText, existing.channel),
            name: existing.name.trim(),
            objective: existing.objective.trim(),
            timezone: tz,
            schedule: zoned,
            date: parisToday(),
            meal: 'soir',
            segmentId: existing.segmentId ?? null,
            manual: true,
          }),
        );
        const asked = new URLSearchParams(window.location.search).get('step');
        setStep(serviceEnded(existing.targetServiceEnd) ? 0 : asked === 'message' ? 2 : 3);
        setRefreshKey((key) => key + 1);
      })
      .catch((err: unknown) => {
        if (current) setLoadError(err);
      })
      .finally(() => {
        if (current) setLoadingCampaign(false);
      });
    return () => {
      current = false;
    };
  }, [get, orgId, reload]);

  useEffect(() => {
    if (!orgId) return;
    // Attendre le montage définitif avant de consommer le brouillon de session (Strict Mode).
    const frame = requestAnimationFrame(() => {
      const draft = takeCampaignDraft();
      if (!draft) return;
      setEdits({
        custom: {
          name: draft.name,
          objective: draft.objective,
          body: readable(draft.body).trim(),
          subject: readable(draft.subject ?? ''),
        },
      });
      setGoal('custom');
      setLibre(draft.kind === 'libre');
      setChannel(draft.channel);
      setStep(2);
    });
    return () => cancelAnimationFrame(frame);
  }, [orgId]);

  function go(index: number) {
    setStep(index);
    setError(undefined);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView?.({ block: 'nearest' });
  }
  const fill = goal === 'service';
  // Suppernote prépare les destinataires, sauf message libre ou choix d'un groupe à la main.
  const automatic = goal !== 'custom' && !manual;
  const audience = useAudience({
    goal: goal === 'service' ? 'custom' : goal,
    date,
    meal,
    channel,
    selectedId,
    active: step > 0 && !campaign && !automatic,
    listOnly: true,
  });
  const saved = savedService(campaign?.targetServiceStart);
  const target: Service | null = campaign
    ? (moved ?? saved)
    : fill
      ? { date, service: meal }
      : goal === 'menu' && eventDate
        ? { date: eventDate, service: meal }
        : null;
  const selection = useSelection({
    goal: !automatic
      ? 'group'
      : goal === 'menu'
        ? 'occasion'
        : goal === 'return'
          ? 'return'
          : 'service',
    target,
    segmentId: automatic ? undefined : audience.segment?.id,
    channel,
    // Une date indicative sert à juger la sélection ; sans elle, le serveur prend le prochain créneau.
    sendAt: (schedule && fromZonedInput(schedule, timezone)?.toISOString()) || null,
    active: step > 0 && !campaign,
  });
  const zone = selection.data?.timeZone;
  // « Aujourd'hui » est celui du restaurant, dès que son fuseau est connu.
  const today = toZonedInput(new Date(), restaurantZone).slice(0, 10);
  if (zone && zone !== restaurantZone) {
    setRestaurantZone(zone);
    const local = toZonedInput(new Date(), zone).slice(0, 10);
    if (date < local) setDate(local);
  }
  const ended = !moved && serviceEnded(campaign?.targetServiceEnd);
  const movedCheck = useServiceCheck(
    moved?.date ?? '',
    moved?.service ?? 'soir',
    !!moved && moved.date >= today,
  );
  /** Les formules que Suppernote écrit pour un service, ici et dans « Annoncer un plat ». */
  function composed({ date: day, service }: Service) {
    const label = dayLabel(day);
    return [
      suggestion('service', day, service, channel).when,
      `${label}, au ${service === 'midi' ? 'déjeuner' : 'dîner'}`,
      `${label.split(' ')[0]} ${service} :`,
    ];
  }
  function moveService(next: Service) {
    const from = target ?? next;
    const same = next.date === saved?.date && next.service === saved?.service;
    setMoved(same ? null : next);
    setReviewed(false);
    // Seules les formules écrites par Suppernote suivent le service ; le reste est au gérant.
    if (!from.date || !next.date) return;
    const fresh = composed(next);
    const follow = (text: string) =>
      composed(from).reduce((result, old, i) => result.replaceAll(old, fresh[i]!), text);
    if (follow(body) !== body || follow(subject) !== subject)
      update({ body: follow(body), subject: follow(subject) });
  }
  const template = suggestion(goal, date, meal, channel);
  const draft = edits[goal] ?? {};
  function update(patch: typeof draft) {
    setEdits((current) => ({ ...current, [goal]: { ...current[goal], ...patch } }));
    setError(undefined);
  }
  function changeService(nextDate: string, nextMeal: Meal) {
    const next = suggestion('service', nextDate, nextMeal, channel);
    update({
      body: draft.body?.replaceAll(template.when, next.when),
      subject: draft.subject?.replaceAll(template.when, next.when),
    });
    setDate(nextDate);
    setMeal(nextMeal);
  }
  const body = draft.body ?? template.body;
  const subject = draft.subject ?? template.subject;
  const name =
    draft.name ??
    (manual ? 'Invitation · ' + template.when : fill ? 'Service · ' + template.when : GOALS[goal]);
  const objective = draft.objective ?? GOALS[goal];
  const subjectValue = channel === 'EMAIL' ? serialize(subject) : null;
  const messageError = messageProblem(body, subjectValue, channel);
  // Date indicative : notée sur le brouillon, elle ne programme ni n'envoie rien.
  const scheduledAt = schedule ? fromZonedInput(schedule, timezone) : null;
  const detailsProblem =
    !name.trim() || !objective.trim() || /\[[^\]]*\]/.test(name + objective)
      ? 'Complétez le nom et l’objectif de la campagne.'
      : schedule && (!scheduledAt || toZonedInput(scheduledAt, timezone) !== schedule)
        ? 'Vérifiez la date et l’heure choisies.'
        : '';
  const locked = featureLockFromError(error);
  const loadLock = featureLockFromError(loadError);
  const dateProblem = campaign
    ? !!moved && (!moved.date || moved.date < today)
    : (fill && (!date || date < today)) || (goal === 'menu' && !!eventDate && eventDate < today);
  // Une campagne enregistrée porte son objectif ; l'écran de choix ne vaut plus pour elle.
  const goalLabel = [
    campaign ? campaign.objective : GOALS[goal],
    target &&
      (target.date
        ? new Date(target.date + 'T12:00:00').toLocaleDateString('fr-FR')
        : 'Date à préciser') +
        ' ' +
        target.service,
  ]
    .filter(Boolean)
    .join(' · ');
  // Sans plan de salle, le serveur retient une invitation qui porte un lien de réservation.
  const movedProblem =
    movedCheck !== NO_FLOOR_PLAN || serialize(body).includes('{{reservationLink}}')
      ? movedCheck
      : '';
  // Certain : l'envoi est refusé. Possible : une date de plus, à relire.
  const contradictions = campaign && target?.date ? staleInvitation({ subject, body }, target) : [];
  const stale =
    campaign && target && !contradictions.length ? otherDates(`${subject}\n${body}`, target) : [];
  const editable = campaign === null || ['DRAFT', 'READY'].includes(campaign.status);
  const audienceLocked =
    campaign !== null && (campaign.status !== 'DRAFT' || campaign.segmentId === null);
  // Un brouillon enregistré garde ses destinataires : on ne les recalcule pas en silence.
  const segmentIdValue = campaign
    ? campaign.segmentId
    : (!automatic && (audience.segment?.id || selectedId)) || null;
  const keyParts = {
    automatic,
    channel,
    subject: subjectValue,
    bodyTemplate: withOptOut(body, channel),
    name: name.trim(),
    objective: objective.trim(),
    timezone,
    schedule,
    date,
    meal,
    segmentId: segmentIdValue,
    manual,
  };
  const currentKey = keyOf(keyParts);
  const dirty = savedKey !== null && (savedKey !== currentKey || !!moved);
  const audienceOk = campaign ? true : selection.ready;
  const mine = useFreeHouse({
    libre: libre && goal === 'custom' && channel === 'EMAIL' && !campaign && step > 0,
    saved: channel === 'EMAIL' ? campaign?.house : null,
    subject,
    body,
  });
  // Le pied de l'e-mail habillé porte l'adresse : elle se lit seulement quand il y en a un.
  const sender = useSender(activeSite?.name, !!mine.snapshot);
  const canSave =
    !mine.pending &&
    editable &&
    !dateProblem &&
    !movedProblem &&
    // Une contradiction s'enregistre sans relecture : elle bloque l'envoi, pas le brouillon.
    (!moved || reviewed || contradictions.length > 0) &&
    !saving &&
    !messageError &&
    !detailsProblem &&
    !locked &&
    audienceOk;
  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(undefined);
    const message = { channel, subject: subjectValue, bodyTemplate: withOptOut(body, channel) };
    const content = {
      channel,
      subject: message.subject,
      bodyTemplate: message.bodyTemplate,
      name: name.trim(),
      objective: objective.trim(),
      timezone,
      scheduledAt: scheduledAt?.toISOString() ?? null,
      segmentId: segmentIdValue,
    };
    try {
      let next: SavedCampaign;
      if (!campaign) {
        const { data } = await post<{
          data: Partial<SavedCampaign> & { id: string; dropped?: number };
        }>('marketing/recipients/draft', {
          ...content,
          segmentId: undefined,
          ...selection.request,
          recipients: selection.ids,
          ...mine.request,
        });
        if (!data?.id) throw new Error();
        if (data.dropped) {
          toast.info(
            data.dropped > 1
              ? `${data.dropped} clients ont été écartés depuis l’aperçu (réservation ou invitation).`
              : 'Un client a été écarté depuis l’aperçu (réservation ou invitation).',
          );
        }
        next = {
          id: data.id,
          name: content.name,
          objective: content.objective,
          channel,
          status: data.status ?? 'DRAFT',
          segmentId: null,
          subject: message.subject,
          bodyTemplate: message.bodyTemplate,
          timezone,
          scheduledAt: content.scheduledAt,
          audienceCount: data.audienceCount ?? selection.count,
          targetServiceStart: data.targetServiceStart,
          targetServiceEnd: data.targetServiceEnd,
          house: mine.snapshot,
        };
      } else {
        const { channel: _channel, segmentId: _segmentId, ...withoutAudience } = content;
        const { data } = await patch<{ data: Partial<SavedCampaign> }>(
          `marketing/campaigns/${campaign.id}`,
          {
            ...(audienceLocked ? withoutAudience : content),
            ...(moved && { targetService: moved, contentReviewed: true }),
          },
        );
        next = {
          ...campaign,
          ...(data ?? {}),
          name: content.name,
          objective: content.objective,
          channel: content.channel,
          subject: content.subject,
          bodyTemplate: content.bodyTemplate,
          timezone: content.timezone,
          scheduledAt: content.scheduledAt,
          segmentId: content.segmentId,
          status: data?.status ?? campaign.status,
          audienceCount: data?.audienceCount ?? campaign.audienceCount,
          house: mine.snapshot,
        };
      }
      setCampaign(next);
      setMoved(null);
      setReviewed(false);
      setMail(null);
      if (!campaign) setCreated(true);
      setSavedKey(keyOf({ ...keyParts, segmentId: next.segmentId }));
      setRefreshKey((key) => key + 1);
      if (isNew) {
        setIsNew(false);
        window.history.replaceState(null, '', `?id=${encodeURIComponent(next.id)}`);
      }
      setSaveCount((count) => count + 1);
    } catch (err) {
      // La saisie reste ; l'aperçu reprend la présentation du moment, à relire avant d'enregistrer.
      if (err instanceof ApiError && err.code === 'HOUSE_CHANGED') mine.reload();
      setError(err);
    } finally {
      setSaving(false);
    }
  }
  const messageProps = { channel, body, subject };

  if (loadingCampaign) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-72 rounded-xl" />
        <Skeleton className="h-[520px] rounded-2xl" />
      </div>
    );
  }
  if (loadLock) {
    return (
      <div className="space-y-6">
        <FeatureLockCard feature="Campagnes" lock={loadLock} />
      </div>
    );
  }
  if (loadError) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
      >
        <p>{getErrorMessage(loadError, 'Impossible de charger cette campagne.')}</p>
        <Button variant="outline" size="sm" onClick={() => setReload((n) => n + 1)}>
          Réessayer
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 pb-8">
      <header className="flex items-center gap-3">
        <Button asChild variant="outline" size="icon" className="rounded-full">
          <Link
            href={
              campaign
                ? `/dashboard/marketing?campaign=${encodeURIComponent(campaign.id)}`
                : '/dashboard/marketing'
            }
            aria-label="Retour aux campagnes"
          >
            <ArrowLeft />
          </Link>
        </Button>
        <h1
          ref={top}
          tabIndex={-1}
          className="scroll-mt-28 text-xl font-semibold tracking-tight outline-none sm:text-2xl"
        >
          {campaign ? 'Modifier la campagne' : 'Nouvelle campagne'}
        </h1>
      </header>
      {locked && <FeatureLockCard feature="Campagnes" lock={locked} />}
      {!editable && (
        <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
          {campaign?.status === 'SCHEDULED'
            ? 'Cette campagne est programmée. Déprogrammez-la pour la modifier.'
            : 'Cette campagne ne peut plus être modifiée.'}
        </p>
      )}
      <nav aria-label="Étapes de création" className="grid grid-cols-4 border-b border-border">
        {steps.map((label, index) => (
          <button
            key={label}
            disabled={saving}
            onClick={() => go(index)}
            aria-current={step === index ? 'step' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-1 border-b-2 pb-3 text-xs font-medium transition-all duration-200 sm:flex-row sm:gap-2 sm:text-sm',
              step === index
                ? 'border-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'grid size-6 place-items-center rounded-full text-xs',
                step === index ? 'bg-primary text-primary-foreground' : 'bg-muted',
              )}
            >
              {index + 1}
            </span>
            {label}
          </button>
        ))}
      </nav>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-8">
        <section className="min-w-0 space-y-4">
          <h2 className="text-lg font-semibold sm:text-xl">
            {
              [
                'Que souhaitez-vous faire ?',
                'À qui écrire ?',
                'Que souhaitez-vous dire ?',
                'Vérifiez votre campagne',
              ][step]
            }
          </h2>
          {step === 0 &&
            (campaign ? (
              <div className="space-y-4">
                <p className="font-medium">{goalLabel}</p>
                {ended && <p role="status">{SERVICE_ENDED}</p>}
                {saved && target && editable ? (
                  <ServicePicker min={today} value={target} onChange={moveService} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    L’objectif de ce brouillon est enregistré. Pour en choisir un autre, préparez
                    une nouvelle campagne.
                  </p>
                )}
                {dateProblem && <p role="alert">Choisissez une date à partir d’aujourd’hui.</p>}
                {movedProblem && (
                  <p role="alert" className="text-sm text-destructive-text">
                    {movedProblem}
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
                  {choices.map(({ id, icon: Icon, info }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={goal === id}
                      onClick={() => {
                        if (goal !== id) {
                          setGoal(id);
                          setLibre(id === 'custom');
                          setManual(false);
                          setSelectedId('');
                          setSchedule('');
                        }
                      }}
                      className={cn(
                        'relative flex items-center gap-3 rounded-xl border p-3 pr-9 text-left transition-all duration-200 sm:flex-col sm:items-start sm:justify-start sm:gap-2 sm:p-4',
                        goal === id
                          ? 'border-foreground bg-muted/60'
                          : 'border-border bg-card hover:border-foreground/50',
                      )}
                    >
                      <Icon className="size-5 shrink-0" />
                      {goal === id && (
                        <span className="absolute right-3 top-3 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-3.5" />
                        </span>
                      )}
                      <span className="block">
                        <span className="block text-sm font-semibold sm:text-base">
                          {GOALS[id]}
                        </span>
                        <span className="mt-1 hidden text-sm text-muted-foreground sm:block">
                          {info}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
                {(fill || goal === 'menu') && (
                  <ServicePicker
                    clearable
                    label={fill ? 'Date du service' : 'Date (facultatif)'}
                    min={today}
                    value={{ date: fill ? date : eventDate, service: meal }}
                    onChange={(next) => {
                      if (fill) return changeService(next.date, next.service);
                      setEventDate(next.date);
                      setMeal(next.service);
                    }}
                  />
                )}
                {dateProblem && <p role="alert">Choisissez une date à partir d’aujourd’hui.</p>}
              </>
            ))}
          {step < 3 && channelChoices(channel).length > 1 && (
            <div className="space-y-2">
              {step === 0 && <p className="text-sm font-medium">Mode de contact</p>}
              <ChannelPicker
                channel={channel}
                onChange={setChannel}
                choices={channelChoices(channel)}
              />
            </div>
          )}
          {step === 1 &&
            (campaign ? (
              <p className="text-sm text-muted-foreground">
                Les destinataires de ce brouillon sont enregistrés. Au départ, ceux qui ont réservé,
                se sont désinscrits ou viennent d’être invités sont écartés ; personne n’est ajouté.
                Pour en choisir d’autres, préparez une nouvelle campagne.
              </p>
            ) : (
              <>
                {manual && (
                  <div className="space-y-2 text-sm">
                    <p>Vous choisissez le groupe. Les places ne sont pas vérifiées.</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setManual(false);
                        setSelectedId('');
                      }}
                    >
                      Revenir à la sélection de Suppernote
                    </Button>
                  </div>
                )}
                {!automatic && (
                  <Recipients audience={audience} fill={false} onSelect={setSelectedId} />
                )}
                <Selection
                  selection={selection}
                  chooseLabel={
                    fill && selection.failed
                      ? 'Choisir un groupe sans vérifier les places'
                      : 'Choisir un groupe moi-même'
                  }
                  onChooseGroup={automatic ? () => setManual(true) : undefined}
                />
              </>
            ))}
          {step === 2 && (
            <>
              <MessageEditor
                {...messageProps}
                setBody={(value) => update({ body: value })}
                setSubject={(value) => update({ subject: value })}
              />
              {messageError && (
                <p className="text-sm text-muted-foreground" role="status">
                  {messageError}
                </p>
              )}
              <StaleInvitation found={contradictions} />
              <StaleDates found={stale} />
            </>
          )}
          {step >= 2 && mine.snapshot && !mine.snapshot.headline && subject && (
            <p role="status" className="text-sm text-muted-foreground">
              Objet long ou personnalisé : il part en entier, sans grand titre dans l’e-mail.
            </p>
          )}
          {step >= 2 && mine.offline && body.includes('«Lien de réservation»') && (
            <p role="status" className="text-sm text-muted-foreground">
              Votre page de réservation n’est pas en ligne : cet e-mail ne partira pas tant que le
              bouton ne mène nulle part. Vous pouvez l’enregistrer, ou retirer le lien.
            </p>
          )}
          {step === 3 && (
            <fieldset disabled={saving || !editable} className="min-w-0 space-y-4">
              <div className="divide-y divide-border rounded-xl border border-border px-4">
                {[
                  goalLabel,
                  campaign
                    ? 'Destinataires enregistrés'
                    : selection.ready
                      ? [
                          !automatic && audience.segment && groupName(audience.segment),
                          `${selection.count} ${selection.count > 1 ? 'clients sélectionnés' : 'client sélectionné'}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : 'Choisir les clients',
                  CHANNEL_LABELS[channel],
                ].map((value, index) => (
                  <div key={index} className="flex items-center justify-between gap-2 py-3 text-sm">
                    <span className="min-w-0 break-words">{value}</span>
                    <Button
                      variant="link"
                      size="sm"
                      aria-label={'Modifier · ' + steps[index]}
                      onClick={() => go(index)}
                    >
                      Modifier
                    </Button>
                  </div>
                ))}
              </div>
              {audienceLocked && campaign && (
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <label className="block space-y-1 font-medium">
                    Canal
                    <select
                      aria-label="Canal"
                      disabled
                      value={channel}
                      className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm opacity-70"
                    >
                      {Object.entries(CHANNEL_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1 font-medium">
                    Segment
                    <select
                      aria-label="Segment"
                      disabled
                      value={campaign.segmentId ?? ''}
                      className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm opacity-70"
                    >
                      <option value={campaign.segmentId ?? ''}>Destinataires enregistrés</option>
                    </select>
                  </label>
                </div>
              )}
              {manual && !audienceLocked && (
                <p className="text-sm">
                  Groupe choisi manuellement. Les places du service ne sont pas vérifiées.
                </p>
              )}
              {dateProblem && <p role="alert">Choisissez une date à partir d’aujourd’hui.</p>}
              {!campaign &&
                (selection.ready ? (
                  <SelectionNotices selection={selection} />
                ) : (
                  <>
                    {!automatic && <Recipients audience={audience} fill={false} />}
                    <Selection selection={selection} />
                  </>
                ))}
              <details open={detailsProblem ? true : undefined} className="space-y-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  Nom interne et date indicative
                </summary>
                <label className="block">
                  Nom de la campagne
                  <Input
                    className="mt-1"
                    value={name}
                    placeholder="Relance déjeuner de septembre"
                    maxLength={100}
                    onChange={(event) => update({ name: event.target.value })}
                  />
                </label>
                <label className="block">
                  Objectif interne
                  <Input
                    className="mt-1"
                    value={objective}
                    placeholder="Remplir le service du midi"
                    maxLength={120}
                    onChange={(event) => update({ objective: event.target.value })}
                  />
                </label>
                <label className="block">
                  Date indicative
                  <DateField
                    clearable
                    withTime
                    value={schedule}
                    className="mt-1"
                    onChange={(next) => setSchedule(next)}
                  />
                </label>
                <label className="block">
                  Fuseau horaire
                  <select
                    value={timezone}
                    onChange={(event) => setTimezone(event.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 transition-all duration-200"
                  >
                    {TIMEZONES.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </details>
              {campaign && (
                <>
                  {ended && <p role="status">{SERVICE_ENDED}</p>}
                  <StaleInvitation found={contradictions} />
                  <StaleDates found={stale} />
                  {movedProblem && (
                    <p role="alert" className="text-sm text-destructive-text">
                      {movedProblem}
                    </p>
                  )}
                  {moved && !contradictions.length && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-primary"
                        checked={reviewed}
                        onChange={(event) => setReviewed(event.target.checked)}
                      />
                      J’ai relu le message pour ce service.
                    </label>
                  )}
                </>
              )}
              {(messageError || detailsProblem) && (
                <p role="alert" className="text-sm text-destructive">
                  {messageError || detailsProblem}
                </p>
              )}
              <p className="text-sm text-muted-foreground">
                Vous enregistrez un brouillon. La date indicative sert à juger la sélection : elle
                ne programme aucun envoi.
              </p>
              {locked ? (
                <FeatureLockCard feature="Campagnes" lock={locked} />
              ) : (
                !!error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error instanceof ApiError &&
                    (error.code?.startsWith('SELECTION_') || error.code === 'HOUSE_CHANGED')
                      ? error.message
                      : error instanceof ApiError && error.code === 'TARGET_SERVICE_ENDED'
                        ? 'Ce service est passé. Choisissez-en un autre.'
                        : getErrorMessage(error, '') === 'SEGMENT_NOT_FOUND'
                          ? 'Ce groupe n’existe plus. Choisissez-en un autre.'
                          : getErrorMessage(error, '') === 'AUDIENCE_TOO_LARGE'
                            ? 'Choisissez un groupe plus restreint.'
                            : 'Impossible d’enregistrer le brouillon. Vérifiez vos choix et réessayez.'}
                  </p>
                )
              )}
            </fieldset>
          )}
          {step >= 2 && (
            <Button
              variant="link"
              className="h-auto p-0 lg:hidden"
              onClick={() => {
                previewRef.current?.focus({ preventScroll: true });
                previewRef.current?.scrollIntoView?.({ block: 'start' });
              }}
            >
              Voir l’aperçu
            </Button>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            {step > 0 && (
              <Button
                variant="ghost"
                aria-label="Retour"
                className="px-2"
                disabled={saving}
                onClick={() => go(step - 1)}
              >
                <ArrowLeft />
                <span className="hidden sm:inline">Retour</span>
              </Button>
            )}
            {step < 3 ? (
              <Button
                size="lg"
                className="ml-auto rounded-full px-5"
                disabled={(step === 0 && dateProblem) || (step === 2 && !!messageError)}
                onClick={() => go(step + 1)}
              >
                {
                  [
                    fill ? 'Voir les destinataires' : 'Choisir les clients',
                    'Rédiger le message',
                    'Vérifier la campagne',
                  ][step]
                }
                <ArrowRight />
              </Button>
            ) : (
              <Button
                size="lg"
                className="ml-auto rounded-full px-5"
                disabled={!canSave}
                onClick={save}
              >
                {saving && <Loader2 className="animate-spin" />}
                {campaign ? 'Enregistrer et prévisualiser' : 'Enregistrer le brouillon'}
              </Button>
            )}
          </div>
          {campaign && step === 3 && (
            <div ref={savedRef} className="scroll-mt-28">
              <SavedDraft
                id={campaign.id}
                campaign={campaign}
                editable={editable}
                dirty={dirty}
                ended={ended}
                onChooseService={() => go(0)}
                onCorrect={() => go(2)}
                onMail={setMail}
                refreshKey={refreshKey}
                newDraft={created || isNew}
              />
            </div>
          )}
        </section>
        <div className="min-w-0 scroll-mt-24 outline-none" ref={previewRef} tabIndex={-1}>
          {step === 3 && !dirty && mail ? (
            <MailPreview {...mail} composed />
          ) : (
            <MessagePreview {...messageProps} sender={sender} house={mine.snapshot} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Repères du texte qui ne vont pas avec le service annoncé : à relire, jamais corrigés d'office. */
function StaleDates({ found }: { found: string[] }) {
  if (!found.length) return null;
  return (
    <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
      Le message cite encore : {found.join(', ')}. Vérifiez que cela correspond au service annoncé.
    </p>
  );
}
