'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useApi } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DataFetchError } from '@/components/DataFetchError';
import { Skeleton } from '@/components/ui/skeleton';
import { ConnectIdentityStep } from '@/features/onboarding/steps/ConnectIdentityStep';
import {
  PracticalFields,
  buildPracticalChanges,
  initialPracticalInfo,
  isHttpUrl,
  missingPracticalQuestions,
} from '@/features/onboarding/steps/PracticalFields';
import type {
  OnboardingRestaurant,
  OnboardingState,
  PracticalInfo,
} from '@/features/onboarding/types';

export function RestaurantProfileCard() {
  const { get, orgId } = useApi();
  const [restaurant, setRestaurant] = useState<OnboardingRestaurant | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(false);
    try {
      const data = await get<OnboardingState>('restaurant/onboarding');
      setRestaurant(data.restaurant);
    } catch {
      setRestaurant(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [get, orgId]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card className="suppernote-card">
      <CardHeader>
        <CardTitle className="text-lg">Fiche du restaurant</CardTitle>
      </CardHeader>
      <CardContent className="space-y-8">
        {loading ? (
          <Skeleton className="h-32 w-full" />
        ) : error || !restaurant ? (
          <DataFetchError
            message="Impossible de charger votre fiche restaurant."
            onRetry={() => void load()}
          />
        ) : (
          <>
            <ConnectIdentityStep
              settingsRestaurant={restaurant}
              onComplete={() => {}}
              onSettingsSaved={(fields) =>
                setRestaurant((current) => (current ? { ...current, ...fields } : current))
              }
            />
            <PracticalSettings
              restaurant={restaurant}
              onSaved={(fields) =>
                setRestaurant((current) => (current ? { ...current, ...fields } : current))
              }
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PracticalSettings({
  restaurant,
  onSaved,
}: {
  restaurant: OnboardingRestaurant;
  onSaved: (fields: Partial<OnboardingRestaurant>) => void;
}) {
  const { put } = useApi();
  const [initial, setInitial] = useState(() =>
    initialPracticalInfo(restaurant.practicalInfo, restaurant.ambiance),
  );
  const [info, setInfo] = useState<PracticalInfo>(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [showMissing, setShowMissing] = useState(false);
  const menuInvalid = Boolean(info.menuUrl?.trim()) && !isHttpUrl(info.menuUrl!.trim());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaved(false);
    if (missingPracticalQuestions(info).length) {
      setShowMissing(true);
      setError('Répondez aux six questions pratiques avant d’enregistrer.');
      return;
    }
    if (menuInvalid) {
      setError(
        'Saisissez une adresse de menu complète, par exemple https://monrestaurant.fr/menu.',
      );
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await put<{ practicalInfo: PracticalInfo; ambiance: string[] }>(
        'restaurant/onboarding/practical',
        { practicalInfo: buildPracticalChanges(initial, info) },
      );
      setInitial(initialPracticalInfo(response.practicalInfo, response.ambiance));
      onSaved(response);
      setSaved(true);
    } catch {
      setError(
        'La sauvegarde des informations pratiques a échoué. Vos réponses sont conservées, réessayez.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <h3 className="text-base font-semibold">Informations pratiques</h3>
      <p className="text-sm text-muted-foreground">
        Utilisées par Léa au téléphone ; seules certaines apparaissent sur votre page publique.
      </p>
      <PracticalFields
        info={info}
        dietary={[]}
        hideDietary
        menuUrlInvalid={menuInvalid}
        showMissing={showMissing}
        onToggleDietary={() => {}}
        onChange={(key, value) => {
          setInfo((current) => ({ ...current, [key]: value }));
          setSaved(false);
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={saving} className="transition-all duration-200">
          {saving ? 'Enregistrement…' : 'Enregistrer les informations pratiques'}
        </Button>
        {saved && (
          <span role="status" className="text-sm text-primary">
            Informations pratiques enregistrées.
          </span>
        )}
      </div>
    </form>
  );
}
