'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { DataFetchError } from '@/components/DataFetchError';
import { OnboardingLockBanner } from '@/features/onboarding/onboarding-guard';
import { getErrorMessage } from '@/types/api';
import { WidgetSetup } from '@/features/widget/WidgetSetup';

type ConnectSettings = {
  restaurantId: string;
  slug: string | null;
  name: string;
  connectPublished: boolean;
  websiteUrl?: string | null;
};

export default function WidgetIntegrationPage() {
  const { get, post, orgId } = useApi();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    orgId: string;
    settings?: ConnectSettings | null;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    get<ConnectSettings>(`restaurants/${orgId}/connect`).then(
      (settings) => {
        if (!cancelled) setResult({ orgId, settings });
      },
      (err: unknown) => {
        if (!cancelled)
          setResult({
            orgId,
            error: getErrorMessage(err, 'Impossible de charger la configuration du widget.'),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [orgId, get, attempt]);

  if (!orgId) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          Sélectionnez un restaurant pour configurer le widget.
        </CardContent>
      </Card>
    );
  }

  const loading = result?.orgId !== orgId;
  const settings = !loading ? result?.settings : null;
  const publishedSlug = settings?.connectPublished && settings.slug;
  return (
    <div className="space-y-4">
      <OnboardingLockBanner task="connect-identity" />
      {!publishedSlug && (
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Réservations en ligne</h1>
      )}

      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      ) : result?.error ? (
        <DataFetchError
          message={result.error}
          onRetry={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
          retrying={loading}
        />
      ) : !settings ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            Aucune donnée disponible pour ce restaurant.
          </CardContent>
        </Card>
      ) : !publishedSlug ? (
        <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
          <p>Publiez votre page Connect pour activer la réservation en ligne.</p>
          <Button asChild>
            <Link href="/dashboard/connect">
              Configurer Connect <ArrowRight aria-hidden />
            </Link>
          </Button>
        </Card>
      ) : (
        <WidgetSetup
          key={settings.restaurantId}
          restaurantId={settings.restaurantId}
          name={settings.name}
          slug={publishedSlug}
          websiteUrl={settings.websiteUrl}
          api={{ get, post }}
        />
      )}
    </div>
  );
}
