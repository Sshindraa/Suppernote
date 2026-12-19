'use client';
import { useSearchParams } from 'next/navigation';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MoreHorizontal,
  Pencil,
  Copy,
  Archive,
  Trash2,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
  Check,
  Plus,
} from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { formatEUR } from '@/lib/format';
import { ExperienceSchedule, type ExperienceReservation, type Session } from './ExperienceSchedule';
import { SessionPlanner } from './SessionPlanner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useApi } from '@/lib/api';
import { featureLockFromError } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';

type ExperienceStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
type ExperienceAccessBlock = 'pilot' | 'plan' | null;
type ExperiencePaymentReadiness = {
  canBook: boolean;
  blocker:
    | 'pilot_closed'
    | 'restaurant_unpublished'
    | 'stripe_not_configured'
    | 'stripe_unavailable'
    | 'stripe_not_ready'
    | 'commission_not_configured'
    | null;
};

type Experience = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number;
  currency: string;
  capacity: number;
  status: ExperienceStatus;
  sessionCount: number;
  reservationCount: number;
};

type ListResponse<T> = { data?: T[] };
type MutationResponse<T> = { data?: T };

function eurosToCents(value: string): number | null {
  const match = value
    .trim()
    .replace(',', '.')
    .match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Module hors formule ou pas encore ouvert, d'après la nature de l'erreur (pas son texte). */
function getAccessBlock(err: unknown): ExperienceAccessBlock {
  const lock = featureLockFromError(err);
  if (!lock) return null;
  return lock.kind === 'not-included' ? 'plan' : 'pilot';
}

function statusLabel(status: ExperienceStatus): string {
  return {
    DRAFT: 'Brouillon',
    ACTIVE: 'Active',
    ARCHIVED: 'Archivée',
  }[status];
}

function localDateTime(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours
    ? `${hours} h${remainder ? ` ${String(remainder).padStart(2, '0')}` : ''}`
    : `${remainder} min`;
}

export default function ExperiencesPage() {
  const createRequested = useSearchParams().get('create') === '1';
  const api = useApi();
  return <ExperienceCatalog key={api.orgId} api={api} createRequested={createRequested} />;
}

function ExperienceCatalog({
  api,
  createRequested,
}: {
  api: ReturnType<typeof useApi>;
  createRequested: boolean;
}) {
  const { get, post, patch, del } = api;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const [experiences, setExperiences] = useState<Experience[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [reservations, setReservations] = useState<ExperienceReservation[]>([]);
  const [paymentReadiness, setPaymentReadiness] = useState<ExperiencePaymentReadiness | null>(null);
  const [selectedExperienceId, setSelectedExperienceId] = useState('');
  const [loading, setLoading] = useState(true);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [destructiveAction, setDestructiveAction] = useState<{
    type: 'archive' | 'delete';
    experience: Experience;
  } | null>(null);
  const [actionError, setActionError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activationError, setActivationError] = useState('');
  const [reservationError, setReservationError] = useState('');
  const [reservationToCancel, setReservationToCancel] = useState<ExperienceReservation | null>(
    null,
  );
  const [accessBlock, setAccessBlock] = useState<ExperienceAccessBlock>(null);
  const [notice, setNotice] = useState('');
  const [experienceForm, setExperienceForm] = useState({
    name: '',
    durationMinutes: '90',
    priceEuros: '0',
    capacity: '12',
  });
  const [sessionForm, setSessionForm] = useState({
    startsAt: '',
    endsAt: '',
    capacityOverride: '',
  });

  // Sélection que `load` a lui-même choisie et dont il charge les dates. Changer d’expérience, en
  // créer ou en supprimer une relance un chargement complet ; mais à l’ouverture, la sélection
  // posée par le premier chargement ne doit pas en relancer un second, identique.
  const selectionHandledByLoadRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setActivationError('');
    setError('');
    try {
      const [experienceResponse, readinessResponse] = await Promise.all([
        get<ListResponse<Experience>>('experiences?limit=100'),
        get<{ data?: ExperiencePaymentReadiness }>('experiences/payment-readiness').catch(
          () => null,
        ),
      ]);
      const nextExperiences = Array.isArray(experienceResponse.data) ? experienceResponse.data : [];
      const nextSelected =
        selectedExperienceId && nextExperiences.some((item) => item.id === selectedExperienceId)
          ? selectedExperienceId
          : (nextExperiences.find((item) => item.status === 'ACTIVE')?.id ??
            nextExperiences[0]?.id ??
            '');
      // Réservations de l'expérience choisie seulement (filtrées par le serveur) : une expérience ancienne
      // ne perd plus les siennes derrière les 100 plus récentes du restaurant.
      const [reservationResponse, sessionResponse] = nextSelected
        ? await Promise.all([
            get<ListResponse<ExperienceReservation>>(
              `experience-reservations?experienceId=${nextSelected}&limit=100`,
            ),
            get<ListResponse<Session>>(
              `experiences/${nextSelected}/sessions?status=OPEN&limit=100`,
            ),
          ])
        : [{ data: [] }, { data: [] }];
      // Les dates ouvertes sont triées de la plus ancienne à la plus récente, même après le service.
      let dates = Array.isArray(sessionResponse.data) ? sessionResponse.data : [];
      if (dates.length === 100 && Date.parse(dates[0].startsAt) <= Date.now()) {
        const from = encodeURIComponent(new Date().toISOString());
        const upcoming = await get<ListResponse<Session>>(
          `experiences/${nextSelected}/sessions?status=OPEN&limit=100&from=${from}`,
        );
        dates = upcoming.data ?? [];
      }
      selectionHandledByLoadRef.current = nextSelected;
      setExperiences(nextExperiences);
      setReservations(Array.isArray(reservationResponse.data) ? reservationResponse.data : []);
      setPaymentReadiness(readinessResponse?.data ?? null);
      setPlannerOpen(false);
      setSelectedExperienceId(nextSelected);
      setSessions(dates);
      setDataLoaded(true);
      setAccessBlock(null);
      setError('');
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Impossible de charger les expériences');
      setError(message);
      setAccessBlock(getAccessBlock(err));
      setDataLoaded(false);
      setExperiences([]);
      setSessions([]);
      setReservations([]);
      setPaymentReadiness(null);
    } finally {
      setLoading(false);
    }
  }, [get, selectedExperienceId]);

  // Le menu « Autres actions » se ferme aussi au toucher ailleurs (sur iPad, il restait ouvert par-dessus la page).
  useEffect(() => {
    function closeMenus(event: MouseEvent) {
      document
        .querySelectorAll<HTMLDetailsElement>('details[data-actions-menu][open]')
        .forEach((menu) => {
          if (!menu.contains(event.target as Node)) menu.removeAttribute('open');
        });
    }
    document.addEventListener('click', closeMenus);
    return () => document.removeEventListener('click', closeMenus);
  }, []);

  useEffect(() => {
    if (selectionHandledByLoadRef.current === selectedExperienceId) return;
    void load();
  }, [load, selectedExperienceId]);

  function openCreation() {
    setEditingId(null);
    setExperienceForm({ name: '', durationMinutes: '90', priceEuros: '0', capacity: '12' });
    setFormError('');
    setCreateOpen(true);
  }

  const createFromLink = createRequested && dataLoaded && !loading && !error && !accessBlock;
  if (createFromLink && !createOpen) openCreation();

  useEffect(() => {
    if (!createFromLink) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('create') !== '1') return;
    url.searchParams.delete('create');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [createFromLink]);

  const selectedExperience = experiences.find((item) => item.id === selectedExperienceId) ?? null;
  const upcomingSessions = sessions
    .filter(
      (session) =>
        session.experienceId === selectedExperienceId &&
        session.status === 'OPEN' &&
        Date.parse(session.startsAt) > now.getTime(),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const canDeleteSelectedExperience = Boolean(
    selectedExperience &&
    dataLoaded &&
    !loading &&
    selectedExperience.status === 'DRAFT' &&
    selectedExperience.reservationCount === 0 &&
    selectedExperience.sessionCount === sessions.length &&
    upcomingSessions.length === sessions.length,
  );
  const selectedReservations = useMemo(
    () => reservations.filter((item) => item.experienceId === selectedExperienceId),
    [reservations, selectedExperienceId],
  );
  const ready = upcomingSessions.length > 0;
  const draft = selectedExperience?.status === 'DRAFT';
  const archived = selectedExperience?.status === 'ARCHIVED';
  const tracking = selectedExperience?.status === 'ACTIVE' && ready;

  async function createExperience(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    const duration = Number(experienceForm.durationMinutes);
    if (duration < 15 || duration > 1440) {
      setFormError('La durée doit être comprise entre 15 minutes et 24 heures.');
      return;
    }
    const priceCents = eurosToCents(experienceForm.priceEuros);
    if (priceCents === null || priceCents > 1_000_000) {
      setFormError('Saisissez un prix entre 0 € et 10 000 €, avec deux décimales maximum.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const fields = {
        name: experienceForm.name.trim(),
        durationMinutes: duration,
        priceCents,
        capacity: Number(experienceForm.capacity),
      };
      const response = editingId
        ? await patch<MutationResponse<Experience>>(`experiences/${editingId}`, fields)
        : await post<MutationResponse<Experience>>('experiences', {
            ...fields,
            key: `${
              fields.name
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 48) || 'experience'
            }-${crypto.randomUUID().slice(0, 8)}`,
          });
      if (response.data) {
        const updated = response.data;
        setExperiences((current) =>
          editingId
            ? current.map((item) => (item.id === editingId ? updated : item))
            : [updated, ...current],
        );
        setSelectedExperienceId(updated.id);
      }
      setExperienceForm({
        name: '',
        durationMinutes: '90',
        priceEuros: '0',
        capacity: '12',
      });
      setCreateOpen(false);
      setNotice(
        editingId
          ? 'Expérience mise à jour.'
          : 'Expérience créée. Ajoutez maintenant une première date.',
      );
      setEditingId(null);
    } catch (err: unknown) {
      setFormError(
        getErrorMessage(
          err,
          editingId ? 'Impossible de modifier l’expérience' : 'Impossible de créer l’expérience',
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function activateExperience(experience: Experience) {
    if (
      experience.status === 'DRAFT' &&
      (loading || !upcomingSessions.some((session) => Date.parse(session.startsAt) > Date.now()))
    )
      return;
    setBusy(true);
    setActivationError('');
    setNotice('');
    try {
      const response = await patch<MutationResponse<Experience>>(`experiences/${experience.id}`, {
        status: experience.status === 'ACTIVE' ? 'DRAFT' : 'ACTIVE',
      });
      if (response.data) {
        setExperiences((current) =>
          current.map((item) => (item.id === experience.id ? response.data! : item)),
        );
      }
      setNotice(
        experience.status === 'ACTIVE' ? 'Expérience remise en brouillon.' : 'Expérience activée.',
      );
    } catch (err: unknown) {
      setActivationError(getErrorMessage(err, 'Impossible de modifier l’expérience'));
    } finally {
      setBusy(false);
    }
  }

  async function createSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedExperienceId) return;
    const start = new Date(sessionForm.startsAt);
    const end = new Date(sessionForm.endsAt);
    if (start.getTime() <= Date.now()) {
      setFormError('Choisissez une date et une heure à venir.');
      return;
    }
    if (end <= start) {
      setFormError('La fin doit être postérieure au début.');
      return;
    }
    setFormError('');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await post<MutationResponse<Session>>(
        `experiences/${selectedExperienceId}/sessions`,
        {
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          ...(sessionForm.capacityOverride
            ? { capacityOverride: Number(sessionForm.capacityOverride) }
            : {}),
        },
      );
      if (response.data) {
        const created = response.data;
        setSessions((current) => [...current, created]);
        setExperiences((current) =>
          current.map((item) =>
            item.id === selectedExperienceId
              ? { ...item, sessionCount: item.sessionCount + 1 }
              : item,
          ),
        );
      }
      setSessionOpen(false);
      setPlannerOpen(false);
      setNotice('Date ajoutée à votre expérience.');
    } catch (err: unknown) {
      setFormError(getErrorMessage(err, 'Impossible d’ajouter la date'));
    } finally {
      setBusy(false);
    }
  }

  async function cancelReservation(item: ExperienceReservation) {
    setBusy(true);
    setReservationError('');
    setNotice('');
    try {
      const response = await post<MutationResponse<ExperienceReservation>>(
        `experience-reservations/${item.id}/cancel`,
      );
      if (response.data) {
        setReservations((current) =>
          current.map((row) => (row.id === item.id ? response.data! : row)),
        );
      }
      setNotice(
        response.data?.refundStatus === 'refunded'
          ? 'Réservation annulée et paiement remboursé.'
          : response.data?.refundStatus === 'pending'
            ? 'Réservation annulée. Le remboursement est en cours de traitement.'
            : 'Réservation d’expérience annulée.',
      );
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Impossible d’annuler la réservation.');
      // Une erreur d'action ne se fait pas passer pour un échec de chargement (« Réessayer » rechargerait la page).
      setReservationError(
        message.includes('remboursement a échoué')
          ? 'Le remboursement a échoué. La réservation reste confirmée ; vérifiez le paiement Stripe avant toute nouvelle action.'
          : message,
      );
    } finally {
      setBusy(false);
      setReservationToCancel(null);
    }
  }

  async function confirmDestructiveAction() {
    if (!destructiveAction || busy) return;
    setBusy(true);
    setActionError('');
    const { type, experience } = destructiveAction;
    try {
      if (type === 'delete') {
        await del(`experiences/${experience.id}`);
        setExperiences((current) => current.filter((item) => item.id !== experience.id));
        setSelectedExperienceId('');
      } else {
        const response = await patch<MutationResponse<Experience>>(`experiences/${experience.id}`, {
          status: 'ARCHIVED',
        });
        if (response.data)
          setExperiences((current) =>
            current.map((item) => (item.id === experience.id ? response.data! : item)),
          );
      }
      setDestructiveAction(null);
      setNotice(
        type === 'delete'
          ? 'Expérience supprimée.'
          : 'Expérience archivée. Son historique est conservé.',
      );
    } catch (err) {
      const message = getErrorMessage(err);
      setActionError(
        message.includes('EXPERIENCE_DELETE_NOT_ALLOWED')
          ? 'Cette expérience possède une activité ou n’est plus en brouillon. Archivez-la pour conserver son historique.'
          : message.includes('EXPERIENCE_DELETE_CONFLICT')
            ? 'L’expérience a changé pendant la suppression. Actualisez la page avant de réessayer.'
            : message,
      );
    } finally {
      setBusy(false);
    }
  }

  function openEdit() {
    if (!selectedExperience || archived || busy || loading) return;
    setEditingId(selectedExperience.id);
    setExperienceForm({
      name: selectedExperience.name,
      priceEuros: (selectedExperience.priceCents / 100).toFixed(2).replace('.', ','),
      durationMinutes: String(selectedExperience.durationMinutes),
      capacity: String(selectedExperience.capacity),
    });
    setFormError('');
    setCreateOpen(true);
  }

  function openSession(startsAt: string, capacityOverride: string) {
    if (!selectedExperience) return;
    setSessionForm({
      startsAt,
      endsAt: localDateTime(
        new Date(new Date(startsAt).getTime() + selectedExperience.durationMinutes * 60_000),
      ),
      capacityOverride,
    });
    setFormError('');
    setSessionOpen(true);
  }

  return (
    <div className="w-full space-y-4 md:space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            Expériences <span className="max-sm:sr-only">à réserver</span>
          </h1>
          <StatusBadge level="neutral">Pro</StatusBadge>
        </div>
        {dataLoaded && experiences.length > 0 && (
          <Button
            onClick={openCreation}
            disabled={busy || loading}
            variant="outline"
            aria-label="Créer une expérience"
          >
            <Plus aria-hidden="true" />
            <span>
              Créer<span className="hidden sm:inline"> une expérience</span>
            </span>
          </Button>
        )}
      </header>

      {error ? (
        <Card
          role={accessBlock ? 'status' : 'alert'}
          className={accessBlock ? 'bg-muted/30' : 'border-destructive/30'}
        >
          <CardContent className="flex items-start gap-3 pt-6">
            {accessBlock ? (
              <ShieldAlert className="shrink-0 text-muted-foreground" size={20} />
            ) : (
              <AlertCircle className="shrink-0 text-destructive" size={20} />
            )}
            <div className="space-y-2 text-sm">
              <p className="font-medium">
                {accessBlock === 'pilot'
                  ? 'Expériences bientôt disponibles'
                  : accessBlock === 'plan'
                    ? 'Accès réservé aux formules Pro et Multi-restaurant'
                    : 'Impossible de charger les expériences'}
              </p>
              <p className="text-muted-foreground">
                {accessBlock === 'pilot'
                  ? 'Le module est actuellement en cours de qualification. Vos données ne sont pas modifiées.'
                  : accessBlock === 'plan'
                    ? 'Vérifiez la formule associée à cet établissement.'
                    : error}
              </p>
              {!accessBlock ? (
                <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
                  Réessayer
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}
      {reservationError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 shrink-0" size={17} />
          {reservationError}
        </div>
      ) : null}
      {notice ? (
        <div
          className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/5 p-3 text-sm text-success"
          role="status"
        >
          <CheckCircle2 size={17} />
          {notice}
        </div>
      ) : null}

      {dataLoaded && !loading && experiences.length === 0 && (
        <>
          <Card className="flex flex-col items-center gap-3 p-6 text-center md:p-10">
            <h2 className="max-w-md text-3xl font-semibold tracking-tight">
              Créez votre première expérience
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              Dégustation, brunch ou cours de cuisine… Définissez le tarif, la durée et les places,
              puis choisissez vos dates.
            </p>
            <Button className="mt-2" onClick={openCreation}>
              <Plus />
              Créer une expérience
            </Button>
          </Card>
          <BookingAvailability paymentReadiness={paymentReadiness} />
        </>
      )}

      {experiences.length > 1 && (
        <div role="group" aria-label="Vos expériences" className="flex gap-2 overflow-x-auto pb-1">
          {experiences.map((item) => (
            <button
              type="button"
              key={item.id}
              disabled={loading || busy}
              aria-pressed={selectedExperienceId === item.id}
              onClick={() => {
                setNotice('');
                setReservationError('');
                setPlannerOpen(false);
                setSelectedExperienceId(item.id);
              }}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center gap-3 rounded-xl border px-4 text-sm font-medium transition-all duration-200 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                selectedExperienceId === item.id
                  ? 'border-brand bg-accent'
                  : 'border-border bg-card hover:border-brand',
              )}
            >
              <span className="max-w-48 truncate">{item.name}</span>
              <span className="text-xs text-muted-foreground">{statusLabel(item.status)}</span>
            </button>
          ))}
        </div>
      )}
      {loading && !error ? (
        <div className="space-y-5" aria-busy="true">
          <Skeleton className="h-36 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      ) : (
        selectedExperience && (
          <>
            <Card>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 p-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(22rem,1.3fr)_auto] lg:gap-6 lg:py-5">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <h2 className="min-w-0 break-words text-xl font-semibold tracking-tight lg:text-2xl">
                    {selectedExperience.name}
                  </h2>
                  <StatusBadge level={draft || archived ? 'neutral' : 'done'}>
                    {statusLabel(selectedExperience.status)}
                  </StatusBadge>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="max-lg:w-9 max-lg:p-0"
                    disabled={busy || loading || archived}
                    onClick={openEdit}
                  >
                    <Pencil aria-hidden="true" />
                    <span className="max-lg:sr-only">Modifier</span>
                  </Button>
                  <details
                    data-actions-menu
                    className="relative"
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') event.currentTarget.removeAttribute('open');
                    }}
                  >
                    <summary
                      aria-label="Autres actions"
                      title="Plus d’actions"
                      className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg border border-border bg-background transition-all duration-200 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
                    >
                      <MoreHorizontal size={18} />
                    </summary>
                    <div className="absolute right-0 top-11 z-20 w-60 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md">
                      <button
                        type="button"
                        disabled={busy || loading}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-all duration-200 hover:bg-muted disabled:opacity-50"
                        onClick={(event) => {
                          event.currentTarget.closest('details')?.removeAttribute('open');
                          setEditingId(null);
                          setExperienceForm({
                            name: `${selectedExperience.name.slice(0, 112)} (copie)`,
                            priceEuros: (selectedExperience.priceCents / 100)
                              .toFixed(2)
                              .replace('.', ','),
                            durationMinutes: String(selectedExperience.durationMinutes),
                            capacity: String(selectedExperience.capacity),
                          });
                          setFormError('');
                          setCreateOpen(true);
                        }}
                      >
                        <Copy size={15} />
                        Dupliquer
                      </button>
                      {selectedExperience.status !== 'ARCHIVED' ? (
                        <button
                          type="button"
                          disabled={busy || loading}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-all duration-200 hover:bg-muted disabled:opacity-50"
                          onClick={(event) => {
                            event.currentTarget.closest('details')?.removeAttribute('open');
                            setActionError('');
                            setDestructiveAction({
                              type: 'archive',
                              experience: selectedExperience,
                            });
                          }}
                        >
                          <Archive size={15} />
                          Archiver
                        </button>
                      ) : null}
                      {canDeleteSelectedExperience ? (
                        <div className="mt-1 border-t border-border pt-1">
                          <button
                            type="button"
                            disabled={busy || loading}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-destructive transition-all duration-200 hover:bg-destructive/5 disabled:opacity-50"
                            onClick={(event) => {
                              event.currentTarget.closest('details')?.removeAttribute('open');
                              setActionError('');
                              setDestructiveAction({
                                type: 'delete',
                                experience: selectedExperience,
                              });
                            }}
                          >
                            <Trash2 size={15} />
                            Supprimer l’expérience
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </details>
                </div>
                <dl className="col-span-2 grid grid-cols-3 divide-x divide-border lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:border-l lg:border-border">
                  {[
                    [
                      'Par personne',
                      selectedExperience.priceCents === 0
                        ? 'Gratuit'
                        : formatEUR(selectedExperience.priceCents / 100),
                    ],
                    ['Durée', formatDuration(selectedExperience.durationMinutes)],
                    [
                      'Capacité',
                      `${selectedExperience.capacity} place${selectedExperience.capacity > 1 ? 's' : ''}`,
                    ],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="px-2 first:pl-0 last:pr-0 sm:px-5 lg:first:pl-5 xl:px-8 xl:first:pl-8"
                    >
                      <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
                      <dd className="mt-0.5 break-words text-sm font-semibold tabular-nums tracking-tight sm:text-lg">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-b-2xl border-t border-border bg-muted/40 px-4 py-3 sm:px-6">
                {draft && (
                  <ol
                    aria-label="Préparation de l’expérience"
                    className="flex w-full items-center justify-between gap-2 whitespace-nowrap text-xs font-medium sm:w-auto sm:gap-3 sm:text-sm"
                  >
                    <li>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={openEdit}
                        className="flex items-center gap-2 rounded-md text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Check size={16} aria-hidden="true" />
                        <span>
                          Offre<span className="hidden sm:inline"> configurée</span>
                        </span>
                      </button>
                    </li>
                    <li
                      aria-current={ready ? undefined : 'step'}
                      className="flex items-center gap-2 before:hidden before:h-px before:w-3 before:bg-border min-[360px]:before:block sm:before:w-7"
                    >
                      <a
                        href="#planifier"
                        aria-label={
                          ready ? 'Planifier une autre date' : 'Planifier la première date'
                        }
                        className={cn(
                          'flex items-center gap-2 rounded-lg px-2 py-1.5 transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring',
                          ready
                            ? 'text-muted-foreground hover:text-foreground'
                            : 'bg-primary text-primary-foreground hover:bg-primary/85',
                        )}
                      >
                        {ready ? (
                          <Check size={16} aria-hidden="true" />
                        ) : (
                          <span className="grid h-5 w-5 place-items-center rounded-full border border-current text-xs">
                            2
                          </span>
                        )}
                        <span className="hidden sm:inline">
                          {ready ? 'Date ajoutée' : 'Planifier la première date'}
                        </span>
                        <span className="sm:hidden">Date</span>
                      </a>
                    </li>
                    <li
                      aria-current={ready ? 'step' : undefined}
                      className="flex items-center gap-2 before:hidden before:h-px before:w-3 before:bg-border min-[360px]:before:block sm:before:w-7"
                    >
                      {ready ? (
                        <>
                          <span className="sr-only">Prête à être activée</span>
                          <Button
                            size="sm"
                            disabled={busy}
                            aria-label="Activer l’expérience"
                            onClick={() => void activateExperience(selectedExperience)}
                          >
                            <span>
                              Activer<span className="hidden sm:inline"> l’expérience</span>
                            </span>
                          </Button>
                        </>
                      ) : (
                        <span className="flex items-center gap-2 text-muted-foreground">
                          <span className="grid h-5 w-5 place-items-center rounded-full border border-current text-xs">
                            3
                          </span>
                          Activation
                        </span>
                      )}
                    </li>
                  </ol>
                )}
                {archived ? (
                  <p className="text-sm">Expérience archivée. Les réservations sont conservées.</p>
                ) : (
                  <BookingAvailability paymentReadiness={paymentReadiness} />
                )}
                {tracking && (
                  <Button
                    size="sm"
                    variant={plannerOpen ? 'outline' : 'default'}
                    aria-expanded={plannerOpen}
                    aria-controls="planifier"
                    onClick={() => setPlannerOpen(!plannerOpen)}
                  >
                    {!plannerOpen && <Plus aria-hidden="true" />}
                    {plannerOpen ? 'Fermer le calendrier' : 'Planifier une date'}
                  </Button>
                )}
                {activationError && (
                  <p role="alert" className="w-full text-sm text-destructive">
                    {activationError}
                  </p>
                )}
              </div>
            </Card>
            {!draft && !archived && !ready && (
              <p className="text-sm">Aucune date à venir. Planifiez le prochain service.</p>
            )}
            {!archived && (!tracking || plannerOpen) && (
              <SessionPlanner
                key={`planner-${selectedExperience.id}`}
                now={now}
                experience={selectedExperience}
                sessions={upcomingSessions}
                disabled={busy}
                onAdd={openSession}
              />
            )}
            {(ready || selectedReservations.length > 0) && (
              <ExperienceSchedule
                key={`schedule-${selectedExperience.id}`}
                now={now}
                trackNext={tracking}
                capacity={selectedExperience.capacity}
                sessions={archived ? [] : upcomingSessions}
                reservations={selectedReservations}
                busy={busy}
                onCancel={setReservationToCancel}
              />
            )}
          </>
        )
      )}

      <Dialog
        open={Boolean(destructiveAction)}
        onOpenChange={(open) => {
          if (!open && !busy) setDestructiveAction(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {destructiveAction?.type === 'delete' ? 'Supprimer' : 'Archiver'} «{' '}
              {destructiveAction?.experience.name} » ?
            </DialogTitle>
            <DialogDescription>
              {destructiveAction?.type === 'delete'
                ? 'Cette action est définitive. Les dates associées seront également supprimées.'
                : 'Cette expérience ne pourra plus recevoir de nouvelles réservations. Ses dates et son historique seront conservés.'}
            </DialogDescription>
          </DialogHeader>
          {actionError ? (
            <p role="alert" className="text-sm text-destructive">
              {actionError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDestructiveAction(null)} disabled={busy}>
              Annuler
            </Button>
            <Button
              variant={destructiveAction?.type === 'delete' ? 'destructive' : 'default'}
              onClick={() => void confirmDestructiveAction()}
              disabled={busy}
            >
              {busy
                ? 'Enregistrement…'
                : destructiveAction?.type === 'delete'
                  ? 'Supprimer'
                  : 'Archiver'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!busy) {
            setCreateOpen(open);
            setFormError('');
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Modifier l’expérience' : 'Nouvelle expérience'}</DialogTitle>
            <DialogDescription>
              {editingId
                ? 'Modifiez les informations de votre offre. Les réservations existantes conservent leur prix initial.'
                : 'Définissez votre offre. Vous ajouterez ses dates à l’étape suivante.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={createExperience} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="experience-name">Nom</Label>
              <Input
                id="experience-name"
                value={experienceForm.name}
                onChange={(event) =>
                  setExperienceForm((current) => ({ ...current, name: event.target.value }))
                }
                placeholder="Atelier dégustation"
                maxLength={120}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="experience-price">Prix par personne (€)</Label>
                <Input
                  id="experience-price"
                  type="text"
                  inputMode="decimal"
                  value={experienceForm.priceEuros}
                  onChange={(event) =>
                    setExperienceForm((current) => ({ ...current, priceEuros: event.target.value }))
                  }
                  placeholder="45,00"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="experience-capacity">Capacité par défaut</Label>
                <Input
                  id="experience-capacity"
                  type="number"
                  min="1"
                  max="1000"
                  value={experienceForm.capacity}
                  onChange={(event) =>
                    setExperienceForm((current) => ({ ...current, capacity: event.target.value }))
                  }
                  required
                />
                <p className="text-xs text-muted-foreground">Nombre de personnes par date.</p>
              </div>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Durée</legend>
              <div className="flex items-center gap-3">
                <Input
                  aria-label="Durée en heures"
                  type="number"
                  min="0"
                  max="24"
                  className="w-24"
                  value={Math.floor(Number(experienceForm.durationMinutes) / 60)}
                  onChange={(event) =>
                    setExperienceForm((current) => ({
                      ...current,
                      durationMinutes: String(
                        Number(event.target.value) * 60 + (Number(current.durationMinutes) % 60),
                      ),
                    }))
                  }
                  required
                />
                <span className="text-sm text-muted-foreground">h</span>
                <Input
                  aria-label="Durée en minutes"
                  type="number"
                  min="0"
                  max="59"
                  className="w-24"
                  value={Number(experienceForm.durationMinutes) % 60}
                  onChange={(event) =>
                    setExperienceForm((current) => ({
                      ...current,
                      durationMinutes: String(
                        Math.floor(Number(current.durationMinutes) / 60) * 60 +
                          Number(event.target.value),
                      ),
                    }))
                  }
                  required
                />
                <span className="text-sm text-muted-foreground">min</span>
              </div>
            </fieldset>
            {formError ? (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={busy}
              >
                Annuler
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Enregistrement…' : editingId ? 'Enregistrer' : 'Créer l’expérience'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={sessionOpen}
        onOpenChange={(open) => {
          if (!busy) {
            setSessionOpen(open);
            setFormError('');
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Ajouter une date</DialogTitle>
            <DialogDescription>
              {selectedExperience?.name} · Les horaires et le nombre de places s’appliquent
              uniquement à cette date.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={createSession} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="session-start">Début</Label>
              <Input
                id="session-start"
                className="min-w-0 [color-scheme:light] dark:[color-scheme:dark]"
                type="datetime-local"
                value={sessionForm.startsAt}
                onChange={(event) => {
                  const startsAt = event.target.value;
                  setSessionForm((current) => ({
                    ...current,
                    startsAt,
                    endsAt: startsAt
                      ? localDateTime(
                          new Date(
                            new Date(startsAt).getTime() +
                              (selectedExperience?.durationMinutes ?? 90) * 60_000,
                          ),
                        )
                      : current.endsAt,
                  }));
                }}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="session-end">Fin</Label>
              <Input
                id="session-end"
                className="min-w-0 [color-scheme:light] dark:[color-scheme:dark]"
                type="datetime-local"
                value={sessionForm.endsAt}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, endsAt: event.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="session-capacity">Places disponibles</Label>
              <Input
                id="session-capacity"
                type="number"
                min="1"
                max="1000"
                placeholder={String(selectedExperience?.capacity ?? 12)}
                value={sessionForm.capacityOverride}
                onChange={(event) =>
                  setSessionForm((current) => ({
                    ...current,
                    capacityOverride: event.target.value,
                  }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {selectedExperience?.capacity} places par défaut.
              </p>
            </div>
            {formError ? (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSessionOpen(false)}
                disabled={busy}
              >
                Annuler
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Ajout…' : 'Ajouter la date'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={reservationToCancel !== null}
        title="Annuler cette réservation ?"
        description={`La réservation de ${reservationToCancel?.customerName ?? 'ce client'} sera annulée. Si elle a été payée, le paiement sera remboursé : cette action est irréversible.`}
        confirmLabel="Annuler la réservation"
        cancelLabel="Garder la réservation"
        variant="destructive"
        pending={busy}
        onConfirm={() => reservationToCancel && void cancelReservation(reservationToCancel)}
        onCancel={() => setReservationToCancel(null)}
      />
    </div>
  );
}

function BookingAvailability({
  paymentReadiness,
}: {
  paymentReadiness: ExperiencePaymentReadiness | null;
}) {
  return paymentReadiness ? (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 text-sm',
        paymentReadiness.canBook ? 'text-foreground' : 'text-muted-foreground',
      )}
      role="status"
    >
      <div className="flex items-center gap-2">
        {paymentReadiness.canBook ? (
          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
        ) : (
          <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className="text-sm">
          {paymentReadiness.canBook
            ? 'Réservations en ligne actives'
            : paymentReadiness.blocker === 'pilot_closed'
              ? 'Réservations en ligne désactivées pendant le pilote'
              : paymentReadiness.blocker === 'restaurant_unpublished'
                ? 'Publiez votre page restaurant pour ouvrir les réservations'
                : paymentReadiness.blocker === 'stripe_not_configured'
                  ? 'Configurez Stripe pour encaisser les réservations'
                  : paymentReadiness.blocker === 'stripe_unavailable'
                    ? 'Le statut Stripe est temporairement indisponible'
                    : paymentReadiness.blocker === 'stripe_not_ready'
                      ? 'La configuration Stripe doit être terminée'
                      : 'Les paramètres de paiement sont en cours de configuration'}
        </span>
      </div>
      {(paymentReadiness.blocker === 'stripe_not_configured' ||
        paymentReadiness.blocker === 'stripe_not_ready') && (
        <Button asChild size="sm" variant="outline" className="transition-all duration-200">
          <Link href="/dashboard/gift-cards?settings=stripe">Configurer Stripe</Link>
        </Button>
      )}
    </div>
  ) : (
    <div className="flex items-center gap-2 text-sm" role="status">
      <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="text-muted-foreground">
        Le statut des réservations en ligne n’a pas pu être vérifié.
      </span>
    </div>
  );
}
