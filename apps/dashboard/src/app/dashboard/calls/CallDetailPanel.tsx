'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Phone,
  RotateCcw,
  UserRound,
  X,
} from 'lucide-react';
import { useApi } from '@/lib/api';
import { useSiteSelection } from '@/features/sites/site-context';
import { formatDuration, formatEUR } from '@/lib/format';
import { getErrorMessage } from '@/types/api';
import { DataFetchError } from '@/components/DataFetchError';
import { StatusBadge } from '@/components/StatusBadge';
import { VipBadge } from '@/components/reservations/VipBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  INTENT_LABELS,
  coversLabel,
  formatCompactDateTime,
  formatFullDateTime,
  formatPhoneDisplay,
  formatReservationDate,
  formatReservationSlot,
  formatTimeInZone,
} from './call-format';
import type { CallDetailMessage, CallDetailResponse, CallsPeriodKey } from './types';

export type CallDetailVariant = 'inline' | 'fullscreen';

const PERIOD_KEYS = new Set<string>(['today', 'yesterday', '7d', '30d', 'custom', 'all']);
const RESULT_VALUES = new Set<string>([
  'RESERVED',
  'INFO',
  'MESSAGE',
  'HANDOFF',
  'NO_ACTION',
  'ERROR',
  'unknown',
]);

function buildDetailContext(searchString: string): string {
  const currentParams = new URLSearchParams(searchString);
  const params = new URLSearchParams();
  params.set('context', '1');
  const rawPeriode = currentParams.get('periode');
  const periode: CallsPeriodKey =
    rawPeriode && PERIOD_KEYS.has(rawPeriode) ? (rawPeriode as CallsPeriodKey) : '7d';
  params.set('periode', periode);
  if (periode === 'custom') {
    const du = currentParams.get('du');
    const au = currentParams.get('au');
    if (du) params.set('du', du);
    if (au) params.set('au', au);
  }
  const motif = currentParams.get('motif');
  if (motif && Object.hasOwn(INTENT_LABELS, motif)) params.set('motif', motif);
  const resultat = currentParams.get('resultat');
  if (resultat && RESULT_VALUES.has(resultat)) params.set('resultat', resultat);
  for (const key of ['reservation', 'message', 'transcription', 'enregistrement'] as const) {
    if (currentParams.get(key) === '1') params.set(key, '1');
  }
  return params.toString();
}

function reservationStatusLabel(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'Réservation confirmée';
    case 'CANCELLED':
      return 'Réservation annulée';
    case 'NO_SHOW':
      return 'Réservation non honorée';
    case 'SEATED':
      return 'Réservation installée';
    default:
      return 'Réservation associée';
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    target.closest('[role="textbox"]') !== null
  );
}

function hasOpenRadixOverlay(): boolean {
  return (
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]',
    ) !== null
  );
}

/**
 * Conteneur de présentation du détail d'appel.
 * - `inline` : colonne sticky intégrée dans la grille (desktop, sans backdrop ni Dialog).
 * - `fullscreen` : surface fixe plein écran (mobile / tablette quand 2 colonnes impossibles).
 * Le contenu métier est mutualisé dans `CallDetailContent`.
 */
export function CallDetailPanel({
  callId,
  searchQuery,
  variant,
  onClose,
  onNavigate,
  onMessageChanged,
}: {
  callId: string | null;
  searchQuery: string;
  variant: CallDetailVariant;
  onClose: () => void;
  onNavigate: (callId: string, direction: 'previous' | 'next') => void;
  onMessageChanged: () => void;
}) {
  const { get, patch, siteId } = useApi();
  const { activeSite } = useSiteSelection();
  const readOnly = activeSite?.role === 'READ_ONLY';
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();

  const [result, setResult] = useState<{
    loadKey: string;
    fetchKey: string;
    data: CallDetailResponse;
  } | null>(null);
  const [failure, setFailure] = useState<{ fetchKey: string; message: string } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{
    loadKey: string;
    id: string;
    message: string;
    nextStatus: 'PENDING' | 'DONE';
  } | null>(null);
  const actionLockRef = useRef(false);
  const containerRef = useRef<HTMLElement | null>(null);

  const contextQuery = buildDetailContext(searchString);
  const trimmedSearch = searchQuery.trim();
  const loadKey = callId ? `${callId}|${contextQuery}|${trimmedSearch ? trimmedSearch : ''}` : '';
  const fetchKey = `${loadKey}|${refreshNonce}`;

  useEffect(() => {
    if (!callId) return;
    const controller = new AbortController();
    const headers = trimmedSearch
      ? { 'x-calls-query': encodeURIComponent(trimmedSearch) }
      : undefined;
    void get<CallDetailResponse>(
      `calls/${encodeURIComponent(callId)}/detail${contextQuery ? `?${contextQuery}` : ''}`,
      { signal: controller.signal, headers },
    )
      .then((payload) => {
        if (controller.signal.aborted) return;
        setResult({ loadKey, fetchKey, data: payload });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setFailure({
          fetchKey,
          message: getErrorMessage(err, 'Impossible de charger le détail de l’appel'),
        });
      });
    return () => controller.abort();
  }, [get, callId, loadKey, fetchKey, contextQuery, trimmedSearch]);

  const detail = result?.loadKey === loadKey ? result.data : null;
  const error = failure?.fetchKey === fetchKey && callId ? failure.message : null;
  const loading = Boolean(callId) && !detail && !error;
  const visibleActionError = actionError && actionError.loadKey === loadKey ? actionError : null;

  useEffect(() => {
    if (!callId) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (hasOpenRadixOverlay()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (isTypingTarget(event.target)) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const targetId =
          event.key === 'ArrowLeft' ? detail?.navigation.previousId : detail?.navigation.nextId;
        if (!targetId || loading) return;
        event.preventDefault();
        onNavigate(targetId, event.key === 'ArrowLeft' ? 'previous' : 'next');
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [callId, detail, loading, onClose, onNavigate]);

  useEffect(() => {
    if (variant === 'fullscreen' && callId) {
      containerRef.current?.focus({ preventScroll: true });
    }
  }, [variant, callId]);

  async function toggleMessage(id: string, nextStatus: 'PENDING' | 'DONE'): Promise<void> {
    if (readOnly || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyMessageId(id);
    setActionError(null);
    try {
      await patch(`calls/messages/${id}`, { status: nextStatus });
      onMessageChanged();
      setRefreshNonce((nonce) => nonce + 1);
    } catch (err: unknown) {
      setActionError({
        loadKey,
        id,
        message: getErrorMessage(err, 'Impossible de modifier le message.'),
        nextStatus,
      });
    } finally {
      actionLockRef.current = false;
      setBusyMessageId(null);
    }
  }

  if (!callId) return null;

  const timeZone = detail?.meta.timeZone ?? 'Europe/Paris';
  const navigation = detail?.navigation;

  function navigatePrevious() {
    if (!navigation?.previousId) return;
    onNavigate(navigation.previousId, 'previous');
  }

  function navigateNext() {
    if (!navigation?.nextId) return;
    onNavigate(navigation.nextId, 'next');
  }

  const navBar = (
    <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
      <div className="flex items-center gap-1">
        {variant === 'fullscreen' && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Retour à la liste"
            onClick={onClose}
            className="h-10 gap-1.5 px-2 text-sm transition-all duration-200"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Retour</span>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Appel précédent"
          disabled={!detail || loading || !navigation?.previousId}
          onClick={navigatePrevious}
          className="h-10 w-10 transition-all duration-200"
        >
          <ChevronLeft size={17} aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Appel suivant"
          disabled={!detail || loading || !navigation?.nextId}
          onClick={navigateNext}
          className="h-10 w-10 transition-all duration-200"
        >
          <ChevronRight size={17} aria-hidden="true" />
        </Button>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Fermer le détail de l’appel"
        onClick={onClose}
        className="h-10 w-10 transition-all duration-200"
      >
        <X size={17} aria-hidden="true" />
      </Button>
    </div>
  );

  const body = loading ? (
    <div className="space-y-4 p-4 sm:p-5" aria-hidden="true">
      <Skeleton className="h-9 w-2/3 rounded-lg" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-20 w-full rounded-xl" />
    </div>
  ) : !detail && error ? (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
      <h2 className="mb-3 text-lg font-semibold tracking-tight text-foreground">
        Détail de l’appel
      </h2>
      <DataFetchError
        message={error}
        onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
        retrying={false}
      />
    </div>
  ) : detail ? (
    <CallDetailContent
      detail={detail}
      timeZone={timeZone}
      siteId={siteId}
      callId={callId}
      error={error}
      onRetry={() => setRefreshNonce((nonce) => nonce + 1)}
      busyMessageId={busyMessageId}
      readOnly={readOnly}
      actionError={visibleActionError}
      onToggleMessage={(id, status) => void toggleMessage(id, status)}
      onRetryMessage={() => {
        if (visibleActionError) {
          void toggleMessage(visibleActionError.id, visibleActionError.nextStatus);
        }
      }}
    />
  ) : null;

  if (variant === 'inline') {
    return (
      <aside
        ref={(node) => {
          containerRef.current = node;
        }}
        aria-label="Détail de l’appel"
        className="sticky top-[72px] flex max-h-[calc(100vh-88px)] min-h-0 flex-col self-start overflow-hidden rounded-2xl border border-border bg-card"
      >
        {navBar}
        {body}
      </aside>
    );
  }

  return (
    <div
      ref={(node) => {
        containerRef.current = node;
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Détail de l’appel"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col bg-background outline-none"
    >
      {navBar}
      {body}
    </div>
  );
}

/**
 * Contenu métier réutilisable du détail d'appel, sans overlay ni conteneur de présentation.
 * Un seul conteneur de défilement interne, partagé entre les variantes inline et fullscreen.
 */
export function CallDetailContent({
  detail,
  timeZone,
  siteId,
  callId,
  error,
  onRetry,
  busyMessageId,
  readOnly,
  actionError,
  onToggleMessage,
  onRetryMessage,
}: {
  detail: CallDetailResponse;
  timeZone: string;
  siteId: string | undefined;
  callId: string;
  error: string | null;
  onRetry: () => void;
  busyMessageId: string | null;
  readOnly: boolean;
  actionError: { id: string; message: string } | null;
  onToggleMessage: (id: string, status: 'PENDING' | 'DONE') => void;
  onRetryMessage: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const call = detail.call;
  const client = detail.client;
  const clientName = client?.name?.trim() || null;
  const phoneDisplay = call.callerPhone ? formatPhoneDisplay(call.callerPhone) : null;
  const title = clientName ?? phoneDisplay ?? 'Appel';

  useEffect(() => {
    if (typeof scrollRef.current?.scrollTo === 'function') {
      scrollRef.current.scrollTo({ top: 0 });
    }
  }, [callId, detail.call.id]);

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-8 pt-4 sm:px-5"
      aria-busy={false}
    >
      <header>
        <div className="flex items-start gap-2">
          {clientName ? (
            <h2 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground">
              {clientName}
            </h2>
          ) : phoneDisplay && call.callerPhone ? (
            <h2 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground">
              <a
                href={`tel:${call.callerPhone}`}
                className="underline decoration-border underline-offset-4 transition-all duration-200 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {phoneDisplay}
              </a>
            </h2>
          ) : (
            <h2 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground">
              {title}
            </h2>
          )}
          <VipBadge isVip={client?.isVip} compact />
        </div>

        {clientName && call.callerPhone && (
          <a
            href={`tel:${call.callerPhone}`}
            aria-label={`Appeler le ${phoneDisplay} depuis votre téléphone`}
            title="Ouvre le téléphone de votre appareil"
            className="mt-1 inline-flex min-h-8 items-center gap-1.5 text-sm text-muted-foreground underline decoration-border underline-offset-4 transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Phone size={14} aria-hidden="true" />
            {phoneDisplay}
          </a>
        )}

        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>{formatFullDateTime(call.createdAt, timeZone)}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">Durée {formatDuration(call.durationSec)}</span>
        </p>

        {client && (
          <Link
            href={`/dashboard/customers/crm/${client.id}`}
            className="mt-2 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-foreground underline decoration-border underline-offset-4 transition-all duration-200 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Voir la fiche client
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        )}
      </header>

      {error && <DataFetchError message={error} onRetry={onRetry} retrying={false} />}

      <CallResultSection
        detail={detail}
        timeZone={timeZone}
        busyMessageId={busyMessageId}
        readOnly={readOnly}
        actionError={actionError}
        onToggleMessage={onToggleMessage}
        onRetryMessage={onRetryMessage}
      />

      {call.recordingStatus !== 'NOT_REQUESTED' && (
        <section aria-label="Enregistrement" className="space-y-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Enregistrement</h2>
          <RecordingContent call={call} timeZone={timeZone} siteId={siteId} />
        </section>
      )}

      {call.transcript?.trim() && (
        <section aria-label="Paroles du client" className="space-y-2">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Paroles du client
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Paroles de l’appelant uniquement.
            </p>
          </div>
          <div className="whitespace-pre-wrap rounded-xl border border-border bg-background p-4 text-sm leading-relaxed text-foreground">
            {call.transcript}
          </div>
        </section>
      )}

      {client && <ClientInfoBlock detail={detail} timeZone={timeZone} />}

      {detail.clientAmbiguous && !client && (
        <section aria-label="Contexte client" className="space-y-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Contexte client</h2>
          <p className="rounded-xl border border-border bg-background p-4 text-sm text-muted-foreground">
            Plusieurs fiches client partagent ce numéro ; aucune identité n’est associée
            automatiquement.
          </p>
        </section>
      )}
    </div>
  );
}

function ClientInfoBlock({ detail, timeZone }: { detail: CallDetailResponse; timeZone: string }) {
  const client = detail.client;
  const contentId = useId();
  const [open, setOpen] = useState(false);

  if (!client) return null;

  const reservation = detail.reservation;
  const nextSlot = reservation ? (reservation.startsAt ?? reservation.reservedAt) : null;
  const nextReservation =
    reservation &&
    nextSlot &&
    reservation.status !== 'CANCELLED' &&
    reservation.status !== 'NO_SHOW' &&
    new Date(nextSlot).getTime() >= new Date(detail.call.createdAt).getTime()
      ? { ...reservation, slot: nextSlot }
      : null;

  return (
    <section aria-label="Informations client" className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-border bg-background px-4 py-3 text-left transition-all duration-200 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center gap-2">
          <UserRound size={15} aria-hidden="true" className="text-muted-foreground" />
          <span className="text-sm font-semibold tracking-tight text-foreground">
            Informations client
          </span>
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cn('text-muted-foreground transition-all duration-200', open && 'rotate-180')}
        />
      </button>
      <div
        id={contentId}
        hidden={!open}
        className="space-y-3 rounded-xl border border-border bg-background p-4 text-sm"
      >
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Téléphone</dt>
            <dd className="mt-0.5">
              {client.phone ? (
                <a
                  href={`tel:${client.phone}`}
                  className="underline decoration-border underline-offset-4 transition-all duration-200 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {formatPhoneDisplay(client.phone)}
                </a>
              ) : (
                <span className="text-muted-foreground">Non renseigné</span>
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Visites</dt>
            <dd className="mt-0.5 tabular-nums font-medium">
              {client.visitSummary.visits.toLocaleString('fr-FR')}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Dernière réservation</dt>
            <dd className="mt-0.5">
              {client.visitSummary.lastVisitAt
                ? formatCompactDateTime(client.visitSummary.lastVisitAt, timeZone)
                : 'aucune'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">12 derniers mois</dt>
            <dd className="mt-0.5 tabular-nums">
              {client.visitSummary.visits365d.toLocaleString('fr-FR')} visite
              {client.visitSummary.visits365d > 1 ? 's' : ''}
              {client.visitSummary.noShows365d > 0 && (
                <span className="text-muted-foreground">
                  {' '}
                  · {client.visitSummary.noShows365d.toLocaleString('fr-FR')} absence
                  {client.visitSummary.noShows365d > 1 ? 's' : ''}
                </span>
              )}
            </dd>
          </div>
          {nextReservation && (
            <div className="col-span-2 min-w-0">
              <dt className="text-xs text-muted-foreground">Prochaine réservation</dt>
              <dd className="mt-0.5">{formatReservationSlot(nextReservation.slot, timeZone)}</dd>
            </div>
          )}
        </dl>
        {client.notes?.trim() && (
          <div className="border-t border-border pt-2">
            <p className="text-xs text-muted-foreground">Notes</p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {client.notes}
            </p>
          </div>
        )}
        {client.specialOccasion?.trim() && (
          <div className="border-t border-border pt-2">
            <p className="text-xs text-muted-foreground">Occasion particulière</p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {client.specialOccasion}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function RecordingContent({
  call,
  timeZone,
  siteId,
}: {
  call: CallDetailResponse['call'];
  timeZone: string;
  siteId: string | undefined;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  // Pause et remise à zéro de la lecture quand l'appel change ou que le panneau se ferme.
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (!audio) return;
      audio.pause();
      audio.currentTime = 0;
    };
  }, [call.id]);

  if (call.recordingStatus === 'PENDING') {
    return (
      <p className="text-sm text-muted-foreground">Traitement de l’enregistrement en cours…</p>
    );
  }
  if (call.recordingStatus === 'FAILED') {
    return <p className="text-sm text-muted-foreground">Enregistrement indisponible.</p>;
  }
  if (call.recordingStatus === 'DELETED') {
    return <p className="text-sm text-muted-foreground">Enregistrement expiré.</p>;
  }
  if (call.recordingStatus !== 'AVAILABLE') {
    return <p className="text-sm text-muted-foreground">Enregistrement indisponible.</p>;
  }
  if (!call.recordingPlayable) {
    return <p className="text-sm text-muted-foreground">Enregistrement expiré.</p>;
  }
  return (
    <div className="space-y-2">
      <audio
        key={call.id}
        ref={audioRef}
        controls
        preload="none"
        aria-label={`Réécouter l’appel du ${formatFullDateTime(call.createdAt, timeZone)}`}
        className="h-10 w-full"
        src={`/api/proxy/calls/${encodeURIComponent(call.id)}/recording${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`}
      >
        Votre navigateur ne permet pas la lecture audio.
      </audio>
      {call.recordingExpiresAt && (
        <p className="text-xs text-muted-foreground">
          Disponible jusqu’au {formatCompactDateTime(call.recordingExpiresAt, timeZone)}.
        </p>
      )}
    </div>
  );
}

function CallResultSection({
  detail,
  timeZone,
  busyMessageId,
  readOnly,
  actionError,
  onToggleMessage,
  onRetryMessage,
}: {
  detail: CallDetailResponse;
  timeZone: string;
  busyMessageId: string | null;
  readOnly: boolean;
  actionError: { id: string; message: string } | null;
  onToggleMessage: (id: string, status: 'PENDING' | 'DONE') => void;
  onRetryMessage: () => void;
}) {
  const { reservation, call, messages } = detail;
  const reservationStatus = reservation?.status;

  if (reservation) {
    const slotValue = reservation.startsAt ?? reservation.reservedAt;
    return (
      <section aria-label="Résultat de l’appel" className="space-y-2">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          Résultat de l’appel
        </h2>
        {/*
          V2 : consultation contextuelle uniquement. L’édition d’une réservation
          (formulaires, disponibilités, validations) reste hors de ce lot ; le
          parcours de modification existant reste accessible via la réservation.
        */}
        <div className="space-y-3 rounded-xl border border-border bg-background p-4">
          <p className="text-sm font-semibold text-foreground">
            {reservationStatusLabel(reservation.status)}
          </p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Date</dt>
              <dd className="mt-0.5 break-words">{formatReservationDate(slotValue, timeZone)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Heure</dt>
              <dd className="mt-0.5 tabular-nums">{formatTimeInZone(slotValue, timeZone)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Couverts</dt>
              <dd className="mt-0.5 tabular-nums">{coversLabel(reservation.partySize)}</dd>
            </div>
            {reservation.estimatedRevenue !== null &&
              reservationStatus !== 'CANCELLED' &&
              reservationStatus !== 'NO_SHOW' && (
                <div className="col-span-2 min-w-0">
                  <dt className="text-xs text-muted-foreground">Recette estimée</dt>
                  <dd className="mt-0.5 tabular-nums font-medium">
                    {formatEUR(reservation.estimatedRevenue)}
                    {reservation.confirmedRevenue !== null && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        dont {formatEUR(reservation.confirmedRevenue)} confirmés
                      </span>
                    )}
                  </dd>
                </div>
              )}
          </dl>
          <Button
            asChild
            variant="outline"
            size="sm"
            className="min-h-10 transition-all duration-200"
          >
            <Link
              href={`/dashboard/reservations?date=${encodeURIComponent(reservation.dateKey)}&reservation=${encodeURIComponent(reservation.id)}`}
            >
              Consulter la réservation
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </section>
    );
  }

  if (call.outcome === 'MESSAGE') {
    if (messages.length === 0) {
      return (
        <section aria-label="Résultat de l’appel" className="space-y-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Résultat de l’appel
          </h2>
          <div className="space-y-1 rounded-xl border border-border bg-background p-4">
            <p className="text-sm font-medium text-foreground">Message laissé</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Le contenu de ce message n’est pas disponible. Aucune demande n’est enregistrée pour
              cet appel.
            </p>
          </div>
        </section>
      );
    }
    return (
      <section aria-label="Résultat de l’appel" className="space-y-2">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          Résultat de l’appel
        </h2>
        {readOnly && (
          <p className="text-xs text-muted-foreground">
            Lecture seule : le traitement des messages est désactivé.
          </p>
        )}
        <div className="space-y-3">
          {messages.map((message) => (
            <DetailMessage
              key={message.id}
              message={message}
              fallbackPhone={call.callerPhone}
              headerName={detail.client?.name?.trim() ?? null}
              callerPhone={call.callerPhone}
              timeZone={timeZone}
              busy={busyMessageId === message.id}
              readOnly={readOnly}
              actionError={actionError?.id === message.id ? actionError.message : null}
              onToggle={() =>
                onToggleMessage(message.id, message.status === 'PENDING' ? 'DONE' : 'PENDING')
              }
              onRetry={onRetryMessage}
            />
          ))}
        </div>
      </section>
    );
  }

  const simpleResult = (() => {
    switch (call.outcome) {
      case 'INFO':
        return {
          title: 'Renseignement',
          detail: `Motif : ${INTENT_LABELS[call.intent ?? 'unknown']}`,
        };
      case 'HANDOFF':
        return {
          title: 'Appel transféré au restaurant',
          detail: call.intent ? `Motif : ${INTENT_LABELS[call.intent]}` : null,
        };
      case 'NO_ACTION':
        return { title: 'Sans suite', detail: null };
      case 'ERROR':
        return {
          title: 'Erreur de traitement',
          detail: 'La cause de l’échec n’est pas enregistrée.',
        };
      case 'RESERVED':
        return {
          title: 'Résultat indisponible',
          detail:
            'Une réservation a été annoncée pour cet appel, mais aucune réservation liée n’est disponible.',
        };
      default:
        return {
          title: 'Résultat indisponible',
          detail: 'Le résultat de cet appel n’est pas renseigné.',
        };
    }
  })();

  return (
    <section aria-label="Résultat de l’appel" className="space-y-2">
      <h2 className="text-sm font-semibold tracking-tight text-foreground">Résultat de l’appel</h2>
      <div className="space-y-1 rounded-xl border border-border bg-background p-4">
        <p className="text-sm font-medium text-foreground">{simpleResult.title}</p>
        {simpleResult.detail && (
          <p className="text-sm leading-relaxed text-muted-foreground">{simpleResult.detail}</p>
        )}
      </div>
    </section>
  );
}

function DetailMessage({
  message,
  fallbackPhone,
  headerName,
  callerPhone,
  timeZone,
  busy,
  readOnly,
  actionError,
  onToggle,
  onRetry,
}: {
  message: CallDetailMessage;
  fallbackPhone: string | null;
  headerName: string | null;
  callerPhone: string | null;
  timeZone: string;
  busy: boolean;
  readOnly: boolean;
  actionError: string | null;
  onToggle: () => void;
  onRetry: () => void;
}) {
  const messageName = message.customerName?.trim() || null;
  const messagePhone = message.customerPhone?.trim() || null;
  const phone = messagePhone || fallbackPhone?.trim() || null;
  const pending = message.status === 'PENDING';
  const sameName =
    Boolean(messageName && headerName) &&
    messageName?.toLocaleLowerCase('fr-FR') === headerName?.toLocaleLowerCase('fr-FR');
  const showName = Boolean(messageName && !sameName);
  const samePhone = (() => {
    if (!messagePhone || !callerPhone) return false;
    const left = messagePhone.replace(/\D/g, '');
    const right = callerPhone.replace(/\D/g, '');
    return left.length > 0 && left === right;
  })();
  const showPhone = Boolean(messagePhone && !samePhone);
  return (
    <div className="space-y-3 rounded-xl border border-border bg-background p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Message laissé</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {showName ? `${messageName} · ` : ''}
            {formatCompactDateTime(message.createdAt, timeZone)}
          </p>
          {showPhone && messagePhone && (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {formatPhoneDisplay(messagePhone)}
            </p>
          )}
        </div>
        {pending ? (
          <StatusBadge level="action">En attente</StatusBadge>
        ) : (
          <span className="text-xs text-muted-foreground">Traité</span>
        )}
      </div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
        {message.content}
      </p>
      {actionError && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
        >
          <span className="min-w-0">{actionError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            disabled={busy || readOnly}
            className="min-h-10 shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            Réessayer
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {pending ? (
          <Button
            type="button"
            size="sm"
            onClick={onToggle}
            disabled={busy || readOnly}
            title={readOnly ? 'Votre rôle est en lecture seule.' : undefined}
            className="min-h-10 transition-all duration-200"
          >
            <Check size={14} aria-hidden="true" />
            {busy ? 'Enregistrement…' : 'Marquer comme traité'}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onToggle}
            disabled={busy || readOnly}
            title={readOnly ? 'Votre rôle est en lecture seule.' : undefined}
            className="min-h-10 transition-all duration-200"
          >
            <RotateCcw size={14} aria-hidden="true" />
            {busy ? 'Enregistrement…' : 'Remettre à traiter'}
          </Button>
        )}
        {phone && (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="min-h-10 transition-all duration-200"
          >
            <a
              href={`tel:${phone}`}
              aria-label={`Rappeler depuis votre téléphone (${formatPhoneDisplay(phone)})`}
              title="Ouvre le téléphone de votre appareil"
            >
              <Phone size={14} aria-hidden="true" />
              Rappeler
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}
