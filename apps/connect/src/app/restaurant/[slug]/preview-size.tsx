'use client';

import { useEffect } from 'react';

// Seule la hauteur est transmise. Le tableau de bord fait défiler un aperçu non interactif.
export function PreviewSize({ dashboard }: { dashboard: string }) {
  useEffect(() => {
    if (!dashboard || window.parent === window) return;
    function reportSize() {
      window.parent.postMessage(
        { type: 'connect:preview-size', height: document.body.scrollHeight },
        dashboard,
      );
    }
    reportSize();
    const observer = new ResizeObserver(reportSize);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, [dashboard]);
  return null;
}
