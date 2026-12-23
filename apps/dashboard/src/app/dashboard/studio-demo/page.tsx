import { notFound } from 'next/navigation';
import StudioDemo from '@/features/studio/StudioDemo';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Suppernote — Studio (démonstration locale)',
  robots: { index: false, follow: false },
};

/**
 * Banc de démonstration local uniquement : accessible en développement, indisponible en
 * production. Aucune entrée de navigation, aucune écriture, aucun appel fournisseur.
 */
export default function StudioDemoPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <StudioDemo />;
}
