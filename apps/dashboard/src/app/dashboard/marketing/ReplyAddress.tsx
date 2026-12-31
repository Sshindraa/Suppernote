'use client';

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataFetchError } from '@/components/DataFetchError';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import { ApiError } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';

export type ReplyAddressState = {
  open: boolean;
  suggested: string | null;
  verified: string | null;
  pending: { email: string; expired: boolean } | null;
};

const PATH = 'marketing/reply-address';

/**
 * L'adresse où arrivent les réponses aux annonces. Une carte dans les réglages ; ailleurs, un encart
 * qui ne paraît que tant qu'aucune adresse n'est confirmée.
 */
export function ReplyAddress({
  variant,
  onConfirmed,
}: {
  variant: 'settings' | 'needed';
  onConfirmed?: () => void;
}) {
  const { get, put, del, orgId } = useApi();
  const fieldId = useId();
  const [state, setState] = useState<ReplyAddressState>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await get<{ data?: ReplyAddressState }>(PATH);
      setState(response?.data);
      setLoadFailed(false);
    } catch (err) {
      // Offre ou rôle sans annonces : il n'y a rien à montrer, ce n'est pas une panne.
      setLoadFailed(!(err instanceof ApiError && err.status === 403));
    }
  }, [get]);

  useEffect(() => {
    setState(undefined);
    setEditing(false);
    setError('');
    void load();
  }, [load, orgId]);

  // Le restaurateur confirme dans sa messagerie puis revient ici : on relit à son retour.
  const waiting = Boolean(state?.pending);
  useEffect(() => {
    if (!waiting) return;
    const reread = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('focus', reread);
    document.addEventListener('visibilitychange', reread);
    return () => {
      window.removeEventListener('focus', reread);
      document.removeEventListener('visibilitychange', reread);
    };
  }, [waiting, load]);

  const confirmed = Boolean(state?.verified);
  useEffect(() => {
    if (confirmed) onConfirmed?.();
    // `onConfirmed` change à chaque rendu du parent : seule la confirmation doit l'appeler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmed]);

  async function act(action: () => Promise<{ data?: ReplyAddressState }>) {
    setBusy(true);
    setError('');
    try {
      const response = await action();
      setState(response?.data);
      setEditing(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Cela n’a pas fonctionné. Réessayez dans un instant.'));
      // Un lien qui n'est pas parti change tout de même l'état affiché.
      await load();
    } finally {
      setBusy(false);
      setRemoving(false);
    }
  }

  const sendLink = (to: string) => act(() => put(PATH, { email: to }));
  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    void sendLink(email.trim());
  }
  function edit() {
    setEmail(state?.pending?.email ?? state?.verified ?? state?.suggested ?? '');
    setError('');
    setEditing(true);
  }

  if (loadFailed) {
    return (
      <DataFetchError
        message="Impossible de lire l’adresse de réponse de vos annonces."
        onRetry={() => void load()}
      />
    );
  }
  if (!state) return null;
  const { verified, pending, suggested, open } = state;
  if (variant === 'needed' && verified) return null;
  // Envois fermés et rien d'enregistré : rien à demander pour le moment.
  if (!open && !verified && !pending) return null;

  const showForm = editing || (!verified && !pending);
  const value = editing || email ? email : (suggested ?? '');

  const content = (
    <div className="space-y-3 text-sm">
      {verified && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-words">
            Les réponses arrivent à <strong>{verified}</strong>
          </span>
          <StatusBadge level="done">Confirmée</StatusBadge>
        </p>
      )}
      {pending && !editing && (
        <div className="space-y-1" role="status">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge level={pending.expired ? 'error' : 'action'}>
              {pending.expired ? 'À corriger' : 'En attente'}
            </StatusBadge>
            <span className="min-w-0 break-words">
              <strong>{pending.email}</strong>
            </span>
          </p>
          <p className="text-muted-foreground">
            {pending.expired
              ? 'Le lien n’est plus valable. Renvoyez-le ou changez d’adresse.'
              : 'Ouvrez l’e-mail que nous venons d’envoyer et confirmez. Regardez aussi dans les indésirables.'}
          </p>
          {verified && (
            <p className="text-muted-foreground">
              En attendant, les réponses arrivent toujours à l’adresse confirmée.
            </p>
          )}
        </div>
      )}

      {showForm ? (
        <form onSubmit={submit} className="space-y-2" noValidate>
          <label htmlFor={fieldId} className="block font-medium">
            Adresse de réponse
          </label>
          <Input
            id={fieldId}
            type="email"
            autoComplete="email"
            inputMode="email"
            value={value}
            onChange={(event) => {
              setEmail(event.target.value);
              setEditing(true);
              setError('');
            }}
          />
          <p className="text-muted-foreground">
            Vos clients qui répondent à une annonce écrivent à cette adresse. Votre compte, votre
            facturation et vos notifications ne changent pas.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !open || !value.trim()} className="min-h-11">
              {busy ? 'Un instant…' : 'Recevoir le lien de confirmation'}
            </Button>
            {editing && (verified || pending) && (
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                Fermer
              </Button>
            )}
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {pending && (
            <Button
              type="button"
              className="min-h-11"
              disabled={busy || !open}
              onClick={() => void sendLink(pending.email)}
            >
              {busy ? 'Un instant…' : 'Renvoyer le lien'}
            </Button>
          )}
          <Button type="button" variant="outline" className="min-h-11" onClick={edit}>
            Changer d’adresse
          </Button>
          {pending && (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={busy}
              onClick={() => void act(() => del(`${PATH}/pending`))}
            >
              Annuler la demande
            </Button>
          )}
          {verified && variant === 'settings' && (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={busy}
              onClick={() => setRemoving(true)}
            >
              Retirer l’adresse
            </Button>
          )}
        </div>
      )}
      {!open && (
        <p className="text-muted-foreground">Les envois d’annonces ne sont pas encore ouverts.</p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );

  if (variant === 'needed') {
    return (
      <section
        aria-label="Adresse de réponse de vos annonces"
        className="col-span-full min-w-0 rounded-lg border border-border p-4"
      >
        {content}
      </section>
    );
  }
  return (
    <Card id="settings-replies" className="suppernote-card scroll-mt-24">
      <CardHeader>
        <CardTitle className="text-lg">Réponses à vos annonces</CardTitle>
      </CardHeader>
      <CardContent className="max-w-full sm:max-w-lg">{content}</CardContent>
      <ConfirmDialog
        open={removing}
        title="Retirer cette adresse ?"
        description="Les réponses n’y arriveront plus, et aucune annonce ne partira à vos clients tant qu’une adresse n’est pas confirmée."
        confirmLabel="Retirer l’adresse"
        variant="destructive"
        pending={busy}
        onConfirm={() => void act(() => del(PATH))}
        onCancel={() => setRemoving(false)}
      />
    </Card>
  );
}
