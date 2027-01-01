'use client';

/**
 * La prochaine annonce, quand aucune n'attend : un plat de la carte publiée, ou une phrase à écrire.
 * Rien n'est enregistré ici : la saisie continue dans le composeur existant.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { composeAnnouncement, readConnectDesign, type ConnectDesign } from '@suppernote/shared';
import { DataFetchError } from '@/components/DataFetchError';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { storeCampaignDraft } from '@/features/companion/campaign-draft';
import { useApi } from '@/lib/api';
import { parisToday } from '@/lib/paris-date';
import { cn } from '@/lib/utils';
import {
  announcementFacts,
  pickDish,
  previewHtml,
  publishedDishes,
  readChoice,
  readWork,
  toEmailImage,
  fingerprint,
  writeChoice,
  type Choice,
  type Dish,
} from '../announce/announce';
import type { House } from '../announce/AdjustPresentation';
import { usePhotoRight } from '../announce/PhotoRights';
import { useSender } from '../announce/useSender';
import { useWorkOwner } from '../announce/useWorkOwner';
import type { Meal } from '../campaigns/new/campaign';
import { useServiceCheck } from '../campaigns/new/useServiceCheck';
import { EmailPreview } from './Creation';

const SAMPLE = 'Camille';
const PREVIEW = 'h-48 sm:h-80 lg:h-[clamp(22rem,calc(100vh-24rem),38rem)]';
const SHEET =
  'grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,600px)_minmax(18rem,26rem)] lg:grid-rows-[auto_1fr] lg:gap-x-10';

/** Une image de la carte, réduite comme à l'envoi ; vide tant qu'elle n'est pas lue. */
function useEmailImage(src: string | undefined, type: 'jpeg' | 'png') {
  const [read, setRead] = useState<{ src: string; data: string }>();
  useEffect(() => {
    if (!src) return;
    let current = true;
    toEmailImage(src, type)
      .then((data) => current && setRead({ src, data }))
      // La photo est un confort : sans elle, l'aperçu reste en texte.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [src, type]);
  return read && read.src === src ? read.data : '';
}

export function Proposal({
  announced,
  restriction,
  onLeave,
}: {
  /** Les plats déjà annoncés : on en propose d'abord un autre. */
  announced: string[];
  restriction?: string;
  onLeave: () => void;
}) {
  const { get, orgId } = useApi();
  const [design, setDesign] = useState<ConnectDesign | null>();
  const [house, setHouse] = useState<House>();
  const [failed, setFailed] = useState(false);
  const [houseFailed, setHouseFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
  useEffect(() => {
    if (!orgId) return;
    let current = true;
    get<{ data: House }>('marketing/house')
      .then(({ data }) => current && setHouse(data))
      .catch(() => current && setHouseFailed(true));
    return () => {
      current = false;
    };
  }, [get, orgId, attempt]);

  const dishes = publishedDishes(design);
  if (failed || (houseFailed && dishes.length)) {
    return (
      <DataFetchError
        message="Impossible de lire votre carte."
        onRetry={() => {
          setFailed(false);
          setHouseFailed(false);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (design === undefined || (dishes.length && !house)) {
    return <Skeleton className="h-96 rounded-2xl" />;
  }
  return design && house && dishes.length ? (
    <DishPiece
      design={design}
      house={house}
      dishes={dishes}
      announced={announced}
      restriction={restriction}
      onLeave={onLeave}
    />
  ) : (
    <Sentence restriction={restriction} onLeave={onLeave} />
  );
}

function DishPiece({
  design,
  house,
  dishes,
  announced,
  restriction,
  onLeave,
}: {
  design: ConnectDesign;
  house: House;
  dishes: Dish[];
  announced: string[];
  restriction?: string;
  onLeave: () => void;
}) {
  const owner = useWorkOwner();
  const router = useRouter();
  const restaurant = useSender(design.title);
  // Une saisie en cours sur cet appareil passe devant : la proposer à nouveau l'écraserait.
  const [work] = useState(() => (owner ? readWork(owner) : undefined));
  // Le choix fait ici se retrouve après avoir consulté le programme ou relu sans rien écrire.
  const [choice, setChoice] = useState(() => (owner ? readChoice(owner, parisToday()) : undefined));
  const date = choice?.date ?? '';
  const meal = choice?.meal ?? '';

  const proposed =
    dishes.find((item) => !announced.includes(item.name.slice(0, 120))) ?? dishes[0]!;
  const wanted = work?.dish || choice?.dish;
  const found = pickDish(dishes, wanted, work?.dish ? work.category : choice?.category);
  // Le plat attendu a quitté la carte : son nom seul reste, jamais le prix ni la photo d'un voisin.
  const removed = !!wanted && !found;
  const dish: Dish = wanted
    ? (found ?? {
        key: 'removed',
        category: (work?.dish ? work.category : choice?.category) ?? '',
        name: wanted,
        description: '',
        price: null,
        image: '',
      })
    : proposed;
  const choose = (patch: Partial<Choice>) => {
    const next = {
      dish: dish.name.slice(0, 120),
      category: dish.category.slice(0, 120),
      price: dish.price,
      date,
      meal,
      ...patch,
    };
    setChoice(next);
    if (owner) writeChoice(owner, next);
  };
  const gap = removed
    ? 'Ce plat n’est plus à votre carte. Vérifiez le message ou choisissez-en un autre.'
    : !work && choice?.price && found && found.price !== choice.price
      ? `Le prix de ce plat a changé sur votre carte depuis votre choix (${choice.price} alors).`
      : '';
  const when = work ? (work.date ?? '') : date;
  const service: Meal = work?.meal ?? (meal || 'soir');
  const chosen = work ? !!work.date : !!date && !!meal;
  const closed = useServiceCheck(when, service, chosen);

  const image = useEmailImage(dish.image || undefined, 'jpeg');
  const logo = useEmailImage(design.logo || undefined, 'png');
  // La photo, même celle de la carte, ne paraît qu'une fois ses droits confirmés.
  const [mark, setMark] = useState<{ src: string; value?: string }>();
  useEffect(() => {
    const src = dish.image;
    if (src) void fingerprint(src).then((value) => setMark({ src, value }));
  }, [dish.image]);
  const candidate = work?.photo ?? image;
  const right = usePhotoRight(
    candidate || undefined,
    (!work?.photo || work.photo === image) && mark?.src === dish.image ? mark.value : undefined,
  );
  const photo = right.state === 'granted' ? candidate : '';
  // La composition de la maison, telle que la relecture et l'enregistrement la reprendront.
  const composed = composeAnnouncement(house.profile, {
    ...announcementFacts(dish, chosen ? when : '', service, logo, work?.taste ?? {}),
    photo: !!photo,
  });
  const snapshot = composed.ok ? composed.snapshot : null;
  const body = work?.body ?? (composed.ok ? composed.suggestedMessage : '');
  const html = previewHtml(snapshot, body, restaurant, { photoSrc: photo || undefined });

  const compose = () => {
    onLeave();
    const query = work
      ? work.draft
        ? `?id=${encodeURIComponent(work.draft.id)}`
        : ''
      : `?${new URLSearchParams({
          plat: dish.name.slice(0, 120),
          ...(dish.category && { rubrique: dish.category.slice(0, 120) }),
          date,
          service: meal,
        })}`;
    router.push(`/dashboard/marketing/announce${query}`);
  };

  return (
    <section aria-label="Nouvelle annonce" className={SHEET}>
      <header className="space-y-1 lg:col-start-2 lg:row-start-1">
        <p className="text-sm text-muted-foreground">
          {work ? 'Saisie en cours sur cet appareil' : 'Un plat de votre carte, rien d’enregistré'}
        </p>
        {/* Sur téléphone, l’aperçu porte déjà le nom du plat en titre. */}
        <h2 className="sr-only text-balance text-xl font-semibold tracking-tight lg:not-sr-only">
          {dish.name}
        </h2>
      </header>
      <div className="min-w-0 space-y-2 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <EmailPreview
          html={html}
          paper={snapshot?.paper}
          name={dish.name}
          recipient={SAMPLE}
          className={PREVIEW}
        />
        <p className="text-xs text-muted-foreground">Exemple avec le prénom « {SAMPLE} ».</p>
        {right.state === 'missing' && (
          <p className="text-xs text-muted-foreground">
            Sans photo pour l’instant : vous pourrez confirmer ses droits à la relecture.
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-2">
        {!work && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-base font-semibold">Quand servez-vous ce plat ?</legend>
            <label className="block text-sm font-medium">
              Date
              <DateField
                min={parisToday()}
                value={date}
                onChange={(value) => choose({ date: value })}
                className="mt-1 h-11 min-w-0 dark:[color-scheme:dark]"
              />
            </label>
            <div className="flex h-12 rounded-lg border border-border bg-muted/60 p-0.5">
              {(['midi', 'soir'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={meal === value}
                  onClick={() => choose({ meal: value })}
                  className={cn(
                    'flex-1 rounded-md text-sm font-medium transition-all duration-200',
                    meal === value
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground',
                  )}
                >
                  {value === 'midi' ? 'Midi' : 'Soir'}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {gap && (
          <p role="status" className="text-sm text-muted-foreground">
            {gap}
          </p>
        )}
        {closed && <p className="text-sm text-destructive">{closed}</p>}
        {restaurant.bookable === false && (
          <p className="text-sm text-muted-foreground">
            Votre page de réservation n’est pas en ligne : l’e-mail ne propose pas de réserver.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Les destinataires qui ont donné leur accord sont vérifiés à la relecture.
        </p>
        {restriction && <p className="text-sm text-muted-foreground">{restriction}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!work && (!chosen || !!closed)}
            onClick={compose}
            className="min-h-12 flex-auto"
          >
            {work ? 'Reprendre ma saisie' : 'Relire l’annonce'}
          </Button>
          {!work && (dishes.length > 1 || removed) && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="min-h-12 gap-2">
                  Changer de plat
                  <ChevronDown aria-hidden className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
                {dishes.map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    onSelect={() =>
                      choose({
                        dish: item.name.slice(0, 120),
                        category: item.category.slice(0, 120),
                        price: item.price,
                      })
                    }
                    className="min-h-11"
                  >
                    {dishes.some((other) => other.key !== item.key && other.name === item.name)
                      ? `${item.name} (${item.category})`
                      : item.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {!work && !chosen && (
          <p className="text-xs text-muted-foreground">Choisissez la date et le service.</p>
        )}
      </div>
    </section>
  );
}

/** Sans carte publiée : la première phrase, qui suit dans le composeur. */
function Sentence({ restriction, onLeave }: { restriction?: string; onLeave: () => void }) {
  const router = useRouter();
  const [phrase, setPhrase] = useState('');
  return (
    <section aria-label="Nouvelle annonce" className="max-w-2xl space-y-4">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          const text = phrase.trim();
          if (!text) return;
          storeCampaignDraft({
            kind: 'libre',
            channel: 'EMAIL',
            name: text.slice(0, 80),
            objective: 'Annoncer une nouvelle',
            body: `Bonjour «Prénom»,\n\n${text}\n\nÀ bientôt,\n«Restaurant»`,
          });
          onLeave();
          router.push('/dashboard/marketing/campaigns/new');
        }}
      >
        <label htmlFor="annonce-phrase" className="block text-xl font-semibold tracking-tight">
          Que souhaitez-vous annoncer ?
        </label>
        <textarea
          id="annonce-phrase"
          rows={3}
          maxLength={2000}
          value={phrase}
          onChange={(event) => setPhrase(event.target.value)}
          placeholder="Par exemple : nous fermons du 3 au 10 février."
          className="w-full rounded-xl border border-input bg-background p-4 text-base leading-relaxed transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {restriction && <p className="text-sm text-muted-foreground">{restriction}</p>}
        <Button type="submit" disabled={!phrase.trim()} className="min-h-12 w-full sm:w-auto">
          Rédiger le message
        </Button>
      </form>
      <nav aria-label="Autres départs" className="flex flex-wrap gap-2">
        {[
          ['Remplir un service', '/dashboard/marketing/fill-service?retour=marketing'],
          ['Publier ma carte', '/dashboard/connect'],
          ['Nouvelle campagne', '/dashboard/marketing/campaigns/new'],
        ].map(([label, href]) => (
          <Button key={label} asChild variant="outline" className="min-h-11">
            <Link href={href!} onClick={onLeave}>
              {label}
            </Link>
          </Button>
        ))}
      </nav>
    </section>
  );
}
