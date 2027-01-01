'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, CheckCircle2, ChevronRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import { useSiteSelection } from '@/features/sites/site-context';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { parisToday } from '@/lib/paris-date';
import { cn } from '@/lib/utils';
import {
  composeAnnouncement,
  hasMailVersion,
  houseMail,
  priceAmounts,
  readConnectDesign,
  type ConnectDesign,
  type Preferences,
} from '@suppernote/shared';
import { Recipients, useAudience } from '../campaigns/new/Audience';
import {
  messageProblem,
  NO_FLOOR_PLAN,
  readable,
  serialize,
  withOptOut,
  type Meal,
} from '../campaigns/new/campaign';
import { MessageEditor } from '../campaigns/new/Message';
import { Selection, useSelection } from '../campaigns/new/Selection';
import { ServicePicker } from '../campaigns/new/ServicePicker';
import { useServiceCheck } from '../campaigns/new/useServiceCheck';
import {
  announcementFacts,
  dayLabel,
  dishId,
  fingerprint,
  pickDish,
  nextSendSlot,
  previewHtml,
  publishedDishes,
  readWork,
  subjectFor,
  toEmailImage,
  workKey,
  writeChoice,
  type Dish,
  type Shot,
} from './announce';
import { EmailPreview } from '../atelier/Creation';
import { Conflict } from './Conflict';
import { differences, parisParts, rebase, type Field, type Saved, type Work } from './rebase';
import { DishPhoto } from './DishPhoto';
import { AdjustPresentation, type House } from './AdjustPresentation';
import { PhotoRightsBox, usePhotoRight } from './PhotoRights';
import { PriceCoverage } from './PriceCoverage';
import { useSender } from './useSender';
import { useWorkOwner } from './useWorkOwner';
import { ReplyAddress } from '../ReplyAddress';

type Meta = { id: string; updatedAt: string };

/** Une annonce préparée puis déprogrammée (READY) n'est pas partie : elle se modifie encore. */
const editable = ({ status }: Saved) => status === 'DRAFT' || status === 'READY';

/** Ce que la page Marketing transmet : le plat, et le service déjà choisi. */
type Asked = { dish: string; category?: string; date: string; meal: Meal };

/** La saisie mise de côté pour regarder l'autre version. */
const asideKey = (orgId: string, id: string) => `${workKey(orgId)}.de-cote.${id}`;

function readAside(orgId: string, id: string): Work | undefined {
  try {
    return JSON.parse(window.localStorage.getItem(asideKey(orgId, id)) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

function writeAside(orgId: string, id: string, work?: Work) {
  try {
    if (work) window.localStorage.setItem(asideKey(orgId, id), JSON.stringify(work));
    else window.localStorage.removeItem(asideKey(orgId, id));
  } catch {
    // Sans stockage, elle reste disponible le temps de la page.
  }
}

/** Sans stockage (navigation privée, quota), le travail vit le temps de la page. */
function writeWork(orgId: string, work?: Work) {
  const store = (value: Work) => window.localStorage.setItem(workKey(orgId), JSON.stringify(value));
  try {
    if (work) store(work);
    else {
      // Enregistré, envoyé ou abandonné : le choix fait sur l'accueil ne revient pas non plus.
      window.localStorage.removeItem(workKey(orgId));
      writeChoice(orgId);
    }
  } catch {
    try {
      // Quota atteint : le texte et les choix valent mieux que rien, sans la photo.
      if (work) store({ ...work, photo: undefined });
    } catch {
      // Rien à faire : l'enregistrement en brouillon reste possible.
    }
  }
}

const UNREAD = 'Impossible de relire l’autre version. Votre saisie est gardée.';
const TOO_LATE =
  'Les e-mails partent entre 8 h et 20 h : au prochain départ, ce service sera passé. Choisissez une autre date.';

export default function AnnounceDishPage() {
  const { orgId } = useApi();
  return <Announce key={orgId} />;
}

function Announce() {
  const { get, orgId } = useApi();
  const owner = useWorkOwner();
  const [design, setDesign] = useState<ConnectDesign | null>();
  const [house, setHouse] = useState<House>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  // `null` : annonce neuve. `undefined` : le brouillon demandé n'est pas encore lu.
  const [draft, setDraft] = useState<Saved | null>();
  const [work, setWork] = useState<Work>();
  const [asked, setAsked] = useState<Asked>();
  const [conflict, setConflict] = useState<{ mine: Work; theirs: Saved }>();
  const [aside, setAside] = useState<Work>();
  // Change de valeur quand le formulaire doit repartir d'une autre version.
  const [round, setRound] = useState(0);
  const readOnly = useSiteSelection().activeSite?.role === 'READ_ONLY';

  async function onConflict(mine: Work) {
    const { data } = await get<{ data: Saved }>(
      `marketing/recipients/draft/${encodeURIComponent(mine.draft!.id)}`,
    );
    writeWork(owner!, mine);
    setDraft(data);
    setConflict({ mine, theirs: data });
  }

  function restart(theirs: Saved, next?: Work) {
    writeWork(owner!, next);
    setDraft(theirs);
    setWork(next);
    setSelected('');
    setConflict(undefined);
    setRound((value) => value + 1);
    window.history.replaceState(null, '', `?id=${encodeURIComponent(theirs.id)}`);
  }

  function keepAside(id: string, next?: Work) {
    writeAside(owner!, id, next);
    setAside(next);
  }

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    const kept = readWork(owner!);
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    if (!id) {
      setDraft(null);
      setWork(kept);
      const [plat, date, meal] = ['plat', 'date', 'service'].map((key) => params.get(key) ?? '');
      if (!kept && plat && /^\d{4}-\d{2}-\d{2}$/.test(date!) && date! >= parisToday()) {
        setAsked({
          dish: plat,
          category: params.get('rubrique') ?? undefined,
          date: date!,
          meal: meal === 'midi' ? 'midi' : 'soir',
        });
      }
      return;
    }
    get<{ data: Saved }>(`marketing/recipients/draft/${encodeURIComponent(id)}`)
      .then(({ data }) => {
        if (!current) return;
        // Une reprise se modifie dans le composeur : ici, rien ne pourrait être enregistré.
        if (data.elsewhere) {
          window.location.replace(
            `/dashboard/marketing/campaigns/new?id=${encodeURIComponent(data.id)}`,
          );
          return;
        }
        // Des retouches faites ici et pas encore enregistrées valent sur la version lue.
        const mine = kept?.draft?.id === id ? kept : undefined;
        setDraft(data);
        setAside(readAside(owner!, id));
        // Retouches faites sur une version dépassée : au gérant de choisir.
        if (mine && mine.draft!.updatedAt !== data.updatedAt) setConflict({ mine, theirs: data });
        else setWork(mine);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [get, orgId, attempt]);

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    get<{ published: ConnectDesign | null }>(`restaurants/${orgId}/connect/site`)
      .then((site) => current && setDesign(readConnectDesign(site.published)))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [get, orgId, attempt]);

  const readHouse = useCallback(
    () => get<{ data: House }>('marketing/house').then(({ data }) => setHouse(data)),
    [get],
  );
  useEffect(() => {
    if (orgId) readHouse().catch(() => setFailed(true));
  }, [readHouse, orgId, attempt]);

  const dishes = useMemo(() => publishedDishes(design), [design]);
  /** La carte a changé pendant la saisie : la relire sans toucher au travail. */
  const readCard = () =>
    get<{ published: ConnectDesign | null }>(`restaurants/${orgId}/connect/site`)
      .then((site) => setDesign(readConnectDesign(site.published)))
      .catch(() => setFailed(true));
  const kept = work?.dish ?? draft?.house?.headline;
  // Le nom reçu par l'adresse de la page ne compte que s'il figure à la carte publiée.
  const name = kept ?? asked?.dish;
  const savedDish = draft?.house?.source?.dish;
  const category =
    work?.category ??
    (savedDish?.name === name ? savedDish?.category : undefined) ??
    asked?.category;
  const found = pickDish(dishes, name, category);
  // Plusieurs plats de ce nom à des prix différents : au gérant de dire lequel.
  const homonyms = !found && dishes.some((item) => item.name.slice(0, 120) === name);
  // Le plat d'un brouillon peut avoir quitté la carte : son texte et son titre restent.
  const removedDish: Dish | undefined =
    kept && !found && !homonyms
      ? { key: 'saved', category: '', name: kept, description: '', price: null, image: '' }
      : undefined;
  const dish = dishes.find((item) => item.key === selected) ?? found ?? removedDish;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 pb-8 sm:space-y-6">
      <header className="flex items-center gap-3">
        <Button asChild variant="outline" size="icon" className="rounded-full">
          <Link href="/dashboard/marketing" aria-label="Retour aux campagnes">
            <ArrowLeft />
          </Link>
        </Button>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">Annoncer un plat</h1>
      </header>
      {failed ? (
        <DataFetchError
          message="Impossible de lire votre carte."
          onRetry={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        />
      ) : conflict && editable(conflict.theirs) ? (
        <Conflict
          differences={differences(conflict.mine, conflict.theirs)}
          onMine={() => {
            keepAside(conflict.theirs.id);
            restart(conflict.theirs, rebase(conflict.mine, conflict.theirs));
          }}
          onTheirs={() => {
            const { mine, theirs } = conflict;
            keepAside(theirs.id, differences(mine, theirs).length ? mine : undefined);
            restart(theirs);
          }}
        />
      ) : draft && !editable(draft) ? (
        <div className="space-y-3">
          <p>Cette annonce n’est plus un brouillon : elle se suit depuis vos campagnes.</p>
          <Button asChild>
            <Link href={`/dashboard/marketing?campaign=${encodeURIComponent(draft.id)}`}>
              Voir dans vos campagnes
            </Link>
          </Button>
        </div>
      ) : design === undefined || draft === undefined || (design && !house) ? (
        <Skeleton className="h-40 w-full" role="status" aria-label="Lecture de votre carte" />
      ) : !design || !house || (!dishes.length && !dish) ? (
        <div className="space-y-3">
          <p>Publiez votre carte dans Connect pour annoncer un plat.</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <Link href="/dashboard/connect">Ouvrir Connect</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard/marketing/campaigns/new">Annoncer autre chose</Link>
            </Button>
          </div>
        </div>
      ) : (
        <Composer
          key={round}
          design={design}
          house={house}
          onHouse={setHouse}
          onHouseChanged={() => void readHouse().catch(() => setFailed(true))}
          dishes={dishes}
          dish={dish}
          wanted={name}
          homonyms={homonyms && !dish}
          onCardChanged={() => void readCard()}
          saved={draft ?? undefined}
          work={work}
          asked={asked}
          onSelect={setSelected}
          readOnly={readOnly}
          onConflict={onConflict}
          aside={aside}
          onCompare={() => void onConflict(aside!).catch(() => toast.error(UNREAD))}
          onReset={() => {
            writeWork(owner!);
            window.location.assign('/dashboard/marketing/announce');
          }}
        />
      )}
    </div>
  );
}

type SendSlot = ReturnType<typeof nextSendSlot>;

function Composer({
  design,
  house,
  onHouse,
  onHouseChanged,
  dishes,
  dish,
  wanted,
  homonyms,
  onCardChanged,
  saved,
  work,
  asked,
  onSelect,
  onReset,
  readOnly,
  onConflict,
  aside,
  onCompare,
}: {
  design: ConnectDesign;
  house: House;
  onHouse: (house: House) => void;
  /** La proposition a changé ailleurs : la relire. */
  onHouseChanged: () => void;
  dishes: Dish[];
  dish?: Dish;
  /** Le nom demandé, même quand il faut encore choisir entre deux plats. */
  wanted?: string;
  homonyms: boolean;
  onCardChanged: () => void;
  saved?: Saved;
  work?: Work;
  asked?: Asked;
  onSelect: (key: string) => void;
  onReset: () => void;
  readOnly: boolean;
  onConflict: (mine: Work) => Promise<void>;
  aside?: Work;
  onCompare: () => void;
}) {
  const { get, post, put, orgId } = useApi();
  const owner = useWorkOwner();
  const stored = saved?.targetServiceStart ? parisParts(saved.targetServiceStart) : undefined;
  // Le premier service encore annonçable : après 20 h, les e-mails ne partent que demain.
  // Aucun service supposé : il vient du brouillon, de l'accueil ou du gérant.
  const [date, setDate] = useState(() => work?.date ?? stored?.date ?? asked?.date ?? '');
  const [meal, setMeal] = useState<Meal>(work?.meal ?? stored?.meal ?? asked?.meal ?? 'soir');
  const [groupId, setGroupId] = useState(work?.groupId ?? saved?.segmentId ?? '');
  // Un plat s'identifie par sa rubrique et son nom (`dishId`). Tant que deux homonymes sont à
  // départager, le nom seul garde la place, et le premier choisi l'adopte.
  const current = dish ? dishId(dish) : wanted;
  const savedId = (() => {
    const name = saved?.house?.headline;
    if (!name) return current;
    const item = pickDish(dishes, name, saved.house?.source?.dish?.category);
    if (item) return dishId(item);
    const onCard = dishes.some((entry) => entry.name.slice(0, 120) === name);
    return onCard ? name : dishId({ category: '', name });
  })();
  const [edits, setEdits] = useState<Record<string, { subject?: string; body?: string }>>(() => {
    const text: Record<string, { subject?: string; body?: string }> = {};
    if (work?.previous) text[work.previous.key] = { body: work.previous.body };
    // Le texte enregistré vaut pour son plat et son service, pas pour ceux affichés.
    if (saved && savedId) {
      text[`${savedId}|${stored?.date ?? date}|${stored?.meal ?? meal}`] = {
        ...(saved.subject && { subject: readable(saved.subject) }),
        body: readable(saved.bodyTemplate).trim(),
      };
    }
    if (current && (work?.subject !== undefined || work?.body !== undefined)) {
      const at = `${current}|${date}|${meal}`;
      text[at] = {
        ...text[at],
        ...(work.subject !== undefined && { subject: work.subject }),
        ...(work.body !== undefined && { body: work.body }),
      };
    }
    return text;
  });
  // Par plat : une chaîne vide dit « sans photo », l'absence laisse celle de la carte.
  const [sources, setSources] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string>>(() => ({
    ...(saved && !saved.photo && savedId && { [savedId]: '' }),
    ...(work?.photo === '' && current && { [current]: '' }),
  }));
  // La photo du gérant passe devant celle de la carte, pour le plat qu'elle montre seulement.
  const [ownShot, setShot] = useState<(Shot & { dish?: string }) | undefined>(() => {
    const mine = work?.photo !== undefined;
    const kept = mine ? work.photo : saved?.photo;
    return kept ? { original: kept, advice: '', dish: mine ? current : savedId } : undefined;
  });
  const shot =
    ownShot && (!ownShot.dish || (dish && ownShot.dish === dishId(dish))) ? ownShot : undefined;
  const [taste, setTaste] = useState<Preferences>(
    () => work?.taste ?? saved?.house?.source?.taste ?? {},
  );
  const [original, setOriginal] = useState(false);
  const [reading, setReading] = useState(false);
  // `slot` : départ différé à 8 h, fixé au moment du toucher ; `null`, l'e-mail part maintenant.
  const [confirming, setConfirming] = useState<{ slot: SendSlot }>();
  const [sending, setSending] = useState(false);
  const [created, setCreated] = useState<(Meta & { prepared: boolean }) | undefined>(() => {
    const meta = saved ? { id: saved.id, updatedAt: saved.updatedAt } : work?.draft;
    return meta && { ...meta, prepared: false };
  });
  const [sent, setSent] = useState<{ slot: SendSlot }>();
  const [draftSaved, setDraftSaved] = useState(false);
  const [changed, setChanged] = useState<Field[]>(work?.changed ?? []);
  // Une reprise de conflit n'est pas encore enregistrée : elle reste gardée ici.
  const [touched, setTouched] = useState(!!work?.changed?.length);
  const touch = (field: Field) => {
    setTouched(true);
    setChanged((all) => (all.includes(field) ? all : [...all, field]));
  };
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<unknown>();
  // Tant que le serveur n'a pas répondu, aucun départ n'est promis ni proposé.
  const [sends, setSends] = useState<'checking' | 'open' | 'closed' | 'failed'>('checking');
  const [sendsAttempt, setSendsAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setSends('checking');
    get<{ data: { sendsEnabled: boolean } }>('marketing/providers/readiness')
      .then(({ data }) => current && setSends(data.sendsEnabled === false ? 'closed' : 'open'))
      .catch(() => current && setSends('failed'));
    return () => {
      current = false;
    };
  }, [get, sendsAttempt]);

  const audience = useAudience({
    // Aucun groupe présélectionné : la proposition vient du moteur, pas d'un groupe par défaut.
    goal: 'custom',
    date,
    meal,
    channel: 'EMAIL',
    selectedId: groupId,
    active: !!dish && !readOnly,
    listOnly: true,
  });

  const validDate = !!date && date >= parisToday();
  const slot = nextSendSlot();
  // Sans choix du gérant, Suppernote propose le public ; un groupe choisi n'est jamais élargi.
  const selection = useSelection({
    goal: groupId ? 'group' : 'occasion',
    target: validDate ? { date, service: meal } : null,
    segmentId: groupId || undefined,
    channel: 'EMAIL',
    sendAt: slot?.at.toISOString() ?? null,
    active: !!dish && validDate && !readOnly,
  });
  // Gardé pendant un recalcul des destinataires, pour ne pas effacer l'adresse en cours de saisie.
  const [addressNeeded, setAddressNeeded] = useState(false);
  const required = selection.data?.replyAddressNeeded;
  useEffect(() => {
    if (required !== undefined) setAddressNeeded(required);
  }, [required]);
  const restored = useRef(false);
  const { keepOnly, data: proposed } = selection;
  useEffect(() => {
    const kept = work?.keep ?? saved?.recipients;
    if (restored.current || !proposed || !kept?.length) return;
    restored.current = true;
    keepOnly(kept);
  }, [proposed, saved, work, keepOnly]);
  // Le texte suit le plat et le service : une retouche ne vaut que pour ceux qu'elle cite.
  const draftKey = `${current}|${date}|${meal}`;
  const restaurant = useSender(design.title);
  const photoOf = (own: Shot | undefined) =>
    own ? (!original && own.corrected) || own.original : dish ? photos[dishId(dish)] : undefined;
  const photo = photoOf(shot);
  // Un brouillon antérieur a perdu le fichier de sa photo ; si c'est celle de la carte, on le retrouve.
  const key = dish ? dishId(dish) : '';
  const source =
    shot?.source ?? (!shot || shot.original === photos[key] ? sources[key] : undefined);
  const right = usePhotoRight(readOnly ? undefined : photo, source);
  // Sans autorisation, l'annonce part sans photo : l'aperçu le montre.
  const shown = right.state === 'missing' ? undefined : photo;
  const [logo, setLogo] = useState('');
  // Une annonce enregistrée avant l'identité de la maison garde sa présentation.
  const legacy = !!saved?.house && !hasMailVersion(saved.house);
  // Le même habillage que celui que le serveur enregistrera avec ces faits.
  const facts = announcementFacts(dish, date, meal, logo, taste);
  const composed = composeAnnouncement(house.profile, { ...facts, photo: !!shown });
  const snapshot = !legacy && composed.ok ? composed.snapshot : null;
  const proposal =
    dish && composed.ok
      ? { subject: subjectFor(dish, date, meal), body: composed.suggestedMessage }
      : { subject: '', body: '' };
  const subject = edits[draftKey]?.subject ?? proposal.subject;
  const body = edits[draftKey]?.body ?? proposal.body;
  // Le message proposé ne cite ni la date ni le service : ce qui s'en écarte vient du gérant, et a
  // pu ne valoir que pour le service d'avant. On le montre, il décide.
  const offered = new Set(proposal.body.split('\n\n'));
  const added = (text = '') =>
    text.split('\n\n').filter((block) => block.trim() && !offered.has(block));
  const previous =
    dish && validDate && composed.ok && edits[draftKey]?.body === undefined
      ? Object.entries(edits)
          .filter(([key, edit]) => key.startsWith(`${dishId(dish)}|`) && added(edit.body).length)
          .pop()
      : undefined;
  const previousKey = previous?.[0];
  const previousBody = previous?.[1].body;
  const state = useServiceCheck(date, meal, validDate);
  // Sans plan de salle, le serveur retient une invitation qui porte un lien de réservation.
  const closed =
    state !== NO_FLOOR_PLAN || serialize(body).includes('{{reservationLink}}') ? state : '';
  const update = (patch: { subject?: string; body?: string }) => {
    if (patch.subject !== undefined) touch('subject');
    if (patch.body !== undefined) touch('body');
    setEdits((all) => ({ ...all, [draftKey]: { ...all[draftKey], ...patch } }));
  };

  const dishName = dish?.name.slice(0, 120);
  const dishCategory = dish?.category.slice(0, 120) || undefined;
  const own = edits[draftKey];
  const draftId = created?.id;
  const draftVersion = created?.updatedAt;
  useEffect(() => {
    if (!owner || !dishName || !touched) return;
    writeWork(owner, {
      dish: dishName,
      category: dishCategory,
      date,
      meal,
      groupId,
      photo,
      taste,
      ...own,
      ...(previousKey && { previous: { key: previousKey, body: previousBody! } }),
      changed,
      ...(draftId && { draft: { id: draftId, updatedAt: draftVersion! } }),
    });
  }, [
    owner,
    dishName,
    dishCategory,
    date,
    meal,
    groupId,
    photo,
    taste,
    own,
    previousKey,
    previousBody,
    changed,
    draftId,
    draftVersion,
    touched,
  ]);

  const cardImage = dish?.image;
  const dishKey = dish && dishId(dish);
  // Texte et photo gardés sous le nom seul, faute de savoir lequel : ils vont au plat choisi.
  useEffect(() => {
    if (!dish) return;
    const name = dish.name.slice(0, 120);
    setShot((own) => (own?.dish === name ? { ...own, dish: dishId(dish) } : own));
    setEdits((all) => {
      const waiting = Object.keys(all).filter((at) => at.startsWith(`${name}|`));
      if (!waiting.length) return all;
      const next = { ...all };
      for (const at of waiting) {
        const to = `${dishId(dish)}${at.slice(name.length)}`;
        next[to] = { ...next[at], ...next[to] };
        delete next[at];
      }
      return next;
    });
  }, [dishKey]);
  useEffect(() => {
    if (!dishKey || !cardImage) return;
    let current = true;
    Promise.all([toEmailImage(cardImage), fingerprint(cardImage)])
      .then(([data, mark]) => {
        if (!current) return;
        setPhotos((all) => (dishKey in all ? all : { ...all, [dishKey]: data }));
        if (mark) setSources((all) => ({ ...all, [dishKey]: mark }));
      })
      // La photo de la carte est un confort : sans elle, l'annonce part en texte.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [dishKey, cardImage]);

  useEffect(() => {
    if (!design.logo) return;
    let current = true;
    toEmailImage(design.logo, 'png')
      .then((data) => current && setLogo(data))
      // Sans logo lisible, l'e-mail écrit le nom de la maison.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [design.logo]);

  const legacyHouse = legacy
    ? houseMail(
        design,
        dish ? dish.name.slice(0, 120) : 'Votre plat',
        validDate ? dayLabel(date).split(' ')[0].toLowerCase() : '',
      )
    : null;
  const mail = previewHtml(legacyHouse ?? snapshot, body, restaurant, {
    photoSrc: shown || undefined,
    ...(legacy && { logoSrc: logo || undefined }),
  });
  const paper = legacyHouse?.paper ?? snapshot?.paper;
  const changeTaste = (next: Preferences) => {
    if (JSON.stringify(next) !== JSON.stringify(taste)) touch('look');
    setTaste(next);
  };

  const { count } = selection;
  // Au départ différé, le service annoncé doit être encore à venir.
  const tooLate = (at: SendSlot) => !!at && date < at.date;
  // Ce qui tient à la date se lit sous la date, même envois coupés.
  const dateProblem =
    !dish || !date
      ? ''
      : !validDate
        ? 'Choisissez une date à partir d’aujourd’hui.'
        : (closed !== NO_FLOOR_PLAN && closed) || (tooLate(slot) ? TOO_LATE : '');
  const contentProblem = dish && validDate ? messageProblem(body, serialize(subject), 'EMAIL') : '';
  // Ce qui empêche de garder le travail, puis ce qui empêche seulement de l'envoyer.
  const saveProblem = !dish
    ? 'Choisissez un plat.'
    : contentProblem || (!validDate ? 'Choisissez une date.' : '');
  const sendProblem =
    sends === 'closed'
      ? 'Envois désactivés : aucun message ne part pour l’instant.'
      : dateProblem ||
        closed ||
        (groupId ? audience.problem : '') ||
        (selection.data?.advice.blocking ? selection.data.advice.message : '') ||
        (selection.data && !count
          ? 'Personne à inviter pour ce service : changez la date ou le groupe, ou gardez le brouillon.'
          : '');
  const price = dish?.price;
  // Les montants de ce plat qui ne sont plus ceux de la carte ; suppléments et formules exceptés.
  const oldIn = dish?.amount
    ? (
        [
          ['l’objet', subject],
          ['le message', body],
        ] as const
      ).filter(([, text]) =>
        priceAmounts(
          text,
          dish.name,
          dishes.map((item) => item.name).filter((other) => other !== dish.name),
        ).some((a) => a.ofDish && a.cents !== Math.round(dish.amount! * 100)),
      )
    : [];
  const savedPrice = saved?.house?.facts?.price;
  const repriced =
    !!dish?.amount &&
    savedPrice !== undefined &&
    !!saved?.house?.headline &&
    (savedId === dishId(dish) || savedId === dish.name.slice(0, 120)) &&
    savedPrice !== dish.amount;
  const lock = featureLockFromError(error);

  /** Enregistre l'annonce une seule fois ; rien ne part. */
  async function save(item: Dish, image: string | undefined) {
    if (created?.prepared) return created;
    const content = {
      ...selection.request,
      // Envoi impossible pour le moment : le serveur garde le texte et la liste déjà enregistrée.
      recipients: selection.data?.advice.blocking ? [] : selection.ids,
      name: `Annonce · ${item.name}`.slice(0, 100),
      objective: 'Annoncer un plat',
      subject: serialize(subject),
      bodyTemplate: withOptOut(body, 'EMAIL'),
      ...(image ? { photo: image } : {}),
      ...(legacyHouse
        ? { house: { ...legacyHouse, ...(logo ? { logo } : {}) } }
        : {
            houseDraft: {
              ...facts,
              dish: item.name.slice(0, 120),
              ...(item.category && { category: item.category.slice(0, 120) }),
              fingerprint: house.fingerprint,
            },
          }),
    };
    type Answer = { data: { id: string; updatedAt: string; dropped?: number } };
    const { data } = created
      ? await put<Answer>(`marketing/recipients/draft/${encodeURIComponent(created.id)}`, {
          ...content,
          expectedUpdatedAt: created.updatedAt,
        })
      : await post<Answer>('marketing/recipients/draft', content);
    if (data.dropped) {
      toast.info(
        data.dropped > 1
          ? `${data.dropped} clients ont été écartés depuis l’aperçu (réservation ou invitation).`
          : 'Un client a été écarté depuis l’aperçu (réservation ou invitation).',
      );
    }
    const campaign = { id: data.id, updatedAt: data.updatedAt, prepared: false };
    setCreated(campaign);
    setTouched(false);
    setChanged([]);
    writeWork(owner!);
    window.history.replaceState(null, '', `?id=${encodeURIComponent(data.id)}`);
    return campaign;
  }

  /** Vrai si l'écriture a été refusée parce que l'annonce a changé ailleurs. Rien n'est réécrit. */
  async function stale(err: unknown, version = created) {
    if (!(err instanceof ApiError) || err.code !== 'CAMPAIGN_CHANGED' || !version) return false;
    await onConflict({
      dish: dish!.name.slice(0, 120),
      category: dishCategory,
      date,
      meal,
      groupId,
      photo,
      taste,
      subject,
      body,
      // La sélection ne compte que si le gérant y a touché.
      changed: selection.edited ? [...changed, 'recipients'] : changed,
      keep: selection.edited || changed.includes('group') ? selection.ids : undefined,
      draft: { id: version.id, updatedAt: version.updatedAt },
    });
    return true;
  }

  async function saveDraft() {
    if (!dish) return;
    setSending(true);
    setError(undefined);
    try {
      // Le brouillon garde la photo choisie, même à confirmer.
      await save(dish, photo);
      setDraftSaved(true);
    } catch (err) {
      // Sans la version récente (réseau), le refus reste affiché et la saisie en place.
      if (!(await stale(err).catch(() => false))) {
        if (err instanceof ApiError && err.code === 'HOUSE_CHANGED') onHouseChanged();
        if (err instanceof ApiError && err.code === 'CARD_CHANGED') onCardChanged();
        setError(err);
      }
    } finally {
      setSending(false);
    }
  }

  async function send(at: SendSlot, keepCard?: string) {
    if (!dish) return;
    setSending(true);
    setError(undefined);
    let version = created;
    try {
      const campaign = await save(dish, shown);
      version = campaign;
      if (!campaign.prepared) {
        // Un autre appareil a pu écrire depuis : le serveur refuse alors de la préparer.
        await post(`marketing/campaigns/${campaign.id}/prepare`, {
          expectedUpdatedAt: campaign.updatedAt,
        });
        setCreated({ ...campaign, prepared: true });
      }
      if (at) {
        await post(`marketing/campaigns/${campaign.id}/schedule`, {
          scheduledAt: at.at.toISOString(),
          ...(keepCard && { keepCard }),
        });
      } else {
        const path = `marketing/campaigns/${campaign.id}/send`;
        await (keepCard ? post(path, { keepCard }) : post(path));
      }
      writeWork(owner!);
      setSent({ slot: at });
    } catch (err) {
      // Déjà parti : la réponse précédente s'était perdue.
      if (err instanceof ApiError && err.code === 'CAMPAIGN_ALREADY_RUNNING')
        setSent({ slot: null });
      else if (!(await stale(err, version).catch(() => false))) {
        if (err instanceof ApiError && err.code === 'HOUSE_CHANGED') onHouseChanged();
        if (err instanceof ApiError && err.code === 'CARD_CHANGED') onCardChanged();
        setError(err);
      }
    } finally {
      setSending(false);
      setConfirming(undefined);
    }
  }

  if (draftSaved && created) {
    return (
      <section className="max-w-2xl space-y-4 rounded-2xl border border-border bg-card p-6">
        <h2 className="flex items-center gap-2 text-xl font-semibold" role="status">
          <CheckCircle2 className="size-5" />
          Brouillon enregistré
        </h2>
        <p>Rien n’a été envoyé. Vous le retrouvez dans vos campagnes.</p>
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link href={`/dashboard/marketing?campaign=${encodeURIComponent(created.id)}`}>
              Voir dans vos campagnes
            </Link>
          </Button>
          <Button variant="ghost" onClick={() => setDraftSaved(false)}>
            Continuer à modifier
          </Button>
        </div>
      </section>
    );
  }

  if (sent && created) {
    return (
      <section className="max-w-2xl space-y-4 rounded-2xl border border-border bg-card p-6">
        <h2 className="flex items-center gap-2 text-xl font-semibold" role="status">
          <CheckCircle2 className="size-5" />
          {sent.slot ? 'Envoi programmé' : 'Envoi lancé'}
        </h2>
        {sent.slot && (
          <p>
            Départ {sent.slot.label}. Si le service est alors complet ou fermé, rien ne part. Vous
            pouvez annuler depuis vos campagnes.
          </p>
        )}
        <p>Les réservations venues de cette annonce apparaîtront dans le rapport de la campagne.</p>
        <Button asChild>
          <Link href={`/dashboard/marketing?campaign=${encodeURIComponent(created.id)}`}>
            {sent.slot ? 'Voir dans vos campagnes' : 'Suivre les réservations'}
          </Link>
        </Button>
      </section>
    );
  }

  const categories = [...new Set(dishes.map((item) => item.category))];
  const serviceLabel = validDate
    ? `${dayLabel(date)} · ${meal === 'midi' ? 'Midi' : 'Soir'}`
    : 'Choisir le service';
  const audienceLabel = !selection.data
    ? selection.failed
      ? 'Destinataires non vérifiés'
      : 'Recherche des destinataires…'
    : selection.data.advice.blocking
      ? 'Envoi impossible pour le moment'
      : count > 1
        ? `${count} clients peuvent la recevoir`
        : count
          ? '1 client peut la recevoir'
          : 'Personne ne peut la recevoir';
  const groups = selection.data?.groups.filter(selection.isOn).filter((group) => group.ids.length);
  const solicited = selection.data?.excluded.find((item) => item.key === 'SOLICITED')?.count ?? 0;
  const audienceDetail = !selection.data
    ? ''
    : count && !selection.data.advice.blocking
      ? [
          groups?.map((group) => group.label).join(', '),
          solicited ? `${solicited} déjà invités récemment` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : selection.data.advice.message;
  const locked = readOnly || sending || !!created?.prepared;
  const sendable =
    !readOnly &&
    !!dish &&
    !sendProblem &&
    !saveProblem &&
    selection.ready &&
    !reading &&
    !lock &&
    right.state !== 'checking';
  const canSend = sendable && sends === 'open';
  // Annoncé dès la relecture ; le serveur la réclame encore s'il refuse l'envoi.
  const needsAddress =
    sends === 'open' &&
    (addressNeeded || (error instanceof ApiError && error.code === 'REPLY_ADDRESS_UNVERIFIED'));
  // Un brouillon garde aussi un travail sans public ; il lui faut seulement l'avoir vérifié.
  const canSave = !saveProblem && !!selection.data && !reading && !sending && !lock;

  const picker = (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">Quel plat ?</h2>
      {categories.map((category) => (
        <div key={category} className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground">{category}</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {dishes
              .filter((item) => item.category === category)
              .map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={dish?.key === item.key}
                  onClick={() => {
                    touch('dish');
                    // Une photo prise avant d'avoir choisi le plat est celle de ce plat.
                    setShot((own) => own && { ...own, dish: own.dish ?? dishId(item) });
                    setPicking(false);
                    onSelect(item.key);
                  }}
                  className={cn(
                    'flex min-h-12 items-center justify-between gap-3 rounded-xl border p-3 text-left text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    dish?.key === item.key
                      ? 'border-foreground bg-muted/60'
                      : 'border-border bg-card hover:border-foreground/50',
                  )}
                >
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.name}</span>
                  {item.price && (
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {item.price}
                    </span>
                  )}
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );

  const photoPicker = (
    <DishPhoto
      photo={photo || undefined}
      shot={shot}
      right={right}
      locked={locked}
      original={original}
      reading={reading}
      onReading={setReading}
      onShot={(next) => {
        touch('photo');
        setShot({ ...next, dish: dish && dishId(dish) });
        setOriginal(false);
      }}
      onOriginal={(value) => {
        touch('photo');
        setOriginal(value);
      }}
      onRemove={() => {
        touch('photo');
        setShot(undefined);
        if (dish) setPhotos((all) => ({ ...all, [dishId(dish)]: '' }));
      }}
    />
  );

  const preview = (
    <aside aria-label="Exemple de message" className="min-w-0">
      <EmailPreview
        title={
          dish && (
            <div className="flex min-w-0 flex-col items-start">
              <p className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere]">
                {subject || 'Objet de votre e-mail'}
              </p>
              {snapshot && !readOnly && !created?.prepared && (
                <AdjustPresentation
                  house={house}
                  input={{ ...facts, photo: !!shown }}
                  // Le même rendu que la page : le texte du gérant reste, la proposition suit.
                  render={(draft) =>
                    previewHtml(
                      draft.snapshot,
                      edits[draftKey]?.body ?? draft.suggestedMessage,
                      restaurant,
                      { photoSrc: shown || undefined },
                    )
                  }
                  html={mail}
                  paper={snapshot.paper}
                  onTaste={changeTaste}
                  onHouse={onHouse}
                  onStale={onHouseChanged}
                />
              )}
            </div>
          )
        }
        html={mail}
        paper={paper}
        name={dish?.name ?? 'Votre annonce'}
        recipient={body.includes('«Prénom»') ? 'Camille' : null}
        // La note sur le prix écarté prend sa place sur l'aperçu, pas sur le bouton d'envoi.
        className={cn(
          dish?.heldPrice
            ? 'h-[clamp(8.5rem,calc(100svh-38rem),34rem)]'
            : 'h-[clamp(8.5rem,calc(100svh-34rem),34rem)]',
          'lg:h-[clamp(24rem,calc(100vh-18rem),44rem)]',
        )}
      />
      {body.includes('«Prénom»') && (
        <p className="mt-2 text-xs text-muted-foreground">Exemple avec le prénom « Camille ».</p>
      )}
    </aside>
  );

  return (
    <div className="grid items-start gap-x-8 gap-y-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr]">
      <fieldset disabled={locked} className="order-1 min-w-0 space-y-3 lg:col-start-1">
        {readOnly && (
          <p role="status" className="text-sm text-muted-foreground">
            Vous consultez en lecture seule : rien ne peut être modifié ni envoyé.
          </p>
        )}
        {aside && !changed.length && !readOnly && (
          <p role="status" className="text-sm text-muted-foreground">
            Votre saisie précédente est gardée sur cet appareil.{' '}
            <Button
              type="button"
              variant="link"
              className="h-auto min-h-11 px-0"
              onClick={onCompare}
            >
              Comparer et reprendre
            </Button>
          </p>
        )}
        {work && !saved && (
          <p role="status" className="text-sm text-muted-foreground">
            Votre annonce en cours est reprise.{' '}
            <Button type="button" variant="link" className="h-auto min-h-11 px-0" onClick={onReset}>
              Recommencer
            </Button>
          </p>
        )}
        {!dish || picking ? (
          <>
            {picker}
            {/* On peut aussi partir de l'assiette qu'on a devant soi. */}
            {!dish && (
              <Section title="Photo" value="Partir d’une photo">
                {photoPicker}
              </Section>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 text-left transition-all duration-200 hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
              {dish.name}
              {dish.price && (
                <span className="ml-2 whitespace-nowrap font-normal text-muted-foreground">
                  {dish.price}
                </span>
              )}
            </span>
            {!readOnly && <span className="shrink-0 text-sm text-muted-foreground">Changer</span>}
          </button>
        )}
        {dish?.key === 'saved' && (
          <p role="status" className="text-sm font-medium">
            Ce plat n’est plus à votre carte.{' '}
            {dishes.length
              ? 'Vérifiez le message ou choisissez-en un autre.'
              : 'Vérifiez le message, ou remettez votre carte en ligne dans Connect.'}
          </p>
        )}
        {dish?.heldPrice && validDate && (
          <PriceCoverage
            key={dish.key}
            price={dish.heldPrice}
            dish={dish.name}
            others={dishes.map((item) => item.name).filter((other) => other !== dish.name)}
            subject={subject}
            body={body}
            setBody={(value) => update({ body: value })}
            readOnly={readOnly}
          />
        )}
        {homonyms && (
          <p role="status" className="text-sm font-medium">
            Plusieurs plats s’appellent « {wanted} » : choisissez celui que vous annoncez.
          </p>
        )}
        {(oldIn.length > 0 || repriced) && (
          <p role="status" className="text-sm font-medium">
            Votre carte indique maintenant {price}.
            {repriced &&
              ` Cette annonce était enregistrée à ${String(savedPrice).replace('.', ',')} €.`}
            {oldIn.length > 0 &&
              ` Vérifiez le montant dans ${oldIn.map(([label]) => label).join(' et ')}.`}
          </p>
        )}
        {dish && (
          <>
            <Section title="Service" value={serviceLabel} open={!validDate || !!dateProblem}>
              <ServicePicker
                min={parisToday()}
                value={{ date, service: meal }}
                onChange={(next) => {
                  touch('service');
                  setDate(next.date);
                  setMeal(next.service);
                }}
              />
            </Section>
            {dateProblem && (
              <p role="status" className="text-sm font-medium text-destructive">
                {dateProblem}
              </p>
            )}
            {previousKey && !locked && (
              <div role="status" className="space-y-1 text-sm">
                <p className="text-muted-foreground">
                  Vos précisions pour {previousService(previousKey)}, ne sont pas reprises :
                </p>
                <p className="whitespace-pre-line border-l-2 border-border pl-3 [overflow-wrap:anywhere]">
                  {added(previousBody).join('\n')}
                </p>
                <Button
                  type="button"
                  variant="link"
                  className="h-auto min-h-11 px-0 underline underline-offset-4"
                  onClick={() => update({ body: previousBody })}
                >
                  Reprendre ces précisions
                </Button>
              </div>
            )}
          </>
        )}
      </fieldset>

      {/* Sur téléphone l'aperçu suit le plat et le service ; sur grand écran il reste à droite. */}
      <div
        className={cn(
          'order-2 min-w-0 lg:sticky lg:top-24 lg:col-start-2 lg:row-span-3 lg:row-start-1',
          !dish && 'hidden lg:block',
        )}
      >
        {preview}
      </div>

      {dish && validDate && (
        <fieldset disabled={locked} className="order-4 min-w-0 space-y-3 lg:order-3 lg:col-start-1">
          <Section
            title="Message"
            value={readOnly ? 'Voir le message' : 'Modifier le message et la photo'}
            open={!!contentProblem}
          >
            <MessageEditor
              channel="EMAIL"
              subject={subject}
              body={body}
              setSubject={(value) => update({ subject: value })}
              setBody={(value) => update({ body: value })}
            />
            {photoPicker}
          </Section>
          {!readOnly && (
            <Section title="Destinataires" value={audienceLabel} detail={audienceDetail}>
              <Selection selection={selection} bare />
              {selection.newcomers > 0 && (
                <p role="status" className="text-sm text-muted-foreground">
                  {selection.newcomers > 1
                    ? `${selection.newcomers} autres clients peuvent maintenant la recevoir.`
                    : 'Un autre client peut maintenant la recevoir.'}{' '}
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto min-h-11 px-0"
                    onClick={() => selection.keepOnly()}
                  >
                    Les ajouter
                  </Button>
                </p>
              )}
              <details className="text-sm">
                <summary className="min-h-11 cursor-pointer py-3 font-medium">
                  Choisir un groupe moi-même
                </summary>
                <div className="space-y-2">
                  {groupId && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        touch('group');
                        selection.keepOnly();
                        setGroupId('');
                      }}
                    >
                      Revenir à la proposition de Suppernote
                    </Button>
                  )}
                  <Recipients
                    audience={audience}
                    fill={false}
                    onSelect={(id) => {
                      touch('group');
                      selection.keepOnly();
                      setGroupId(id);
                    }}
                  />
                </div>
              </details>
            </Section>
          )}
        </fieldset>
      )}

      {/* Sur téléphone elles suivent l'aperçu ; sur grand écran elles ferment la colonne. */}
      {dish && !readOnly && (
        <div className="order-3 min-w-0 space-y-3 lg:order-4 lg:col-start-1">
          {lock ? (
            <FeatureLockCard feature="Campagnes" lock={lock} />
          ) : (
            !!error && (
              <p role="alert" className="text-sm text-destructive">
                {error instanceof ApiError
                  ? error.message
                  : 'Rien n’est confirmé. Vérifiez vos campagnes avant de recommencer.'}
              </p>
            )
          )}
          {right.state === 'missing' && !right.confirmable && (
            <p role="status" className="text-sm text-muted-foreground">
              Le fichier de cette photo n’est plus connu : choisissez-la à nouveau pour l’autoriser.
              Sans cela, l’annonce part sans photo.
            </p>
          )}
          {right.state === 'missing' && right.confirmable && (
            <>
              <PhotoRightsBox
                photo={photo}
                checked={false}
                disabled={right.pending || locked}
                onCheck={() => void right.confirm()}
              />
              {right.failed && (
                <p role="alert" className="text-sm text-destructive">
                  La confirmation n’a pas été enregistrée. Réessayez.
                </p>
              )}
            </>
          )}
          {error instanceof ApiError && error.code === 'CARD_CHECK' && error.card && (
            <Button
              variant="outline"
              className="min-h-11"
              disabled={sending || !canSend || needsAddress}
              onClick={() => void send(nextSendSlot(), error.card!)}
            >
              {slot ? `Maintenir et programmer ${slot.label}` : 'Maintenir et envoyer'}
            </Button>
          )}
          {needsAddress && (
            <>
              <p role="status" className="text-sm font-medium">
                Avant d’envoyer, confirmez l’adresse où vos clients vous répondront. Votre annonce
                reste ici ; le brouillon s’enregistre sans elle.
              </p>
              <ReplyAddress
                variant="needed"
                onConfirmed={() => {
                  setAddressNeeded(false);
                  setError(undefined);
                }}
              />
            </>
          )}
          {/* Une seule action principale : envoyer quand c'est possible, sinon garder. */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {canSend && (
              <Button
                size="lg"
                className="rounded-full px-5"
                disabled={sending || needsAddress}
                onClick={() => setConfirming({ slot: nextSendSlot() })}
              >
                {sending && <Loader2 className="animate-spin" />}
                <span>
                  {slot ? `Programmer ${slot.label}` : 'Envoyer'}
                  {/* Sur téléphone les destinataires sont plus bas : le bouton dit combien. Une
                      annonce déjà préparée garde sa liste, que ce décompte ne relit pas. */}
                  {!created?.prepared && (
                    <span className="lg:hidden">
                      {slot ? ' · ' : ' à '}
                      {count} client{count > 1 ? 's' : ''}
                    </span>
                  )}
                  {!slot && (
                    <span className={created?.prepared ? undefined : 'hidden lg:inline'}>
                      {' '}
                      l’annonce
                    </span>
                  )}
                </span>
              </Button>
            )}
            {!created?.prepared && (
              <Button
                size="lg"
                variant={canSend ? 'outline' : 'default'}
                className="rounded-full px-5"
                disabled={!canSave}
                aria-label="Enregistrer en brouillon"
                onClick={() => void saveDraft()}
              >
                {sending && !canSend && <Loader2 className="animate-spin" />}
                {canSend ? (
                  <>
                    {/* Sur téléphone, les deux actions tiennent sur la même ligne. */}
                    <span className="sm:hidden">Brouillon</span>
                    <span className="hidden sm:inline">Enregistrer en brouillon</span>
                  </>
                ) : (
                  'Enregistrer en brouillon'
                )}
              </Button>
            )}
            {created && !!error && (
              <Button asChild variant="link">
                <Link href={`/dashboard/marketing?campaign=${encodeURIComponent(created.id)}`}>
                  Voir dans vos campagnes
                </Link>
              </Button>
            )}
          </div>
          {sends === 'checking' && (
            <p role="status" className="text-sm text-muted-foreground">
              Vérification des envois…
            </p>
          )}
          {sends === 'failed' && (
            <p role="status" className="text-sm text-muted-foreground">
              Les envois n’ont pas pu être vérifiés : vous pouvez enregistrer le brouillon.{' '}
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-11 px-0"
                onClick={() => setSendsAttempt((value) => value + 1)}
              >
                Réessayer
              </Button>
            </p>
          )}
          {slot && canSend && (
            <p role="status" className="text-sm text-muted-foreground">
              Les e-mails partent entre 8 h et 20 h. Après votre confirmation, cette annonce
              partirait {slot.label}.
            </p>
          )}
          {(saveProblem || (sendProblem && sendProblem !== dateProblem)) && (
            <p role="status" className="text-sm text-muted-foreground">
              {saveProblem || sendProblem}
            </p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!confirming}
        pending={sending}
        title={`${confirming?.slot ? 'Programmer l’envoi' : 'Envoyer'} à ${count} client${count > 1 ? 's' : ''} ?`}
        description={
          validDate
            ? `« ${subject} »\nPour le ${dayLabel(date).toLowerCase()}, ${meal}. ${
                confirming?.slot
                  ? `L’e-mail partira ${confirming.slot.label}. Vous pourrez l’annuler avant.`
                  : 'L’e-mail part maintenant et ne peut pas être rappelé.'
              }`
            : ''
        }
        confirmLabel={
          confirming?.slot ? `Programmer ${confirming.slot.label}` : 'Envoyer l’annonce'
        }
        onCancel={() => setConfirming(undefined)}
        onConfirm={() => confirming && void send(confirming.slot)}
      />
    </div>
  );
}

/** « jeudi 7 janvier, soir », depuis la clé `plat|date|service` d'une retouche. */
function previousService(key: string) {
  const [date, meal] = key.split('|').slice(-2);
  return `${dayLabel(date!).toLowerCase()}, ${meal}`;
}

/** Un réglage replié : ce qu'il vaut se lit sans l'ouvrir. */
function Section({
  title,
  value,
  detail,
  open,
  children,
}: {
  title: string;
  value: string;
  detail?: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open || undefined} className="group rounded-xl border border-border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl px-3 py-2 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="sr-only">{title} : </span>
          <span className="block font-semibold">{value}</span>
          {detail && <span className="block text-sm text-muted-foreground">{detail}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-all duration-200 group-open:rotate-90" />
      </summary>
      <div className="space-y-3 border-t border-border p-3">{children}</div>
    </details>
  );
}
