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
  eraseSubscriptions,
  exportSubscriptions,
  requestErasureCode,
  requestSubscriberLink,
  unsubscribeSubscriptions,
  viewSubscriptions,
  type Subscription,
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

/** Inscriptions aux nouvelles : une adresse e-mail suffit, aucun numéro n'est demandé. */
function SubscriptionsRequest({ siteKey }: { siteKey?: string }) {
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState('');
  const challenge = useChallenge(siteKey, 'rgpd_subscriber_data');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (challenge.pending || step === 'sending') return;
    setError('');
    setStep('sending');
    try {
      await requestSubscriberLink(email.trim(), challenge.token);
      setStep('sent');
    } catch (err) {
      setError(errorMessage(err));
      setStep('form');
    } finally {
      challenge.reset();
    }
  }

  return (
    <section className="rounded-3xl border border-border bg-muted p-6 sm:p-8 md:col-span-2">
      <h2 className="font-brand text-2xl font-medium tracking-tight">Mes inscriptions</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Vous recevez les nouvelles d’un restaurant ? Un lien envoyé à votre adresse permet de les
        consulter, les télécharger, les arrêter ou les effacer.
      </p>
      {step === 'sent' ? (
        <div className="mt-4">
          <Done>
            Si des inscriptions existent pour cette adresse, un lien vient de vous être envoyé. Il
            est valable 30 minutes.
          </Done>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4 max-w-md space-y-3">
          <label className="block text-sm">
            Adresse e-mail inscrite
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
            {step === 'sending' ? 'Envoi…' : 'Voir mes inscriptions'}
          </button>
        </form>
      )}
    </section>
  );
}

function SubscriptionsFromLink({ token, onRestart }: { token: string; onRestart: () => void }) {
  const [list, setList] = useState<Subscription[]>();
  const [state, setState] = useState<'idle' | 'confirm' | 'busy' | 'stopped' | 'erased'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    viewSubscriptions(token)
      .then((result) => !cancelled && setList(result.subscriptions))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function run(action: () => Promise<void>) {
    setState('busy');
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
      setState('idle');
    }
  }

  const download = () =>
    run(async () => {
      const data = await exportSubscriptions(token);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'mes-inscriptions.json';
      link.click();
      URL.revokeObjectURL(url);
      setState('idle');
    });
  const stop = () =>
    run(async () => {
      await unsubscribeSubscriptions(token);
      setList((current) => current?.map((item) => ({ ...item, subscribed: false })));
      setState('stopped');
    });
  const erase = () =>
    run(async () => {
      await eraseSubscriptions(token);
      setState('erased');
    });
  const secondary =
    'rounded-full border border-border px-5 py-2.5 text-sm font-semibold transition-all duration-200 hover:border-foreground/40 disabled:opacity-50';

  return (
    <section className="rounded-3xl border border-border bg-muted p-6 sm:p-8">
      <h2 className="font-brand text-2xl font-medium tracking-tight">Mes inscriptions</h2>
      {!list && !error && (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          Vérification du lien…
        </p>
      )}
      {error && <Alert>{error}</Alert>}
      {state === 'erased' ? (
        <div className="mt-4">
          <Done>Vos inscriptions sont effacées : vous ne recevrez plus ces nouvelles.</Done>
        </div>
      ) : (
        list && (
          <>
            <ul className="mt-4 divide-y divide-border text-sm">
              {list.map((item, index) => (
                <li key={index} className="flex justify-between gap-4 py-3">
                  <span className="[overflow-wrap:anywhere]">{item.restaurant}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {item.subscribed ? 'Abonnement actif' : 'Arrêté'}
                  </span>
                </li>
              ))}
            </ul>
            {state === 'stopped' && (
              <Done>C’est fait : plus aucune nouvelle ne vous sera envoyée.</Done>
            )}
            <div className="mt-4 flex flex-wrap gap-3">
              {list.some((item) => item.subscribed) && (
                <button
                  type="button"
                  className={PRIMARY}
                  disabled={state === 'busy'}
                  onClick={stop}
                >
                  Arrêter les e-mails
                </button>
              )}
              <button
                type="button"
                className={secondary}
                disabled={state === 'busy'}
                onClick={download}
              >
                Télécharger
              </button>
              {state === 'confirm' ? (
                <button type="button" className={DANGER} onClick={erase}>
                  Effacer définitivement
                </button>
              ) : (
                <button
                  type="button"
                  className={secondary}
                  disabled={state === 'busy'}
                  onClick={() => setState('confirm')}
                >
                  Effacer
                </button>
              )}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              Vos réservations ne sont pas concernées : elles se gèrent avec votre numéro.
            </p>
          </>
        )
      )}
      <button
        type="button"
        onClick={onRestart}
        className="mt-4 text-sm underline transition-all duration-200 hover:opacity-70"
      >
        Toutes les demandes
      </button>
    </section>
  );
}

export function DataRights({ siteKey }: { siteKey?: string }) {
  const [script, setScript] = useState<'waiting' | 'loading' | 'ready' | 'error'>('waiting');
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [subscriberToken, setSubscriberToken] = useState<string | null>(null);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const token = hash.get('t');
    const subscriber = hash.get('a');
    if (subscriber) setSubscriberToken(subscriber);
    else if (token) setLinkToken(token);
    else {
      if (siteKey) setScript('loading');
      return;
    }
    // Le lien est à usage unique : on le retire de l'adresse et de l'historique.
    window.history.replaceState(null, '', window.location.pathname);
  }, [siteKey]);

  if (subscriberToken) {
    return (
      <div className="mx-auto max-w-xl">
        <SubscriptionsFromLink
          token={subscriberToken}
          onRestart={() => {
            setSubscriberToken(null);
            setScript('loading');
          }}
        />
      </div>
    );
  }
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
          <SubscriptionsRequest siteKey={siteKey} />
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
