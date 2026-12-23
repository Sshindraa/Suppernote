'use client';

import { useState } from 'react';
import { BookOpen, Info } from 'lucide-react';
import { DataFetchError } from '@/components/DataFetchError';
import { FeatureLockCard } from '@/components/FeatureLockCard';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ActivityJournal } from './ActivityJournal';
import {
  DEFAULT_ACTIVITY_TIME_ZONE,
  buildActivityFacts,
  buildJournalEntries,
  formatActivityTime,
} from './activity';
import { useSuppernoteActivity } from './use-activity';

const SYNTHESIS_TITLE = 'Avec Suppernote';
const HEADING_ID = 'pilotage-suppernote-title';
const JOURNAL_ENTRY_LIMIT = 12;
const PREVIEW_LIMIT = 2;

/**
 * Dimension 3 de Pilotage — « Avec Suppernote ».
 *
 * Synthèse factuelle du jour (appels reçus depuis minuit, réservations rattachées à un appel,
 * messages laissés) + 1–2 activités récentes réelles + accès au journal dans un panneau `Sheet`.
 * Attribution strictement limitée aux champs disponibles : aucun mérite attribué à Suppernote,
 * aucun temps économisé, aucun revenu récupéré.
 */
export function SuppernoteActivity() {
  const { performance, recent } = useSuppernoteActivity();
  const [journalOpen, setJournalOpen] = useState(false);
  const timeZone = performance.data?.timeZone ?? DEFAULT_ACTIVITY_TIME_ZONE;
  const entries = recent.data ? buildJournalEntries(recent.data, JOURNAL_ENTRY_LIMIT) : [];
  const preview = entries.slice(0, PREVIEW_LIMIT);
  const facts = performance.data ? buildActivityFacts(performance.data) : [];

  function handleJournalOpenChange(next: boolean) {
    setJournalOpen(next);
    if (next && recent.status !== 'loading') recent.refresh();
  }

  return (
    <section aria-labelledby={HEADING_ID} className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2
            id={HEADING_ID}
            className="text-lg font-semibold tracking-tight text-foreground sm:text-xl"
          >
            {SYNTHESIS_TITLE}
          </h2>
          <Dialog>
            <DialogTrigger asChild>
              <button
                type="button"
                aria-label="Comprendre la synthèse Avec Suppernote"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9"
              >
                <Info size={13} aria-hidden="true" />
              </button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Avec Suppernote</DialogTitle>
                <DialogDescription className="space-y-2 pt-2 leading-relaxed">
                  <span className="block">
                    Appels reçus sur le standard Suppernote depuis minuit, dans le fuseau horaire du
                    restaurant. Réservations rattachées à un appel : réservations distinctes liées à
                    un appel du jour par leur identifiant d’appel, quel que soit leur statut actuel.
                    Messages laissés : messages enregistrés par l’assistant vocal.
                  </span>
                  <span className="block">
                    Aucun chiffre d’affaires, aucun temps économisé et aucune part de réservations «
                    obtenues grâce à Suppernote » ne sont calculés ici : seuls les faits enregistrés
                    sont affichés.
                  </span>
                </DialogDescription>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        </div>
        {!recent.lock && (
          <ActivityJournal
            trigger={
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 min-h-11 shrink-0 transition-all duration-200"
              >
                <BookOpen aria-hidden="true" />
                Journal
              </Button>
            }
            open={journalOpen}
            onOpenChange={handleJournalOpenChange}
            entries={entries}
            status={recent.status}
            error={recent.error}
            refreshing={recent.refreshing}
            timeZone={timeZone}
            onRefresh={recent.refresh}
          />
        )}
      </div>

      <div className="mt-3 grid gap-4 sm:grid-cols-2 sm:gap-6">
        <div className="min-w-0" aria-busy={performance.status === 'loading' || undefined}>
          {performance.lock ? (
            <FeatureLockCard lock={performance.lock} feature="Synthèse d’activité" />
          ) : performance.status === 'forbidden' ? (
            <p role="status" className="text-sm text-muted-foreground">
              {performance.error ??
                'L’activité récente est réservée aux responsables de l’établissement.'}
            </p>
          ) : performance.data ? (
            <>
              {performance.error && (
                <div className="mb-3">
                  <DataFetchError
                    message={performance.error}
                    onRetry={performance.refresh}
                    retrying={performance.refreshing}
                  />
                </div>
              )}
              {facts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun appel reçu depuis minuit.</p>
              ) : (
                <ul className="space-y-1.5">
                  {facts.map((fact) => (
                    <li key={fact.key} className="text-base leading-snug text-foreground">
                      <span className="text-xl font-semibold tabular-nums tracking-tight sm:text-2xl">
                        {fact.value.toLocaleString('fr-FR')}
                      </span>{' '}
                      {fact.label}{' '}
                      <span className="text-xs text-muted-foreground">{fact.caption}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : performance.error ? (
            <DataFetchError
              message={performance.error}
              onRetry={performance.refresh}
              retrying={performance.refreshing}
            />
          ) : (
            <div
              aria-busy="true"
              aria-label="Chargement de l’activité Suppernote"
              className="space-y-2"
            >
              <Skeleton className="h-7 w-56 max-w-full" />
              <Skeleton className="h-7 w-64 max-w-full" />
            </div>
          )}
        </div>

        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">Dernière activité</p>
          {recent.lock ? (
            <div className="mt-2">
              <FeatureLockCard lock={recent.lock} feature="Dernière activité" />
            </div>
          ) : recent.status === 'forbidden' ? (
            <p role="status" className="mt-1.5 text-sm text-muted-foreground">
              {recent.error ??
                'L’activité récente est réservée aux responsables de l’établissement.'}
            </p>
          ) : recent.data ? (
            <>
              {recent.error && (
                <div className="mt-2">
                  <DataFetchError
                    message={recent.error}
                    onRetry={recent.refresh}
                    retrying={recent.refreshing}
                  />
                </div>
              )}
              {preview.length === 0 ? (
                <p className="mt-1.5 text-sm text-muted-foreground">Aucune activité enregistrée.</p>
              ) : (
                <ul className="mt-1.5 space-y-2.5">
                  {preview.map((entry) => (
                    <li key={entry.id} className="min-w-0">
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {formatActivityTime(entry.at, timeZone)}
                      </p>
                      <p className="text-sm font-medium text-foreground">{entry.title}</p>
                      {entry.detail && (
                        <p className="text-xs leading-snug text-muted-foreground">{entry.detail}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : recent.error ? (
            <div className="mt-2">
              <DataFetchError
                message={recent.error}
                onRetry={recent.refresh}
                retrying={recent.refreshing}
              />
            </div>
          ) : (
            <div
              aria-busy="true"
              aria-label="Chargement de l’activité récente"
              className="mt-1.5 space-y-2"
            >
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-4 w-40 max-w-full" />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
