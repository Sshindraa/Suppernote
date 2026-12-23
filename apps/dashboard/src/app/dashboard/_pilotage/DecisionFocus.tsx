'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, ChevronDown, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useSiteSelection } from '@/features/sites/site-context';
import { useApi } from '@/lib/api';
import { useCapabilities } from '@/lib/use-capabilities';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/types/api';
import { DecisionList } from './DecisionList';
import { RequestSheet } from './RequestSheet';
import {
  apiActions,
  buildImpactSimulation,
  canUseDecisionActions,
  confirmableAction,
  REQUEST_CHANGED,
  REQUEST_GONE,
  staleConfirmationMessage,
  readRequiredMessage,
  decisionActionLabel,
  decisionAffectsServiceContext,
  decisionDomainLabel,
  decisionDueLabel,
  decisionPriorityLabel,
  decisionRequestLabel,
  decisionResolvedMessage,
  executeDecisionApiAction,
  isActionRequired,
  isDecisionRoleBlocked,
  isDecisionSummaryResponse,
  linkActions,
  requestFingerprint,
  reservationConfirmAction,
  type Decision,
  type DecisionActor,
  type DecisionApiAction,
  type TimelineSimulation,
} from './decisions';
import { formatTimeInZone, type ServiceContextResponse } from './service-context';
import { buildServiceSheetModel, type SheetReservationsState } from './service-sheet';
import { useDecisions } from './use-decisions';

const TITLE = 'Ce qui mérite mon attention';
const HEADING_ID = 'pilotage-attention-title';
const EMPTY_IDS: ReadonlySet<string> = new Set();
const FORBIDDEN_FALLBACK =
  'Le centre de décisions est réservé aux responsables de l’établissement.';
const CONFIRM_DESCRIPTION =
  'Les conditions de validation et d’empreinte bancaire sont revérifiées au moment de confirmer.';

export type DecisionFocusProps = {
  serviceContext: ServiceContextResponse | null;
  onServiceContextRefresh: () => void;
  onSimulationChange: (simulation: TimelineSimulation | null) => void;
  /**
   * Pendant un service (posture Accompagner), les opportunités commerciales non urgentes sont
   * présentées avec moins d'emphase. Une intervention obligatoire n'est jamais atténuée.
   */
  attenuateOpportunities?: boolean;
  /** Détail des groupes du jour (lecture existante, optionnelle) pour les projections. */
  reservations?: SheetReservationsState | null;
  allowGuestNames?: boolean;
  /** Nom du client de la demande, seulement si le rôle y est autorisé. */
  requestName?: string | null;
  onRetryReservations?: () => void;
  /** Heure essayée sur la frise (null = heure demandée). */
  compareSlotIndex: number | null;
  onCompareSlotChange: (slotIndex: number | null) => void;
  /** Décision prioritaire exposée à la page pour ancrer la demande sur la frise. */
  onPrimaryDecisionChange?: (decision: Decision | null) => void;
  /** Demande d'ouverture depuis la frise (même identifiant de décision). */
  openSimulationRequest?: { decisionId: string; token: number } | null;
  onOpenSimulationRequestHandled?: () => void;
  /** Emplacement sous les heures de la frise : l'examen de la demande s'y affiche toujours. */
  sheetSlot: HTMLElement | null;
};

/**
 * Dimension 2 de Pilotage — « Ce qui mérite mon attention ».
 *
 * Source exclusive : `GET /decisions/summary` (+ `GET /decisions` à la demande dans le panneau
 * des autres interventions). Aucune règle de priorité n'est recalculée : la priorité, le compteur
 * et les actions viennent du moteur existant. 0 décision ⇒ zone supprimée ; erreur/partiel ⇒ état
 * explicite + Réessayer ; STAFF/READ_ONLY ⇒ aucune action et jamais de faux vide.
 *
 * Une demande de réservation s'examine et se confirme à un seul endroit, sous la frise ; cette
 * zone n'en est que l'autre porte d'entrée.
 */
export function DecisionFocus({
  serviceContext,
  onServiceContextRefresh,
  onSimulationChange,
  attenuateOpportunities = false,
  reservations = null,
  allowGuestNames = false,
  requestName = null,
  onRetryReservations,
  compareSlotIndex,
  onCompareSlotChange,
  onPrimaryDecisionChange,
  openSimulationRequest = null,
  onOpenSimulationRequestHandled,
  sheetSlot,
}: DecisionFocusProps) {
  const { get, patch, post, del } = useApi();
  const { activeSite } = useSiteSelection();
  const capabilities = useCapabilities();
  const role = activeSite?.role ?? null;
  const roleBlocked = isDecisionRoleBlocked(role);
  const decisions = useDecisions({ roleBlocked });
  const summary = decisions.summary;
  const timeZone = summary?.timeZone ?? 'UTC';
  const actor: DecisionActor = { role, capabilities };

  const [resolved, setResolved] = useState<{ stamp: string | null; ids: ReadonlySet<string> }>({
    stamp: null,
    ids: EMPTY_IDS,
  });
  // Demande ouverte et ce qui était affiché à l'ouverture : tout écart referme l'examen.
  const [opened, setOpened] = useState<{ id: string; fingerprint: string; covers: number } | null>(
    null,
  );
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // La boîte de dialogue garde la demande telle qu'elle a été lue à son ouverture.
  const [pendingConfirm, setPendingConfirm] = useState<{
    decision: Decision;
    action: DecisionApiAction;
  } | null>(null);
  // Après un refus, aucune confirmation avant une nouvelle lecture des décisions.
  const [rejectedStamp, setRejectedStamp] = useState<string | null>(null);
  // Confirmation sans réponse fiable : la personne relit d'abord, rien n'est renvoyé.
  const [readRequired, setReadRequired] = useState<{
    message: string;
    stamp: string | null;
  } | null>(null);
  const pendingRef = useRef(false);
  const primaryRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const impactButtonRef = useRef<HTMLButtonElement | null>(null);
  const compareRef = useRef(compareSlotIndex);
  const returnToRef = useRef<{ origin: 'timeline' | 'decision'; scrollY: number } | null>(null);
  const wasOpenRef = useRef(false);
  const focusTargetRef = useRef<'primary' | 'panel' | null>(null);

  const summaryStamp = summary?.generatedAt ?? null;
  const resolvedIds = resolved.stamp === summaryStamp ? resolved.ids : EMPTY_IDS;
  const resolvedCount = resolvedIds.size;
  const visiblePriorities = summary
    ? summary.priorities.filter((decision) => !resolvedIds.has(decision.id))
    : [];
  // Une demande ouverte reste au premier plan même si une autre priorité arrive entre-temps.
  const primary =
    visiblePriorities.find((decision) => decision.id === opened?.id) ??
    visiblePriorities[0] ??
    null;
  const othersCount = summary
    ? Math.max(0, summary.actionRequiredCount - resolvedCount - (primary ? 1 : 0))
    : 0;
  const impact = useMemo(
    () =>
      primary
        ? buildImpactSimulation(primary, serviceContext, {
            reservations,
            compareSlotIndex,
          })
        : null,
    [primary, serviceContext, reservations, compareSlotIndex],
  );
  const requestedImpact = useMemo(
    () => (primary ? buildImpactSimulation(primary, serviceContext, { reservations }) : null),
    [primary, serviceContext, reservations],
  );
  const fingerprint =
    primary && impact ? `${requestFingerprint(primary)}|${impact.serviceLabel}` : null;
  const simulating = Boolean(
    opened && primary && impact && opened.id === primary.id && opened.fingerprint === fingerprint,
  );
  const canAct = primary ? canUseDecisionActions(primary, actor) : false;
  const nowMs = Math.max(
    Date.parse(summary?.generatedAt ?? '') || 0,
    Date.parse(serviceContext?.generatedAt ?? '') || 0,
  );
  const mustRead = readRequired !== null && readRequired.stamp === summaryStamp;
  const awaitingRead = mustRead || (rejectedStamp !== null && rejectedStamp === summaryStamp);
  const confirmAction =
    simulating && primary && !awaitingRead
      ? confirmableAction(primary, impact, { canAct, nowMs })
      : null;
  const panelExpanded = panelOpen && othersCount > 0 && primary !== null;
  const pending = pendingKey !== null;

  // Frise : la demande y est projetée tant que l'examen est ouvert, retirée au retour.
  // Pendant l'envoi, aucune autre heure ne peut être choisie.
  const timelineSimulation = useMemo(() => {
    if (!simulating || !impact) return null;
    return pending ? { ...impact.timeline, selectableSlotIndexes: [] } : impact.timeline;
  }, [impact, pending, simulating]);
  useEffect(() => {
    onSimulationChange(timelineSimulation);
  }, [onSimulationChange, timelineSimulation]);
  useEffect(() => () => onSimulationChange(null), [onSimulationChange]);
  useEffect(() => {
    compareRef.current = compareSlotIndex;
  }, [compareSlotIndex]);

  // La page ancre la demande éligible sur la frise avec le même identifiant de décision.
  useEffect(() => {
    onPrimaryDecisionChange?.(primary);
  }, [onPrimaryDecisionChange, primary]);

  const openSheet = useCallback(
    (origin: 'timeline' | 'decision') => {
      if (!primary || !requestedImpact || mustRead) return;
      returnToRef.current = { origin, scrollY: window.scrollY };
      setActionError(null);
      setPreviewNotice(null);
      onCompareSlotChange(null);
      setOpened({
        id: primary.id,
        fingerprint: `${requestFingerprint(primary)}|${requestedImpact.serviceLabel}`,
        covers: requestedImpact.coversBefore,
      });
    },
    [mustRead, onCompareSlotChange, primary, requestedImpact],
  );

  const closeSheet = useCallback(() => {
    setActionError(null);
    setPreviewNotice(null);
    setOpened(null);
    onCompareSlotChange(null);
  }, [onCompareSlotChange]);

  // Ouverture depuis l'étiquette de la frise (même décision, aucune écriture).
  useEffect(() => {
    if (!openSimulationRequest) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (primary?.id === openSimulationRequest.decisionId) openSheet('timeline');
    onOpenSimulationRequestHandled?.();
  }, [onOpenSimulationRequestHandled, openSheet, openSimulationRequest, primary]);

  // Ouverture : les heures et l'effet entrent ensemble dans la vue. Fermeture par le
  // restaurateur : la lecture et le focus reviennent là où il était.
  useEffect(() => {
    if (simulating) {
      const sheet = sheetSlot?.closest('[data-service-sheet]');
      sheet?.scrollIntoView?.({ block: 'nearest' });
      wasOpenRef.current = true;
      return;
    }
    const target = returnToRef.current;
    if (!target || opened || !wasOpenRef.current) return;
    wasOpenRef.current = false;
    returnToRef.current = null;
    window.scrollTo(0, target.scrollY);
    // Ouverte depuis la frise, c'est elle qui reprend le focus sur son étiquette.
    if (target.origin === 'decision') impactButtonRef.current?.focus({ preventScroll: true });
  }, [opened, sheetSlot, simulating]);

  // Échap ferme l'examen, sauf pendant l'envoi d'une confirmation.
  useEffect(() => {
    if (!simulating || pending) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      closeSheet();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeSheet, pending, simulating]);

  // Actualisation : une demande traitée, déplacée ou modifiée ailleurs referme l'examen avec un
  // signal. Si seul le carnet a bougé, les chiffres sont recalculés et c'est dit.
  const coversNow = impact?.coversBefore ?? null;
  useEffect(() => {
    if (!opened || pending) return;
    /* eslint-disable react-hooks/set-state-in-effect -- réaction à une actualisation serveur */
    if (!simulating) {
      returnToRef.current = null;
      setOpened(null);
      setActionError(null);
      onCompareSlotChange(null);
      setPreviewNotice(
        summary?.priorities.some((decision) => decision.id === opened.id)
          ? REQUEST_CHANGED
          : REQUEST_GONE,
      );
    } else if (coversNow !== null && coversNow !== opened.covers) {
      setOpened({ ...opened, covers: coversNow });
      setPreviewNotice('Le carnet vient de changer, les chiffres sont à jour.');
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [coversNow, onCompareSlotChange, opened, pending, simulating, summary]);

  // Après résolution : focus sur la suivante, le panneau resté ouvert, ou le titre de la page.
  useEffect(() => {
    const target = focusTargetRef.current;
    if (!target) return;
    if (target === 'panel' && panelExpanded) {
      panelRef.current?.focus();
      focusTargetRef.current = null;
      return;
    }
    if (primary) {
      primaryRef.current?.focus();
      focusTargetRef.current = null;
      return;
    }
    if (!decisions.refreshing) {
      document.getElementById('pilotage-title')?.focus();
      focusTargetRef.current = null;
    }
  }, [decisions.refreshing, panelExpanded, primary]);

  function markResolved(
    decision: Decision,
    message: string,
    affectsServiceContext: boolean,
    source: 'primary' | 'panel',
  ) {
    focusTargetRef.current = source === 'panel' ? 'panel' : 'primary';
    returnToRef.current = null;
    closeSheet();
    setResolved((previous) => {
      const next = new Set(previous.stamp === summaryStamp ? previous.ids : []);
      next.add(decision.id);
      return { stamp: summaryStamp, ids: next };
    });
    toast.success(message);
    if (affectsServiceContext) onServiceContextRefresh();
    decisions.refresh();
  }

  function rejectConfirmation(message: string) {
    returnToRef.current = null;
    closeSheet();
    setPreviewNotice(message);
    setRejectedStamp(summaryStamp);
    decisions.refresh();
    onServiceContextRefresh();
  }

  function requireRead(message: string) {
    returnToRef.current = null;
    closeSheet();
    setReadRequired({ message, stamp: summaryStamp });
  }

  function readAgain() {
    focusTargetRef.current = 'primary';
    decisions.refresh();
    onServiceContextRefresh();
  }

  async function runPrimaryAction(action: DecisionApiAction, decision = primary) {
    if (!decision || pendingRef.current) return;
    pendingRef.current = true;
    const key = `${action.method}:${action.path}`;
    setPendingKey(key);
    setActionError(null);
    try {
      if (simulating) {
        // Dernière lecture avant d'écrire : l'heure annoncée par le bouton doit toujours être vraie.
        const fresh = await get('decisions/summary');
        if (!isDecisionSummaryResponse(fresh)) {
          throw new Error('Impossible de vérifier la demande. Rien n’a été confirmé.');
        }
        const current = fresh.priorities.find((candidate) => candidate.id === decision.id);
        const stillConfirmable =
          current &&
          requestFingerprint(current) === requestFingerprint(decision) &&
          confirmableAction(current, requestedImpact, {
            canAct,
            nowMs: Date.parse(fresh.generatedAt),
          });
        if (!stillConfirmable) {
          rejectConfirmation(current ? REQUEST_CHANGED : REQUEST_GONE);
          return;
        }
        if (compareRef.current !== null) return;
      }
      await executeDecisionApiAction({ post, patch, del }, decision, action);
      markResolved(
        decision,
        decisionResolvedMessage(decision),
        decisionAffectsServiceContext(decision),
        'primary',
      );
    } catch (error: unknown) {
      const stale = staleConfirmationMessage(error);
      if (stale) {
        rejectConfirmation(stale);
        return;
      }
      const unconfirmed = readRequiredMessage(decision, error);
      if (unconfirmed) {
        requireRead(unconfirmed);
        return;
      }
      setActionError(
        getErrorMessage(
          error,
          decision.domain === 'reservations'
            ? 'La réservation n’a pas pu être confirmée.'
            : 'L’action n’a pas pu être effectuée.',
        ),
      );
    } finally {
      pendingRef.current = false;
      setPendingKey(null);
      setPendingConfirm(null);
    }
  }

  function handlePrimaryApiClick(action: DecisionApiAction) {
    if (action.requiresConfirmation && primary) {
      setPendingConfirm({ decision: primary, action });
      return;
    }
    void runPrimaryAction(action);
  }

  function closePanelByEscape() {
    setPanelOpen(false);
    toggleRef.current?.focus();
  }

  if (decisions.lock) {
    return <FeatureLockCard lock={decisions.lock} feature={TITLE} />;
  }

  if (roleBlocked || decisions.status === 'forbidden') {
    return (
      <section aria-labelledby={HEADING_ID} className="min-w-0">
        <h2
          id={HEADING_ID}
          className="text-lg font-semibold tracking-tight text-foreground sm:text-xl"
        >
          {TITLE}
        </h2>
        <Card className="mt-3 min-w-0 bg-secondary/40 p-4 sm:p-6 lg:p-8">
          <p role="status" className="text-sm text-muted-foreground">
            {decisions.error ?? FORBIDDEN_FALLBACK}
          </p>
        </Card>
      </section>
    );
  }

  if (decisions.status === 'idle') return null;

  if (!summary) {
    if (decisions.status === 'error') {
      return (
        <section aria-labelledby={HEADING_ID} className="min-w-0">
          <h2
            id={HEADING_ID}
            className="text-lg font-semibold tracking-tight text-foreground sm:text-xl"
          >
            {TITLE}
          </h2>
          <div className="mt-3">
            <DataFetchError
              message={decisions.error ?? 'Impossible de vérifier les décisions.'}
              onRetry={decisions.refresh}
              retrying={decisions.retrying}
            />
          </div>
        </section>
      );
    }
    return (
      <section aria-label={TITLE} aria-busy="true" className="min-w-0">
        <span className="sr-only">Chargement des décisions</span>
        <Skeleton className="h-24 w-full rounded-2xl" />
      </section>
    );
  }

  const zoneVisible =
    summary.actionRequiredCount > 0 ||
    summary.priorities.length > 0 ||
    !summary.complete ||
    resolvedIds.size > 0 ||
    decisions.refreshing;

  const sheet =
    simulating && primary && impact && requestedImpact && sheetSlot && serviceContext
      ? createPortal(
          <RequestSheet
            requested={requestedImpact}
            tried={impact.isAlternative ? impact : null}
            name={requestName}
            detail={
              buildServiceSheetModel(serviceContext, reservations, {
                allowGuestNames,
              }).detailsByKey.get(`${impact.serviceId}:${impact.compareSlotIndex}`) ?? null
            }
            reservations={reservations}
            timeZone={serviceContext.timeZone}
            confirmLabel={
              confirmAction ? decisionActionLabel(primary, confirmAction, timeZone) : null
            }
            blockedReason={
              impact.isAlternative || confirmAction
                ? null
                : awaitingRead
                  ? 'Actualisation en cours : relisez la demande avant de confirmer.'
                  : !canAct
                    ? 'Votre accès ne permet pas de confirmer cette demande.'
                    : `${formatTimeInZone(Date.parse(primary.serviceAt ?? ''), timeZone)} est passé : la demande ne peut plus être confirmée ici.`
            }
            link={canAct ? (linkActions(primary)[0] ?? null) : null}
            confirming={pending}
            notice={previewNotice}
            error={actionError}
            onConfirm={() => {
              if (confirmAction) void runPrimaryAction(confirmAction);
            }}
            onBackToRequested={() => onCompareSlotChange(null)}
            onClose={closeSheet}
            onRetryReservations={onRetryReservations}
          />,
          sheetSlot,
        )
      : null;
  const closedNotice = mustRead ? (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <p role="alert" className="text-sm text-foreground">
        {readRequired.message}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 transition-all duration-200 sm:min-h-9"
        onClick={readAgain}
        disabled={decisions.refreshing}
      >
        Actualiser le carnet
      </Button>
    </div>
  ) : previewNotice && !simulating ? (
    <p role="status" className="mt-2 border-t border-border pt-3 text-sm text-foreground">
      {previewNotice}
    </p>
  ) : null;
  const noticeInSheet = closedNotice && sheetSlot ? createPortal(closedNotice, sheetSlot) : null;

  if (!zoneVisible) return noticeInSheet ?? closedNotice;

  const confirmTitle = pendingConfirm
    ? decisionActionLabel(pendingConfirm.decision, pendingConfirm.action, timeZone)
    : null;
  const partialSources = summary.sources.some((source) => source.partial);
  const partialNotice = !summary.complete
    ? 'Vérification partielle : certaines sources n’ont pas répondu ; le nombre d’interventions est incomplet.'
    : partialSources
      ? 'Vérification partielle : certaines sources ne sont pas exhaustives.'
      : null;
  const othersLabel =
    othersCount === 1
      ? 'Voir l’autre intervention'
      : `Voir les ${othersCount.toLocaleString('fr-FR')} autres interventions`;

  const primaryLinks = primary ? linkActions(primary) : [];
  const primaryApiActions = primary ? apiActions(primary) : [];
  const requestLabel = primary ? decisionRequestLabel(primary, timeZone, requestName) : null;
  const dueLabel = primary ? decisionDueLabel(primary, timeZone) : null;
  const attenuatedPrimary =
    attenuateOpportunities && primary !== null && !isActionRequired(primary);

  return (
    <section aria-labelledby={HEADING_ID} className="min-w-0">
      {sheet}
      {noticeInSheet}
      <h2
        id={HEADING_ID}
        className="text-lg font-semibold tracking-tight text-foreground sm:text-xl"
      >
        {TITLE}
      </h2>
      <Card
        className={cn(
          'mt-3 min-w-0 p-4 sm:p-6 lg:p-8',
          attenuatedPrimary ? 'bg-card/60' : 'bg-secondary/40',
        )}
      >
        {decisions.error && (
          <div className="mb-3">
            <DataFetchError
              message={decisions.error}
              onRetry={decisions.refresh}
              retrying={decisions.refreshing}
            />
          </div>
        )}

        {!sheetSlot && closedNotice}

        {primary ? (
          <article
            ref={primaryRef}
            tabIndex={-1}
            aria-labelledby="pilotage-primary-decision-title"
            data-opportunity-attenuated={attenuatedPrimary ? 'true' : undefined}
            className="min-w-0 outline-none"
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <StatusBadge level={isActionRequired(primary) ? 'action' : 'neutral'}>
                {isActionRequired(primary) ? 'Action requise' : 'Opportunité facultative'}
              </StatusBadge>
              <span className="text-xs text-muted-foreground">
                {requestLabel
                  ? 'Réservations'
                  : `${decisionDomainLabel(primary.domain)} · Priorité ${decisionPriorityLabel(primary.priority)}${dueLabel ? ` · ${dueLabel}` : ''}`}
              </span>
            </div>
            <h3
              id="pilotage-primary-decision-title"
              className={cn(
                'mt-2 leading-snug',
                attenuatedPrimary
                  ? 'text-sm font-medium text-muted-foreground sm:text-base'
                  : 'text-base font-semibold text-foreground sm:text-lg',
              )}
            >
              {requestLabel ?? primary.title}
            </h3>

            {simulating ? (
              <p className="mt-1.5 text-sm text-muted-foreground">
                Ouverte dans la frise des arrivées.
              </p>
            ) : (
              <>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {primary.reason}
                </p>
                {actionError && (
                  <p role="alert" className="mt-3 text-sm text-destructive">
                    {actionError}
                  </p>
                )}

                {canAct && (impact || primaryApiActions.length > 0 || primaryLinks.length > 0) && (
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {impact && (
                      <Button
                        ref={impactButtonRef}
                        type="button"
                        size="sm"
                        className="min-h-11 transition-all duration-200 sm:min-h-9"
                        onClick={() => openSheet('decision')}
                        disabled={pending || mustRead}
                      >
                        Voir l’impact
                        <ArrowRight aria-hidden="true" />
                      </Button>
                    )}
                    {primaryApiActions
                      .filter((action) => !(impact && action === reservationConfirmAction(primary)))
                      .map((action) => {
                        const actionKey = `${action.method}:${action.path}`;
                        return (
                          <Button
                            key={`${actionKey}:${action.label}`}
                            type="button"
                            size="sm"
                            className="min-h-11 transition-all duration-200 sm:min-h-9"
                            onClick={() => handlePrimaryApiClick(action)}
                            disabled={pending || awaitingRead}
                            aria-busy={pendingKey === actionKey || undefined}
                          >
                            {pendingKey === actionKey && (
                              <Loader2
                                aria-hidden="true"
                                className="h-4 w-4 motion-safe:animate-spin"
                              />
                            )}
                            {decisionActionLabel(primary, action, timeZone)}
                          </Button>
                        );
                      })}
                    {primaryLinks.map((action) => (
                      <Button
                        key={`${action.href}:${action.label}`}
                        asChild
                        variant="outline"
                        size="sm"
                        className="min-h-11 transition-all duration-200 sm:min-h-9"
                      >
                        <Link href={action.href}>{action.label}</Link>
                      </Button>
                    ))}
                  </div>
                )}
              </>
            )}
          </article>
        ) : decisions.refreshing ? (
          <div role="status" aria-busy="true" className="space-y-2">
            <span className="sr-only">Actualisation des interventions</span>
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-5 w-64 max-w-full" />
            <Skeleton className="h-4 w-full max-w-md" />
          </div>
        ) : !summary.complete ? (
          <DataFetchError
            message="Impossible de vérifier les décisions : certaines sources n’ont pas répondu."
            onRetry={decisions.refresh}
            retrying={decisions.refreshing}
          />
        ) : (
          <DataFetchError
            message="Impossible d’afficher l’intervention prioritaire."
            onRetry={decisions.refresh}
            retrying={decisions.refreshing}
          />
        )}

        {primary && partialNotice && (
          <div
            role="status"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card/60 px-3 py-2 text-xs text-muted-foreground"
          >
            <span>{partialNotice}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-9 transition-all duration-200"
              onClick={decisions.refresh}
              disabled={decisions.refreshing}
            >
              {decisions.refreshing ? 'Nouvel essai…' : 'Réessayer'}
            </Button>
          </div>
        )}

        {primary && othersCount > 0 && (
          <div className="mt-4 border-t border-border pt-3">
            <button
              ref={toggleRef}
              type="button"
              aria-expanded={panelExpanded}
              aria-controls="pilotage-other-decisions"
              onClick={() => setPanelOpen((open) => !open)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && panelExpanded) {
                  event.preventDefault();
                  setPanelOpen(false);
                }
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
            >
              {panelExpanded ? 'Masquer les autres interventions' : othersLabel}
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'h-4 w-4 shrink-0 transition-all duration-200',
                  panelExpanded && 'rotate-180',
                )}
              />
            </button>
            {panelExpanded && (
              <DecisionList
                primaryId={primary.id}
                refreshKey={summary.generatedAt}
                resolvedIds={resolvedIds}
                actor={actor}
                timeZone={timeZone}
                attenuateSuggestions={attenuateOpportunities}
                onResolved={(decision, message, affectsServiceContext) =>
                  markResolved(decision, message, affectsServiceContext, 'panel')
                }
                onEscape={closePanelByEscape}
                awaitingRead={awaitingRead}
                onStale={(message) => {
                  toast.error(message);
                  rejectConfirmation(message);
                }}
                onReadRequired={requireRead}
                panelRef={panelRef}
              />
            )}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={confirmTitle ? `${confirmTitle} ?` : ''}
        description={CONFIRM_DESCRIPTION}
        confirmLabel={confirmTitle ?? 'Confirmer'}
        pending={pending}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          if (pendingConfirm) {
            void runPrimaryAction(pendingConfirm.action, pendingConfirm.decision);
          }
        }}
      />
    </section>
  );
}
