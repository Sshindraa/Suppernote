'use client';

import { DateField } from '@/components/ui/date-field';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { parisToday } from '@/lib/paris-date';
import { cn } from '@/lib/utils';
import { houseMail, readOffer, type ConnectDesign } from '@suppernote/shared';
import { Recipients, useAudience } from '../campaigns/new/Audience';
import {
  messageProblem,
  SERVICE_OVER,
  serialize,
  withOptOut,
  type Meal,
} from '../campaigns/new/campaign';
import { MessageEditor } from '../campaigns/new/Message';
import {
  cardLines,
  dayLabel,
  findAgain,
  invitation,
  nextSendSlot,
  offerLines,
  previewHtml,
  publishedDishes,
  sameOffer,
  subjectFrom,
  toEmailImage,
  withOffer,
  type Dish,
  type Shot,
} from './announce';
import { CardChange } from './CardChange';
import { MailPreview } from './MailPreview';
import { DishPhoto } from './DishPhoto';
import { DishPicker } from './DishPicker';
import { useSender } from './useSender';

const NO_FLOOR_PLAN = 'Renseignez votre plan de salle : sans lui, l’invitation ne part pas.';
const UNREAD_CARD = 'Votre carte n’a pas pu être relue : vérifiez le plat et le prix.';
const TOO_LATE =
  'Les e-mails partent entre 8 h et 20 h : au prochain départ, ce service sera passé. Choisissez une autre date.';

export default function AnnounceDishPage() {
  const { orgId } = useApi();
  return <Announce key={orgId} />;
}

function Announce() {
  const { get, orgId } = useApi();
  const [design, setDesign] = useState<ConnectDesign | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    get<{ published: ConnectDesign | null }>(`restaurants/${orgId}/connect/site`)
      .then((site) => current && setDesign(site.published))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [get, orgId, attempt]);

  const dishes = publishedDishes(design);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-8">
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
      ) : design === undefined ? (
        <Skeleton className="h-40 w-full" role="status" aria-label="Lecture de votre carte" />
      ) : !design || !dishes.length ? (
        <div className="space-y-3">
          <p>Publiez votre carte dans Connect pour annoncer un plat.</p>
          <Button asChild>
            <Link href="/dashboard/connect">Ouvrir Connect</Link>
          </Button>
        </div>
      ) : (
        <Composer design={design} opened={dishes} />
      )}
    </div>
  );
}

type SendSlot = ReturnType<typeof nextSendSlot>;

/** Photo d'une annonce ; `raw` montre l'originale plutôt que la version à la lumière ajustée. */
type Photo = Shot & { raw?: boolean };
/** Prise avant de choisir le plat, une photo attend ici le premier choisi. */
const WAITING = '';

function Composer({ design, opened }: { design: ConnectDesign; opened: Dish[] }) {
  const { get, post, orgId } = useApi();
  const [dishes, setDishes] = useState(opened);
  const [selected, setSelected] = useState('');
  const dish = dishes.find((item) => item.key === selected);
  // Le premier service encore annonçable : après 20 h, les e-mails ne partent que demain.
  const [date, setDate] = useState(() => nextSendSlot()?.date ?? parisToday());
  const [meal, setMeal] = useState<Meal>('soir');
  const [groupId, setGroupId] = useState('');
  const [edits, setEdits] = useState<Record<string, { subject?: string; body?: string }>>({});
  // Une photo appartient au plat pour lequel elle a été choisie : changer de plat ne l'emporte pas.
  const [photos, setPhotos] = useState<Record<string, Photo>>({});
  const [reading, setReading] = useState(false);
  const [unavailable, setUnavailable] = useState({ service: '', reason: '' });
  // `slot` : départ différé à 8 h, fixé au moment du toucher ; `null`, l'e-mail part maintenant.
  const [confirming, setConfirming] = useState<{ slot: SendSlot }>();
  const [sending, setSending] = useState(false);
  const [created, setCreated] = useState<{ id: string; prepared: boolean }>();
  const [sent, setSent] = useState<{ slot: SendSlot }>();
  const [draftSaved, setDraftSaved] = useState(false);
  // Écart entre l'annonce et la carte relue : à trancher avant d'enregistrer.
  const [change, setChange] = useState<{ key: string; now: Dish | null }>();
  const [settled, setSettled] = useState('');
  const [unreadCard, setUnreadCard] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<unknown>();
  const [sendsOff, setSendsOff] = useState(false);
  useEffect(() => {
    get<{ data: { sendsEnabled: boolean } }>('marketing/providers/readiness')
      .then(({ data }) => setSendsOff(data.sendsEnabled === false))
      // Sans réponse, le serveur refuse lui-même l'envoi quand il est coupé.
      .catch(() => {});
  }, [get]);

  const audience = useAudience({
    goal: 'menu',
    date,
    meal,
    channel: 'EMAIL',
    selectedId: groupId,
    active: !!dish,
  });

  const validDate = !!date && date >= parisToday();
  // Le texte suit le plat et le service : une retouche ne vaut que pour ceux qu'elle cite.
  const draftKey = `${dish?.key}|${date}|${meal}`;
  const service = `${date}|${meal}`;
  const proposal = dish && validDate ? invitation(dish, date, meal) : '';
  const body = edits[draftKey]?.body ?? proposal;
  const subject = edits[draftKey]?.subject ?? subjectFrom(body, subjectFrom(proposal));
  const photoKey = dish?.key ?? WAITING;
  const shot = photos[photoKey];
  const photo = shot && ((!shot.raw && shot.corrected) || shot.original);
  const state = unavailable.service === service ? unavailable.reason : '';
  // Sans plan de salle, le serveur retient une invitation qui porte un lien de réservation.
  const closed =
    state !== NO_FLOOR_PLAN || serialize(body).includes('{{reservationLink}}') ? state : '';
  const update = (patch: { subject?: string; body?: string }) =>
    setEdits((all) => ({ ...all, [draftKey]: { ...all[draftKey], ...patch } }));

  const setPhoto = (key: string, next?: Photo) =>
    setPhotos(({ [key]: _previous, ...others }) => (next ? { ...others, [key]: next } : others));
  const waiting = photos[WAITING];
  // Le premier plat choisi, même si la photo finit d'être lue après un changement de plat.
  const firstDish = useRef('');
  useEffect(() => {
    firstDish.current ||= selected;
    if (!waiting || !firstDish.current) return;
    setPhotos(({ [WAITING]: first, ...others }) => ({ [firstDish.current]: first, ...others }));
  }, [waiting, selected]);

  // Déjà connue, mais jamais reprise d'office : ni la photo d'un autre plat, ni celle du site.
  const [otherKey, otherPhoto] =
    Object.entries(photos)
      .filter(([key]) => key !== WAITING && key !== selected)
      .at(-1) ?? [];
  const known =
    !dish || shot
      ? undefined
      : otherPhoto
        ? {
            text: `Votre photo est restée avec « ${dishes.find((item) => item.key === otherKey)?.name} ».`,
            label: 'L’utiliser pour ce plat',
            onUse: () => setPhoto(dish.key, otherPhoto),
          }
        : dish.image
          ? {
              text: 'Votre site montre une photo de ce plat. Reprenez-la si vous avez aussi le droit de l’envoyer par e-mail.',
              label: 'Reprendre cette photo',
              onUse: async () =>
                setPhoto(dish.key, { original: await toEmailImage(dish.image), advice: '' }),
            }
          : undefined;

  const [logo, setLogo] = useState('');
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

  const restaurant = useSender(design.title);
  const house = dish && validDate ? houseMail(design) : undefined;

  useEffect(() => {
    if (!validDate) return;
    let current = true;
    post<{ data: { status: string; over?: boolean } }>('marketing/fill-service/preview', {
      date,
      service: meal,
      channel: 'EMAIL',
    })
      .then(({ data }) => {
        if (!current) return;
        const reason =
          data.status === 'SERVICE_CLOSED'
            ? 'Le restaurant est fermé pour ce service.'
            : data.status === 'SERVICE_FULL'
              ? data.over
                ? SERVICE_OVER
                : 'Ce service est déjà complet.'
              : data.status === 'CAPACITY_UNKNOWN'
                ? NO_FLOOR_PLAN
                : '';
        setUnavailable({ service: `${date}|${meal}`, reason });
      })
      // Vérification de confort : l'envoi s'arrête de lui-même si le service est complet ou passé.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [post, date, meal, validDate]);

  const count = audience.group?.eligibleCount ?? 0;
  const slot = nextSendSlot();
  // Au départ différé, le service annoncé doit être encore à venir.
  const tooLate = (at: SendSlot) => !!at && date < at.date;
  // Ce qui tient à la date se lit sous la date, même envois coupés.
  const dateProblem = !dish
    ? ''
    : !validDate
      ? 'Choisissez une date à partir d’aujourd’hui.'
      : (closed !== NO_FLOOR_PLAN && closed) || (tooLate(slot) ? TOO_LATE : '');
  const contentProblem = dish && validDate ? messageProblem(body, serialize(subject), 'EMAIL') : '';
  const problem = !dish
    ? ''
    : sendsOff
      ? 'Envois désactivés : aucun message ne part pour l’instant.'
      : dateProblem ||
        closed ||
        contentProblem ||
        audience.problem ||
        (audience.group && !count ? 'Aucun client de ce groupe n’accepte vos e-mails.' : '');
  const lock = featureLockFromError(error);

  /**
   * Relit la carte publiée avant d'enregistrer ; `false` quand le gérant doit d'abord trancher.
   * Ne vaut que pour cette page : un brouillon repris plus tard n'est comparé à rien.
   */
  async function cardAgrees(item: Dish) {
    if (created) return true;
    let after: Dish[];
    try {
      const site = await get<{ published: ConnectDesign | null }>(
        `restaurants/${orgId}/connect/site`,
      );
      after = publishedDishes(site.published);
      setUnreadCard(false);
    } catch {
      // La panne n'empêche pas de garder son travail : elle est dite, à l'enregistrement et à l'envoi.
      setUnreadCard(true);
      return true;
    }
    const now = findAgain(item, dishes, after);
    if (now && sameOffer(now, item)) return true;
    const mine = readOffer(body);
    // Déjà corrigé à la main comme sur la carte, ou disparition déjà vue.
    if (
      now
        ? mine && offerLines(now).join() === [mine.dish, ...mine.details].join()
        : settled === item.key
    )
      return true;
    setChange({ key: item.key, now });
    return false;
  }

  function settle(take: boolean) {
    if (!dish || !change) return;
    const { now } = change;
    if (now) {
      const next = take ? withOffer(body, now) : body;
      // Garder son annonce fige ses mots ; reprendre la carte ne touche qu'au plat et à son prix.
      if (next && (!take || edits[draftKey]?.body !== undefined)) update({ body: next });
      setDishes((all) =>
        all.map((item) => (item.key === dish.key ? { ...now, key: item.key } : item)),
      );
    } else setSettled(dish.key);
    setChange(undefined);
    // Le bouton se réactive au rendu suivant.
    requestAnimationFrame(() => saveButton.current?.focus());
  }

  /** Enregistre l'annonce une seule fois ; rien ne part. */
  async function save(item: Dish) {
    if (created) return created;
    const { data } = await post<{ data: { id: string } }>('marketing/campaigns', {
      name: `Annonce · ${item.name}`.slice(0, 100),
      objective: 'Annoncer un plat',
      channel: 'EMAIL',
      segmentId: audience.segment?.id,
      subject: serialize(subject),
      bodyTemplate: withOptOut(body, 'EMAIL'),
      targetService: { date, service: meal },
      ...(photo ? { photo } : {}),
      house: { ...house, ...(logo ? { logo } : {}) },
    });
    const campaign = { id: data.id, prepared: false };
    setCreated(campaign);
    return campaign;
  }

  async function saveDraft() {
    if (!dish) return;
    setSending(true);
    setError(undefined);
    try {
      if (!(await cardAgrees(dish))) return;
      await save(dish);
      setDraftSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setSending(false);
    }
  }

  async function askSend() {
    if (!dish) return;
    setSending(true);
    const agreed = await cardAgrees(dish);
    setSending(false);
    if (agreed) setConfirming({ slot: nextSendSlot() });
  }

  async function send(at: SendSlot) {
    if (!dish) return;
    setSending(true);
    setError(undefined);
    try {
      const campaign = await save(dish);
      if (!campaign.prepared) {
        await post(`marketing/campaigns/${campaign.id}/prepare`);
        setCreated({ ...campaign, prepared: true });
      }
      if (at) {
        await post(`marketing/campaigns/${campaign.id}/schedule`, {
          scheduledAt: at.at.toISOString(),
        });
      } else {
        await post(`marketing/campaigns/${campaign.id}/send`);
      }
      setSent({ slot: at });
    } catch (err) {
      // Déjà parti : la réponse précédente s'était perdue.
      if (err instanceof ApiError && err.code === 'CAMPAIGN_ALREADY_RUNNING')
        setSent({ slot: null });
      else setError(err);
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
        <p className="text-sm text-muted-foreground">
          {unreadCard
            ? UNREAD_CARD
            : 'Le plat et le prix sont ceux que vous venez de relire. Si votre carte change ensuite, ce brouillon ne suivra pas.'}
        </p>
        <Button asChild>
          <Link href={`/dashboard/marketing?campaign=${encodeURIComponent(created.id)}`}>
            Voir dans vos campagnes
          </Link>
        </Button>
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

  const undecided = change && change.key === selected ? change : undefined;
  const mine = readOffer(body);
  const unclear = dish?.unclear;
  const locked = sending || !!created;
  return (
    // Sur téléphone l'invitation se lit dès le plat et le service choisis, avant ses réglages.
    <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] xl:grid-rows-[auto_auto_1fr]">
      {/* Une annonce enregistrée ne change plus : on la renvoie telle quelle. */}
      <fieldset disabled={locked} className="min-w-0 space-y-8">
        {/* La photo d'abord : sur téléphone, on part de l'assiette qu'on a devant soi. */}
        <DishPhoto
          photo={photo || undefined}
          shot={shot}
          original={!!shot?.raw}
          reading={reading}
          onReading={setReading}
          onShot={(next) => setPhoto(photoKey, next)}
          onOriginal={(raw) => shot && setPhoto(photoKey, { ...shot, raw })}
          onRemove={() => setPhoto(photoKey)}
          offer={known}
        />

        <DishPicker dishes={dishes} dish={dish} onSelect={setSelected} />

        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0 text-sm font-medium">
            Date du service
            <DateField
              min={parisToday()}
              value={date}
              className="mt-2 h-11 min-w-0 dark:[color-scheme:dark]"
              onChange={(next) => setDate(next)}
            />
          </label>
          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-medium">Service</legend>
            <div className="flex h-11 rounded-lg border border-border bg-muted/60 p-1">
              {(['midi', 'soir'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={meal === value}
                  onClick={() => setMeal(value)}
                  className={cn(
                    // Le doigt a toute la hauteur du cadre (44 px), pas seulement la pastille.
                    'relative flex-1 rounded-md text-sm font-medium transition-all duration-200 after:absolute after:-inset-y-[5px] after:inset-x-0',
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
        </div>

        {dateProblem && (
          <p role="status" className="!mt-3 text-sm font-medium text-destructive">
            {dateProblem}
          </p>
        )}
      </fieldset>

      {house && dish && (
        <div className="min-w-0 xl:col-start-2 xl:row-span-3 xl:row-start-1">
          <MailPreview
            edge
            subject={subject}
            html={previewHtml(house, body, restaurant, {
              photoSrc: photo || undefined,
              logoSrc: logo || undefined,
            })}
            action={
              serialize(body).includes('{{reservationLink}}')
                ? `Le bouton ouvre votre page de réservation, ${dayLabel(date).toLowerCase()}, ${meal}.`
                : 'Sans lien de réservation, ce message n’a pas de bouton.'
            }
          />
        </div>
      )}

      {house && dish && (
        <fieldset disabled={locked} className="min-w-0 space-y-8 xl:col-start-1">
          <div className="space-y-3">
            <h2 className="text-lg font-semibold">Votre texte</h2>
            {unclear && mine && !body.replace(/\s/g, ' ').includes(unclear.replace(/\s/g, ' ')) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                <p className="min-w-0 flex-1 basis-56 text-sm">
                  Votre carte ne dit pas ce que couvrent les {unclear} : le montant n’est pas
                  repris.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  onClick={() => update({ body: withOffer(body, { ...dish, price: unclear })! })}
                >
                  Ajouter {unclear}
                </Button>
              </div>
            )}
            <MessageEditor
              channel="EMAIL"
              subject={subject}
              body={body}
              setSubject={(value) => update({ subject: value })}
              setBody={(value) => update({ body: value })}
            />
          </div>

          <div className="space-y-3">
            <h2 className="text-lg font-semibold">À qui ?</h2>
            <Recipients audience={audience} fill={false} onSelect={setGroupId} />
          </div>
        </fieldset>
      )}

      {dish && (
        <div className="min-w-0 space-y-3 border-t border-border pt-4 xl:col-start-1">
          {problem && problem !== audience.problem && problem !== dateProblem && (
            <p role="status" className="text-sm text-muted-foreground">
              {problem}
            </p>
          )}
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
          {slot && !problem && (
            <p role="status" className="text-sm text-muted-foreground">
              Les e-mails partent entre 8 h et 20 h. Cette annonce partira {slot.label}.
            </p>
          )}
          {undecided && (
            <CardChange
              mine={mine ? [mine.dish, ...mine.details] : undefined}
              card={undecided.now ? cardLines(undecided.now) : undefined}
              onTake={() => settle(true)}
              onKeep={() => settle(false)}
            />
          )}
          <div className="flex flex-wrap items-center gap-3">
            {/* Envois coupés : garder le brouillon devient l'action principale. */}
            <Button
              size="lg"
              variant={sendsOff ? 'outline' : 'default'}
              className={cn('rounded-full px-5', sendsOff && 'order-last')}
              disabled={
                !!problem || !!undecided || audience.loading || reading || sending || !!lock
              }
              onClick={() => void askSend()}
            >
              {sending && <Loader2 className="animate-spin" />}
              {slot ? `Programmer ${slot.label}` : 'Envoyer l’annonce'}
            </Button>
            {!created && (
              <Button
                ref={saveButton}
                size="lg"
                variant={sendsOff ? 'default' : 'outline'}
                className="rounded-full px-5"
                disabled={
                  !validDate ||
                  !!contentProblem ||
                  !!undecided ||
                  // Sans groupe, le serveur refuse aussi le brouillon : la raison est sous « À qui ? ».
                  !audience.segment ||
                  audience.loading ||
                  reading ||
                  sending ||
                  !!lock
                }
                onClick={() => void saveDraft()}
              >
                Enregistrer en brouillon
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
              }${unreadCard ? `\n${UNREAD_CARD}` : ''}`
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
