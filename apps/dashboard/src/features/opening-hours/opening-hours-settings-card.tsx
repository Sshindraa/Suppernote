'use client';

import { DateField } from '@/components/ui/date-field';
import { useState } from 'react';
import Link from 'next/link';
import { Loader2, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useApi } from '@/lib/api';
import { getErrorMessage, type Restaurant, type RestaurantClosure } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InfoTip } from '@/components/InfoTip';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ChoiceSelect } from '@/features/onboarding/choice-select';
import { HoursEditor } from '@/features/onboarding/steps/HoursEditor';
import {
  DEFAULT_DURATION,
  DURATIONS,
  durationLabel,
  firstPositive,
} from '@/features/onboarding/steps/floor-config';
import { useSiteSelection } from '@/features/sites/site-context';
import { cn } from '@/lib/utils';

type Conflict = { startDate: string; endDate: string; count: number };

const interactive = 'transition-all duration-200';

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}

export function closurePeriod(closure: RestaurantClosure): string {
  return closure.startDate === closure.endDate
    ? formatDate(closure.startDate)
    : `du ${formatDate(closure.startDate)} au ${formatDate(closure.endDate)}`;
}

/**
 * Horaires d'ouverture, durée d'un repas et fermetures exceptionnelles, modifiables après
 * l'activation. L'API contrôle les rôles ; la lecture seule voit les champs sans pouvoir enregistrer.
 */
export function OpeningHoursSettingsCard({
  restaurant,
  onSaved,
}: {
  restaurant: Restaurant | null;
  onSaved: (patch: Partial<Restaurant>) => void;
}) {
  const { patch, orgId } = useApi();
  const { activeSite } = useSiteSelection();
  const readOnly = activeSite?.role === 'READ_ONLY';

  const specials = (restaurant?.exposureSettings?.capacitySpecials ?? {}) as Record<
    string,
    unknown
  >;
  const savedDuration =
    firstPositive(
      specials.serviceDurationMinutes,
      specials.defaultServiceDurationMinutes,
      specials.serviceDuration,
    ) ?? DEFAULT_DURATION;
  const [duration, setDuration] = useState<number | null>(null);
  const shownDuration = duration ?? savedDuration;
  const [savingDuration, setSavingDuration] = useState(false);
  const [durationError, setDurationError] = useState('');

  const timeZone = restaurant?.timezone ?? 'Europe/Paris';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  // Les fermetures passées n'ont plus d'effet : on ne les affiche ni ne les renvoie.
  const closures = (restaurant?.closures ?? []).filter((closure) => closure.endDate >= today);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [label, setLabel] = useState('');
  const [savingClosures, setSavingClosures] = useState(false);
  const [closureError, setClosureError] = useState('');
  const [conflicts, setConflicts] = useState<Conflict[]>([]);

  if (!restaurant) {
    return (
      <Card id="settings-hours" className="suppernote-card scroll-mt-24">
        <CardHeader>
          <Skeleton className="h-5 w-48" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </CardContent>
      </Card>
    );
  }

  const durationOptions = DURATIONS.includes(savedDuration)
    ? DURATIONS
    : [...DURATIONS, savedDuration].sort((a, b) => a - b);

  async function saveDuration() {
    if (duration == null || !restaurant) return;
    setSavingDuration(true);
    setDurationError('');
    try {
      await patch(`restaurants/${orgId}`, {
        capacitySpecials: { serviceDurationMinutes: duration },
      });
      onSaved({
        exposureSettings: {
          ...restaurant.exposureSettings,
          capacitySpecials: { ...specials, serviceDurationMinutes: duration },
        } as Restaurant['exposureSettings'],
      });
      setDuration(null);
      toast.success('Durée d’un repas enregistrée.');
    } catch (err) {
      setDurationError(getErrorMessage(err, 'La durée n’a pas pu être enregistrée. Réessayez.'));
    } finally {
      setSavingDuration(false);
    }
  }

  async function saveClosures(next: RestaurantClosure[]) {
    setSavingClosures(true);
    setClosureError('');
    try {
      const response = await patch<{
        closures?: RestaurantClosure[];
        closureConflicts?: Conflict[];
      }>(`restaurants/${orgId}`, { closures: next });
      onSaved({ closures: response?.closures ?? next });
      setConflicts(response?.closureConflicts ?? []);
      return true;
    } catch (err) {
      setClosureError(getErrorMessage(err, 'La fermeture n’a pas pu être enregistrée. Réessayez.'));
      return false;
    } finally {
      setSavingClosures(false);
    }
  }

  async function addClosure() {
    const end = endDate || startDate;
    if (!startDate) return setClosureError('Choisissez la date de fermeture.');
    if (end < startDate) return setClosureError('La fin doit suivre le début.');
    const entry: RestaurantClosure = { startDate, endDate: end, label: label.trim() || null };
    if (await saveClosures([...closures, entry])) {
      setStartDate('');
      setEndDate('');
      setLabel('');
      toast.success('Fermeture ajoutée : aucune réservation ne sera plus acceptée ces jours-là.');
    }
  }

  async function removeClosure(target: RestaurantClosure) {
    if (
      await saveClosures(
        closures.filter((c) => !(c.startDate === target.startDate && c.endDate === target.endDate)),
      )
    ) {
      toast.success('Fermeture supprimée.');
    }
  }

  return (
    <Card id="settings-hours" className="suppernote-card scroll-mt-24">
      <CardHeader>
        <CardTitle className="text-lg">Horaires et fermetures</CardTitle>
      </CardHeader>
      <CardContent className="space-y-10">
        <section aria-labelledby="hours-heading" className="space-y-4">
          <h3 id="hours-heading" className="text-base font-semibold">
            Horaires d’ouverture
          </h3>
          <fieldset disabled={readOnly} className="min-w-0 border-0 p-0">
            <HoursEditor
              formId="settings-hours-form"
              openingHours={restaurant.openingHours}
              preconfirmed
              onSubmit={async (hours) => {
                await patch(`restaurants/${orgId}`, { openingHours: hours });
                onSaved({ openingHours: hours as Restaurant['openingHours'] });
                toast.success('Horaires enregistrés.');
              }}
              renderSubmit={({ saving, disabled }) => (
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    form="settings-hours-form"
                    disabled={saving || disabled || readOnly}
                    className={cn('rounded-full', interactive)}
                  >
                    {saving && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                    Enregistrer les horaires
                  </Button>
                </div>
              )}
            />
          </fieldset>
        </section>

        <section aria-labelledby="duration-heading" className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 id="duration-heading" className="text-base font-semibold">
              Durée d’un repas
            </h3>
            <InfoTip label="À propos de la durée d’un repas">
              Une table reste occupée ce temps-là après l’arrivée du client. Elle sert à calculer
              les créneaux disponibles.
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-40">
              <ChoiceSelect
                label="Durée d’un repas"
                value={String(shownDuration)}
                options={durationOptions.map((value) => ({
                  value: String(value),
                  label: durationLabel(value),
                }))}
                onChange={(value) => setDuration(Number(value))}
              />
            </div>
            <Button
              type="button"
              onClick={saveDuration}
              disabled={
                readOnly || savingDuration || duration == null || duration === savedDuration
              }
              className={cn('rounded-full', interactive)}
            >
              {savingDuration && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
              Enregistrer la durée
            </Button>
          </div>
          {durationError && (
            <p role="alert" className="text-sm text-destructive">
              {durationError}
            </p>
          )}
        </section>

        <section aria-labelledby="closures-heading" className="space-y-4">
          <div className="flex items-center gap-2">
            <h3 id="closures-heading" className="text-base font-semibold">
              Fermetures exceptionnelles
            </h3>
            <InfoTip label="À propos des fermetures exceptionnelles">
              Une date ou une période où le restaurant est fermé toute la journée (congés, jour
              férié, privatisation). Aucune réservation n’est acceptée ces jours-là, par téléphone,
              en ligne ou par l’équipe, et l’agent vocal le sait. Les réservations déjà prises ne
              sont ni annulées ni prévenues : à vous de les contacter.
            </InfoTip>
          </div>

          {conflicts.length > 0 && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-border bg-muted/40 p-4 text-sm"
            >
              <p className="flex items-center gap-2 font-medium">
                <TriangleAlert size={16} aria-hidden="true" />
                Des réservations existent déjà sur ces dates
              </p>
              <ul className="space-y-1">
                {conflicts.map((conflict) => (
                  <li key={`${conflict.startDate}:${conflict.endDate}`}>
                    {closurePeriod(conflict)} : {conflict.count} réservation
                    {conflict.count > 1 ? 's' : ''} active{conflict.count > 1 ? 's' : ''}.{' '}
                    <Link
                      href={`/dashboard/reservations?date=${conflict.startDate}`}
                      className="font-medium underline underline-offset-4"
                    >
                      Ouvrir le carnet
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                Rien n’a été annulé et aucun client n’a été contacté.
              </p>
            </div>
          )}

          {closures.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              Aucune fermeture prévue.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {closures.map((closure) => (
                <li
                  key={`${closure.startDate}:${closure.endDate}`}
                  className="flex items-center justify-between gap-3 p-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{closurePeriod(closure)}</p>
                    {closure.label && (
                      <p className="truncate text-sm text-muted-foreground">{closure.label}</p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => removeClosure(closure)}
                    disabled={readOnly || savingClosures}
                    aria-label={`Supprimer la fermeture ${closurePeriod(closure)}`}
                    className={cn('text-muted-foreground', interactive)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm font-medium">
              Du
              <DateField
                clearable
                value={startDate}
                min={today}
                disabled={readOnly}
                onChange={(next) => setStartDate(next)}
              />
            </label>
            <label className="space-y-1 text-sm font-medium">
              Au (facultatif)
              <DateField
                clearable
                value={endDate}
                min={startDate || today}
                disabled={readOnly}
                onChange={(next) => setEndDate(next)}
              />
            </label>
            <label className="space-y-1 text-sm font-medium sm:col-span-2">
              Libellé (facultatif)
              <Input
                value={label}
                maxLength={80}
                placeholder="Congés d’été"
                disabled={readOnly}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
          </div>
          {closureError && (
            <p role="alert" className="text-sm text-destructive">
              {closureError}
            </p>
          )}
          <Button
            type="button"
            onClick={addClosure}
            disabled={readOnly || savingClosures}
            className={cn('rounded-full', interactive)}
          >
            {savingClosures && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            Ajouter la fermeture
          </Button>
        </section>
      </CardContent>
    </Card>
  );
}
