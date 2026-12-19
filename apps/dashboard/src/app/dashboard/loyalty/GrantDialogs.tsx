import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApi } from '@/lib/api';
import { getErrorMessage, type Customer } from '@/types/api';
import {
  benefitRuleSummary,
  formatCustomerLabel,
  formatDate,
  unwrapList,
  type Benefit,
  type Grant,
  type IssueResponse,
  type ListResponse,
  type MutationResponse,
} from './loyalty';

function CustomerSearch({ onPick, vip }: { onPick: (customer: Customer) => void; vip: boolean }) {
  const { get } = useApi();
  const [query, setQuery] = useState('');
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ key: string; items?: Customer[] }>();
  const params = new URLSearchParams({ limit: '8', offset: '0' });
  if (query.trim()) params.set('search', query.trim());
  if (vip) params.set('isVip', 'true');
  const path = 'customers?' + params.toString();
  const key = attempt + path;
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      get<ListResponse<Customer>>(path)
        .then((data) => {
          if (current) setResult({ key, items: unwrapList(data) });
        })
        .catch(() => {
          if (current) setResult({ key });
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [get, path, key]);
  return (
    <div className="space-y-2">
      <Label htmlFor="find-customer">
        {vip ? 'Rechercher un client VIP' : 'Rechercher un client'}
      </Label>
      <div className="relative">
        <Search className="absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden />
        <Input
          id="find-customer"
          className="pl-9"
          placeholder="Nom ou téléphone"
          autoComplete="off"
          maxLength={100}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      </div>
      {result?.key !== key ? (
        <p role="status" className="py-2 text-sm text-muted-foreground">
          Recherche en cours…
        </p>
      ) : !result.items ? (
        <div role="alert" className="text-sm">
          Clients indisponibles.{' '}
          <Button type="button" variant="link" onClick={() => retry((i) => i + 1)}>
            Réessayer
          </Button>
        </div>
      ) : !result.items.length ? (
        <p role="status" className="py-2 text-sm text-muted-foreground">
          Aucun client trouvé.
        </p>
      ) : (
        <div className="max-h-60 divide-y divide-border overflow-y-auto rounded-xl border border-border">
          {result.items.map((customer) => (
            <button
              key={customer.id}
              type="button"
              className="block min-h-11 w-full px-3 py-2 text-left text-sm transition-all duration-200 hover:bg-muted focus-visible:bg-muted"
              onClick={() => onPick(customer)}
            >
              {formatCustomerLabel(customer)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function IssueDialog({
  benefit,
  onClose,
  onIssued,
}: {
  benefit: Benefit;
  onClose: () => void;
  onIssued: (grant: Grant, replayed: boolean) => void;
}) {
  const { post } = useApi();
  const [customer, pick] = useState<Customer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issued, setIssued] = useState<IssueResponse['data']>();
  const [copied, setCopied] = useState(false);
  const [requestId, setRequestId] = useState('');
  async function issue(event: FormEvent) {
    event.preventDefault();
    if (!customer || issued || busy) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await post<IssueResponse>(
        'loyalty/grants',
        { benefitId: benefit.id, customerId: customer.id },
        { headers: { 'Idempotency-Key': requestId } },
      );
      if (!data?.id) throw new Error('Impossible de confirmer l’attribution.');
      const { code, replayed, ...grant } = data;
      setIssued({ ...grant, code, replayed });
      onIssued(grant, replayed);
    } catch (err) {
      setError(getErrorMessage(err, 'Impossible d’attribuer cet avantage.'));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (!issued?.code) return;
    try {
      await navigator.clipboard.writeText(issued.code);
      setCopied(true);
      setError('');
    } catch {
      setError('Copie impossible. Sélectionnez le code pour le copier manuellement.');
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !issued?.code) onClose();
      }}
    >
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-lg rounded-2xl"
        showCloseButton={!busy && !issued}
      >
        <DialogHeader className="text-left">
          <DialogTitle>{issued ? 'Avantage attribué' : 'Offrir un avantage'}</DialogTitle>
          <DialogDescription>
            {benefit.name} · {benefitRuleSummary(benefit)}
          </DialogDescription>
        </DialogHeader>
        {issued ? (
          <div className="space-y-4">
            <p className="text-sm">
              {customer && formatCustomerLabel(customer)} · Valable jusqu’au{' '}
              {formatDate(issued.expiresAt)}
            </p>
            {issued.code ? (
              <>
                <div className="space-y-2 rounded-xl bg-muted p-5 text-center">
                  <p className="text-sm">Code à remettre au client</p>
                  <p className="select-all break-all font-mono text-2xl font-semibold">
                    {issued.code}
                  </p>
                  <Button variant="outline" onClick={copy}>
                    {copied ? <Check /> : <Copy />}
                    {copied ? 'Copié' : 'Copier le code'}
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Ce code ne sera plus visible après fermeture. Aucun message n’a été envoyé.
                </p>
              </>
            ) : (
              <p role="status" className="text-sm">
                Cet avantage avait déjà été attribué. Le code ne peut pas être affiché à nouveau.
              </p>
            )}
            <Button className="w-full" onClick={onClose}>
              {issued.code ? 'J’ai noté le code' : 'Fermer'}
            </Button>
          </div>
        ) : (
          <form onSubmit={issue}>
            <fieldset disabled={busy} className="space-y-4">
              {customer ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
                  <span className="break-words">{formatCustomerLabel(customer)}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      pick(undefined);
                      setError('');
                    }}
                  >
                    Changer
                  </Button>
                </div>
              ) : (
                <CustomerSearch
                  vip={benefit.rule === 'VIP'}
                  onPick={(item) => {
                    pick(item);
                    setRequestId('dashboard-' + crypto.randomUUID());
                  }}
                />
              )}
              {customer && (
                <p className="text-sm text-muted-foreground">
                  Après confirmation, un code valable {benefit.validityDays}{' '}
                  {benefit.validityDays === 1 ? 'jour' : 'jours'} s’affichera une seule fois.
                  Remettez-le au client.
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" onClick={onClose}>
                  Annuler
                </Button>
                <Button type="submit" disabled={!customer || busy}>
                  {busy && <Loader2 className="animate-spin" />}Confirmer l’attribution
                </Button>
              </div>
            </fieldset>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RedeemDialog({
  grant,
  onClose,
  onRedeemed,
}: {
  grant: Grant;
  onClose: () => void;
  onRedeemed: (grant: Grant) => void;
}) {
  const { post } = useApi();
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invalidCode = /[^A-F0-9]/.test(code) || code.length > 12;
  async function redeem(event: FormEvent) {
    event.preventDefault();
    if (busy || invalidCode || code.length !== 12) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await post<MutationResponse<Grant>>(
        'loyalty/grants/' + grant.id + '/redeem',
        { code, ...(note.trim() ? { note: note.trim() } : {}) },
      );
      if (data?.id !== grant.id || data.status !== 'REDEEMED')
        throw new Error('Validation non confirmée. Actualisez la liste.');
      onRedeemed(data);
    } catch (err) {
      setError(getErrorMessage(err, 'Impossible de valider cet avantage.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl" showCloseButton={!busy}>
        <DialogHeader className="text-left">
          <DialogTitle>Valider en salle</DialogTitle>
          <DialogDescription>
            {grant.benefit.name} · {grant.customerName || 'Client'} · •••• {grant.phoneLast4}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={redeem}>
          <fieldset disabled={busy} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="redeem-code">Code présenté par le client</Label>
              <Input
                id="redeem-code"
                autoComplete="off"
                className="font-mono"
                value={code}
                required
                placeholder="12 caractères"
                aria-invalid={invalidCode}
                aria-describedby={invalidCode ? 'invalid-code' : undefined}
                onChange={(event) => {
                  setCode(event.target.value.toUpperCase().replace(/\s+/g, ''));
                  setError('');
                }}
              />
              {invalidCode && (
                <p id="invalid-code" role="alert" className="text-sm text-destructive">
                  Le code contient 12 caractères, des chiffres et des lettres de A à F.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="redeem-note">Note interne (facultatif)</Label>
              <Input
                id="redeem-note"
                value={note}
                maxLength={1000}
                placeholder="Ex. Servi avec l’addition"
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Annuler
              </Button>
              <Button type="submit" disabled={invalidCode || code.length !== 12 || busy}>
                {busy && <Loader2 className="animate-spin" />}Valider le code
              </Button>
            </div>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
