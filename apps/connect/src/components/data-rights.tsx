'use client';

/**
 * « Gérer mes données » : opposition aux offres (lien e-mail) et effacement (code SMS).
 * Le lien e-mail arrive en fragment (#t=…) : il ne passe jamais par un serveur ni un journal.
 */

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isValidE164Phone, normalizePhone, PRIVACY_DOCUMENT } from '@suppernote/shared';
import {
  confirmErasureCode,
  confirmOppositionLink,
  eraseData,
  requestErasureCode,
  requestOppositionLink,
  RgpdApiError,
  withdrawMarketing,
} from '@/lib/api/rgpd';

const INPUT =
  'mt-2 w-full rounded-xl border border-border bg-background px-4 py-2.5 text-sm transition-all duration-200 placeholder:text-muted-foreground/60 focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring';
const PRIMARY =
  'rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background transition-all duration-200 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';
const DANGER =
  'rounded-full bg-ember-light px-5 py-2.5 text-sm font-semibold text-ink transition-all duration-200 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';

export function errorMessage(err: unknown): string {
  const code = err instanceof RgpdApiError ? err.code : undefined;
  const status = err instanceof RgpdApiError ? err.status : 0;
  if (code === 'INVALID_CAPTCHA' || code === 'PROTECTION_UNAVAILABLE')
    return `Vérification indisponible. Réessayez ou contactez ${PRIVACY_DOCUMENT.contact} sans transmettre de code.`;
  if (code === 'RATE_LIMITED' || status === 429)
    return 'Trop de demandes. Patientez avant de demander un autre code ou lien.';
  if (code === 'EXPIRED' || code === 'NOT_FOUND')
    return 'Ce lien ou ce code a expiré ou a déjà servi. Faites une nouvelle demande.';
  if (code === 'INVALID_CODE') return 'Code incorrect. Vérifiez le SMS reçu.';
  if (code === 'MAX_ATTEMPTS') return 'Trop d’essais. Demandez un nouveau code.';
  if (code === 'SUBJECT_NOT_FOUND') return 'Aucune donnée trouvée pour ce numéro.';
  if (code === 'RGPD_RECORDING_ERASURE_REQUIRES_MANUAL_REVIEW')
    return `L’effacement reste incomplet. Une vérification manuelle des enregistrements d’appel est nécessaire. Contactez ${PRIVACY_DOCUMENT.contact} sans transmettre votre code SMS.`;
  if (code === 'RGPD_RECORDING_ERASURE_UNAVAILABLE')
    return `L’effacement reste incomplet. La suppression des enregistrements d’appel n’a pas pu être confirmée. Vous pouvez relancer l’effacement ou contacter ${PRIVACY_DOCUMENT.contact}.`;
  if (code === 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE')
    return 'Service momentanément indisponible. Réessayez dans quelques minutes.';
  return 'Une erreur est survenue. Réessayez dans quelques minutes.';
}

function phoneOrNull(raw: string): string | null {
  const phone = normalizePhone(raw);
  return isValidE164Phone(phone) ? phone : null;
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-sm text-ember-light">
      {children}
    </p>
  );
}

function Done({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-xl border border-border bg-background/60 p-4 text-sm leading-6 text-foreground"
    >
      {children}
    </p>
  );
}

/** Arrivée par le lien e-mail : vérifie le lien, puis confirme l'opposition d'un geste. */
function OppositionFromLink({ token, onRestart }: { token: string; onRestart: () => void }) {
  const [step, setStep] = useState<'checking' | 'ready' | 'sending' | 'done' | 'error'>('checking');
  const [verified, setVerified] = useState<{ verificationToken: string; subject: string }>();
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    confirmOppositionLink(token)
      .then((result) => {
        if (cancelled) return;
        setVerified(result);
        setStep('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setStep('error');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function confirm() {
    if (!verified) return;
    setStep('sending');
    try {
      await withdrawMarketing(verified.subject, verified.verificationToken);
      setStep('done');
    } catch (err) {
      // Le jeton est à usage unique : il faut repartir d'une nouvelle demande.
      setError(errorMessage(err));
      setStep('error');
    }
  }

  return (
    <section className="rounded-3xl border border-border bg-muted p-6 sm:p-8">
      <h2 className="font-brand text-2xl font-medium tracking-tight">Ne plus recevoir d’offres</h2>
      {step === 'checking' && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          Vérification du lien…
        </p>
      )}
      {(step === 'ready' || step === 'sending') && (
        <>
          <p className="mt-3 text-sm text-muted-foreground">
            Votre adresse est vérifiée. Confirmez pour ne plus recevoir d’offres par SMS, e-mail ou
            WhatsApp des restaurants où vous avez réservé. Vos réservations ne changent pas.
          </p>
          <button
            type="button"
            className={`${PRIMARY} mt-5`}
            disabled={step === 'sending'}
            onClick={confirm}
          >
            {step === 'sending' ? 'Envoi…' : 'Confirmer mon opposition'}
          </button>
        </>
      )}
      {step === 'done' && (
        <div className="mt-4">
          <Done>C’est fait : vous ne recevrez plus d’offres de ces restaurants.</Done>
        </div>
      )}
      {step === 'error' && (
        <>
          <Alert>{error}</Alert>
          <button
            type="button"
            onClick={onRestart}
            className="mt-4 text-sm underline transition-all duration-200 hover:opacity-70"
          >
            Faire une nouvelle demande
          </button>
        </>
      )}
    </section>
  );
}

declare global {
  interface Window {
    turnstile?: {
      render: (
        node: HTMLElement,
        options: {
          sitekey: string;
          action: string;
          size: 'compact';
          callback: (token: string) => void;
          'expired-callback': () => void;
          'error-callback': () => void;
        },
      ) => string;
      remove: (id: string) => void;
      reset: (id: string) => void;
    };
  }
}

function useChallenge(siteKey: string | undefined, action: string) {
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState<string>();
  const [failed, setFailed] = useState(false);
  const mount = useCallback(
    (container: HTMLDivElement | null) => {
      if (!siteKey || !container) return;
      const api = window.turnstile;
      if (!api) return setFailed(true);
      try {
        const id = api.render(container, {
          sitekey: siteKey,
          action,
          size: 'compact',
          callback: (value) => {
            setFailed(false);
            setToken(value);
          },
          'expired-callback': () => setToken(undefined),
          'error-callback': () => {
            setToken(undefined);
            setFailed(true);
          },
        });
        widget.current = id;
        return () => {
          api.remove(id);
          widget.current = null;
        };
      } catch {
        setFailed(true);
      }
    },
    [siteKey, action],
  );
  return {
    token,
    pending: Boolean(siteKey && !token),
    field: siteKey && (
      <>
        <div ref={mount} />
        {failed && <Alert>Vérification indisponible. Contactez {PRIVACY_DOCUMENT.contact}.</Alert>}
      </>
    ),
    reset() {
      setToken(undefined);
      if (widget.current !== null) window.turnstile?.reset(widget.current);
    },
  };
}

function OppositionRequest({ siteKey }: { siteKey?: string }) {
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState('');

  const challenge = useChallenge(siteKey, 'rgpd_withdraw_marketing');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (challenge.pending || step === 'sending') return;
    const subject = phoneOrNull(phone);
    if (!subject) return setError('Saisissez le numéro utilisé pour réserver.');
    setError('');
    setStep('sending');
    try {
      await requestOppositionLink(subject, email.trim(), challenge.token);
      setStep('sent');
    } catch (err) {
      setError(errorMessage(err));
      setStep('form');
    } finally {
      challenge.reset();
    }
  }

  return (
    <section className="rounded-3xl border border-border bg-muted p-6 sm:p-8">
      <h2 className="font-brand text-2xl font-medium tracking-tight">Ne plus recevoir d’offres</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Indiquez le numéro et l’adresse e-mail de votre réservation. Vous recevrez un lien pour
        confirmer.
      </p>
      {step === 'sent' ? (
        <div className="mt-4">
          <Done>
            Si cette adresse correspond à une réservation faite avec ce numéro, un lien vient de
            vous être envoyé. Il est valable 30 minutes.
          </Done>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-3">
          <label className="block text-sm">
            Téléphone
            <input
              className={INPUT}
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label className="block text-sm">
            E-mail
            <input
              className={INPUT}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {error && <Alert>{error}</Alert>}
          {challenge.field}
          <button
            type="submit"
            className={PRIMARY}
            disabled={step === 'sending' || challenge.pending}
          >
            {step === 'sending' ? 'Envoi…' : 'Recevoir le lien'}
          </button>
        </form>
      )}
    </section>
  );
}

function Erasure({ siteKey }: { siteKey?: string }) {
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [code, setCode] = useState('');
  const [identityToken, setIdentityToken] = useState('');
  const [step, setStep] = useState<'phone' | 'code' | 'confirm' | 'done'>('phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const challenge = useChallenge(siteKey, 'rgpd_erase');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function sendCode(event: FormEvent) {
    event.preventDefault();
    if (challenge.pending || busy) return;
    const normalized = phoneOrNull(phone);
    if (!normalized) return setError('Saisissez le numéro utilisé pour réserver.');
    void run(async () => {
      try {
        await requestErasureCode(normalized, challenge.token);
      } finally {
        challenge.reset();
      }
      setSubject(normalized);
      setCode('');
      setStep('code');
    });
  }

  function checkCode(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const { verificationToken } = await confirmErasureCode(subject, code.trim());
      setIdentityToken(verificationToken);
      setStep('confirm');
    });
  }

  function erase() {
    void run(async () => {
      try {
        await eraseData(subject, identityToken);
        setStep('done');
      } catch (err) {
        // Code consommé ou refusé : on repart du numéro, sauf panne temporaire (jeton rejouable).
        if (!(err instanceof RgpdApiError && err.status === 503)) setStep('phone');
        throw err;
      }
    });
  }

  return (
    <section className="rounded-3xl border border-border bg-muted p-6 sm:p-8">
      <h2 className="font-brand text-2xl font-medium tracking-tight">Effacer mes données</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        La demande concerne tous les restaurants associés à ce numéro. Un code par SMS confirme
        votre accès au numéro. Certaines données sont conservées, notamment les preuves de
        consentement et les empreintes nécessaires au respect de vos oppositions marketing.
      </p>
      {step === 'phone' && (
        <form onSubmit={sendCode} className="mt-4 space-y-3">
          <label className="block text-sm">
            Téléphone
            <input
              className={INPUT}
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          {error && <Alert>{error}</Alert>}
          {challenge.field}
          <button type="submit" className={PRIMARY} disabled={busy || challenge.pending}>
            {busy ? 'Envoi…' : 'Recevoir un code par SMS'}
          </button>
        </form>
      )}
      {step === 'code' && (
        <form onSubmit={checkCode} className="mt-4 space-y-3">
          <label className="block text-sm">
            Code reçu par SMS
            <input
              className={INPUT}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          {error && <Alert>{error}</Alert>}
          <button type="submit" className={PRIMARY} disabled={busy}>
            {busy ? 'Vérification…' : 'Vérifier le code'}
          </button>
        </form>
      )}
      {step === 'confirm' && (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium">
            L’effacement est définitif pour les données que nous pouvons vous attribuer. Les
            réservations anonymisées restent comptées et ne pourront plus être retrouvées à votre
            nom.
          </p>
          {error && <Alert>{error}</Alert>}
          <button type="button" className={DANGER} disabled={busy} onClick={erase}>
            {busy ? 'Effacement…' : 'Effacer définitivement'}
          </button>
        </div>
      )}
      {step === 'done' && (
        <div className="mt-4">
          <Done>
            Les données que nous avons pu vous attribuer ont été traitées automatiquement.
            <br />
            Si vous pensez qu’une réservation ou une autre copie doit encore être traitée, contactez
            {PRIVACY_DOCUMENT.contact} pour une vérification manuelle.
          </Done>
        </div>
      )}
    </section>
  );
}

export function DataRights({ siteKey }: { siteKey?: string }) {
  const [script, setScript] = useState<'waiting' | 'loading' | 'ready' | 'error'>('waiting');
  const [linkToken, setLinkToken] = useState<string | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('t');
    if (!token) {
      if (siteKey) setScript('loading');
      return;
    }
    setLinkToken(token);
    // Le lien est à usage unique : on le retire de l'adresse et de l'historique.
    window.history.replaceState(null, '', window.location.pathname);
  }, [siteKey]);

  if (linkToken) {
    return (
      <div className="mx-auto max-w-xl">
        <OppositionFromLink
          token={linkToken}
          onRestart={() => {
            setLinkToken(null);
            setScript('loading');
          }}
        />
      </div>
    );
  }
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {siteKey && script !== 'waiting' && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          onReady={() => setScript('ready')}
          onError={() => setScript('error')}
        />
      )}
      {!siteKey || script === 'ready' ? (
        <>
          <OppositionRequest siteKey={siteKey} />
          <Erasure siteKey={siteKey} />
        </>
      ) : script === 'error' ? (
        <Alert>Vérification indisponible. Contactez {PRIVACY_DOCUMENT.contact}.</Alert>
      ) : (
        <p role="status">
          Chargement de la vérification… Si le chargement échoue, contactez{' '}
          {PRIVACY_DOCUMENT.contact}.
        </p>
      )}
    </div>
  );
}
