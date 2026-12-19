'use client';

import { RefreshCw } from 'lucide-react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { describeInstallStatus, type Heartbeat } from './website-check';

type Props = {
  heartbeats: Heartbeat[] | null;
  heartbeatsError: string | null;
  busy: 'analyse' | 'verify' | null;
  verified: boolean;
  onVerify: () => void;
};

export function InstallStatusCard({
  heartbeats,
  heartbeatsError,
  busy,
  verified,
  onVerify,
}: Props) {
  const status = describeInstallStatus(heartbeats ?? [], new Date());
  const detected = !heartbeatsError && status.tone === 'ok';
  return (
    <section
      aria-label="Statut de l’installation"
      className="flex flex-col gap-3 bg-muted/35 p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"
    >
      <div className="min-w-0 space-y-1" aria-live="polite">
        <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
          Installation
          {detected && <StatusBadge level="done">Détectée</StatusBadge>}
          {!heartbeatsError && (status.tone === 'stale' || status.tone === 'incomplete') && (
            <StatusBadge level="action">À vérifier</StatusBadge>
          )}
        </h2>
        {heartbeatsError ? (
          <p role="alert" className="text-sm text-destructive">
            {heartbeatsError}
          </p>
        ) : heartbeats === null ? (
          <Skeleton className="h-5 w-36" />
        ) : (
          <p className="break-words text-sm text-muted-foreground">
            {status.tone === 'empty' && verified
              ? 'Aucun signal reçu. Ouvrez la page publiée, puis vérifiez à nouveau.'
              : status.message}
          </p>
        )}
      </div>
      {!detected && (
        <Button
          type="button"
          variant="outline"
          disabled={!!busy}
          onClick={onVerify}
          className="shrink-0"
        >
          <RefreshCw aria-hidden className={busy === 'verify' ? 'animate-spin' : undefined} />
          {busy === 'verify' ? 'Vérification…' : 'Vérifier l’installation'}
        </Button>
      )}
    </section>
  );
}
