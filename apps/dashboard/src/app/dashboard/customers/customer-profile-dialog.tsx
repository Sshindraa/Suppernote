'use client';

import { useState, type FormEvent } from 'react';
import { isValidE164Phone, normalizePhone } from '@suppernote/shared';
import { Pencil, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApi } from '@/lib/api';
import { ApiError } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';

export type EditableCustomer = {
  id: string;
  name: string | null;
  phone: string;
  emailNormalized: string | null;
  notes: string | null;
  birthDay: number | null;
  birthMonth: number | null;
  updatedAt: string;
};

type Props = {
  customer?: EditableCustomer;
  canWriteNotes: boolean;
  onSaved: (id: string) => void;
};

const conflictMessages: Record<string, string> = {
  PHONE_CONFLICT:
    'Ce numéro est déjà associé à une autre fiche. Recherchez le client par téléphone.',
  EMAIL_CONFLICT: 'Cette adresse e-mail est déjà associée à une autre fiche.',
  STALE_PROFILE: 'La fiche a été modifiée entre-temps. Actualisez la page avant de recommencer.',
};

export function CustomerProfileDialog({ customer, canWriteNotes, onSaved }: Props) {
  const { post, patch } = useApi();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Le modèle conserve le nom complet. Ne pas réécrire les noms historiques sans correction explicite.
  const [firstName, ...rest] = (customer?.name ?? '').split(' ');
  const lastName = rest.join(' ');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const read = (key: string) => String(form.get(key) ?? '').trim();
    const name = [read('firstName'), read('lastName')].filter(Boolean).join(' ');
    const phone = normalizePhone(read('phone'));
    const email = read('email').toLowerCase() || null;
    const birthDay = Number(read('birthDay')) || null;
    const birthMonth = Number(read('birthMonth')) || null;
    if (!/^[+\d\s().-]+$/.test(read('phone')) || !isValidE164Phone(phone))
      return setError('Vérifiez le numéro de téléphone et son indicatif.');
    if (name.length > 100)
      return setError('Le prénom et le nom ensemble sont limités à 100 caractères.');
    if (
      (birthDay || birthMonth) &&
      (!birthMonth || !birthDay || birthDay > new Date(Date.UTC(2000, birthMonth, 0)).getUTCDate())
    )
      return setError('Indiquez un jour et un mois valides pour l’anniversaire.');
    const data = {
      ...(!customer || phone !== normalizePhone(customer.phone) ? { phone } : {}),
      ...(firstName !== read('firstName') || lastName !== read('lastName')
        ? { name: name || null }
        : {}),
      ...(email !== (customer?.emailNormalized ?? null) ? { email } : {}),
      ...(birthDay !== (customer?.birthDay ?? null) || birthMonth !== (customer?.birthMonth ?? null)
        ? { birthDay, birthMonth }
        : {}),
      ...(canWriteNotes && read('notes') !== (customer?.notes ?? '').trim()
        ? { notes: read('notes') }
        : {}),
    };
    setSaving(true);
    setError('');
    try {
      type Response = { data: { id: string } };
      const result = customer
        ? await patch<Response>('crm/customers/' + customer.id, {
            ...data,
            updatedAt: customer.updatedAt,
          })
        : await post<Response>('crm/customers', data);
      setOpen(false);
      onSaved(result.data.id);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? (conflictMessages[err.code ?? ''] ??
              'Conflit de coordonnées. Vérifiez le téléphone et l’adresse e-mail avant de recommencer.')
          : getErrorMessage(err, 'Impossible d’enregistrer la fiche.'),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!saving) {
          setError('');
          setOpen(value);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant={customer ? 'outline' : 'default'}
          className="transition-all duration-200"
        >
          {customer ? (
            <>
              <Pencil size={14} />
              Modifier
            </>
          ) : (
            <>
              <UserPlus size={14} />
              Ajouter un client
            </>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{customer ? 'Modifier la fiche' : 'Ajouter un client'}</DialogTitle>
          <DialogDescription>
            Seul le téléphone est obligatoire. Gérez les allergies et les préférences dans l’onglet
            Préférences de la fiche.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} autoComplete="off" className="space-y-4">
          <fieldset disabled={saving} className="grid min-w-0 grid-cols-2 gap-4">
            <Label className="grid gap-2">
              Prénom
              <Input name="firstName" defaultValue={firstName} maxLength={100} />
            </Label>
            <Label className="grid gap-2">
              Nom
              <Input name="lastName" defaultValue={lastName} maxLength={100} />
            </Label>
            <Label className="col-span-2 grid gap-2">
              Téléphone
              <Input
                required
                type="tel"
                name="phone"
                defaultValue={customer?.phone}
                maxLength={40}
              />
            </Label>
            <Label className="col-span-2 grid gap-2">
              E-mail
              <Input
                type="email"
                name="email"
                defaultValue={customer?.emailNormalized ?? ''}
                maxLength={320}
              />
            </Label>
            <Label className="grid gap-2">
              Anniversaire · jour
              <Input
                name="birthDay"
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                defaultValue={customer?.birthDay ?? ''}
              />
            </Label>
            <Label className="grid gap-2">
              Anniversaire · mois
              <Input
                name="birthMonth"
                type="number"
                inputMode="numeric"
                min={1}
                max={12}
                defaultValue={customer?.birthMonth ?? ''}
              />
            </Label>
            {canWriteNotes ? (
              <Label className="col-span-2 grid gap-2">
                Notes internes
                <textarea
                  name="notes"
                  defaultValue={customer?.notes ?? ''}
                  maxLength={500}
                  rows={3}
                  className="rounded-lg border border-input bg-background px-3 py-2 text-base transition-all duration-200 md:text-sm"
                />
              </Label>
            ) : null}
          </fieldset>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setOpen(false)}
            >
              Annuler
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
