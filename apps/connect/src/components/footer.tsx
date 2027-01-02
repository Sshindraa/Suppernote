'use client';

/**
 * Suppernote Connect — Footer client.
 *
 * Masqué sur les pages /widget/* car l'iframe embarqué ne doit pas
 * afficher le pied de page global (spécification widget embed).
 */

import { usePathname } from 'next/navigation';

export function Footer() {
  const pathname = usePathname();
  // L'inscription aux nouvelles appartient au restaurant : pas de pied de page Suppernote.
  if (pathname?.startsWith('/widget/') || pathname?.endsWith('/nouvelles')) return null;
  // Même bleu nuit que la page au-dessus.
  const night = pathname === '/mes-donnees';

  return (
    <footer
      className={`${night ? 'suppernote-night ' : ''}border-t border-border bg-background px-6 py-8 text-center text-sm text-muted-foreground`}
    >
      <p>
        Suppernote — Réservation en ligne pour restaurants ·{' '}
        <a
          href="/privacy"
          className="text-foreground underline transition-all duration-200 hover:text-blue"
        >
          Politique de confidentialité
        </a>{' '}
        ·{' '}
        <a
          href="/mes-donnees"
          className="text-foreground underline transition-all duration-200 hover:text-blue"
        >
          Gérer mes données
        </a>
      </p>
    </footer>
  );
}
