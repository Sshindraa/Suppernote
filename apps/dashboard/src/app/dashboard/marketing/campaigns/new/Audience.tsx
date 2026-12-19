import Link from 'next/link';
import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { useApi } from '@/lib/api';
import { formatEUR } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  exclusionLabel,
  serviceProblem,
  type AudiencePreview,
  type Segment,
  type ServicePreview,
  type MarketingChannel,
  type Meal,
  type Goal,
} from './campaign';

type Target = {
  goal: Goal;
  date: string;
  meal: Meal;
  channel: MarketingChannel;
  selectedId: string;
  active: boolean;
};
type Result = { plan?: ServicePreview; group?: AudiencePreview; error?: unknown };

export function useAudience({ goal, date, meal, channel, selectedId, active }: Target) {
  const { orgId, get, post } = useApi();
  const [attempt, retry] = useState(0);
  const [segments, setSegments] = useState<Segment[]>();
  const [segmentsError, setSegmentsError] = useState<unknown>();
  const [response, setResponse] = useState<Result & { key: string }>();
  const fill = goal === 'service';
  const needSegments = active && !fill && !!orgId;
  useEffect(() => {
    if (!needSegments) return;
    let current = true;

    get<{ data: Segment[] }>('marketing/segments')
      .then(({ data }) => {
        if (current) {
          setSegmentsError(undefined);
          setSegments(data);
        }
      })
      .catch((error) => {
        if (current) {
          setSegments(undefined);
          setSegmentsError(error);
        }
      });
    return () => {
      current = false;
    };
  }, [get, needSegments, attempt]);

  const suggested = goal === 'return' ? 'dormant_90d' : goal === 'menu' ? 'regulars_365d' : null;
  const segment = fill
    ? undefined
    : segments?.find((item) =>
        selectedId ? item.id === selectedId : suggested && item.systemKey === suggested,
      );
  const segmentId = segment?.id;
  const key = JSON.stringify([orgId, fill, date, meal, channel, segmentId, attempt]);
  const ready = !!orgId && active && (fill ? !!date : !!segmentId);
  useEffect(() => {
    if (!ready) return;
    let current = true;
    const request = fill
      ? post<{ data: ServicePreview }>('marketing/fill-service/preview', {
          date,
          service: meal,
          channel,
        }).then(({ data }) => ({ plan: data }))
      : post<AudiencePreview>('marketing/campaigns/audience-preview', {
          channel,
          segmentId,
          sampleLimit: 5,
        }).then((group) => ({ group }));
    request
      .then((data) => {
        if (current) setResponse({ ...data, key });
      })
      .catch((error) => {
        if (current) setResponse({ error, key });
      });
    return () => {
      current = false;
    };
  }, [post, ready, key, fill, date, meal, channel, segmentId]);
  const result = response?.key === key ? response : undefined;
  const plan = result?.plan;
  const group = result?.group;
  const error = (!fill && segmentsError) || result?.error;
  function getProblem() {
    if (!orgId) return 'Sélectionnez un établissement pour vérifier les destinataires.';
    if (error)
      return fill
        ? 'Impossible de vérifier les disponibilités de ce service.'
        : error instanceof ApiError
          ? error.message
          : 'Impossible de vérifier les destinataires pour le moment.';
    if (fill && !date) return 'Choisissez la date du service.';
    if (!fill && segments && !segment)
      return segments.length
        ? 'Choisissez un groupe de clients.'
        : 'Créez un groupe de clients pour commencer.';
    return plan ? serviceProblem(plan) : '';
  }
  const problem = getProblem();
  return {
    goal,
    segments,
    segment,
    plan,
    group,
    problem,
    error,
    loading: !problem && !plan && !group,
    retry: () => {
      setSegmentsError(undefined);
      retry((value) => value + 1);
    },
  };
}

const groups: Record<string, { title: string; detail: string }> = {
  dormant_90d: {
    title: 'Pas revenus depuis plus de 90 jours',
    detail: 'Aucune réservation à venir.',
  },
  cancelled_without_return: {
    title: 'Après une annulation',
    detail: 'Au moins une annulation en un an et aucune réservation à venir.',
  },
  regulars_365d: { title: 'Habitués', detail: 'Au moins 3 visites en un an.' },
  vip_manual: { title: 'Clients VIP', detail: 'Clients que votre équipe a marqués comme VIP.' },
  first_visit_30d: {
    title: 'Visiteurs récents',
    detail: 'Une seule visite ces 30 derniers jours.',
  },
  no_show_365d: { title: 'Réservation non honorée', detail: 'Au moins une absence en un an.' },
  real_spend: {
    title: 'Achat enregistré en caisse',
    detail: 'Une dépense est associée à la fiche du client.',
  },
  language_known: { title: 'Langue renseignée', detail: 'Toutes les langues confondues.' },
};

export function groupName(segment: Segment) {
  return groups[segment.systemKey ?? '']?.title ?? segment.name;
}

const everyday = ['regulars_365d', 'vip_manual', 'first_visit_30d'];
const followUp = ['dormant_90d', 'cancelled_without_return'];

function GroupPicker({
  goal,
  segments,
  selected,
  onSelect,
}: {
  goal: Goal;
  segments: Segment[];
  selected?: Segment;
  onSelect: (id: string) => void;
}) {
  const mainKeys =
    goal === 'return' ? followUp : goal === 'menu' ? everyday : [...everyday, 'dormant_90d'];
  const primary = mainKeys.flatMap((key) => segments.filter((item) => item.systemKey === key));
  const secondary = segments.filter((item) => !primary.includes(item));
  const advancedKeys = ['no_show_365d', 'real_spend', 'language_known'];
  const advanced = secondary.filter((item) => advancedKeys.includes(item.systemKey ?? ''));
  const others = secondary.filter((item) => !advanced.includes(item));
  const otherSelected = selected && secondary.includes(selected);
  function choice(item: Segment) {
    const checked = selected?.id === item.id;
    const detail = groups[item.systemKey ?? '']?.detail ?? item.systemDescription;
    return (
      <label
        key={item.id}
        className={cn(
          'flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 transition-all duration-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
          checked
            ? 'border-foreground bg-muted/60'
            : 'border-border bg-card hover:border-foreground/50',
        )}
      >
        <input
          type="radio"
          name="campaign-audience"
          value={item.id}
          checked={checked}
          onChange={() => onSelect(item.id)}
          className="sr-only"
        />
        <span
          aria-hidden
          className={cn(
            'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border',
            checked
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-muted-foreground/60',
          )}
        >
          {checked && <Check className="size-3" strokeWidth={3} />}
        </span>
        <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
          <span className="block font-semibold">{groupName(item)}</span>
          {detail && <span className="mt-1 block text-muted-foreground">{detail}</span>}
        </span>
      </label>
    );
  }
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="sr-only">Groupe de clients</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {(primary.length ? primary : secondary).map(choice)}
      </div>
      {!!primary.length && !!secondary.length && (
        <details open={otherSelected || undefined} className="text-sm">
          <summary className="cursor-pointer py-2 font-medium transition-all duration-200 hover:text-muted-foreground">
            Autres groupes et filtres {otherSelected && ' · ' + groupName(selected)}
          </summary>
          <div className="grid gap-2 sm:grid-cols-2">{others.map(choice)}</div>
          {!!advanced.length && (
            <div className="mt-3 space-y-2">
              <p className="font-medium text-muted-foreground">Filtres avancés</p>
              <div className="grid gap-2 sm:grid-cols-2">{advanced.map(choice)}</div>
            </div>
          )}
        </details>
      )}
    </fieldset>
  );
}

export function Recipients({
  audience,
  fill,
  onSelect,
  chooseGroup,
}: {
  audience: ReturnType<typeof useAudience>;
  fill: boolean;
  onSelect?: (id: string) => void;
  chooseGroup?: () => void;
}) {
  const { segments, segment, group, plan, loading, error, problem, retry } = audience;
  const lock = featureLockFromError(error);
  if (lock) return <FeatureLockCard lock={lock} feature="Campagnes" />;
  const reasons = Object.entries(group?.excludedByReason ?? plan?.excludedByReason ?? {}).filter(
    ([, n]) => n > 0,
  );
  const count = group?.eligibleCount ?? plan?.sends ?? plan?.audience;
  const choosingGroup = onSelect && !fill && segments?.length && !segment && !error;
  return (
    <div className="space-y-4">
      {fill && onSelect && (
        <p className="text-sm text-muted-foreground">
          Suppernote privilégie les clients qui viennent sur ce créneau et écarte ceux qui ont déjà
          réservé ce jour-là.
        </p>
      )}
      {!fill && !!segments?.length && onSelect && (
        <GroupPicker
          goal={audience.goal}
          segments={segments}
          selected={segment}
          onSelect={onSelect}
        />
      )}
      {loading && (
        <Skeleton
          className="h-20 w-full"
          role="status"
          aria-label="Vérification des destinataires"
        />
      )}
      {plan?.freePlaces != null && <p>{plan.freePlaces} places disponibles</p>}
      {problem && !choosingGroup && (
        <div className="space-y-2" role={error ? 'alert' : 'status'}>
          <p className="text-sm text-muted-foreground">{problem}</p>
          {!!error && (
            <Button variant="outline" onClick={retry}>
              Réessayer
            </Button>
          )}
          {!!error && fill && chooseGroup && (
            <div>
              <Button
                variant="link"
                className="h-auto whitespace-normal px-0 text-left"
                onClick={chooseGroup}
              >
                Choisir un groupe sans vérifier les places
              </Button>
            </div>
          )}
          {!fill && segments?.length === 0 && (
            <Link href="/dashboard/marketing/segments" className="text-sm underline">
              Gérer les groupes
            </Link>
          )}
        </div>
      )}
      {group && (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">Clients candidats</p>
            <p className="mt-1 text-xl font-semibold">{group.candidateCount}</p>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">Éligibles</p>
            <p className="mt-1 text-xl font-semibold">{group.eligibleCount}</p>
          </div>
        </div>
      )}
      {count != null && (
        <div className="space-y-2 rounded-xl bg-muted/50 p-4" aria-live="polite">
          <p className="text-sm font-medium">
            {group?.candidateCount === 0 ? (
              'Aucun client dans ce groupe pour le moment.'
            ) : (
              <>
                <span className="mr-1 text-2xl font-semibold">{count}</span>{' '}
                {count <= 1 ? 'destinataire' : 'destinataires'}{' '}
                {group &&
                  'sur ' +
                    group.candidateCount +
                    (group.candidateCount === 1 ? ' client' : ' clients')}
              </>
            )}
          </p>
          {plan?.costEstimate && (
            <p className="text-sm">
              Coût du modèle proposé · {formatEUR(plan.costEstimate.amount, 'Indisponible')}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {group?.candidateCount === 0
              ? 'Choisissez un autre groupe ou gardez un brouillon.'
              : count === 0
                ? 'Aucun client ne peut recevoir ce message sur ce canal. Essayez un autre canal ou un autre groupe.'
                : 'Seuls les clients ayant accepté ce canal sont retenus.'}
          </p>
          {(reasons.length > 0 ||
            !!group?.sample.length ||
            !!plan?.excludedSameDay ||
            !!plan?.excludedNearby) && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Voir le détail</summary>
              {reasons.map(([key, n]) => (
                <p key={key} className="mt-2">
                  <span>{exclusionLabel(key)}</span> · {n}
                </p>
              ))}
              {!!plan?.excludedSameDay && <p>Déjà réservés ce jour · {plan.excludedSameDay}</p>}
              {!!plan?.excludedNearby && <p>Réservation proche · {plan.excludedNearby}</p>}
              {!!group?.sample.length && (
                <p className="mt-2">
                  Exemples de destinataires ·{' '}
                  {group.sample.map((item) => item.name || 'Sans nom').join(', ')}
                </p>
              )}
            </details>
          )}
        </div>
      )}
    </div>
  );
}
