'use client';

import { DateField } from '@/components/ui/date-field';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import { fromZonedInput, toZonedInput } from '@/lib/zoned-time';
import { ApiError } from '@/lib/api-error';
import { getErrorMessage } from '@/types/api';
import { PhotoRightsBox } from './announce/PhotoRights';
import { ReplyAddress } from './ReplyAddress';

export type LaunchableCampaign = {
  id: string;
  name: string;
  audienceCount: number;
  timezone?: string;
  scheduledAt: string | null;
};

/** Mêmes bornes que l'API (`SEND_HOURS`), qui reste seule à décider. */
const SEND_HOURS = { start: 8, end: 20 };

export function recipientsLabel(count: number): string {
  return `${count} destinataire${count > 1 ? 's' : ''}`;
}

export function withinHours(localTime: string): boolean {
  const hour = Number(localTime.slice(11, 13));
  return hour >= SEND_HOURS.start && hour < SEND_HOURS.end;
}

function defaultSchedule(campaign: LaunchableCampaign, timezone: string): string {
  if (campaign.scheduledAt && Date.parse(campaign.scheduledAt) > Date.now()) {
    return toZonedInput(new Date(campaign.scheduledAt), timezone);
  }
  const tomorrow = toZonedInput(new Date(Date.now() + 86_400_000), timezone);
  return `${tomorrow.slice(0, 10)}T10:00`;
}

function scheduleProblem(value: string, timezone: string): string | null {
  const date = fromZonedInput(value, timezone);
  if (!date) return 'Choisissez une date et une heure.';
  if (date.getTime() <= Date.now()) return 'Choisissez une date à venir.';
  if (!withinHours(value)) return 'Les campagnes partent entre 8 h et 20 h.';
  return null;
}

/**
 * Seul point de départ d'une campagne : maintenant ou à une date, après confirmation. À monter avec
 * `key={campaign.id}` : les choix repartent de zéro pour chaque campagne.
 */
export function LaunchCampaignDialog<T extends LaunchableCampaign>({
  campaign,
  onClose,
  onLaunched,
}: {
  campaign: T;
  onClose: () => void;
  onLaunched: (campaign: T) => void;
}) {
  const { get, post } = useApi();
  const timezone = campaign.timezone || 'Europe/Paris';
  const canSendNow = withinHours(toZonedInput(new Date(), timezone));
  const [mode, setMode] = useState<'now' | 'later'>(
    canSendNow && !campaign.scheduledAt ? 'now' : 'later',
  );
  const [scheduledAt, setScheduledAt] = useState(() => defaultSchedule(campaign, timezone));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [needsAddress, setNeedsAddress] = useState(false);
  // Écart avec la carte : le serveur le décrit, le gérant le corrige ou le maintient.
  const [card, setCard] = useState<string | null>(null);

  // Photo pas encore autorisée : la confirmer ici, ou envoyer sans elle.
  const [photo, setPhoto] = useState<{ image?: string; confirmed: boolean }>();

  // Maintenir n'est proposé que tant que l'écart est affiché : changer de date l'efface.
  const keeping = error ? card : null;

  async function launch() {
    const problem = mode === 'later' ? scheduleProblem(scheduledAt, timezone) : null;
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError('');
    const base = `marketing/campaigns/${campaign.id}`;
    const extra = {
      ...(keeping && { keepCard: keeping }),
      ...(photo && { photo: photo.confirmed ? 'confirm' : 'remove' }),
    };
    const keep = Object.keys(extra).length ? extra : undefined;
    try {
      const launched =
        mode === 'now'
          ? await (keep
              ? post<{ data: T }>(`${base}/send`, keep)
              : post<{ data: T }>(`${base}/send`))
          : await post<{ data: T }>(`${base}/schedule`, {
              scheduledAt: fromZonedInput(scheduledAt, timezone)!.toISOString(),
              ...keep,
            });
      onLaunched(launched.data);
      toast.success(mode === 'now' ? 'Campagne en cours d’envoi.' : 'Campagne programmée.');
      onClose();
    } catch (err: unknown) {
      setNeedsAddress(err instanceof ApiError && err.code === 'REPLY_ADDRESS_UNVERIFIED');
      setCard(err instanceof ApiError && err.code === 'CARD_CHECK' ? err.card : null);
      if (err instanceof ApiError && err.code === 'PHOTO_RIGHTS') {
        setPhoto({ confirmed: false });
        // La photo à côté de la case ; sans elle, la question reste posée.
        get<{ data: { photoDataUrl: string | null }[] }>(
          `marketing/studio/creations?photos=${campaign.id}`,
        )
          .then(({ data }) => {
            const image = data?.[0]?.photoDataUrl ?? undefined;
            setPhoto((current) => current && { ...current, image });
          })
          .catch(() => {});
      }
      setError(getErrorMessage(err, 'La campagne n’est pas partie. Réessayez dans un instant.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open || pending ? null : onClose())}>
      <DialogContent className="max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Envoyer « {campaign.name} » ?</DialogTitle>
          <DialogDescription>
            {recipientsLabel(campaign.audienceCount)}, par e-mail. Un envoi commencé ne se rattrape
            pas.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={pending} className="space-y-3 border-0 p-0 text-sm">
          <legend className="sr-only">Quand envoyer</legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 transition-all duration-200 has-[:checked]:border-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
            <input
              type="radio"
              name="launch-mode"
              className="h-4 w-4 accent-primary"
              checked={mode === 'now'}
              disabled={!canSendNow}
              onChange={() => setMode('now')}
            />
            {canSendNow ? 'Maintenant' : 'Maintenant (possible entre 8 h et 20 h)'}
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 transition-all duration-200 has-[:checked]:border-primary">
            <input
              type="radio"
              name="launch-mode"
              className="h-4 w-4 accent-primary"
              checked={mode === 'later'}
              onChange={() => setMode('later')}
            />
            À une date choisie
          </label>
          {mode === 'later' && (
            <label className="block space-y-1 font-medium">
              Date et heure
              <DateField
                clearable
                withTime
                value={scheduledAt}
                min={toZonedInput(new Date(), timezone)}
                onChange={(next) => {
                  setScheduledAt(next);
                  setError('');
                }}
              />
              {timezone !== 'Europe/Paris' && (
                <span className="block text-xs font-normal text-muted-foreground">
                  Heure locale ({timezone.split('/').pop()?.replaceAll('_', ' ')})
                </span>
              )}
            </label>
          )}
        </fieldset>
        {photo && (
          <PhotoRightsBox
            photo={photo.image}
            checked={photo.confirmed}
            disabled={pending}
            note="Sans cela, l’annonce part sans photo."
            onCheck={(confirmed) => {
              setPhoto({ ...photo, confirmed });
              setError('');
            }}
          />
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {needsAddress && (
          <ReplyAddress
            variant="needed"
            onConfirmed={() => {
              setNeedsAddress(false);
              setError('');
            }}
          />
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            variant="outline"
            onClick={onClose}
            disabled={pending}
            className="transition-all duration-200"
          >
            Fermer
          </Button>
          <Button
            onClick={() => void launch()}
            disabled={pending || needsAddress}
            className="transition-all duration-200"
          >
            {pending
              ? 'Un instant…'
              : keeping
                ? `Maintenir et ${mode === 'now' ? 'envoyer' : 'programmer'}`
                : photo?.confirmed
                  ? `Confirmer et ${mode === 'now' ? 'envoyer' : 'programmer'}`
                  : `${mode === 'now' ? 'Envoyer' : 'Programmer'}${photo ? ' sans photo' : ''}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
