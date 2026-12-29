'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Cake, CalendarDays, HeartPulse, Leaf, Star, UserX } from 'lucide-react';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import type { ServiceCard, ServiceCardBadge } from '@/types/api';

/** Same maximum as the service-card API. */
const MAX_IDS_PER_REQUEST = 200;
// Le proxy public peut rejeter les URL longues avant d’atteindre la limite de l’API.
const MAX_RESERVATION_IDS_LENGTH = 2_800;

export interface ServiceCardsState {
  cards: Map<string, ServiceCard>;
  loading: boolean;
  unavailable: Set<string>;
}

export function useServiceCards(reservationIds: string[], revision = 0): ServiceCardsState {
  const { get, orgId } = useApi();
  const key = orgId ? [...new Set(reservationIds)].sort().join(',') : '';
  const [result, setResult] = useState<
    (ServiceCardsState & { key: string; orgId?: string }) | null
  >(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const ids = key.split(',');
    const batches: string[][] = [];
    let batch: string[] = [];
    let length = 0;
    for (const id of ids) {
      if (
        batch.length === MAX_IDS_PER_REQUEST ||
        length + id.length + 1 > MAX_RESERVATION_IDS_LENGTH
      ) {
        batches.push(batch);
        batch = [];
        length = 0;
      }
      batch.push(id);
      length += id.length + 1;
    }
    batches.push(batch);
    void Promise.allSettled(
      batches.map((batch) =>
        get<{ data: ServiceCard[] }>(`customers/service-cards?reservationIds=${batch.join(',')}`, {
          signal: controller.signal,
        }),
      ),
    ).then((responses) => {
      if (controller.signal.aborted) return;
      setResult((previous) => {
        const cards = new Map<string, ServiceCard>();
        const unavailable = new Set<string>();
        responses.forEach((response, i) => {
          const batchCards = new Map(
            (response.status === 'fulfilled' && Array.isArray(response.value?.data)
              ? response.value.data
              : []
            ).map((card) => [card.reservationId, card]),
          );
          for (const id of batches[i]) {
            const card = batchCards.get(id);
            if (card) {
              cards.set(id, card);
            } else {
              unavailable.add(id);
              // L’alerte connue reste visible si sa nouvelle lecture échoue.
              const prior = previous?.orgId === orgId ? previous?.cards.get(id) : undefined;
              if (prior) cards.set(id, prior);
            }
          }
        });
        return { key, orgId, cards, unavailable, loading: false };
      });
    });
    return () => controller.abort();
  }, [get, key, orgId, revision]);

  if (!key || !result || result.orgId !== orgId) {
    return { cards: new Map(), loading: Boolean(key), unavailable: new Set() };
  }
  return { cards: result.cards, loading: result.key !== key, unavailable: result.unavailable };
}

const BADGE_STYLES: Record<ServiceCardBadge['kind'], string> = {
  regular: 'border-brand/30 bg-brand/10 text-foreground',
  books_often: 'border-border bg-muted text-foreground',
  allergy: 'border-destructive/40 bg-destructive/10 text-destructive',
  diet: 'border-success/40 bg-success/10 text-foreground',
  accessibility: 'border-border bg-muted text-foreground',
  occasion: 'border-warning/40 bg-warning/10 text-foreground',
  no_show_risk: 'border-warning/50 bg-warning/15 text-foreground',
};

const BADGE_ICONS: Record<ServiceCardBadge['kind'], typeof Star> = {
  regular: Star,
  books_often: CalendarDays,
  allergy: AlertTriangle,
  diet: Leaf,
  accessibility: HeartPulse,
  occasion: Cake,
  no_show_risk: UserX,
};

export function ServiceCardBadges({
  reservationId,
  state,
  className,
}: {
  reservationId: string;
  state: ServiceCardsState;
  className?: string;
}) {
  const card = state.cards.get(reservationId);
  const unavailable = state.unavailable.has(reservationId);
  if (state.loading && !card && !unavailable) {
    return <Skeleton className={cn('h-5 w-24 rounded-full', className)} aria-hidden />;
  }
  if (!unavailable) {
    return <ServiceBadgeList badges={card?.badges ?? []} className={className} />;
  }
  return (
    <div className={cn('space-y-1', className)}>
      <ServiceBadgeList badges={card?.badges ?? []} />
      <span className="text-xs text-muted-foreground">Fiche indisponible</span>
    </div>
  );
}

export function ServiceBadgeList({
  badges,
  className,
}: {
  badges: ServiceCardBadge[];
  className?: string;
}) {
  if (badges.length === 0) return null;
  return (
    <ul className={cn('flex flex-wrap gap-1', className)} aria-label="Fiche de service">
      {badges.map((badge) => {
        const Icon = BADGE_ICONS[badge.kind];
        return (
          <li
            key={`${badge.kind}-${badge.label}`}
            title={badge.detail}
            className={cn(
              'inline-flex max-w-full items-center gap-1 rounded-xl border px-2 py-0.5 text-xs font-medium transition-all duration-200',
              BADGE_STYLES[badge.kind],
            )}
          >
            <Icon size={12} aria-hidden className="shrink-0" />
            <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
              <span>{badge.label}</span>
              <span className={badge.kind === 'allergy' ? 'block font-normal' : 'sr-only'}>
                {badge.detail}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
