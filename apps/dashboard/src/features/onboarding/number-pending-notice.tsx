'use client';

import Link from 'next/link';
import { Phone } from 'lucide-react';
import { useOnboarding } from './onboarding-provider';
import { isDashboardOpen } from './types';

/** Espace ouvert avant l'attribution du numéro : dire ce qui manque et où le reprendre. */
export function NumberPendingNotice() {
  const { state } = useOnboarding();
  if (!state || state.restaurant?.phoneAssigned !== false) return null;
  // Avant paiement, rien n'est en attente : pas de bandeau à chaque page pendant l'essai.
  if (state.restaurant.numberAfterPayment) return null;
  if (!isDashboardOpen(state.steps, false)) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-col items-start gap-2 rounded-2xl border border-border bg-card p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="flex items-center gap-2">
        <Phone size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        Votre numéro Suppernote est en préparation : le téléphone s’activera dès qu’il sera
        attribué.
      </span>
      <Link
        href="/onboarding?step=phone"
        className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-medium transition-all duration-200 hover:bg-accent"
      >
        Voir le téléphone
      </Link>
    </div>
  );
}
