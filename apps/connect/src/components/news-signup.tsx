'use client';

/** Une adresse e-mail, un lien à confirmer : rien n'est enregistré avant ce second geste. */

import { useState, type FormEvent } from 'react';
import { NEWS_SIGNUP_PROMISE, PRIVACY_DOCUMENT, newsSignupConsentLabel } from '@suppernote/shared';
import { post, RgpdApiError } from '@/lib/api/rgpd';
import styles from '@/app/restaurant/[slug]/nouvelles/news.module.css';

function errorMessage(err: unknown): string {
  const status = err instanceof RgpdApiError ? err.status : 0;
  if (status === 400) return 'Vérifiez l’adresse e-mail.';
  if (status === 429) return 'Trop de demandes pour le moment. Réessayez plus tard.';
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
      <div role="status">
        <h2 className={styles.title}>Regardez vos e-mails</h2>
        <p className={styles.text}>
          Appuyez sur « Confirmer » dans le message envoyé à <strong>{email.trim()}</strong>. Sans
          ce geste, vous n’êtes pas inscrit.
        </p>
        <p className={styles.text}>Rien reçu ? Vérifiez les indésirables.</p>
        <button type="button" onClick={() => setStep('form')} className={styles.link}>
          Corriger l’adresse
        </button>
      </div>
    );
  }

  return (
    <>
      <p className={styles.lead}>
        {newsSignupConsentLabel(name)} {NEWS_SIGNUP_PROMISE}
      </p>
      <form onSubmit={submit} className={styles.form}>
        <label className={styles.label}>
          Votre adresse e-mail
          <input
            className={styles.input}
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
          hidden
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <button type="submit" disabled={step === 'sending'} className={styles.button}>
          {step === 'sending' ? 'Envoi…' : 'M’inscrire'}
        </button>
      </form>
      <details className={styles.data}>
        <summary>Vos données</summary>
        <p>
          {name} est responsable de votre inscription ; Suppernote envoie les e-mails pour son
          compte. Votre adresse ne sert qu’à ces nouvelles. Elle est conservée jusqu’à votre
          désinscription, ou trois ans après votre dernier geste. La preuve d’une désinscription est
          gardée séparément pour la respecter.
        </p>
        <p>
          Si vous réservez depuis l’un de ces e-mails, le restaurant sait que la réservation vient
          de cette annonce. Inscription réservée aux personnes de 15 ans et plus.
        </p>
        <p>
          Consulter, effacer ou vous opposer : <a href="/mes-donnees">gérer mes données</a>, ou{' '}
          {PRIVACY_DOCUMENT.contact}. Vous pouvez aussi saisir la CNIL.{' '}
          <a href="/privacy">Politique de confidentialité</a>
        </p>
      </details>
    </>
  );
}
