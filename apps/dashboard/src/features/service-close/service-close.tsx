'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { fr } from 'date-fns/locale';
import { ClipboardCheck, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useApi } from '@/lib/api';
import { useSiteSelection } from '@/features/sites/site-context';
import { cn } from '@/lib/utils';

type StoredAnswer = 'came' | 'counted_walk_in' | 'unknown' | 'ongoing';
type Item = {
  id: string;
  kind: 'arrival' | 'table' | 'pending';
  customerName: string | null;
  partySize: number;
  startsAt: string;
  tableName: string | null;
  answer: StoredAnswer | null;
};
type Summary = {
  operatingDate: string;
  welcomedCovers: number;
  walkInCovers: number;
  noShows: number;
  unknownCovers: number;
  toVerify: Item[];
  answered: Item[];
  stillOpen: number;
};
/** Choix préparé sur l'appareil : rien n'est écrit avant « Enregistrer ». */
type Choice = 'came' | 'no_show' | 'unknown' | 'counted_walk_in' | 'left' | 'ongoing';

const ANSWER_LABELS: Record<StoredAnswer, string> = {
  came: 'Venu',
  counted_walk_in: 'Compté en « Sans résa »',
  unknown: 'Je ne sais pas',
  ongoing: 'Toujours à table',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const nameOf = (item: Item) => item.customerName || 'Sans nom';
const clock = (item: Item) => format(parseISO(item.startsAt), 'HH:mm');
/** Ce que l'écran montrait au moment du choix : s'il change, le choix tombe. */
const seen = (item: Item) => `${item.kind}|${item.startsAt}|${item.partySize}|${item.answer}`;

/** « 4 départs · 2 présences · 1 absence » : ce qu'« Enregistrer » va écrire. */
const CHOICE_WORDS: Record<Choice, [string, string]> = {
  left: ['départ', 'départs'],
  came: ['présence', 'présences'],
  no_show: ['absence', 'absences'],
  unknown: ['présence inconnue', 'présences inconnues'],
  counted_walk_in: ['déjà compté en « Sans résa »', 'déjà comptés en « Sans résa »'],
  ongoing: ['table toujours occupée', 'tables toujours occupées'],
};

/**
 * Fin de service : le bilan de la journée et les seules situations à vérifier. Le même composant
 * sert la Salle (un bouton dans l'en-tête) et Pilotage (une ligne de bilan) ; jamais imposé.
 */
export function ServiceClose({
  variant,
  refreshKey,
  onChanged,
}: {
  variant: 'salle' | 'pilotage';
  /** Change quand la salle a bougé : le bilan est relu. */
  refreshKey?: unknown;
  onChanged?: () => void;
}) {
  const { orgId, get, post } = useApi();
  const { activeSite, status: rights } = useSiteSelection();
  const canWrite = rights === 'ready' && activeSite?.role !== 'READ_ONLY';
  const [loaded, setLoaded] = useState<{ org: string; summary: Summary } | null>(null);
  // Changement d'établissement : jamais le bilan de la maison précédente.
  const data = loaded && loaded.org === orgId ? loaded.summary : null;
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Record<string, { choice: Choice; seen: string }>>({});
  const [wrong, setWrong] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const base = `restaurants/${orgId}/floor-plan`;

  const load = useCallback(async () => {
    if (!orgId) return;
    try {
      const fresh = await get<Summary>(`restaurants/${orgId}/floor-plan/close`);
      if (Array.isArray(fresh?.toVerify)) setLoaded({ org: orgId, summary: fresh });
    } catch {
      // Le bilan est un confort : hors ligne ou interdit, on garde le dernier connu.
    }
  }, [orgId, get]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) return null;
  const { toVerify, answered, welcomedCovers, walkInCovers, noShows, unknownCovers } = data;
  const count = toVerify.length;
  const hasBilan = welcomedCovers + noShows + count + answered.length > 0;
  const date = format(parseISO(data.operatingDate), 'EEEE d MMMM', { locale: fr });
  const facts = [
    walkInCovers ? `dont ${walkInCovers} sans réservation` : null,
    noShows ? plural(noShows, 'absence') : null,
    unknownCovers ? `présence inconnue pour ${plural(unknownCovers, 'personne')}` : null,
    data.stillOpen ? `${plural(data.stillOpen, 'réservation')} en cours` : null,
  ].filter(Boolean);
  const choiceOf = (item: Item) =>
    choices[item.id]?.seen === seen(item) ? choices[item.id].choice : undefined;
  const staged = toVerify.filter((item) => choiceOf(item));
  const unchosen = (kind: Item['kind']) =>
    toVerify.filter((item) => item.kind === kind && !choiceOf(item));
  const choose = (item: Item, choice: Choice) =>
    setChoices((current) => {
      const next = { ...current };
      if (choiceOf(item) === choice) delete next[item.id];
      else next[item.id] = { choice, seen: seen(item) };
      return next;
    });
  const chooseAll = (kind: Item['kind'], choice: Choice) =>
    setChoices((current) => ({
      ...current,
      ...Object.fromEntries(unchosen(kind).map((item) => [item.id, { choice, seen: seen(item) }])),
    }));
  const summary = (Object.keys(CHOICE_WORDS) as Choice[])
    .flatMap((choice) => {
      const n = staged.filter((item) => choiceOf(item) === choice).length;
      return n ? [plural(n, ...CHOICE_WORDS[choice])] : [];
    })
    .join(' · ');
  const chosen = new Set(staged.map(choiceOf));

  const answer = (item: Item, value: string) =>
    post(`${base}/close/answers`, {
      reservationId: item.id,
      answer: value,
      startsAt: item.startsAt,
      partySize: item.partySize,
      previous: item.answer,
    });

  const run = async (work: () => Promise<string | null>) => {
    setSaving(true);
    setMessage(null);
    try {
      setMessage(await work());
    } finally {
      await load();
      onChanged?.();
      setSaving(false);
    }
  };

  const save = () =>
    run(async () => {
      let changed = 0;
      let reserved = 0;
      for (const item of staged) {
        try {
          await answer(item, choiceOf(item)!);
        } catch (err) {
          if ((err as { status?: number }).status !== 409) {
            // La réponse a pu être écrite : la relecture la retire de la liste, la renvoyer
            // est sans effet.
            return 'Connexion perdue. Ce qui reste coché n’est pas confirmé : enregistrez à nouveau.';
          }
          if ((err as { code?: string }).code === 'PRESENCE_ATTESTED') reserved += 1;
          else changed += 1;
        }
        setChoices(({ [item.id]: _sent, ...rest }) => rest);
      }
      if (reserved) {
        return `${plural(reserved, 'absence n’a', 'absences n’ont')} pas été enregistrée${reserved > 1 ? 's' : ''} : la venue avait été indiquée. Un responsable peut corriger.`;
      }
      return changed
        ? `${plural(changed, 'situation avait', 'situations avaient')} changé sur un autre appareil : rien n’y a été modifié.`
        : null;
    });

  const reopen = (item: Item) =>
    run(async () => {
      try {
        await answer(item, 'clear');
        return null;
      } catch {
        return 'La réponse n’a pas été modifiée. Réessayez.';
      }
    });

  const choiceButton = (item: Item, choice: Choice, label: string) => (
    <Button
      type="button"
      size="sm"
      variant={choiceOf(item) === choice ? 'default' : 'outline'}
      aria-pressed={choiceOf(item) === choice}
      className="h-11 min-w-0 flex-1 px-2 transition-all duration-200"
      disabled={saving}
      onClick={() => choose(item, choice)}
    >
      {label}
    </Button>
  );

  const line = (item: Item) => (
    <p className="min-w-0 truncate text-sm font-medium text-foreground">
      {nameOf(item)}
      <span className="font-normal text-muted-foreground">
        {' · '}
        {item.partySize} pers. · {clock(item)}
        {item.tableName ? ` · ${item.tableName}` : ''}
      </span>
    </p>
  );

  const section = (kind: Item['kind'], title: string, bulk?: [string, Choice]) => {
    const items = toVerify.filter((item) => item.kind === kind);
    if (!items.length) return null;
    return (
      <section aria-label={title} className="space-y-2">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm text-muted-foreground">{title}</h3>
          {canWrite && bulk && unchosen(kind).length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 transition-all duration-200"
              disabled={saving}
              onClick={() => chooseAll(kind, bulk[1])}
            >
              {bulk[0]}
            </Button>
          ) : null}
        </div>
        <ul className="divide-y divide-border border-y border-border">
          {items.map((item) => (
            <li key={item.id} aria-label={nameOf(item)} className="space-y-2 py-3">
              {line(item)}
              {kind === 'pending' ? (
                <p className="text-xs text-muted-foreground">
                  Demande jamais confirmée.{' '}
                  <Link
                    className="underline underline-offset-2"
                    href={`/dashboard/reservations?date=${data.operatingDate}`}
                  >
                    La traiter dans Réservations
                  </Link>
                </p>
              ) : !canWrite ? null : kind === 'table' ? (
                <div className="flex gap-2">
                  {choiceButton(item, 'left', 'Parti')}
                  {choiceButton(item, 'ongoing', 'Toujours à table')}
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    {choiceButton(item, 'came', 'Venu')}
                    {choiceButton(item, 'no_show', 'Pas venu')}
                    {choiceButton(item, 'unknown', 'Je ne sais pas')}
                  </div>
                  {wrong === item.id || choiceOf(item) === 'counted_walk_in' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {choiceButton(item, 'counted_walk_in', 'Déjà installé en « Sans résa »')}
                      <Button asChild variant="outline" size="sm" className="h-11">
                        <Link href={`/dashboard/reservations?date=${data.operatingDate}`}>
                          Corriger la réservation
                        </Link>
                      </Button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="min-h-9 text-xs text-muted-foreground underline underline-offset-2 transition-all duration-200 hover:text-foreground"
                      onClick={() => setWrong(item.id)}
                    >
                      La saisie est incorrecte
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
    );
  };

  const dialog = (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setMessage(null);
          setWrong(null);
        }
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Fin de service</DialogTitle>
          <DialogDescription className="first-letter:uppercase">{date}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-5 overflow-y-auto">
          <div>
            <p className="text-3xl font-semibold tabular-nums text-foreground">
              {welcomedCovers}
              <span className="ml-2 text-base font-normal text-muted-foreground">
                {welcomedCovers > 1 ? 'couverts accueillis' : 'couvert accueilli'}
              </span>
            </p>
            {facts.length ? (
              <p className="text-sm text-muted-foreground">{facts.join(' · ')}</p>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">
              Présence enregistrée : installés en salle ou confirmés venus.
            </p>
          </div>
          {section('table', 'Encore notés à table', ['Tous partis', 'left'])}
          {section('arrival', 'Sont-ils venus ?', ['Les autres sont venus', 'came'])}
          {section('pending', 'Demandes restées sans réponse')}
          {!count ? <p className="text-sm text-foreground">Rien à vérifier.</p> : null}
          {answered.length ? (
            <details>
              <summary className="min-h-9 cursor-pointer text-sm text-muted-foreground">
                {plural(answered.length, 'réponse enregistrée', 'réponses enregistrées')}
              </summary>
              <ul className="divide-y divide-border">
                {answered.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      {line(item)}
                      <p className="text-xs text-muted-foreground">{ANSWER_LABELS[item.answer!]}</p>
                    </div>
                    {canWrite ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-11 shrink-0"
                        disabled={saving}
                        aria-label={`Modifier la réponse pour ${nameOf(item)}`}
                        onClick={() => void reopen(item)}
                      >
                        Modifier
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        {message ? (
          <p role="alert" className="text-sm text-destructive-text">
            {message}
          </p>
        ) : null}
        {summary ? (
          <div className="text-sm">
            <p className="font-medium text-foreground">{summary}</p>
            {chosen.has('left') || chosen.has('no_show') ? (
              <p className="text-xs text-muted-foreground">
                {[
                  chosen.has('left') ? 'Départs définitifs, sans e-mail de remerciement.' : null,
                  chosen.has('no_show')
                    ? 'Absences définitives, notées sur la fiche client.'
                    : null,
                ]
                  .filter(Boolean)
                  .join(' ')}
              </p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={saving}
            onClick={() => setOpen(false)}
          >
            {canWrite && count ? 'Plus tard' : 'Fermer'}
          </Button>
          {canWrite && count ? (
            <Button
              type="button"
              className="h-11 transition-all duration-200"
              disabled={saving || !staged.length}
              onClick={() => void save()}
            >
              {saving ? (
                <Loader2 size={15} aria-hidden="true" className="mr-1.5 animate-spin" />
              ) : null}
              Enregistrer{staged.length ? ` (${staged.length})` : ''}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const verifyLabel = `Vérifier ${count > 1 ? `les ${count} situations` : 'la situation'}`;

  if (variant === 'salle') {
    if (!count && !answered.length && !open) return null;
    return (
      <>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            'h-8 transition-all duration-200',
            count ? 'border-foreground/60' : 'text-muted-foreground',
          )}
          onClick={() => setOpen(true)}
        >
          <ClipboardCheck size={14} aria-hidden="true" className="mr-1.5" />
          Fin de service{count ? ` · ${count} à vérifier` : ''}
        </Button>
        {dialog}
      </>
    );
  }

  // Pendant le service, Pilotage n'a pas de bilan à présenter.
  if (!open && (!hasBilan || (!count && data.stillOpen > 0))) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
      <section aria-label="Fin de service" className="min-w-0">
        <h2 className="text-sm text-muted-foreground">Votre service du {date}</h2>
        <p className="mt-1 text-base font-medium text-foreground tabular-nums">
          {[plural(welcomedCovers, 'couvert accueilli', 'couverts accueillis'), ...facts].join(
            ' · ',
          )}
        </p>
      </section>
      <Button
        type="button"
        variant={count ? 'default' : 'ghost'}
        className="h-11 transition-all duration-200"
        onClick={() => setOpen(true)}
      >
        {count ? verifyLabel : 'Voir le détail'}
      </Button>
      {dialog}
    </Card>
  );
}
