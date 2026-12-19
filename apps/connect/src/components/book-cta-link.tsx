'use client';

/**
 * Suppernote Connect — BookCtaLink component.
 *
 * Wrapper autour de <Link> qui tracke le clic sur le CTA "Réserver"
 * via fetch fire-and-forget vers /public/analytics/events.
 *
 * Server-rendered comme un <Link>, hydrate en client component.
 */

import Link from 'next/link';
import { trackBookCta } from '@/lib/tracking';
import type { ReactNode, MouseEventHandler } from 'react';

type Props = {
  href: string;
  restaurantId: string;
  restaurantSlug: string;
  source?: string;
  /** false pour le parcours d'essai de l'onboarding : le clic n'est pas compté. */
  track?: boolean;
  className?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  children: ReactNode;
};

export function BookCtaLink({
  href,
  restaurantId,
  restaurantSlug,
  source,
  track = true,
  className,
  onClick,
  children,
}: Props) {
  return (
    <Link
      href={href}
      className={className}
      onClick={(event) => {
        onClick?.(event);
        if (track) trackBookCta({ restaurantId, restaurantSlug, source });
      }}
    >
      {children}
    </Link>
  );
}
