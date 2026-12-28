'use client';

import { DateField } from '@/components/ui/date-field';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useApi } from '@/lib/api';
import { ApiError, featureLockFromError } from '@/lib/api-error';
import { parisToday } from '@/lib/paris-date';
import { cn } from '@/lib/utils';
import { houseMail, type ConnectDesign } from '@suppernote/shared';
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
  dayLabel,
  invitation,
  nextSendSlot,
  previewHtml,
  publishedDishes,
  toEmailImage,
  type Dish,
  type Shot,
} from './announce';
import { MailPreview } from './MailPreview';
import { DishPhoto } from './DishPhoto';
import { useSender } from './useSender';

const NO_FLOOR_PLAN = 'Renseignez votre plan de salle : sans lui, l’invitation ne part pas.';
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
  const [selected, setSelected] = useState('');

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

  const dishes = useMemo(() => publishedDishes(design), [design]);
  const dish = dishes.find((item) => item.key === selected);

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
        <Composer design={design} dishes={dishes} dish={dish} onSelect={setSelected} />
      )}
    </div>
  );
}

type SendSlot = ReturnType<typeof nextSendSlot>;

function Composer({
  design,
  dishes,
  dish,
  onSelect,
}: {
  design: ConnectDesign;
  dishes: Dish[];
  dish?: Dish;
  onSelect: (key: string) => void;
}) {
  const { get, post } = useApi();
  // Le premier service encore annonçable : après 20 h, les e-mails ne partent que demain.
  const [date, setDate] = useState(() => nextSendSlot()?.date ?? parisToday());
  const [meal, setMeal] = useState<Meal>('soir');
  const [groupId, setGroupId] = useState('');
  const [edits, setEdits] = useState<Record<string, { subject?: string; body?: string }>>({});
  // Par plat : une chaîne vide dit « sans photo », l'absence laisse celle de la carte.
  const [photos, setPhotos] = useState<Record<string, string>>({});
  // La photo du gérant passe devant celle de la carte et le suit d'un plat à l'autre.
  const [shot, setShot] = useState<Shot>();
  const [original, setOriginal] = useState(false);
  const [reading, setReading] = useState(false);
  const [unavailable, setUnavailable] = useState({ service: '', reason: '' });
  // `slot` : départ différé à 8 h, fixé au moment du toucher ; `null`, l'e-mail part maintenant.
  const [confirming, setConfirming] = useState<{ slot: SendSlot }>();
  const [sending, setSending] = useState(false);
  const [created, setCreated] = useState<{ id: string; prepared: boolean }>();
  const [sent, setSent] = useState<{ slot: SendSlot }>();
  const [draftSaved, setDraftSaved] = useState(false);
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
  const proposal = dish && validDate ? invitation(dish, date, meal) : { subject: '', body: '' };
  const subject = edits[draftKey]?.subject ?? proposal.subject;
  const body = edits[draftKey]?.body ?? proposal.body;
  const photo = shot
    ? (!original && shot.corrected) || shot.original
    : dish
      ? photos[dish.key]
      : undefined;
  const state = unavailable.service === service ? unavailable.reason : '';
  // Sans plan de salle, le serveur retient une invitation qui porte un lien de réservation.
  const closed =
    state !== NO_FLOOR_PLAN || serialize(body).includes('{{reservationLink}}') ? state : '';
  const update = (patch: { subject?: string; body?: string }) =>
    setEdits((all) => ({ ...all, [draftKey]: { ...all[draftKey], ...patch } }));

  const cardImage = dish?.image;
  const dishKey = dish?.key;
  useEffect(() => {
    if (!dishKey || !cardImage) return;
    let current = true;
    toEmailImage(cardImage)
      .then((data) => {
        if (current) setPhotos((all) => (dishKey in all ? all : { ...all, [dishKey]: data }));
      })
      // La photo de la carte est un confort : sans elle, l'annonce part en texte.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [dishKey, cardImage]);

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
  const house =
    dish && validDate
      ? houseMail(design, dish.name.slice(0, 120), dayLabel(date).split(' ')[0].toLowerCase())
      : undefined;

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
      await save(dish);
      setDraftSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setSending(false);
    }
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

  const categories = [...new Set(dishes.map((item) => item.category))];
  return (
    // Sur téléphone l'aperçu précède le bouton d'envoi ; sur grand écran il reste à droite.
    <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] xl:grid-rows-[auto_1fr]">
      <div className="min-w-0">
        {/* Une annonce enregistrée ne change plus : on la renvoie telle quelle. */}
        <fieldset disabled={sending || !!created} className="min-w-0 space-y-8">
          {/* La photo d'abord : sur téléphone, on part de l'assiette qu'on a devant soi. */}
          <DishPhoto
            photo={photo || undefined}
            shot={shot}
            original={original}
            reading={reading}
            onReading={setReading}
            onShot={(next) => {
              setShot(next);
              setOriginal(false);
            }}
            onOriginal={setOriginal}
            onRemove={() => {
              setShot(undefined);
              if (dish) setPhotos((all) => ({ ...all, [dish.key]: '' }));
            }}
          />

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
                        onClick={() => onSelect(item.key)}
                        className={cn(
                          'flex min-h-12 items-center justify-between gap-3 rounded-xl border p-3 text-left text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          dish?.key === item.key
                            ? 'border-foreground bg-muted/60'
                            : 'border-border bg-card hover:border-foreground/50',
                        )}
                      >
                        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                          {item.name}
                        </span>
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
          </div>

          {dateProblem && (
            <p role="status" className="!mt-3 text-sm font-medium text-destructive">
              {dateProblem}
            </p>
          )}

          {dish && validDate && (
            <>
              <div className="space-y-3">
                <h2 className="text-lg font-semibold">Votre annonce</h2>
                {!dish.price && (
                  <p className="text-sm text-muted-foreground">
                    La carte ne dit pas ce que couvre le prix : ajoutez-le au message si vous le
                    souhaitez.
                  </p>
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
            </>
          )}
        </fieldset>
      </div>

      {house && (
        <div className="min-w-0 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <MailPreview
            subject={subject}
            html={previewHtml(house, body, restaurant, {
              photoSrc: photo || undefined,
              logoSrc: logo || undefined,
            })}
          />
        </div>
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
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              className="rounded-full px-5"
              disabled={!!problem || audience.loading || reading || sending || !!lock}
              onClick={() => setConfirming({ slot: nextSendSlot() })}
            >
              {sending && <Loader2 className="animate-spin" />}
              {slot ? `Programmer ${slot.label}` : 'Envoyer l’annonce'}
            </Button>
            {!created && (
              <Button
                size="lg"
                variant="outline"
                className="rounded-full px-5"
                disabled={
                  !validDate || !!contentProblem || audience.loading || reading || sending || !!lock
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
