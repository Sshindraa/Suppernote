import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import type { MarketingChannel, Meal } from './campaign';

type Group = {
  key: string;
  label: string;
  interest: 'OBSERVE' | 'POSSIBLE' | 'INCONNU';
  recommended: boolean;
  ids: string[];
};

export type SelectionPreview = {
  advice: { send: boolean; blocking: boolean; code: string; message: string };
  timeZone: string;
  groups: Group[];
  excluded: Array<{ key: string; label: string; count: number }>;
  limits: string[];
  holdout: number;
};

type Person = { id: string; name: string | null; fact: string };

/** Ce que le gérant a décidé, pour un établissement. */
type Decisions = {
  org?: string;
  choices: Record<string, { on: boolean; label: string }>;
  removed: Record<string, string>;
  /** Public d'un brouillon repris : un client devenu éligible depuis ne s'ajoute pas tout seul. */
  only?: Set<string>;
};

const NONE: Decisions = { choices: {}, removed: {} };

type Asked = {
  goal: 'service' | 'return' | 'occasion' | 'group' | 'subscribers';
  target: { date: string; service: Meal } | null;
  segmentId?: string;
  channel: MarketingChannel;
  /** Seulement quand une date indicative est saisie. */
  sendAt: string | null;
  active: boolean;
};

const PAGE = 50;
const INTEREST = {
  OBSERVE: 'Intérêt déjà montré',
  POSSIBLE: 'Intérêt possible',
  INCONNU: 'Aucune information',
};

/** « 3 clients », ou « 3 abonnés » quand l'annonce ne part qu'à eux. */
export const people = (n: number, goal: Asked['goal']) =>
  `${n} ${goal === 'subscribers' ? 'abonné' : 'client'}${n > 1 ? 's' : ''}`;

/**
 * Destinataires préparés par Suppernote, et les décisions du gérant. Les décisions vivent à part de
 * l'aperçu : un recalcul (date, heure, nouvel essai) ne les efface pas.
 */
export function useSelection({ goal, target, segmentId, channel, sendAt, active }: Asked) {
  const { orgId, post } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    key: string;
    scope: string;
    data?: SelectionPreview;
    /** L'aperçu précédent de la même demande, pour dire ce que le recalcul a changé. */
    before?: SelectionPreview;
    error?: unknown;
  }>();
  const [decisions, setDecisions] = useState<Decisions>(NONE);
  // Les noms retirés d'un établissement ne s'affichent jamais dans un autre.
  const { choices, removed, only } = decisions.org === orgId ? decisions : NONE;
  const isOut = (id: string) => id in removed || (!!only && !only.has(id));
  const decide = (change: (old: Decisions) => Partial<Decisions>) =>
    setDecisions((old) => {
      const mine = old.org === orgId ? old : NONE;
      return { ...mine, ...change(mine), org: orgId };
    });
  // Les choix de groupes valent pour un objectif et un groupe choisi ; les retraits, partout.
  const scope = `${orgId}|${goal}|${segmentId ?? ''}`;

  const request = {
    goal,
    channel,
    ...(goal === 'group' && { segmentId }),
    ...(target && { target }),
    ...(sendAt && { sendAt }),
  };
  const body = JSON.stringify(request);
  const key = `${orgId}|${attempt}|${body}`;
  const dateMissing = goal === 'service' && !target?.date;
  const asked = !!orgId && active && !dateMissing && (goal !== 'group' || !!segmentId);
  useEffect(() => {
    if (!asked) return;
    let current = true;
    const answer = (result: { data?: SelectionPreview; error?: unknown }) => {
      if (!current) return;
      setResponse((old) => {
        const last = old?.scope === scope ? (old.data ?? old.before) : undefined;
        return { key, scope, before: last, ...result };
      });
    };
    post<{ data: SelectionPreview }>('marketing/recipients/preview', JSON.parse(body))
      .then(({ data }) => answer({ data }))
      .catch((error: unknown) => answer({ error }));
    return () => {
      current = false;
    };
  }, [post, asked, key, body, scope]);

  const result = response?.key === key ? response : undefined;
  const data = result?.data;
  const isOn = (group: Group) => choices[`${scope}|${group.key}`]?.on ?? group.recommended;
  const idsOf = (preview?: SelectionPreview) =>
    preview?.groups
      .filter(isOn)
      .flatMap((group) => group.ids)
      .filter((id) => !isOut(id)) ?? [];
  const ids = idsOf(data);
  const previous = result?.before && data ? new Set(idsOf(result.before)) : null;
  const now = new Set(ids);
  const added = previous ? ids.filter((id) => !previous.has(id)).length : 0;
  const gone = previous ? [...previous].filter((id) => !now.has(id)).length : 0;
  const lapsed = data
    ? Object.entries(choices)
        .filter(([id]) => id.startsWith(`${scope}|`))
        .filter(([id]) => !data.groups.some((group) => `${scope}|${group.key}` === id))
        .map(([, choice]) => choice.label)
    : [];

  return {
    request,
    data,
    ids,
    count: ids.length,
    added,
    gone,
    lapsed,
    removed,
    isOn,
    isOut,
    /** Clients proposés que le brouillon repris ne contenait pas. */
    newcomers:
      only && data
        ? data.groups
            .filter(isOn)
            .flatMap((group) => group.ids)
            .filter((id) => !only.has(id)).length
        : 0,
    keepOnly: (ids?: string[]) => decide(() => ({ only: ids && new Set(ids) })),
    edited: Object.keys(choices).length > 0 || Object.keys(removed).length > 0,
    error: result?.error,
    failed: !!result?.error,
    asked,
    problem: !orgId
      ? 'Sélectionnez un établissement pour vérifier les destinataires.'
      : dateMissing
        ? 'Choisissez la date du service.'
        : '',
    ready: !!data && !data.advice.blocking && ids.length > 0,
    toggleGroup: (group: Group) =>
      decide((old) => ({
        choices: {
          ...old.choices,
          [`${scope}|${group.key}`]: { on: !isOn(group), label: group.label },
        },
      })),
    togglePerson: (person: Person) =>
      decide((old) => {
        const next = { ...old.removed };
        const out = person.id in next || (!!old.only && !old.only.has(person.id));
        if (out) delete next[person.id];
        else next[person.id] = person.name || 'Sans nom';
        const kept = out && old.only ? new Set(old.only).add(person.id) : old.only;
        return { removed: next, only: kept };
      }),
    retry: () => setAttempt((value) => value + 1),
  };
}

type State = ReturnType<typeof useSelection>;

/** Ce qu'un recalcul a changé, et ce qui reste de vos choix. */
export function SelectionNotices({ selection }: { selection: State }) {
  const { added, gone, lapsed } = selection;
  const removed = Object.keys(selection.removed).length;
  if (!selection.data || (!added && !gone && !lapsed.length && !removed)) return null;
  const { goal } = selection.request;
  const noun = goal === 'subscribers' ? 'abonné' : 'client';
  const changes = [
    added && `${people(added, goal)} de plus`,
    gone && `${people(gone, goal)} de moins`,
  ].filter(Boolean);
  return (
    <div role="status" className="space-y-1 text-sm text-muted-foreground">
      {changes.length > 0 && <p>La sélection a été recalculée : {changes.join(', ')}.</p>}
      {removed > 0 && (
        <p>
          {removed > 1
            ? `Les ${removed} ${noun}s que vous avez retirés restent écartés.`
            : goal === 'subscribers'
              ? 'L’abonné que vous avez retiré reste écarté.'
              : 'Le client que vous avez retiré reste écarté.'}
        </p>
      )}
      {lapsed.map((label) => (
        <p key={label}>
          Votre choix sur « {label} » ne s’applique plus : ce groupe est vide maintenant.
        </p>
      ))}
    </div>
  );
}

function Row({ person, selection }: { person: Person; selection: State }) {
  const removed = selection.isOut(person.id);
  const name = person.name || 'Sans nom';
  return (
    <li className="flex items-center gap-2 py-2">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className={removed ? 'line-through' : 'font-medium'}>{name}</span>
        {person.fact && <span className="block text-muted-foreground">{person.fact}</span>}
      </span>
      <Button
        variant="ghost"
        className="min-h-11"
        aria-label={`${removed ? 'Remettre' : 'Retirer'} ${name}`}
        onClick={() => selection.togglePerson(person)}
      >
        {removed ? 'Remettre' : 'Retirer'}
      </Button>
    </li>
  );
}

/** Une liste lue page par page sur le serveur : un groupe, ou les résultats d'une recherche. */
function People({
  selection,
  group,
  search,
}: {
  selection: State;
  group?: string;
  search?: string;
}) {
  const { post } = useApi();
  const body = JSON.stringify({ ...selection.request, group, search });
  const [pages, setPages] = useState(1);
  const [result, setResult] = useState<{
    body: string;
    total: number;
    people: Person[];
    failed?: boolean;
  }>();
  useEffect(() => {
    let current = true;
    const offset = (pages - 1) * PAGE;
    post<{ data: { total: number; people: Person[] } }>('marketing/recipients/people', {
      ...JSON.parse(body),
      offset,
      limit: PAGE,
    })
      .then(({ data }) => {
        if (!current) return;
        setResult((old) => ({
          body,
          total: data.total,
          people: [...(offset && old?.body === body ? old.people : []), ...data.people],
        }));
      })
      .catch(() => {
        if (current) setResult({ body, total: 0, people: [], failed: true });
      });
    return () => {
      current = false;
    };
  }, [post, body, pages]);

  if (result?.body !== body) {
    return <Skeleton className="h-11 w-full" role="status" aria-label="Chargement des clients" />;
  }
  if (result.failed) {
    return (
      <p role="alert" className="py-2 text-muted-foreground">
        La liste n’a pas pu être chargée. Vos choix sont conservés.
      </p>
    );
  }
  if (!result.total) return <p className="py-2 text-muted-foreground">Aucun client trouvé.</p>;
  return (
    <>
      <ul className="divide-y divide-border">
        {result.people.map((person) => (
          <Row key={person.id} person={person} selection={selection} />
        ))}
      </ul>
      {result.people.length < result.total && (
        <Button variant="outline" className="min-h-11" onClick={() => setPages(pages + 1)}>
          Voir plus ({result.people.length} sur {result.total})
        </Button>
      )}
    </>
  );
}

function Lists({ selection }: { selection: State }) {
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const { data, removed } = selection;
  if (!data) return null;
  const gone = Object.entries(removed);
  return (
    <div className="space-y-2">
      <Input
        type="search"
        aria-label="Rechercher un client"
        placeholder="Rechercher un client"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      {search ? (
        <People key={search} selection={selection} search={search} />
      ) : (
        data.groups.map((group) => {
          const out = group.ids.filter(selection.isOut).length;
          return (
            <div key={group.key} className="rounded-xl border border-border p-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={selection.isOn(group)}
                  onChange={() => selection.toggleGroup(group)}
                />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block font-semibold">{group.label}</span>
                  <span className="block text-muted-foreground">{INTEREST[group.interest]}</span>
                </span>
                <span className="font-semibold tabular-nums">{group.ids.length - out}</span>
              </label>
              <Button
                variant="link"
                className="min-h-11 px-0 text-muted-foreground"
                aria-expanded={open === group.key}
                onClick={() => setOpen(open === group.key ? '' : group.key)}
              >
                {open === group.key ? 'Masquer les clients' : 'Voir les clients'}
              </Button>
              {open === group.key && <People selection={selection} group={group.key} />}
            </div>
          );
        })
      )}
      {gone.length > 0 && (
        <div className="pt-2">
          <p className="font-medium">Retirés par vous</p>
          <ul className="divide-y divide-border">
            {gone.map(([id, name]) => (
              <Row key={id} person={{ id, name, fact: '' }} selection={selection} />
            ))}
          </ul>
        </div>
      )}
      {data.excluded.length > 0 && (
        <div className="space-y-1 pt-2">
          <p className="font-medium">Écartés</p>
          {data.excluded.map((item) => (
            <p key={item.key} className="text-muted-foreground">
              {item.label} · {item.count}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export function Selection({
  selection,
  chooseLabel,
  onChooseGroup,
  bare,
}: {
  /** Le nombre est déjà dit par l'écran qui l'accueille : pas de second compteur ni de cadre. */
  bare?: boolean;
  selection: State;
  chooseLabel?: string;
  onChooseGroup?: () => void;
}) {
  const { data, error, problem, count } = selection;
  const [shown, setShown] = useState(false);
  const lock = featureLockFromError(error);
  if (lock) return <FeatureLockCard lock={lock} feature="Campagnes" />;
  const manual = onChooseGroup && (
    <Button
      variant="link"
      className="h-auto min-h-11 whitespace-normal px-0 text-left"
      onClick={onChooseGroup}
    >
      {chooseLabel}
    </Button>
  );
  if (problem) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {problem}
      </p>
    );
  }
  if (selection.failed) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-muted-foreground">
          {error instanceof ApiError && error.status === 429
            ? 'Trop de demandes en peu de temps. Patientez une minute, puis réessayez.'
            : error instanceof ApiError && error.status === 403
              ? 'Votre accès ne permet pas de préparer des invitations.'
              : 'Impossible de préparer les destinataires pour le moment.'}
          {selection.edited && ' Vos choix sont conservés.'}
        </p>
        <Button variant="outline" onClick={selection.retry}>
          Réessayer
        </Button>
        <div>{manual}</div>
      </div>
    );
  }
  if (!data) {
    if (!selection.asked) return null;
    return (
      <div className="space-y-2">
        <Skeleton
          className="h-32 w-full"
          role="status"
          aria-label="Vérification des destinataires"
        />
        {manual}
      </div>
    );
  }
  const { advice, excluded, limits, holdout, groups } = data;
  const kept = groups.filter(selection.isOn);
  const main = kept.reduce<Group | undefined>(
    (best, group) => (!best || group.ids.length > best.ids.length ? group : best),
    undefined,
  );
  const excludedCount = (key: string) => excluded.find((item) => item.key === key)?.count ?? 0;
  const booked = excludedCount('ALREADY_BOOKED');
  const solicited = excludedCount('SOLICITED');
  return (
    <div className="space-y-3">
      {!advice.send && (
        <div role="status" className="rounded-xl border border-warning/40 bg-warning/10 p-4">
          <p className="text-sm font-semibold">
            {advice.blocking
              ? 'Pas d’envoi possible pour le moment'
              : 'Mieux vaut ne pas envoyer cette fois'}
          </p>
          <p className="mt-1 text-sm">{advice.message}</p>
        </div>
      )}
      {!advice.blocking && (
        <div
          className={bare ? 'space-y-2' : 'space-y-2 rounded-xl bg-muted/50 p-4'}
          aria-live="polite"
        >
          {!bare && (
            <p className="text-sm font-medium">
              <span className="mr-1 text-2xl font-semibold">{count}</span>{' '}
              {people(count, selection.request.goal).replace(/^\d+ /, '')}{' '}
              {count > 1 ? 'sélectionnés' : 'sélectionné'}
            </p>
          )}
          {!bare && main && count > 0 && selection.request.goal !== 'subscribers' && (
            <p className="text-sm">Groupe principal : {main.label}.</p>
          )}
          {solicited > 0 && (
            <p className="text-sm text-muted-foreground">
              {people(solicited, selection.request.goal)} déjà invités récemment : laissés
              tranquilles.
            </p>
          )}
          {booked > 0 && (
            <p className="text-sm text-muted-foreground">
              {booked} {booked > 1 ? 'ont' : 'a'} déjà réservé.
            </p>
          )}
          {holdout > 0 && count > 0 && (
            <p className="text-sm text-muted-foreground">
              {selection.edited
                ? 'Une partie pourra être gardée sans message, pour mesurer l’effet de l’invitation.'
                : `${holdout} d’entre eux ne recevront rien, pour mesurer l’effet de l’invitation.`}
            </p>
          )}
          {limits.map((limit) => (
            <p key={limit} className="text-sm text-muted-foreground">
              {limit}
            </p>
          ))}
        </div>
      )}
      <SelectionNotices selection={selection} />
      {!advice.blocking && (groups.length > 0 || excluded.length > 0) && (
        <div className="text-sm">
          <Button
            variant="link"
            className="min-h-11 px-0"
            aria-expanded={shown}
            onClick={() => setShown(!shown)}
          >
            {shown ? 'Masquer la sélection' : 'Voir la sélection'}
          </Button>
          {shown && <Lists selection={selection} />}
        </div>
      )}
      {manual}
    </div>
  );
}
