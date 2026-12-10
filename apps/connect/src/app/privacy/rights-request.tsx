'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { isValidE164Phone, normalizePhone } from '@suppernote/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
// Plus long que la transaction d'effacement (30 s) : couper avant afficherait un faux échec.
const TIMEOUT_MS = 45_000;

const CONTACT = 'privacy@suppernote.com';
const FAILED = `La demande n’a pas abouti. Réessayez ou écrivez à ${CONTACT}.`;
const MESSAGES: Record<string, string> = {
  INVALID_CODE: 'Le code saisi est incorrect.',
  EXPIRED: 'Le code a expiré. Demandez-en un nouveau.',
  NOT_FOUND: 'Le code a expiré. Demandez-en un nouveau.',
  MAX_ATTEMPTS: 'Trop d’essais. Demandez un nouveau code.',
};

const ACTIONS = {
  withdraw: {
    // Le retrait marketing réutilise la preuve « export » : l'API n'a pas d'intention dédiée.
    intent: 'export',
    path: 'withdraw-marketing',
    label: 'Ne plus recevoir de publicité',
    detail: 'SMS, e-mails et WhatsApp publicitaires. Les messages sur vos réservations continuent.',
    submit: 'Confirmer',
  },
  erase: {
    intent: 'erase',
    path: 'erase',
    label: 'Effacer mes données',
    detail: 'Votre nom, votre numéro et vos demandes liés à vos réservations.',
    submit: 'Effacer définitivement mes données',
  },
} as const;

type Action = keyof typeof ACTIONS;
type Outcome = 'withdrawn' | 'erased' | 'empty';

const OUTCOMES: Record<Outcome, { title: string; text: string }> = {
  withdrawn: {
    title: 'C’est noté',
    text: 'Les restaurants qui vous connaissent sous ce numéro ne vous enverront plus de publicité.',
  },
  erased: {
    title: 'Vos données sont effacées',
    text: 'Si vous réservez de nouveau, de nouvelles informations seront enregistrées.',
  },
  empty: {
    title: 'Aucune donnée à ce numéro',
    text: `Vérifiez qu’il s’agit du numéro utilisé pour réserver, ou écrivez à ${CONTACT}.`,
  },
};

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call<T>(path: string, body: object, token?: string): Promise<T> {
  const res = await fetch(`${API_URL}/api/rgpd/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-Identity-Token': token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.code ?? '');
  return data as T;
}

function message(error: unknown): string {
  if (!(error instanceof ApiError)) return FAILED;
  if (error.status === 429) return 'Trop de demandes. Réessayez dans quelques minutes.';
  return MESSAGES[error.code] ?? FAILED;
}

const FIELD =
  'mt-2 block w-full max-w-xs rounded-lg border border-border bg-background px-4 py-2.5 text-base text-foreground transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const BUTTON =
  'rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background transition-all duration-200 hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
const LINK =
  'text-sm underline underline-offset-4 transition-all duration-200 hover:opacity-70 disabled:opacity-50';

export function RightsRequest() {
  const [action, setAction] = useState<Action>('withdraw');
  const [phone, setPhone] = useState('');
  // Numéro figé à l'envoi du code ; `null` tant qu'aucun code n'est demandé.
  const [subject, setSubject] = useState<string | null>(null);
  const [code, setCode] = useState('');
  // Preuve conservée seulement quand l'API permet de rejouer l'effacement.
  const [retryToken, setRetryToken] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = ACTIONS[action];

  function restart(nextError = '') {
    setSubject(null);
    setCode('');
    setRetryToken(null);
    setOutcome(null);
    setError(nextError);
  }

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    const normalized = normalizePhone(phone);
    if (!isValidE164Phone(normalized)) {
      setError('Saisissez un numéro valide, par exemple 06 12 34 56 78.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await call('request-verification', { subject: normalized, intent: current.intent });
      setSubject(normalized);
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  }

  async function apply(token: string) {
    setError('');
    try {
      const result = await call<{ updated?: number; customersWithdrawn?: number }>(
        current.path,
        { subject },
        token,
      );
      if (action === 'erase') setOutcome('erased');
      else setOutcome(result.updated || result.customersWithdrawn ? 'withdrawn' : 'empty');
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      if (code === 'SUBJECT_NOT_FOUND') {
        setOutcome('empty');
      } else if (code !== 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE') {
        // Le code SMS est déjà consommé : il en faut un nouveau.
        restart(message(err));
      } else if (action === 'erase') {
        setRetryToken(token);
        setError(
          'Le service est momentanément indisponible : vos données n’ont pas été effacées. Réessayez dans un instant.',
        );
      } else {
        restart(
          'Le service est momentanément indisponible et votre demande n’est pas complète. Demandez un nouveau code dans un instant.',
        );
      }
    }
  }

  async function confirmCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { verificationToken } = await call<{ verificationToken: string }>(
        'confirm-verification',
        { subject, intent: current.intent, code },
      );
      await apply(verificationToken);
    } catch (err) {
      if (err instanceof ApiError && ['EXPIRED', 'NOT_FOUND', 'MAX_ATTEMPTS'].includes(err.code))
        restart(message(err));
      else setError(message(err));
    }
    setBusy(false);
  }

  async function retry(token: string) {
    setBusy(true);
    await apply(token);
    setBusy(false);
  }

  if (outcome) {
    return (
      <div role="status" className="rounded-2xl border border-border p-5 sm:p-6">
        <h4 className="font-semibold text-foreground">{OUTCOMES[outcome].title}</h4>
        <p className="mt-2 text-muted-foreground">{OUTCOMES[outcome].text}</p>
        <button
          type="button"
          className={`mt-4 ${LINK}`}
          onClick={() => {
            setPhone('');
            restart();
          }}
        >
          Faire une autre demande
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border p-5 sm:p-6">
      {subject === null ? (
        <form method="post" noValidate onSubmit={requestCode}>
          <fieldset disabled={busy}>
            <legend className="font-semibold text-foreground">Que souhaitez-vous faire ?</legend>
            <div className="mt-3 grid gap-3">
              {(Object.keys(ACTIONS) as Action[]).map((key) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 transition-all duration-200 has-[:checked]:border-foreground has-[:checked]:bg-muted"
                >
                  <input
                    type="radio"
                    className="mt-1.5 accent-[hsl(var(--foreground))]"
                    checked={action === key}
                    onChange={() => {
                      setAction(key);
                      setError('');
                    }}
                  />
                  <span>
                    <span className="block font-medium text-foreground">{ACTIONS[key].label}</span>
                    <span className="block text-sm text-muted-foreground">
                      {ACTIONS[key].detail}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {action === 'erase' && <EraseNotice />}
          <label className="mt-5 block font-medium text-foreground" htmlFor="rights-phone">
            Votre numéro de téléphone
          </label>
          <p id="rights-phone-hint" className="text-sm text-muted-foreground">
            Celui utilisé pour réserver. Un code envoyé par SMS vérifie qu’il est bien le vôtre.
          </p>
          <input
            id="rights-phone"
            type="tel"
            autoComplete="tel"
            aria-describedby="rights-phone-hint"
            className={FIELD}
            value={phone}
            disabled={busy}
            onChange={(event) => setPhone(event.target.value)}
          />
          <ErrorMessage error={error} />
          <button type="submit" className={`mt-4 ${BUTTON}`} disabled={busy || !phone.trim()}>
            {busy ? 'Envoi du code…' : 'Recevoir un code par SMS'}
          </button>
        </form>
      ) : (
        <form method="post" noValidate onSubmit={confirmCode}>
          <p className="font-semibold text-foreground">{current.label}</p>
          <p role="status" className="mt-2 text-muted-foreground">
            Un code à 6 chiffres a été envoyé par SMS au {subject}. Il est valable 10 minutes.
            {action === 'withdraw' && ' Le SMS mentionne « RGPD export » : c’est le bon code.'}
          </p>
          {action === 'erase' && <EraseNotice />}
          {!retryToken && (
            <>
              <label className="mt-4 block font-medium text-foreground" htmlFor="rights-code">
                Code reçu par SMS
              </label>
              <input
                id="rights-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                className={`${FIELD} tracking-widest`}
                value={code}
                disabled={busy}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </>
          )}
          <ErrorMessage error={error} />
          <div className="mt-4 flex flex-wrap items-center gap-4">
            {retryToken ? (
              <button
                type="button"
                className={BUTTON}
                disabled={busy}
                onClick={() => void retry(retryToken)}
              >
                {busy ? 'Traitement…' : 'Réessayer l’effacement'}
              </button>
            ) : (
              <button type="submit" className={BUTTON} disabled={busy || code.length !== 6}>
                {busy ? 'Traitement…' : current.submit}
              </button>
            )}
            <button type="button" className={LINK} disabled={busy} onClick={() => restart()}>
              Annuler
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function ErrorMessage({ error }: { error: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="mt-3 text-sm font-medium text-foreground">
      {error}
    </p>
  );
}

function EraseNotice() {
  return (
    <div className="mt-4 rounded-lg bg-muted p-4 text-sm leading-6 text-foreground">
      <p className="font-semibold">
        L’effacement est définitif et concerne tous les restaurants qui utilisent Suppernote.
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>
          Vos réservations à venir ne sont pas annulées, mais le restaurant ne verra plus ni votre
          nom ni votre numéro. Annulez-les avant si vous ne venez pas.
        </li>
        <li>
          Les montants et paiements sont conservés pour les obligations comptables, tout comme une
          éventuelle opposition à la publicité.
        </li>
        <li>
          Les images personnalisées de cartes cadeaux sont retirées à la main : signalez-les à{' '}
          {CONTACT}.
        </li>
      </ul>
    </div>
  );
}
