'use client';

/** Une adresse e-mail, un lien à confirmer : rien n'est enregistré avant ce second geste. */

import { useState, type FormEvent } from 'react';
import { NEWS_SIGNUP_PROMISE, PRIVACY_DOCUMENT, newsSignupConsentLabel } from '@suppernote/shared';
import { post, RgpdApiError } from '@/lib/api/rgpd';

function errorMessage(err: unknown): string {
  const status = err instanceof RgpdApiError ? err.status : 0;
  if (status === 400) return 'Vérifiez l’adresse e-mail.';
  if (status === 429) return 'Trop de demandes. Réessayez dans quelques minutes.';
  return 'L’envoi n’a pas abouti. Réessayez dans quelques minutes.';
}

export function NewsSignup({ address, name }: { address: string; name: string }) {
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [step, setStep] = useState<'form' | 'sending' | 'sent'>('form');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step === 'sending') return;
    setError('');
    setStep('sending');
    try {
      await post(`/public/r/${address}/news`, {
        email: email.trim(),
        ...(website ? { website } : {}),
      });
      setStep('sent');
    } catch (err) {
      setError(errorMessage(err));
      setStep('form');
    }
  }

  if (step === 'sent') {
    return (
      <div role="status" className="mt-6">
        <h2 className="text-xl font-semibold">Regardez vos e-mails</h2>
        <p className="mt-3 leading-7 text-muted-foreground">
          Appuyez sur « Confirmer » dans le message envoyé à{' '}
          <span className="text-foreground [overflow-wrap:anywhere]">{email.trim()}</span>. Sans ce
          geste, vous n’êtes pas inscrit.
        </p>
        <p className="mt-3 text-sm text-muted-foreground">Rien reçu ? Vérifiez les indésirables.</p>
        <button
          type="button"
          onClick={() => setStep('form')}
          className="mt-4 min-h-11 text-sm underline transition-all duration-200 hover:opacity-70"
        >
          Corriger l’adresse
        </button>
      </div>
    );
  }

  return (
    <>
      <p className="mt-4 leading-7 text-muted-foreground">
        {newsSignupConsentLabel(name)} {NEWS_SIGNUP_PROMISE}
      </p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        <label className="block text-sm">
          Votre adresse e-mail
          <input
            className="mt-2 min-h-12 w-full rounded-xl border border-border bg-background px-4 text-base transition-all duration-200 focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {/* Piège à automates : invisible et hors du parcours au clavier. */}
        <input
          className="hidden"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-ember-light">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={step === 'sending'}
          className="min-h-12 w-full rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-all duration-200 hover:opacity-90 disabled:opacity-50"
        >
          {step === 'sending' ? 'Envoi…' : 'M’inscrire'}
        </button>
      </form>
      <details className="mt-8 text-sm leading-6 text-muted-foreground">
        <summary className="min-h-11 cursor-pointer py-2.5 text-foreground">Vos données</summary>
        <p>
          {name} est responsable de votre inscription ; Suppernote envoie les e-mails pour son
          compte. Votre adresse ne sert qu’à ces nouvelles. Elle est conservée jusqu’à votre
          désinscription, ou trois ans après votre dernier geste. La preuve d’une désinscription est
          gardée séparément pour la respecter.
        </p>
        <p className="mt-2">
          Si vous réservez depuis l’un de ces e-mails, le restaurant sait que la réservation vient
          de cette annonce. Inscription réservée aux personnes de 15 ans et plus.
        </p>
        <p className="mt-2">
          Consulter, effacer ou vous opposer :{' '}
          <a className="underline" href="/mes-donnees">
            gérer mes données
          </a>
          , ou {PRIVACY_DOCUMENT.contact}. Vous pouvez aussi saisir la CNIL.{' '}
          <a className="underline" href="/privacy">
            Politique de confidentialité
          </a>
        </p>
      </details>
    </>
  );
}
