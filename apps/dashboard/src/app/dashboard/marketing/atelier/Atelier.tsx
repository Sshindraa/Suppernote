'use client';

/**
 * La nouvelle page Marketing, ouverte aux établissements de `MARKETING_STUDIO_RESTAURANT_IDS` ; les
 * autres gardent l'ancienne page. Une annonce en grand avec sa question, et le programme. La
 * disposition précédente (`version="v1"`) reste là pour comparer : liste à gauche, création à droite.
 */
import { replaceDishPrice } from '@suppernote/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useSiteSelection } from '@/features/sites/site-context';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { parisToday } from '@/lib/paris-date';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/types/api';
import { readChoice, readWork, writeChoice } from '../announce/announce';
import { useWorkOwner } from '../announce/useWorkOwner';
import { campaignErrorLabel } from '../campaign-labels';
import { CampaignResults, revenueLabel, type CampaignReport } from '../CampaignResults';
import { serviceEnded, type CampaignPreview } from '../campaigns/new/campaign';
import { LaunchCampaignDialog } from '../LaunchCampaignDialog';
import { ResumeDialog, type ResumeChanges } from '../ResumeDialog';
import { ServiceFillReport } from '../ServiceFillReport';
import { AutomationsDialog } from './AutomationsDialog';
import { EmailPreview, Thumbnail, type Creation } from './Creation';
import { FillSuggestionLine } from './FillSuggestionLine';
import {
  clients,
  decisionsOf,
  forecastOf,
  engagementOf,
  nextDecision,
  questionFor,
  unverifiedOf,
  reachOf,
  signal,
  when,
  type Campaign,
  type Question,
} from './model';
import { Programme, shortName } from './Programme';
import { Proposal } from './Proposal';
import { Sheet, type Move, type View } from './Sheet';
import type { DecisionRef, Kept, StudioReading } from './types';

const shortDay = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
const HELD = ['CARD_CHANGED', 'PHOTO_RIGHTS'];

/** Une page d'historique. Les annonces en cours, elles, sont toutes lues. */
const HISTORY = 20;
/** Où l'on était avant de partir annoncer, remplir ou composer : on y revient. */
const RETURN_KEY = 'suppernote:marketing:retour';
/** La nouvelle annonce proposée, choisie comme une autre : une relecture ne la remplace pas. */
const NEW = 'nouvelle';
/** Un envoi plus récent que cela reste devant tant que rien d'autre n'attend. */
const FRESH_MS = 3 * 86_400_000;

type List = { campaigns: Campaign[]; cursor: string | null };
type Older = { rows: Campaign[]; cursor?: string | null; loading?: boolean; failed?: boolean };
type Studio = { reading: StudioReading; creations: Record<string, Creation> };

const REFUSALS: Record<string, string> = {
  CARTE_CHANGEE: 'Le prix de votre carte a changé entre-temps.',
  ANNONCE_MODIFIEE: 'Une des annonces a changé depuis que la page est ouverte.',
  PRIX_AMBIGU: 'Un montant apparaît deux fois : corrigez-le dans le message.',
  DEPART_TROP_PROCHE: 'Un envoi part dans moins de dix minutes.',
  ANNONCE_NON_MODIFIABLE: 'Une des annonces n’est plus modifiable.',
  ANNONCE_AUTRE_PLAT: 'Une des annonces ne porte pas sur ce plat.',
  CIRCONSTANCES_CHANGEES: 'La situation a changé : relisez avant de choisir.',
};

/** Une annonce de plat jamais partie, même déprogrammée, se rouvre là où elle a été faite. */
const composer = ({ id, status, objective }: Campaign, step = '') =>
  (status === 'DRAFT' || status === 'READY') && objective === 'Annoncer un plat'
    ? `/dashboard/marketing/announce?id=${encodeURIComponent(id)}`
    : `/dashboard/marketing/campaigns/new?id=${encodeURIComponent(id)}${step}`;

function useWide() {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

const entry = (id: string) => document.querySelector<HTMLElement>(`[data-entry="${id}"]`);

/** Refus temporaire du serveur : rien n'a été fait, et la connexion n'est pas en cause. */
const limited = (err: unknown) => err instanceof ApiError && err.status === 429;
const LIMITED =
  'Trop de demandes en peu de temps. Rien n’a été modifié et vos choix sont gardés : recommencez dans quelques instants.';

export function Atelier({ version = 'v2' }: { version?: 'v1' | 'v2' }) {
  const scene = version === 'v2';
  const { get, post, del, orgId } = useApi();
  const owner = useWorkOwner();
  const router = useRouter();
  const wide = useWide();
  const readOnly = useSiteSelection().activeSite?.role === 'READ_ONLY';
  const [list, setList] = useState<List | null>(null);
  const [older, setOlder] = useState<Older>({ rows: [] });
  const [studio, setStudio] = useState<Studio | null>(null);
  const [studioFailed, setStudioFailed] = useState(false);
  /** Une relecture est en cours : ce qui est affiché date de la précédente. */
  const [rereading, setRereading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [previews, setPreviews] = useState<Record<string, CampaignPreview | 'erreur'>>({});
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [step, setStep] = useState<'prix' | 'report' | 'resultats' | null>(null);
  const [reports, setReports] = useState<Record<string, CampaignReport>>({});
  const [reportLock, setReportLock] = useState<ReturnType<typeof featureLockFromError>>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ id: string; text: string }>();
  /** Ce que le serveur prévoit pour le report affiché. */
  const [forecast, setForecast] = useState<{ id: string; expected: number }>();
  const photosAsked = useRef(false);
  const [abandoning, setAbandoning] = useState<Campaign | null>(null);
  const [launching, setLaunching] = useState<Campaign | null>(null);
  const [resuming, setResuming] = useState<{ campaign: Campaign; recipients: number } | null>(null);
  const [resumeError, setResumeError] = useState('');
  const [automations, setAutomations] = useState(false);
  const asked = useRef(new Set<string>());
  /** Où se trouvait la ligne avant une intervention, ou `true` après un toucher sur téléphone. */
  const anchor = useRef<{ id: string; top: number } | { id: string; reveal: true } | null>(null);

  /**
   * La liste d'abord, la vérification des destinataires ensuite : c'est elle, la lecture longue. Une
   * relecture remplace les deux ensemble, pour ne pas reposer une question déjà réglée.
   */
  const readAt = useRef(0);
  const load = useCallback(async () => {
    readAt.current = Date.now();
    setRereading(true);
    const checking = Promise.all([
      get<{ data: StudioReading }>('marketing/studio'),
      get<{ data: Array<Creation & { campaignId: string }> }>('marketing/studio/creations'),
    ]).catch(() => null);
    const [open, closed] = await Promise.all([
      get<{ data: Campaign[] }>('marketing/campaigns?scope=open'),
      get<{ data: Campaign[] }>(`marketing/campaigns?scope=closed&limit=${HISTORY}`),
    ]);
    const next: List = {
      campaigns: [...open.data, ...closed.data],
      cursor: closed.data.length === HISTORY ? closed.data.at(-1)!.id : null,
    };
    setList((current) => current ?? next);
    const read = await checking;
    setRereading(false);
    setList(next);
    setError(null);
    setStudioFailed(!read);
    setStudio(
      read && {
        reading: read[0].data,
        creations: Object.fromEntries(read[1].data.map((v) => [v.campaignId, v])),
      },
    );
  }, [get]);

  useEffect(() => {
    const wanted =
      new URLSearchParams(window.location.search).get('campaign') ??
      window.sessionStorage.getItem(RETURN_KEY);
    window.sessionStorage.removeItem(RETURN_KEY);
    // Rejoué à l'identique, l'effet ne doit pas effacer ce qu'il vient de retrouver.
    if (wanted) setSelected(wanted);
    if (window.location.hash === '#automations-title') setAutomations(true);
    load().catch(setError);
  }, [load]);

  // Un autre appareil a pu agir : au retour sur la page, on relit.
  useEffect(() => {
    const refresh = () => {
      // Passer d'un onglet à l'autre ne doit pas relire la page à chaque fois.
      if (document.visibilityState === 'visible' && Date.now() - readAt.current > 10_000)
        load().catch(setError);
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [load]);

  // Une lecture se rejoue sans risque ; une action, jamais.
  useEffect(() => {
    if (!limited(error)) return;
    const timer = setTimeout(() => load().catch(setError), 20_000);
    return () => clearTimeout(timer);
  }, [error, load]);

  const reading = studio?.reading;
  const all = [
    ...new Map([...older.rows, ...(list?.campaigns ?? [])].map((c) => [c.id, c] as const)).values(),
  ];

  // Les photos arrivent après la liste, et seulement pour les annonces ouvertes (douze au plus).
  useEffect(() => {
    if (!list || photosAsked.current) return;
    photosAsked.current = true;
    const ids = list.campaigns
      .filter((c) => ['SCHEDULED', 'SENDING', 'DRAFT', 'READY', 'PAUSED'].includes(c.status))
      .map((c) => c.id)
      .slice(0, 12);
    if (!ids.length) return;
    get<{ data: Array<{ campaignId: string; photoDataUrl: string | null }> }>(
      `marketing/studio/creations?photos=${ids.join(',')}`,
    )
      .then((found) =>
        setPhotos(Object.fromEntries(found.data.map((p) => [p.campaignId, p.photoDataUrl]))),
      )
      // Sans photo, la vignette typographique reste.
      .catch(() => undefined);
  }, [list, get]);

  // Un lien peut viser une annonce plus ancienne que la première page d'historique.
  const missing =
    list && selected && selected !== NEW && !all.some((c) => c.id === selected)
      ? selected
      : undefined;
  useEffect(() => {
    if (!missing) return;
    get<{ data: Campaign }>(`marketing/campaigns/${missing}`)
      .then(({ data }) => setOlder((o) => ({ ...o, rows: [...o.rows, data] })))
      .catch(() => {
        setSelected(null);
        setNotice({ id: missing, text: 'Cette annonce est introuvable.' });
      });
  }, [missing, get]);

  const more = older.cursor === undefined ? list?.cursor : older.cursor;
  function loadOlder() {
    setOlder((o) => ({ ...o, loading: true, failed: false }));
    get<{ data: Campaign[] }>(
      `marketing/campaigns?scope=closed&limit=${HISTORY}&cursor=${encodeURIComponent(more!)}`,
    )
      .then(({ data }) =>
        setOlder((o) => ({
          rows: [...o.rows, ...data],
          cursor: data.length === HISTORY ? data.at(-1)!.id : null,
        })),
      )
      .catch(() => setOlder((o) => ({ ...o, loading: false, failed: true })));
  }

  /** Avant de partir vers un autre écran : on reviendra sur l'annonce affichée. */
  const leave = () => {
    const id = selected ?? '';
    // Rien n’était choisi : au retour, l’annonce qu’on vient d’enregistrer doit passer devant.
    if (id && id !== NEW) window.sessionStorage.setItem(RETURN_KEY, id);
  };
  const go = (href: string) => {
    leave();
    router.push(href);
  };

  const select = (id: string | null) => {
    setSelected(id);
    setStep(null);
    window.history.replaceState(null, '', id ? `?campaign=${id}` : window.location.pathname);
  };

  /** La position de lecture : la ligne ouverte reste où elle était. */
  useLayoutEffect(() => {
    const held = anchor.current;
    if (!held || busy) return;
    const element = entry(held.id);
    if (!element) return;
    anchor.current = null;
    if ('reveal' in held) element.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    else window.scrollBy(0, element.getBoundingClientRect().top - Math.max(held.top, 96));
  });

  const questions = new Map<string, Question>(
    reading
      ? all.flatMap((c) => {
          const question = questionFor(c, reading);
          return question ? [[c.id, question] as const] : [];
        })
      : [],
  );
  const decisions = reading ? decisionsOf(reading, [...questions.keys()]) : [];
  const first = decisions[0]?.[0];

  const byDate = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');
  const sections: Array<[string, Campaign[]]> = [
    [
      'Envois à venir',
      all
        .filter((c) => ['SCHEDULED', 'SENDING'].includes(c.status))
        .sort((a, b) => byDate(a.scheduledAt, b.scheduledAt)),
    ],
    [
      'Brouillons',
      all
        .filter((c) => ['DRAFT', 'READY', 'PAUSED'].includes(c.status))
        .sort((a, b) => Number(b.status === 'PAUSED') - Number(a.status === 'PAUSED')),
    ],
    [
      'Historique',
      all
        .filter((c) => ['SENT', 'FAILED', 'CANCELLED'].includes(c.status))
        .sort((a, b) => byDate(b.completedAt ?? b.updatedAt, a.completedAt ?? a.updatedAt)),
    ],
  ];
  // Tant que la vérification court, on ne choisit pas à la place du gérant : la fiche changerait.
  const checking = !reading && !studioFailed;
  const incomplete = Boolean(reading && all.some((c) => unverifiedOf(reading, c.id)));
  /** « Rien à régler » ne se dit qu'après une vérification récente, entière et réussie. */
  const quietHeader =
    studioFailed || error
      ? ''
      : checking || rereading
        ? 'Vérification…'
        : incomplete
          ? 'Vérification incomplète'
          : 'Rien à régler';
  // Ce qui attend d'abord ; sinon une saisie commencée, sinon un envoi récent, sinon une nouveauté.
  const waiting = all.find((c) => c.id === first) ?? sections[0]![1][0] ?? sections[1]![1][0];
  const latest = sections[2]![1][0];
  const fresh =
    latest?.completedAt && Date.now() - Date.parse(latest.completedAt) < FRESH_MS
      ? latest
      : undefined;
  const hasWork = () => Boolean(owner && (readWork(owner) || readChoice(owner, parisToday())));
  const byDefault = checking
    ? undefined
    : scene
      ? (waiting ?? (readOnly ? latest : hasWork() ? undefined : fresh))
      : wide
        ? waiting
        : undefined;
  const current = all.find((c) => c.id === selected) ?? (selected === NEW ? undefined : byDefault);
  // La sélection tient tant que le gérant travaille : une relecture ne change pas de page.
  const settled = scene && !checking && list && !selected ? (current?.id ?? NEW) : undefined;
  useEffect(() => {
    if (settled) setSelected(settled);
  }, [settled]);

  const currentId = current?.id;
  const currentStatus = current?.status;
  /** Résultats lisibles : dès qu'un envoi a commencé. */
  const hasResults = (c: Campaign) =>
    ['SENDING', 'SENT', 'FAILED'].includes(c.status) ||
    (['PAUSED', 'CANCELLED'].includes(c.status) && (c.acceptedCount ?? 0) > 0);
  const readResults = current && hasResults(current);
  /** Les annonces déjà consultées : « Point suivant » n'y revient qu'après les autres. */
  const seen = useRef(new Set<string>());
  const viewed = decisions.find((ids) => currentId && ids.includes(currentId))?.join();
  useEffect(() => {
    viewed?.split(',').forEach((id) => seen.current.add(id));
  }, [viewed]);
  const previewKey = current && `${current.id}:${current.updatedAt}`;
  const askPreview = useCallback(
    (id: string, key: string) => {
      asked.current.add(key);
      post<{ data: CampaignPreview }>(`marketing/campaigns/${id}/preview`)
        .then(({ data: preview }) => setPreviews((all) => ({ ...all, [key]: preview })))
        .catch(() => setPreviews((all) => ({ ...all, [key]: 'erreur' })));
    },
    [post],
  );
  // Seule l'annonce ouverte demande son e-mail : la route est limitée en fréquence.
  useEffect(() => {
    if (!readOnly && currentId && previewKey && !asked.current.has(previewKey))
      askPreview(currentId, previewKey);
  }, [readOnly, currentId, previewKey, askPreview]);
  useEffect(() => {
    if (!currentId || !readResults) return;
    get<{ data: CampaignReport }>(`marketing/campaigns/${currentId}/report`)
      .then(({ data: next }) => setReports((all) => ({ ...all, [currentId]: next })))
      .catch((err: unknown) => {
        const lock = featureLockFromError(err);
        if (lock) setReportLock(lock);
        else setNotice({ id: currentId, text: 'Les résultats n’ont pas pu être lus.' });
      });
  }, [currentId, currentStatus, readResults, get]);

  /** Ce qu'on dit d'un refus ; sans réponse, on ne prétend pas que rien n'a changé. */
  function failure(err: unknown) {
    if (!(err instanceof ApiError))
      return 'La réponse du serveur n’est pas arrivée. Vérifiez l’état de l’annonce avant de recommencer.';
    const refusal = err.code ? REFUSALS[err.code] : undefined;
    return refusal
      ? `Rien n’a été modifié. ${refusal}`
      : getErrorMessage(err, 'L’opération n’a pas abouti.');
  }

  /** Exécute, relit, puis dit en une phrase ce qui s'est passé. Rien n'est annoncé avant la relecture. */
  async function act(id: string, done: string, work: () => Promise<string | void>) {
    // L'annonce traitée reste affichée, même si elle n'était que proposée par défaut.
    setSelected(id);
    const top = entry(id)?.getBoundingClientRect().top;
    if (top !== undefined) anchor.current = { id, top };
    setBusy(true);
    setNotice(undefined);
    let follow: string | void;
    try {
      follow = await work();
    } catch (err: unknown) {
      setNotice({ id, text: limited(err) ? LIMITED : failure(err) });
      // Relire tout de suite serait refusé de la même façon.
      if (!limited(err)) await load().catch(setError);
      setBusy(false);
      return;
    }
    try {
      await load();
      setStep(null);
      if (follow) {
        select(follow);
        if (top !== undefined) anchor.current = { id: follow, top };
      }
      setNotice({ id: follow || id, text: done });
    } catch (err: unknown) {
      setError(err);
      setNotice({ id, text: `${done} La page n’a pas pu être relue.` });
    } finally {
      setBusy(false);
    }
  }

  /** « Garder » : le choix n'est montré que tel que le serveur le relit. */
  const keep = (id: string, decision: DecisionRef) =>
    void act(id, 'Choix enregistré.', async () => {
      await post('marketing/studio/decisions', { campaignId: id, ...decision });
    });
  const undo = (id: string, { kind, subject }: Kept) =>
    void act(id, 'Choix annulé.', async () => {
      const key = new URLSearchParams({ campaignId: id, kind, subject });
      await del(`marketing/studio/decisions?${key}`);
    });

  const reschedule = (campaign: Campaign, to: string, dryRun?: boolean) =>
    post<{ data: { forecast: { expected: number } | null } }>(
      `marketing/campaigns/${campaign.id}/reschedule`,
      { scheduledAt: to, updatedAt: campaign.updatedAt, dryRun },
    );

  /** Demande au serveur si la date tient, avant de la proposer à la confirmation. */
  async function review(campaign: Campaign, to: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      const { data: result } = await reschedule(campaign, to, true);
      if (result.forecast) setForecast({ id: campaign.id, expected: result.forecast.expected });
      setStep('report');
    } catch (err: unknown) {
      setNotice({
        id: campaign.id,
        text: limited(err) ? LIMITED : getErrorMessage(err, 'Ce report n’est pas possible.'),
      });
      if (!limited(err)) await load().catch(setError);
    } finally {
      setBusy(false);
    }
  }

  function postpone(campaign: Campaign, to: string) {
    void act(campaign.id, `Décalée au ${when(to, 'long')}.`, async () => {
      await reschedule(campaign, to);
    });
  }

  const goTo = (id: string) => {
    if (!wide) anchor.current = { id, reveal: true };
    select(id);
  };

  const launchable = (c: Campaign) => c.status === 'DRAFT' || c.status === 'READY';
  /** Mêmes conditions que l'ancienne page ; le serveur reste seul juge au départ. */
  const sendable = (c: Campaign) =>
    launchable(c) &&
    c.channel === 'EMAIL' &&
    c.audienceCount > 0 &&
    reading?.sendsOpen !== false &&
    !serviceEnded(c.targetServiceEnd) &&
    !c.stale?.length;

  function viewOf(campaign: Campaign): View {
    const view = actionsOf(campaign);
    const report = reports[campaign.id];
    const results: Move | undefined =
      hasResults(campaign) && report
        ? {
            label: step === 'resultats' ? 'Masquer le détail' : 'Tous les résultats',
            run: () => setStep(step === 'resultats' ? null : 'resultats'),
          }
        : undefined;
    const csv: Move | undefined =
      hasResults(campaign) && !reportLock
        ? {
            label: 'Exporter les résultats (CSV)',
            run: () => undefined,
            href: `/api/proxy/marketing/campaigns/${encodeURIComponent(campaign.id)}/report.csv${orgId ? `?siteId=${encodeURIComponent(orgId)}` : ''}`,
          }
        : undefined;
    const launch: Move = { label: 'Envoyer ou programmer', run: () => setLaunching(campaign) };
    // Une question qui ne bloque pas l'envoi ne retire pas la possibilité d'envoyer.
    const unread = reading && unverifiedOf(reading, campaign.id);
    const question = questions.get(campaign.id);
    const extraLaunch =
      sendable(campaign) && question && ['oubli', 'prix', 'public'].includes(question.kind);
    const menu = [...(extraLaunch ? [launch] : []), ...view.menu, ...(csv ? [csv] : [])];
    const engagement = reading && engagementOf(reading, campaign.id);
    // La question sur le public ou le blocage le dit déjà ; une étape en cours ne parle que d'elle.
    const forecast =
      (launchable(campaign) || campaign.status === 'SCHEDULED') &&
      !unread &&
      !step &&
      question?.kind !== 'public' &&
      question?.kind !== 'blocage'
        ? forecastOf(engagement)
        : null;
    // Seul un envoi programmé se reporte ; un brouillon change de date dans l'éditeur.
    const later =
      campaign.status === 'SCHEDULED'
        ? engagement?.limit?.options.find((o) => o.code === 'REPORTER')?.at
        : undefined;
    // Envois fermés, le serveur refuse tout report : on ne propose pas un geste voué à l’échec.
    const barred = scene && later && reading?.sendsOpen === false;
    const move: Move | undefined =
      !engagement?.limit || readOnly || barred
        ? undefined
        : later
          ? { label: 'Voir un autre créneau', run: () => void review(campaign, later) }
          : { label: 'Changer la date', run: () => go(composer(campaign)) };
    const full: View = {
      ...view,
      forecast: forecast ? { ...forecast, move } : undefined,
      text: unread && !question ? `Non vérifié. ${unread.fact}` : view.text,
      quiet: view.quiet ?? results,
      menu,
      kept: (reading && engagementOf(reading, campaign.id)?.kept)?.map((choice) => ({
        label: choice.label,
        undo: readOnly ? undefined : () => undo(campaign.id, choice),
      })),
    };
    // La lecture seule voit tout et ne change rien.
    if (!readOnly) return scene ? staged(campaign, full) : full;
    return {
      ...full,
      primary: undefined,
      secondary: undefined,
      quiet: results,
      menu: csv ? [csv] : [],
    };
  }

  /** La nouvelle page dit ce qui est prévu, sans promettre de départ ni de réception. */
  function staged(campaign: Campaign, view: View): View {
    const planned = campaign.status === 'SCHEDULED' ? campaign.scheduledAt : null;
    const open = launchable(campaign) || planned || campaign.status === 'PAUSED';
    const reach = reachOf(campaign, reading && engagementOf(reading, campaign.id));
    const announced =
      planned && !view.heading && !view.text && !step && reading
        ? reading.sendsOpen
          ? `Envoi prévu ${when(planned, 'long')} à ${clients(reach).toLowerCase()}. La liste est revérifiée au départ.`
          : `Programmée pour ${when(planned, 'long')}, mais les envois sont fermés : rien ne part tant qu’ils le restent.`
        : view.text;
    return { ...view, text: announced, restriction: open ? closedSends : undefined };
  }

  function announcementRow(campaign: Campaign): [string, string] {
    const service = reading && engagementOf(reading, campaign.id)?.service;
    const day = service
      ? new Date(`${service.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long' })
      : '';
    return [
      day
        ? `${shortName(campaign.name)} · ${day.charAt(0).toUpperCase() + day.slice(1)} ${service!.service}`
        : shortName(campaign.name),
      campaign.status === 'SCHEDULED' && campaign.scheduledAt
        ? `programmée ${when(campaign.scheduledAt)}`
        : 'brouillon',
    ];
  }

  function actionsOf(campaign: Campaign): View {
    const id = campaign.id;
    const report = reports[id];
    const engagement = reading && engagementOf(reading, id);
    const question = questions.get(id);
    const reach = reachOf(campaign, engagement);
    const planned = campaign.status === 'SCHEDULED' ? campaign.scheduledAt : null;
    const abandon: Move = { label: 'Abandonner', run: () => setAbandoning(campaign) };
    const edit = (label: string, at = ''): Move => ({
      label,
      run: () => go(composer(campaign, at)),
    });
    const unschedule: Move = {
      label: 'Déprogrammer',
      run: () =>
        void act(id, 'Déprogrammée. L’annonce reste en brouillon.', async () => {
          await post(`marketing/campaigns/${id}/unschedule`);
        }),
    };
    const view: View = {
      status: planned
        ? // Envois fermés : une date enregistrée, pas la promesse d’un départ.
          `${scene && reading?.sendsOpen === false ? 'Programmée pour' : 'Envoi'} ${when(planned)}`
        : campaign.status === 'SENDING'
          ? 'Envoi en cours'
          : campaign.status === 'PAUSED'
            ? 'Envoi interrompu'
            : campaign.status === 'CANCELLED'
              ? 'Annulée'
              : campaign.status === 'FAILED'
                ? campaign.acceptedCount
                  ? 'Envoyée en partie'
                  : 'Échec'
                : campaign.completedAt
                  ? `Envoyée ${when(campaign.completedAt)}`
                  : 'Brouillon',
      count:
        reading && unverifiedOf(reading, id)
          ? 'Destinataires non vérifiés'
          : campaign.status === 'PAUSED' && engagement?.delivery
            ? `${engagement.delivery.notSent} restants sur ${engagement.audience?.captured ?? campaign.audienceCount}`
            : planned && reach !== engagement?.audience?.captured
              ? `${clients(reach)} sur ${engagement?.audience?.captured ?? campaign.audienceCount}`
              : !reach && (planned || launchable(campaign))
                ? 'Aucun destinataire prévu'
                : clients(reach),
      menu: [],
      quiet: planned ? unschedule : undefined,
    };
    // Tant que les destinataires ne sont pas vérifiés, aucune action ne s'affiche pour changer ensuite.
    // Rien ne part avant la fin ; arrêter ou corriger une annonce reste possible.
    if (checking && !['SENT', 'FAILED', 'CANCELLED'].includes(campaign.status)) {
      return {
        ...view,
        text: 'Vérification des destinataires…',
        primary: launchable(campaign) ? edit('Modifier') : undefined,
        menu: launchable(campaign) || planned ? [abandon] : [],
      };
    }

    // Le report se consulte depuis la question sur le public, ou après avoir gardé les dates.
    const conflict = question?.kind === 'public' ? question.conflict : engagement?.limit;
    const later = conflict?.options.find((o) => o.code === 'REPORTER');
    const total = engagement?.audience?.captured ?? campaign.audienceCount;
    if (step === 'report' && conflict && later?.at) {
      const expected = forecast?.id === id ? forecast.expected : later.reach!.b;
      return {
        ...view,
        heading: `Décaler au ${when(later.at, 'long').replace(/ à .*/, '')} ?`,
        text: `Prévision : ${clients(expected).toLowerCase()} sur ${total}. Les destinataires sont revérifiés au départ.`,
        rows: [
          [`${conflict.a.title} · ${when(conflict.a.sendAt)}`, clients(later.reach!.a)],
          [`${campaign.name} · ${when(later.at)}`, `${reach} → ${expected}`],
        ],
        primary: { label: 'Confirmer le report', run: () => postpone(campaign, later.at!) },
        secondary: { label: 'Retour', run: () => setStep(null) },
        quiet: undefined,
      };
    }

    if (question?.kind === 'reprise') {
      const { accepted, toVerify, notSent } = question.delivery;
      return {
        ...view,
        heading: `${notSent} envois restants`,
        text:
          campaign.lastErrorCode === 'LIEN_HORS_LIGNE' ||
          campaign.lastErrorCode === 'REPLY_ADDRESS_UNVERIFIED'
            ? `${campaignErrorLabel(campaign.lastErrorCode)}, puis préparez les envois restants. Rien ne repart sans votre accord.`
            : scene && toVerify
              ? `L’envoi s’est arrêté en cours. Les ${toVerify} incertains ne sont pas renvoyés ; rien ne repart sans votre accord.`
              : 'L’envoi s’est arrêté en cours. Rien ne repart sans votre accord.',
        rows: [
          ['Acceptés', String(accepted)],
          ['Incertains', String(toVerify)],
          ['Restants', String(notSent)],
        ],
        stats: true,
        primary: question.resumable
          ? {
              label: `Préparer les ${notSent} envois restants`,
              run: () => {
                setResumeError('');
                setResuming({ campaign, recipients: notSent });
              },
            }
          : undefined,
        menu: [{ ...abandon, label: 'Abandonner le reste' }],
      };
    }

    if (question?.kind === 'prix') {
      const { dish, current: to, written, decision, changes } = question;
      const from = written[0]!;
      if (!changes) {
        return {
          ...view,
          heading: 'Un montant à vérifier',
          text: `Votre carte indique ${to} €. L’annonce cite ${written.join(' et ')} €.`,
          primary: edit('Ouvrir le message'),
          menu: [abandon],
        };
      }
      // Les autres annonces du même plat au même prix, corrigeables avec celle-ci.
      const same = all.filter((c) => {
        const other = questions.get(c.id);
        return (
          other?.kind === 'prix' &&
          other.dish === dish &&
          other.written.join() === written.join() &&
          !!other.changes
        );
      });
      const correct = (rows: Campaign[]) =>
        void act(
          id,
          rows.length > 1
            ? `${to} € sur les ${rows.length} annonces. Les dates d’envoi sont inchangées.`
            : `${to} € enregistré. La date d’envoi est inchangée.`,
          async () => {
            await post('marketing/studio/price-correction', {
              dish,
              from,
              to,
              campaigns: rows.map((c) => ({ id: c.id, updatedAt: c.updatedAt })),
            });
          },
        );
      if (step === 'prix') {
        const others = same.filter((c) => c.id !== id);
        return {
          ...view,
          heading: `Passer à ${to} € ?`,
          text: scene
            ? `${from} € → ${to} €. Les dates d’envoi ne changent pas.`
            : others.length
              ? `Aussi pour « ${others.map((c) => c.name).join(' » et « ')} ». Les dates d’envoi ne changent pas.`
              : 'La date d’envoi ne change pas.',
          // Chaque annonce concernée, avec son service et son état, avant toute écriture.
          rows:
            scene && same.length > 1
              ? // La programmée d’abord : c’est elle qui partirait avec l’ancien prix.
                [...same]
                  .sort(
                    (a, b) => Number(b.status === 'SCHEDULED') - Number(a.status === 'SCHEDULED'),
                  )
                  .map(announcementRow)
              : undefined,
          diff: changes,
          primary: {
            label: same.length > 1 ? `Passer les ${same.length} à ${to} €` : `Confirmer ${to} €`,
            run: () => correct(same),
          },
          secondary: { label: 'Retour', run: () => setStep(null) },
          menu:
            same.length > 1
              ? [{ label: 'Corriger seulement celle-ci', run: () => correct([campaign]) }]
              : [],
          quiet: undefined,
        };
      }
      return {
        ...view,
        heading: 'Quel prix annoncer ?',
        text: `Votre carte indique ${to} €. L’invitation affiche encore ${from} €.`,
        primary: { label: `Voir à ${to} €`, run: () => setStep('prix') },
        secondary: decision && { label: `Garder ${from} €`, run: () => keep(id, decision) },
        menu: [edit('Modifier le message'), abandon],
      };
    }

    if (question?.kind === 'public') {
      const { conflict } = question;
      return {
        ...view,
        heading: `${conflict.shared} clients en commun`,
        text: `Avec les dates actuelles, ${
          reach ? `elle n’atteindra que ${reach} sur ${total}` : 'cette annonce n’en touchera aucun'
        } : « ${conflict.a.title} » part avant.`,
        primary:
          later?.at && campaign.status === 'SCHEDULED'
            ? { label: 'Voir le report', run: () => void review(campaign, later.at!) }
            : edit('Changer la date'),
        secondary: conflict.decision && {
          label: 'Garder les dates',
          run: () => keep(id, conflict.decision!),
        },
        menu: [abandon],
      };
    }

    if (question?.kind === 'blocage') {
      return {
        ...view,
        heading: question.label,
        text: question.fact,
        primary: edit('Revoir le message'),
        menu: [abandon],
      };
    }

    if (question?.kind === 'oubli') {
      return {
        ...view,
        heading: 'Toujours d’actualité ?',
        text: `Ce brouillon attend depuis ${question.days} jours, sans date d’envoi.`,
        primary: edit('Reprendre'),
        secondary: { ...abandon, label: 'Abandonner…' },
      };
    }

    if (launchable(campaign)) {
      const ended = serviceEnded(campaign.targetServiceEnd);
      const stale = campaign.stale ?? [];
      const incident = campaign.lastErrorCode && campaignErrorLabel(campaign.lastErrorCode);
      return {
        ...view,
        text: ended
          ? 'Le service annoncé est passé.'
          : stale.length
            ? 'Le message cite une date ou un repas qui n’est pas celui du service annoncé.'
            : campaign.channel !== 'EMAIL'
              ? 'L’envoi par ce canal n’est pas encore ouvert : créez l’annonce en e-mail.'
              : campaign.audienceCount === 0 && !scene
                ? // La nouvelle page le dit déjà en tête, sans en deviner la cause.
                  'Aucun destinataire consentant pour le moment : rien à envoyer.'
                : incident || undefined,
        heading: incident && sendable(campaign) ? 'Le dernier essai n’a pas abouti' : undefined,
        primary: ended
          ? edit('Choisir un nouveau service')
          : stale.length
            ? edit(
                'Revoir le message',
                stale.every(({ field }) => field === 'headline') ? '' : '&step=message',
              )
            : sendable(campaign)
              ? { label: 'Envoyer ou programmer', run: () => setLaunching(campaign) }
              : edit('Modifier'),
        secondary: sendable(campaign) ? edit('Modifier') : undefined,
        menu: [abandon],
      };
    }

    if (hasResults(campaign)) {
      const made = report?.attribution.reservationsCreated;
      const incident =
        campaign.status !== 'CANCELLED' && campaign.lastErrorCode
          ? campaignErrorLabel(campaign.lastErrorCode)
          : undefined;
      return {
        ...view,
        heading:
          made === undefined
            ? undefined
            : made
              ? `${made} réservation${made > 1 ? 's' : ''} associée${made > 1 ? 's' : ''}`
              : 'Aucune réservation associée',
        text: incident,
        rows: report
          ? [
              ['Couverts réservés', String(report.attribution.covers)],
              ['Livraisons confirmées', String(report.delivery.outcomes.delivered)],
              ['Chiffre d’affaires associé', revenueLabel(report.attribution.revenueCoverage)],
            ]
          : undefined,
        menu: planned ? [abandon] : [],
      };
    }

    return {
      ...view,
      text:
        campaign.status === 'CANCELLED'
          ? 'Cette annonce a été abandonnée.'
          : campaign.lastErrorCode
            ? campaignErrorLabel(campaign.lastErrorCode)
            : undefined,
      menu: planned ? [abandon] : [],
    };
  }

  const lock = featureLockFromError(error);
  if (lock) {
    return (
      <div className="p-6">
        <FeatureLockCard lock={lock} feature="Marketing" />
      </div>
    );
  }
  const retry = () => {
    setError(null);
    load().catch(setError);
  };
  if (!list) {
    return error ? (
      <DataFetchError message="Impossible de lire vos communications." onRetry={retry} />
    ) : (
      <Skeleton className="m-6 h-96" />
    );
  }

  const priceWritten = (campaign: Campaign) =>
    /(\d{1,4}(?:[.,]\d{1,2})?)\s*€/.exec(`${campaign.subject} ${campaign.bodyTemplate}`)?.[1];

  const creationOf = (id: string) => {
    const creation = studio?.creations[id];
    return creation && { ...creation, photoDataUrl: photos[id] ?? null };
  };

  function detail(campaign: Campaign) {
    const view = viewOf(campaign);
    const report = reports[campaign.id];
    const key = `${campaign.id}:${campaign.updatedAt}`;
    const preview = previews[key] === 'erreur' ? undefined : previews[key];
    const creation = creationOf(campaign.id);
    const question = questions.get(campaign.id);
    let html = preview?.render.html;
    if (html && step === 'prix' && question?.kind === 'prix') {
      const { written, current, dish } = question;
      html = replaceDishPrice(html, written[0]!, current, dish).text;
    }
    const another = decisions.some((ids) => !ids.includes(campaign.id));
    const sample = preview?.audience.sampleCustomer?.split(' ')[0] ?? null;
    return (
      <Sheet
        key={campaign.id}
        split={scene}
        name={campaign.name}
        view={view}
        busy={busy}
        notice={notice?.id === campaign.id ? notice.text : undefined}
        next={
          another && !step
            ? {
                label: 'Point suivant',
                run: () => goTo(nextDecision(decisions, campaign.id, seen.current)!),
              }
            : undefined
        }
        creation={
          readOnly ? (
            <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
              L’aperçu de l’e-mail n’est pas disponible en lecture seule.
            </p>
          ) : html ? (
            <div className="space-y-2">
              <EmailPreview
                html={html}
                paper={creation?.house?.paper}
                name={campaign.name}
                recipient={sample}
                {...(scene && {
                  className: 'h-56 sm:h-80 lg:h-[clamp(22rem,calc(100vh-24rem),38rem)]',
                })}
              />
              {sample && (
                <p className="text-xs text-muted-foreground">
                  Exemple avec le prénom « {sample} ».
                </p>
              )}
            </div>
          ) : previews[key] === 'erreur' ? (
            <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-lg border border-border sm:h-64">
              <p className="text-sm text-muted-foreground">L’aperçu n’a pas pu être chargé.</p>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => askPreview(campaign.id, key)}
              >
                Réessayer
              </Button>
            </div>
          ) : (
            <Skeleton className="h-48 sm:h-64" />
          )
        }
        extra={
          <>
            {hasResults(campaign) && reportLock && (
              <FeatureLockCard lock={reportLock} feature="Résultats" />
            )}
            {step === 'resultats' && report && (
              <>
                <CampaignResults report={report} sending={campaign.status === 'SENDING'} />
                {/* Sans clients gardés à part, il n'y a rien à comparer. */}
                {!!report.serviceFill?.holdout.customers && (
                  <ServiceFillReport fill={report.serviceFill} />
                )}
              </>
            )}
          </>
        }
      />
    );
  }

  const factsOf = (c: Campaign) => {
    const question = questions.get(c.id);
    const engagement = reading && engagementOf(reading, c.id);
    const sent = c.completedAt && !['PAUSED', 'CANCELLED'].includes(c.status);
    const service = engagement?.service;
    const made = reading?.results.find((r) => r.id === c.id)?.reservations;
    return sent && made !== undefined
      ? [
          when(c.completedAt!).replace(/ à .*/, ''),
          made
            ? `${made} réservation${made > 1 ? 's' : ''} associée${made > 1 ? 's' : ''}`
            : 'Aucune réservation associée',
        ].join(' · ')
      : [
          c.status === 'SCHEDULED' && c.scheduledAt
            ? when(c.scheduledAt)
            : // Retenue au départ : la date prévue reste lisible.
              c.status === 'READY' && c.scheduledAt && HELD.includes(c.lastErrorCode ?? '')
              ? `Retenue, prévue ${when(c.scheduledAt)}`
              : sent
                ? when(c.completedAt!)
                : service
                  ? `Pour ${shortDay(service.date)} ${service.service}`
                  : 'Sans date',
          c.status === 'CANCELLED'
            ? 'Annulée'
            : reading && unverifiedOf(reading, c.id)
              ? null
              : !sent && !reachOf(c, engagement)
                ? // La question en dessous le dit déjà.
                  question && signal(question) === 'Aucun destinataire prévu'
                  ? null
                  : 'Aucun destinataire prévu'
                : clients(reachOf(c, engagement)),
        ]
          .filter(Boolean)
          .join(' · ');
  };
  const pointsLabel = `${decisions.length} point${decisions.length > 1 ? 's' : ''} à régler`;
  const points = first ? (
    <Button variant="ghost" onClick={() => goTo(first)} className="min-h-11 gap-2">
      <span aria-hidden className="h-2 w-2 rounded-full bg-warning" />
      {pointsLabel}
    </Button>
  ) : (
    <span className="text-sm text-muted-foreground">{quietHeader}</span>
  );
  const loadOlderLabel = older.failed ? 'Réessayer' : 'Voir les envois plus anciens';
  // Dit à côté du geste : on prépare et on enregistre, rien ne part.
  const closedSends =
    reading && !reading.sendsOpen
      ? 'Envois désactivés : vous pouvez préparer et enregistrer, aucun message ne part.'
      : undefined;

  return (
    <div className="space-y-5 p-4 pb-32 md:p-8 lg:pb-4 lg:pt-4">
      {/* À 375 px, titre et actions tiennent sur une ligne ; avec de grands caractères ils passent à deux. */}
      <header className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Marketing</h1>
        <div className="flex gap-2">
          {!readOnly && (
            <Button asChild variant="outline" className="min-h-11 gap-2 px-3 sm:px-4">
              <Link
                href="/dashboard/marketing/announce"
                onClick={() => {
                  // Une autre annonce, voulue : le choix de l’accueil ne reviendra pas.
                  if (owner) writeChoice(owner);
                  leave();
                }}
              >
                <Plus aria-hidden className="hidden h-4 w-4 sm:block" />
                Nouvelle annonce
              </Link>
            </Button>
          )}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11 shrink-0"
                aria-label="Plus d’options"
              >
                <MoreHorizontal aria-hidden className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {[
                ...(readOnly
                  ? []
                  : [
                      ['Remplir un service', 'fill-service?retour=marketing'],
                      ['Nouvelle campagne', 'campaigns/new'],
                    ]),
                ['Segments', 'segments'],
              ].map(([label, path]) => (
                <DropdownMenuItem key={path} asChild className="min-h-11">
                  <Link href={`/dashboard/marketing/${path}`} onClick={leave}>
                    {label}
                  </Link>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => setAutomations(true)} className="min-h-11">
                Messages automatiques
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {readOnly && <p className="text-sm text-muted-foreground">Accès en lecture seule.</p>}
      {!scene && reading && !reading.sendsOpen && (
        <p className="text-sm text-muted-foreground">
          Envois désactivés : aucun message ne part pour l’instant.
        </p>
      )}
      {Boolean(error) && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <p>
            {limited(error)
              ? 'Suppernote reçoit trop de demandes. La page se relit toute seule dans quelques instants.'
              : error instanceof TypeError
                ? 'Connexion perdue : cette page n’est peut-être plus à jour.'
                : 'La page n’a pas pu être relue : elle n’est peut-être plus à jour.'}
          </p>
          <Button variant="outline" className="min-h-11" onClick={retry}>
            Réessayer
          </Button>
        </div>
      )}
      {studioFailed && !error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <p>Les points à régler n’ont pas pu être vérifiés.</p>
          <Button variant="outline" className="min-h-11" onClick={retry}>
            Réessayer
          </Button>
        </div>
      )}
      {!readOnly && <FillSuggestionLine onLeave={leave} />}
      {!scene && !all.length && (
        <p className="text-sm text-muted-foreground">
          {readOnly
            ? 'Aucune annonce pour l’instant.'
            : 'Aucune annonce pour l’instant. Avec « Nouvelle annonce », présentez un plat de votre carte par e-mail aux clients qui ont donné leur accord. Rien ne part sans votre confirmation.'}
        </p>
      )}
      {notice && !all.some((c) => c.id === notice.id) && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice.text}
        </p>
      )}

      {scene ? (
        <div className="flex flex-col gap-6">
          {/* Sans aucune annonce, pas de programme : la proposition suffit. */}
          {all.length > 0 && (
            <div className="order-last border-t border-border pt-3 lg:order-first lg:border-b lg:border-t-0 lg:pt-0">
              <Programme
                sections={sections}
                current={current?.id ?? null}
                onSelect={(id) => (id ? goTo(id) : select(NEW))}
                proposal={!readOnly && !waiting}
                compact={
                  current ? !['SENT', 'FAILED', 'CANCELLED'].includes(current.status) : !readOnly
                }
                status={points}
                more={
                  more
                    ? { label: loadOlderLabel, disabled: Boolean(older.loading), load: loadOlder }
                    : undefined
                }
                ticketOf={(c) => {
                  const question = questions.get(c.id);
                  return {
                    thumbnail: (
                      <Thumbnail
                        creation={creationOf(c.id)}
                        name={c.name}
                        price={priceWritten(c)}
                      />
                    ),
                    date: factsOf(c),
                    signal: question
                      ? signal(question)
                      : reading && unverifiedOf(reading, c.id)
                        ? 'Non vérifié'
                        : undefined,
                  };
                }}
              />
            </div>
          )}
          {current ? (
            <div data-entry={current.id} className="scroll-mt-28">
              {detail(current)}
            </div>
          ) : checking ? (
            <Skeleton className="h-96 rounded-2xl" />
          ) : readOnly ? (
            <p className="text-sm text-muted-foreground">Aucune annonce pour l’instant.</p>
          ) : (
            <Proposal
              announced={Object.values(studio?.creations ?? {}).flatMap(
                (c) => c.house?.headline ?? [],
              )}
              restriction={closedSends}
              onLeave={leave}
            />
          )}
        </div>
      ) : (
        <>
          {/* Sans aucune annonce, trois rubriques vides n'apprennent rien. */}
          <div
            className={cn(
              'grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]',
              !all.length && 'hidden',
            )}
          >
            <div className="space-y-5 lg:max-h-[calc(100vh-12rem)] lg:overflow-y-auto">
              {sections.map(([title, rows], index) => (
                <section key={title} aria-label={title}>
                  <div className="flex min-h-11 items-center justify-between gap-2 px-2">
                    <h2 className="text-sm font-semibold">{title}</h2>
                    {index === 0 && points}
                  </div>
                  {!rows.length && (
                    <p className="px-2 py-2 text-sm text-muted-foreground">Aucun.</p>
                  )}
                  <ul className="space-y-1">
                    {rows.map((c) => {
                      const active = current?.id === c.id;
                      const question = questions.get(c.id);
                      const facts = factsOf(c);
                      const Chevron = !wide && active ? ChevronDown : ChevronRight;
                      return (
                        <li
                          key={c.id}
                          data-entry={c.id}
                          className={cn(
                            'scroll-mt-28 rounded-2xl border border-transparent transition-all duration-200',
                            active && 'border-border bg-card',
                          )}
                        >
                          <button
                            type="button"
                            aria-current={wide && active ? true : undefined}
                            aria-expanded={wide ? undefined : active}
                            onClick={() => {
                              if (!wide && active) select(null);
                              else goTo(c.id);
                            }}
                            className="flex min-h-16 w-full items-center gap-3 rounded-2xl p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {(wide || !active) && (
                              <Thumbnail
                                creation={creationOf(c.id)}
                                name={c.name}
                                price={priceWritten(c)}
                              />
                            )}
                            <span className="min-w-0 flex-1 px-1">
                              <span className="block text-sm font-semibold">{c.name}</span>
                              <span className="block text-xs text-muted-foreground">{facts}</span>
                              {(wide || !active) &&
                                (question ? (
                                  <span className="mt-0.5 flex items-center gap-1.5 text-xs font-medium">
                                    <span
                                      aria-hidden
                                      className="h-1.5 w-1.5 rounded-full bg-warning"
                                    />
                                    {signal(question)}
                                  </span>
                                ) : (
                                  reading &&
                                  unverifiedOf(reading, c.id) && (
                                    <span className="mt-0.5 block text-xs text-muted-foreground">
                                      Non vérifié
                                    </span>
                                  )
                                ))}
                            </span>
                            <Chevron
                              aria-hidden
                              className="h-4 w-4 shrink-0 text-muted-foreground"
                            />
                          </button>
                          {!wide && active && <div className="px-3 pb-2">{detail(c)}</div>}
                        </li>
                      );
                    })}
                  </ul>
                  {title === 'Historique' && more && (
                    <Button
                      variant="ghost"
                      className="min-h-11 w-full"
                      disabled={older.loading}
                      onClick={loadOlder}
                    >
                      {loadOlderLabel}
                    </Button>
                  )}
                </section>
              ))}
            </div>
            {wide && checking && !current && <Skeleton className="h-96 rounded-2xl" />}
            {wide && current && (
              <div
                key={current.id}
                className="max-h-[calc(100vh-12rem)] overflow-y-auto rounded-2xl border border-border bg-card p-4"
              >
                {detail(current)}
              </div>
            )}
          </div>
        </>
      )}
      <ConfirmDialog
        open={Boolean(abandoning)}
        title="Abandonner cette annonce ?"
        description={`« ${abandoning?.name ?? ''} » passe dans l’historique et ne partira pas. Il n’est pas possible de la rétablir.`}
        confirmLabel="Abandonner"
        variant="destructive"
        onCancel={() => setAbandoning(null)}
        onConfirm={() => {
          const campaign = abandoning!;
          setAbandoning(null);
          void act(campaign.id, 'Abandonnée.', async () => {
            await post(`marketing/campaigns/${campaign.id}/cancel`);
          });
        }}
      />
      {launching && (
        <LaunchCampaignDialog
          key={launching.id}
          campaign={launching}
          onClose={() => {
            setLaunching(null);
            // Un refus peut venir d'un changement fait ailleurs : on relit.
            load().catch(setError);
          }}
          onLaunched={() => setSelected(launching.id)}
        />
      )}
      {resuming && (
        <ResumeDialog
          campaign={resuming.campaign}
          recipients={resuming.recipients}
          pending={busy}
          error={resumeError}
          onCancel={() => setResuming(null)}
          onConfirm={async (changes: ResumeChanges) => {
            setBusy(true);
            setResumeError('');
            try {
              const { data: draft } = await post<{ data: { id: string } }>(
                `marketing/campaigns/${resuming.campaign.id}/resume`,
                changes,
              );
              setResuming(null);
              await load();
              select(draft.id);
              setNotice({ id: draft.id, text: 'Brouillon prêt. Rien n’est parti.' });
            } catch (err: unknown) {
              setResumeError(failure(err));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      <AutomationsDialog
        open={automations}
        readOnly={readOnly}
        onClose={() => setAutomations(false)}
      />
    </div>
  );
}
