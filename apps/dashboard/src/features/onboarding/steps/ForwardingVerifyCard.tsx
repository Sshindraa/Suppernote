'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Loader2, PhoneCall, RefreshCw, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-error';
import { useApi } from '@/lib/api';
import { toNationalDisplay } from '../phone-format';
import type { ForwardingStatus } from '@suppernote/shared';

/** Même fenêtre que l’API : le retour d’un appel sortant est accepté 2 minutes. */
const VERIFICATION_WINDOW_MS = 120_000;

/** On laisse 10 s au dernier webhook avant de conclure qu’aucun retour n’arrivera. */
const POLL_GRACE_MS = 10_000;

/** Intervalle de lecture du statut pendant l’attente. */
const POLL_INTERVAL_MS = 3_000;

/** Les quatre causes fermées de l’API : le code ne sert qu’au type, jamais au rendu. */
export type ForwardingDiagnosticCause =
  | 'call_not_forwarded'
  | 'wrong_destination'
  | 'line_unreachable'
  | 'invalid_number';

export type ForwardingDiagnostic = {
  cause: ForwardingDiagnosticCause;
  message: string;
  action: string;
  managerCallSuggested: boolean;
};

/**
 * Libellé court par cause, affiché au-dessus du message de l’API. Jamais le code brut : le
 * restaurateur lit un diagnostic, pas un identifiant de support.
 */
const DIAGNOSTIC_LABELS = new Map<ForwardingDiagnosticCause, string>([
  ['call_not_forwarded', 'Renvoi non actif'],
  ['wrong_destination', 'Mauvais numéro Suppernote'],
  ['line_unreachable', 'Ligne injoignable'],
  ['invalid_number', 'Numéro invalide'],
]);

/** Cause inconnue (API plus récente) : libellé neutre, message et action affichés quand même. */
const NEUTRAL_DIAGNOSTIC_LABEL = 'Vérification non aboutie';

export function forwardingDiagnosticLabel(cause: string): string {
  return DIAGNOSTIC_LABELS.get(cause as ForwardingDiagnosticCause) ?? NEUTRAL_DIAGNOSTIC_LABEL;
}

export type ForwardingVerificationState = {
  /** État de la dernière tentative côté API (additif) : l’UI garde sa propre dérivation. */
  status?: 'pending' | 'verified' | 'no_return' | 'failed' | 'wrong_destination' | null;
  attemptsUsed24h: number;
  maxAttemptsPerDay: number;
  inProgress: boolean;
  lastAttemptAt: string | null;
  diagnostic: ForwardingDiagnostic | null;
  managerCall: {
    suggested: boolean;
    inProgress: boolean;
    expiresAt: string | null;
    lastRequestedAt: string | null;
  };
};

export type ForwardingLineView = {
  publicPhone: string | null;
  forwardingStatus: ForwardingStatus;
  forwardingVerifiedAt: string | null;
  verification?: ForwardingVerificationState | null;
};

type Pending = 'idle' | 'call' | 'manager';

type VerifyResponse = {
  status?: string;
  expiresAt?: string | null;
  publicPhone?: string | null;
};

/** « demain à 14 h 05 » : lisible à l’oral, dans le fuseau du restaurateur. */
export function formatRetryAt(value: string | null, reference: Date = new Date()): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const clock = date
    .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    .replace(':', ' h ');
  const dayKey = (input: Date) => `${input.getFullYear()}-${input.getMonth()}-${input.getDate()}`;
  if (dayKey(date) === dayKey(reference)) return `aujourd’hui à ${clock}`;
  const tomorrow = new Date(reference);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dayKey(date) === dayKey(tomorrow)) return `demain à ${clock}`;
  return `le ${date.toLocaleDateString('fr-FR')} à ${clock}`;
}

function deadlineFrom(value: string | null | undefined, fallbackMs: number): number {
  if (value) {
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now() + fallbackMs;
}

function apiCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

function apiRetryAt(error: unknown): string | null {
  return error instanceof ApiError ? error.retryAt : null;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.message) return error.message;
  return fallback;
}

function attemptsLabel(remaining: number, max: number): string {
  if (remaining <= 0) {
    return `Plus d’essai automatique disponible sur 24 h (${max} au maximum).`;
  }
  return remaining === 1
    ? `1 essai automatique restant sur ${max}.`
    : `${remaining} essais automatiques restants sur ${max}.`;
}

function countdownLabel(remainingMs: number): string {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * État d’attente au montage : une tentative ouverte côté API (rechargement de page) doit se
 * reprendre sans clic, avec la même borne de fin.
 */
function initialWaitingState(line: ForwardingLineView): {
  pending: Pending;
  deadline: number | null;
  managerDeadline: number | null;
  managerTarget: string | null;
} {
  if (line.forwardingStatus === 'verifie' || !line.verification?.inProgress) {
    return { pending: 'idle', deadline: null, managerDeadline: null, managerTarget: null };
  }
  const manager = line.verification.managerCall;
  if (manager.inProgress && manager.expiresAt) {
    const until = new Date(manager.expiresAt).getTime();
    return {
      pending: 'manager',
      deadline: until + POLL_GRACE_MS,
      managerDeadline: until,
      managerTarget: line.publicPhone,
    };
  }
  return {
    pending: 'call',
    deadline: Date.now() + VERIFICATION_WINDOW_MS + POLL_GRACE_MS,
    managerDeadline: null,
    managerTarget: null,
  };
}

export function ForwardingVerifyCard({
  line,
  onLineUpdate,
  onFocusPublicPhone,
}: {
  line: ForwardingLineView;
  onLineUpdate: (next: ForwardingLineView) => void;
  onFocusPublicPhone: () => void;
}) {
  const { get, post } = useApi();
  const [initial] = useState(() => initialWaitingState(line));
  const [pending, setPending] = useState<Pending>(initial.pending);
  const [deadline, setDeadline] = useState<number | null>(initial.deadline);
  const [managerDeadline, setManagerDeadline] = useState<number | null>(initial.managerDeadline);
  const [managerTarget, setManagerTarget] = useState<string | null>(initial.managerTarget);
  const [actionError, setActionError] = useState<string | null>(null);
  const [limitRetryAt, setLimitRetryAt] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<'call_timeout' | 'manager_timeout' | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const onLineUpdateRef = useRef(onLineUpdate);
  useEffect(() => {
    onLineUpdateRef.current = onLineUpdate;
  }, [onLineUpdate]);

  const verification = line.verification ?? null;
  const maxAttempts = verification?.maxAttemptsPerDay ?? 3;
  const usedAttempts = verification?.attemptsUsed24h ?? 0;
  const remaining = Math.max(0, maxAttempts - usedAttempts);
  const diagnostic = verification?.diagnostic ?? null;
  const managerSuggested = Boolean(verification?.managerCall.suggested);

  // Polling borné : il s’arrête au retour, au diagnostic, ou à expiresAt + 10 s. Jamais de boucle.
  useEffect(() => {
    if (pending === 'idle' || deadline === null) return;
    let cancelled = false;
    let timer: number | undefined;

    const finish = (kind: 'call_timeout' | 'manager_timeout' | null) => {
      if (cancelled) return;
      setPending('idle');
      setDeadline(null);
      setManagerDeadline(null);
      setManagerTarget(null);
      if (kind) setOutcome(kind);
    };

    const tick = async () => {
      let next: ForwardingLineView | null = null;
      try {
        next = await get<ForwardingLineView>('restaurant/line');
      } catch {
        next = null;
      }
      if (cancelled) return;
      if (next) {
        onLineUpdateRef.current(next);
        if (next.forwardingStatus === 'verifie') {
          finish(null);
          return;
        }
        const state = next.verification;
        if (state && !state.inProgress) {
          // Un échec automatique porte son diagnostic ; une sonde du gérant n’en porte pas.
          finish(
            pending === 'manager' ? 'manager_timeout' : state.diagnostic ? null : 'call_timeout',
          );
          return;
        }
      }
      if (Date.now() >= deadline) {
        finish(pending === 'manager' ? 'manager_timeout' : 'call_timeout');
        return;
      }
      timer = window.setTimeout(() => void tick(), POLL_INTERVAL_MS);
    };

    timer = window.setTimeout(() => void tick(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [pending, deadline, get]);

  // Compte à rebours du secours : une seconde suffit, la fenêtre fait cinq minutes.
  useEffect(() => {
    if (pending !== 'manager' || managerDeadline === null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [pending, managerDeadline]);

  const startVerification = useCallback(async () => {
    setActionError(null);
    setLimitRetryAt(null);
    setOutcome(null);
    try {
      const result = await post<VerifyResponse>('restaurant/line/verify');
      const until = deadlineFrom(result.expiresAt, VERIFICATION_WINDOW_MS);
      setPending('call');
      setDeadline(until + POLL_GRACE_MS);
    } catch (reason: unknown) {
      const code = apiCode(reason);
      if (code === 'PUBLIC_PHONE_REQUIRED') {
        setActionError('Renseignez d’abord le numéro de votre restaurant.');
        onFocusPublicPhone();
        return;
      }
      if (code === 'FORWARDING_VERIFICATION_LIMIT_REACHED') {
        setLimitRetryAt(apiRetryAt(reason));
        try {
          onLineUpdateRef.current(await get<ForwardingLineView>('restaurant/line'));
        } catch {
          // Le message du plafond suffit : les compteurs seront relus au prochain chargement.
        }
        return;
      }
      setActionError(
        errorMessage(reason, 'La vérification n’a pas pu démarrer. Réessayez dans un instant.'),
      );
    }
  }, [get, onFocusPublicPhone, post]);

  const startManagerCall = useCallback(async () => {
    setActionError(null);
    setLimitRetryAt(null);
    setOutcome(null);
    try {
      const result = await post<VerifyResponse>('restaurant/line/verify/manager-call');
      if (result.status === 'already_verified') {
        onLineUpdateRef.current(await get<ForwardingLineView>('restaurant/line'));
        return;
      }
      const until = deadlineFrom(result.expiresAt, 5 * 60 * 1000);
      setManagerTarget(result.publicPhone ?? line.publicPhone);
      setManagerDeadline(until);
      setNow(Date.now());
      setPending('manager');
      setDeadline(until + POLL_GRACE_MS);
    } catch (reason: unknown) {
      const code = apiCode(reason);
      if (code === 'MANAGER_CALL_NOT_AVAILABLE') {
        setActionError(
          'Le secours sera proposé après deux tentatives sans retour. Réessayez d’abord la vérification automatique.',
        );
        return;
      }
      if (code === 'MANAGER_PHONE_REQUIRED') {
        setActionError(
          'Ajoutez le mobile du gérant à votre fiche restaurant pour utiliser ce secours.',
        );
        return;
      }
      if (code === 'MANAGER_CALL_LIMIT_REACHED') {
        setLimitRetryAt(apiRetryAt(reason));
        try {
          onLineUpdateRef.current(await get<ForwardingLineView>('restaurant/line'));
        } catch {
          // Le message du plafond suffit : les compteurs seront relus au prochain chargement.
        }
        return;
      }
      setActionError(errorMessage(reason, 'Le secours n’a pas pu démarrer. Réessayez.'));
    }
  }, [get, line.publicPhone, post]);

  if (line.forwardingStatus === 'verifie') return null;

  const retryLabel = formatRetryAt(limitRetryAt);
  const remainingLabel = attemptsLabel(remaining, maxAttempts);
  const waiting = pending !== 'idle';
  const showFallback = Boolean(diagnostic) || managerSuggested || limitRetryAt !== null;
  const countdown = managerDeadline === null ? null : countdownLabel(managerDeadline - now);

  return (
    <section
      aria-label="Vérifier ma ligne"
      aria-busy={waiting}
      className="rounded-[1.75rem] border border-border bg-card p-5"
    >
      <h3 className="text-sm font-medium">Vérifier ma ligne</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Nous appelons votre numéro public. Si le renvoi est actif, l’appel revient chez Suppernote
        et nous constatons le retour en quelques secondes.
      </p>

      {pending === 'idle' && !diagnostic && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={() => void startVerification()}
            disabled={remaining === 0}
            className="h-11 rounded-full px-5 transition-all duration-200"
          >
            <PhoneCall size={15} aria-hidden />
            Vérifier ma ligne
          </Button>
          <span className="text-xs text-muted-foreground">{remainingLabel}</span>
        </div>
      )}

      {pending === 'call' && (
        <div role="status" className="mt-4 rounded-2xl border border-border bg-muted/40 p-4">
          <p className="flex items-start gap-2 text-sm leading-6 text-foreground">
            <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin" aria-hidden />
            Appel en cours… nous attendons que votre ligne renvoie l’appel (jusqu’à 2 minutes). Ne
            raccrochez pas.
          </p>
          <Button
            type="button"
            disabled
            aria-busy
            className="mt-3 h-10 rounded-full px-4 transition-all duration-200"
          >
            <Loader2 size={14} className="animate-spin" aria-hidden />
            Vérification en cours…
          </Button>
        </div>
      )}

      {pending === 'manager' && (
        <div role="status" className="mt-4 rounded-2xl border border-border bg-muted/40 p-4">
          <p className="text-sm leading-6 text-foreground">
            Appelez le numéro ci-dessous depuis le mobile du gérant.
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-foreground">
            {toNationalDisplay(managerTarget ?? line.publicPhone ?? '')}
          </p>
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <Clock size={15} aria-hidden />
            Temps restant : {countdown}
          </p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Nous vérifions automatiquement dès que l’appel arrive. Vous pouvez raccrocher tout de
            suite après l’avoir composé.
          </p>
        </div>
      )}

      {pending === 'idle' && actionError && (
        <p role="alert" className="mt-3 text-sm leading-6 text-destructive">
          {actionError}
        </p>
      )}

      {pending === 'idle' && limitRetryAt !== null && (
        <p role="alert" className="mt-3 text-sm leading-6 text-destructive">
          Vous avez utilisé vos essais automatiques sur 24 h.{' '}
          {retryLabel ? `Nouvel essai possible ${retryLabel}.` : 'Réessayez plus tard.'}
        </p>
      )}

      {pending === 'idle' && outcome === 'call_timeout' && (
        <p role="status" className="mt-3 text-sm leading-6 text-muted-foreground">
          La vérification s’est arrêtée sans retour. Votre ligne n’est pas déclarée vérifiée :
          réessayez, ou appelez vous-même votre numéro.
        </p>
      )}

      {pending === 'idle' && outcome === 'manager_timeout' && (
        <p role="status" className="mt-3 text-sm leading-6 text-muted-foreground">
          Aucun appel reçu. Vérifiez que vous appelez bien depuis le mobile du gérant.{' '}
          <a
            href="#line-forwarding-guide"
            className="underline underline-offset-4 transition-all duration-200 hover:text-foreground"
          >
            Revoir les instructions de renvoi
          </a>
        </p>
      )}

      {pending === 'idle' && diagnostic && (
        <div
          aria-label="Résultat de la vérification"
          className="mt-4 rounded-2xl border border-border bg-muted/40 p-4"
        >
          <p className="inline-flex items-center rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-foreground">
            {forwardingDiagnosticLabel(diagnostic.cause)}
          </p>
          <p className="mt-2 text-sm font-medium leading-6 text-foreground">{diagnostic.message}</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{diagnostic.action}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => void startVerification()}
              disabled={remaining === 0}
              className="h-10 rounded-full px-4 transition-all duration-200"
            >
              <RefreshCw size={14} aria-hidden />
              Réessayer
            </Button>
            <span className="text-xs text-muted-foreground">{remainingLabel}</span>
          </div>
        </div>
      )}

      {pending === 'idle' && showFallback && (
        <div
          aria-label="Appelez votre numéro depuis votre mobile"
          className="mt-4 rounded-2xl border border-border p-4"
        >
          <h4 className="flex items-center gap-2 text-sm font-medium">
            <Smartphone size={15} aria-hidden />
            Appelez votre numéro depuis votre mobile
          </h4>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Depuis le mobile du gérant, appelez le numéro public ci-dessus. Si l’appel arrive chez
            Suppernote, votre renvoi est prouvé — nous raccrochons aussitôt.
          </p>
          {managerSuggested ? (
            <Button
              type="button"
              onClick={() => void startManagerCall()}
              className="mt-3 h-10 rounded-full px-4 transition-all duration-200"
            >
              <PhoneCall size={14} aria-hidden />
              J’appelle maintenant
            </Button>
          ) : (
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Ce secours sera proposé après un second essai sans retour.
            </p>
          )}
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            <a
              href="#line-forwarding-guide"
              className="underline underline-offset-4 transition-all duration-200 hover:text-foreground"
            >
              Revoir les instructions de renvoi
            </a>
          </p>
        </div>
      )}
    </section>
  );
}
