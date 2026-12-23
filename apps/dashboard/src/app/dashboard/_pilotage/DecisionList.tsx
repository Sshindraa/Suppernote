'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useApi } from '@/lib/api';
import { getErrorMessage } from '@/types/api';
import {
  apiActions,
  canUseDecisionActions,
  decisionActionLabel,
  decisionAffectsServiceContext,
  decisionDomainLabel,
  decisionDueLabel,
  decisionPriorityLabel,
  decisionRequestLabel,
  decisionResolvedMessage,
  executeDecisionApiAction,
  staleConfirmationMessage,
  readRequiredMessage,
  isActionRequired,
  isDecisionListResponse,
  linkActions,
  type Decision,
  type DecisionActor,
  type DecisionApiAction,
  type DecisionApiClient,
  type DecisionList as DecisionListResponse,
} from './decisions';

const REQUIRED_LIMIT = 10;
const SUGGESTION_LIMIT = 3;

type ListState = {
  key: string;
  data: DecisionListResponse | null;
  error: string | null;
};

const INITIAL_LIST: ListState = { key: '', data: null, error: null };

function useDecisionList(
  category: 'ACTION_REQUIRED' | 'SUGGESTION',
  limit: number,
  deps: readonly unknown[],
) {
  const { get } = useApi();
  const [state, setState] = useState<ListState>(INITIAL_LIST);
  const [attempt, setAttempt] = useState(0);
  const generationRef = useRef(0);
  const query = `decisions?category=${category}&limit=${limit}`;
  const fallback =
    category === 'ACTION_REQUIRED'
      ? 'Impossible de charger les autres interventions.'
      : 'Impossible de charger les opportunités facultatives.';
  const key = [category, limit, attempt, ...deps].join('|');

  useEffect(() => {
    const controller = new AbortController();
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    let cancelled = false;
    get<unknown>(query, { signal: controller.signal })
      .then((raw) => {
        if (cancelled) return;
        if (!isDecisionListResponse(raw)) {
          throw new Error('Réponse de la liste des décisions inattendue.');
        }
        setState({ key, data: raw, error: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState((previous) => ({
          key,
          data: previous.data,
          error: getErrorMessage(error, fallback),
        }));
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [fallback, get, key, query]);

  const retry = () => setAttempt((value) => value + 1);
  const appendData = (append: (previous: DecisionListResponse) => DecisionListResponse) => {
    setState((previous) =>
      previous.key === key && previous.data
        ? { ...previous, data: append(previous.data) }
        : previous,
    );
  };
  return {
    get,
    key,
    data: state.data,
    error: state.error,
    loading: state.key !== key,
    retry,
    appendData,
    generationRef,
  };
}

/**
 * Consultation en place des « autres interventions » (aucune nouvelle route, aucun onglet).
 * Charge à la demande `GET /decisions?category=ACTION_REQUIRED` et
 * `GET /decisions?category=SUGGESTION` (opportunités facultatives), en parallèle. Toute erreur ou
 * liste incomplète reste explicite ; `Échap` referme et rend le focus.
 */
export function DecisionList({
  primaryId,
  refreshKey,
  resolvedIds,
  actor,
  timeZone,
  attenuateSuggestions = false,
  onResolved,
  onEscape,
  panelRef,
  awaitingRead,
  onStale,
  onReadRequired,
}: {
  primaryId: string | null;
  /** `generatedAt` de la synthèse : recharge la liste après un rafraîchissement confirmé. */
  refreshKey: string;
  resolvedIds: ReadonlySet<string>;
  actor: DecisionActor;
  timeZone: string;
  /** Posture Accompagner : les opportunités facultatives sont atténuées, jamais masquées. */
  attenuateSuggestions?: boolean;
  onResolved: (decision: Decision, message: string, affectsServiceContext: boolean) => void;
  onEscape: () => void;
  panelRef?: Ref<HTMLDivElement>;
  awaitingRead: boolean;
  onStale: (message: string) => void;
  onReadRequired: (message: string) => void;
}) {
  const required = useDecisionList('ACTION_REQUIRED', REQUIRED_LIMIT, [primaryId, refreshKey]);
  const suggestions = useDecisionList('SUGGESTION', SUGGESTION_LIMIT, [primaryId, refreshKey]);
  const [moreLoading, setMoreLoading] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const moreLockRef = useRef(false);
  const { patch, post, del } = useApi();
  const client: DecisionApiClient = { patch, post, del };

  const requiredData = required.data;
  const requiredItems = (requiredData?.data ?? []).filter(
    (decision) => decision.id !== primaryId && !resolvedIds.has(decision.id),
  );
  const suggestionItems = (suggestions.data?.data ?? []).filter(
    (decision) => decision.id !== primaryId && !resolvedIds.has(decision.id),
  );

  async function loadMore() {
    const cursor = requiredData?.pageInfo.nextCursor;
    if (!cursor || moreLockRef.current) return;
    moreLockRef.current = true;
    const generation = required.generationRef.current;
    setMoreLoading(true);
    setMoreError(null);
    try {
      const raw = await required.get<unknown>(
        `decisions?category=ACTION_REQUIRED&limit=${REQUIRED_LIMIT}&cursor=${encodeURIComponent(cursor)}`,
      );
      if (!isDecisionListResponse(raw)) {
        throw new Error('Réponse de la liste des décisions inattendue.');
      }
      if (generation !== required.generationRef.current) return;
      required.appendData((previous) => {
        const known = new Set(previous.data.map((decision) => decision.id));
        const merged = [
          ...previous.data,
          ...raw.data.filter((decision) => !known.has(decision.id)),
        ];
        return { ...raw, data: merged, count: merged.length };
      });
    } catch (error: unknown) {
      if (generation !== required.generationRef.current) return;
      setMoreError(getErrorMessage(error, 'Impossible de charger la suite des interventions.'));
    } finally {
      moreLockRef.current = false;
      setMoreLoading(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onEscape();
    }
  }

  const suggestionSectionVisible = suggestionItems.length > 0 || Boolean(suggestions.error);

  return (
    <div
      ref={panelRef}
      id="pilotage-other-decisions"
      role="region"
      aria-label="Autres interventions"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="mt-2 border-t border-border pt-4 outline-none transition-all duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
    >
      <div aria-busy={required.loading || undefined}>
        <p className="text-sm font-medium text-foreground">Interventions obligatoires</p>
        {required.error && (
          <div className="mt-2">
            <DataFetchError
              message={required.error}
              onRetry={required.retry}
              retrying={required.loading}
            />
          </div>
        )}
        {!requiredData && !required.error && required.loading && (
          <div className="mt-3 space-y-3" aria-label="Chargement des autres interventions">
            {[0, 1].map((item) => (
              <div key={item} className="space-y-1.5">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ))}
          </div>
        )}
        {requiredData && !requiredData.complete && (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            Certaines sources n’ont pas répondu : cette liste est incomplète.
          </p>
        )}
        {requiredData && requiredItems.length === 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            Aucune autre intervention à afficher.
          </p>
        )}
        {requiredData && requiredItems.length > 0 && (
          <ul className="mt-2 divide-y divide-border">
            {requiredItems.map((decision) => (
              <DecisionRow
                key={decision.id}
                decision={decision}
                actor={actor}
                client={client}
                timeZone={timeZone}
                onResolved={onResolved}
                awaitingRead={awaitingRead}
                onStale={onStale}
                onReadRequired={onReadRequired}
              />
            ))}
          </ul>
        )}
        {requiredData?.pageInfo.hasMore && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 transition-all duration-200 sm:min-h-9"
              onClick={() => void loadMore()}
              disabled={moreLoading}
              aria-busy={moreLoading || undefined}
            >
              {moreLoading && (
                <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />
              )}
              Afficher plus
            </Button>
            <span className="text-xs tabular-nums text-muted-foreground">
              {requiredItems.length} sur {requiredData.total} affichée
              {requiredItems.length > 1 ? 's' : ''}
            </span>
          </div>
        )}
        {moreError && (
          <p
            role="alert"
            className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive"
          >
            {moreError}
            <button
              type="button"
              onClick={() => void loadMore()}
              className="underline underline-offset-4 transition-all duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Réessayer
            </button>
          </p>
        )}
      </div>

      {suggestionSectionVisible && (
        <div
          className="mt-5 border-t border-border pt-4"
          aria-busy={suggestions.loading || undefined}
        >
          <p
            className={cn(
              'text-sm font-medium',
              attenuateSuggestions ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            Opportunités facultatives
          </p>
          {suggestions.error && (
            <div className="mt-2">
              <DataFetchError
                message={suggestions.error}
                onRetry={suggestions.retry}
                retrying={suggestions.loading}
              />
            </div>
          )}
          {suggestionItems.length > 0 && (
            <ul className="mt-2 divide-y divide-border">
              {suggestionItems.map((decision) => (
                <DecisionRow
                  key={decision.id}
                  decision={decision}
                  actor={actor}
                  client={client}
                  timeZone={timeZone}
                  attenuated={attenuateSuggestions}
                  onResolved={onResolved}
                  awaitingRead={awaitingRead}
                  onStale={onStale}
                  onReadRequired={onReadRequired}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function DecisionRow({
  decision,
  actor,
  client,
  timeZone,
  attenuated = false,
  onResolved,
  awaitingRead,
  onStale,
  onReadRequired,
}: {
  decision: Decision;
  actor: DecisionActor;
  client: DecisionApiClient;
  timeZone: string;
  attenuated?: boolean;
  onResolved: (decision: Decision, message: string, affectsServiceContext: boolean) => void;
  awaitingRead: boolean;
  onStale: (message: string) => void;
  onReadRequired: (message: string) => void;
}) {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // La boîte de dialogue garde la demande telle qu'elle a été lue à son ouverture.
  const [confirmation, setConfirmation] = useState<{
    decision: Decision;
    action: DecisionApiAction;
  } | null>(null);
  const lockRef = useRef(false);
  const pending = pendingKey !== null;
  const canAct = canUseDecisionActions(decision, actor);
  const requestLabel = decisionRequestLabel(decision, timeZone);
  const dueLabel = decisionDueLabel(decision, timeZone);
  const links = linkActions(decision);
  const api = apiActions(decision);
  const required = isActionRequired(decision);
  const confirmTitle = confirmation
    ? decisionActionLabel(confirmation.decision, confirmation.action, timeZone)
    : null;

  async function run(action: DecisionApiAction, read: Decision = decision) {
    if (lockRef.current) return;
    lockRef.current = true;
    setPendingKey(`${action.method}:${action.path}`);
    setError(null);
    try {
      await executeDecisionApiAction(client, read, action);
      onResolved(read, decisionResolvedMessage(read), decisionAffectsServiceContext(read));
    } catch (err: unknown) {
      const stale = staleConfirmationMessage(err);
      if (stale) {
        onStale(stale);
        return;
      }
      const unconfirmed = readRequiredMessage(read, err);
      if (unconfirmed) {
        onReadRequired(unconfirmed);
        return;
      }
      setError(getErrorMessage(err, 'L’action n’a pas pu être effectuée.'));
    } finally {
      lockRef.current = false;
      setPendingKey(null);
      setConfirmation(null);
    }
  }

  return (
    <li className="py-3 first:pt-0" data-opportunity-attenuated={attenuated ? 'true' : undefined}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge level={required ? 'action' : 'neutral'}>
              {required ? 'Action requise' : 'Opportunité facultative'}
            </StatusBadge>
            <span className="text-xs text-muted-foreground">
              {decisionDomainLabel(decision.domain)} · Priorité{' '}
              {decisionPriorityLabel(decision.priority)}
              {dueLabel ? ` · ${dueLabel}` : ''}
            </span>
          </div>
          <p
            className={cn(
              'text-sm font-medium',
              attenuated ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {decision.title}
          </p>
          {requestLabel && <p className="text-xs text-muted-foreground">{requestLabel}</p>}
          <p className="text-sm text-muted-foreground">{decision.reason}</p>
          {decision.summary && <p className="text-sm text-foreground/90">{decision.summary}</p>}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        {canAct && (api.length > 0 || links.length > 0) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {api.map((action) => {
              const actionKey = `${action.method}:${action.path}`;
              return (
                <Button
                  key={`${actionKey}:${action.label}`}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 transition-all duration-200 sm:min-h-9"
                  disabled={pending || awaitingRead}
                  aria-busy={pendingKey === actionKey || undefined}
                  onClick={() => {
                    if (action.requiresConfirmation) {
                      setConfirmation({ decision, action });
                    } else {
                      void run(action);
                    }
                  }}
                >
                  {pendingKey === actionKey && (
                    <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />
                  )}
                  {decisionActionLabel(decision, action, timeZone)}
                </Button>
              );
            })}
            {links.map((action) => (
              <Button
                key={`${action.href}:${action.label}`}
                asChild
                variant="ghost"
                size="sm"
                className="min-h-11 transition-all duration-200 sm:min-h-9"
              >
                <Link href={action.href}>{action.label}</Link>
              </Button>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmation !== null}
        title={confirmTitle ? `${confirmTitle} ?` : ''}
        description="Les conditions de validation et d’empreinte bancaire sont revérifiées au moment de confirmer."
        confirmLabel={confirmTitle ?? 'Confirmer'}
        pending={pending}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          if (confirmation) void run(confirmation.action, confirmation.decision);
        }}
      />
    </li>
  );
}
