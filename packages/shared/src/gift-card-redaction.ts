/** Masque les codes portés par les URL de cartes et de cagnottes, y compris dans un texte. */
export function redactGiftCardUrls(value: string): string {
  return value.replace(
    /(\/(?:public\/(?:v1\/)?gift-cards\/(?:crowdfunding\/)?|gift-card\/))([^/?#\s"']+)/gi,
    (match, prefix: string, segment: string) => {
      if (/\/gift-cards\/$/i.test(prefix) && /^crowdfunding$/i.test(segment)) {
        return match;
      }
      return `${prefix}[REDACTED]`;
    },
  );
}

/** Nettoie aussi les URLs imbriquées dans les événements et breadcrumbs Sentry. */
export function redactGiftCardEvent<T>(value: T): T {
  const meta = (value as { sdkProcessingMetadata?: Record<string, unknown> } | null)
    ?.sdkProcessingMetadata;
  if (!meta) return redact(value);
  // Ces métadonnées portent les scopes du SDK (objets internes, jamais envoyés) : on les rend
  // intactes. Seul le contexte d'échantillonnage part avec l'événement, donc on le masque.
  const { event, dsc } = redact({
    event: { ...value, sdkProcessingMetadata: undefined },
    dsc: meta.dynamicSamplingContext,
  });
  return { ...event, sdkProcessingMetadata: { ...meta, dynamicSamplingContext: dsc } } as T;
}

function redact<T>(value: T): T {
  const seen = new WeakSet<object>();
  const copies = new WeakMap<object, unknown>();
  const codes = new Set<string>();
  const collect = (item: unknown): void => {
    if (typeof item === 'string') {
      item.replace(
        /\/(?:public\/(?:v1\/)?gift-cards\/(?:crowdfunding\/)?|gift-card\/)([^/?#\s"']+)/gi,
        (match, code: string) => {
          if (redactGiftCardUrls(match) !== match) {
            codes.add(code);
            try {
              codes.add(decodeURIComponent(code));
            } catch {
              /* Invalid encoding stays masked in the URL. */
            }
          }
          return match;
        },
      );
    } else if (item && typeof item === 'object' && !seen.has(item)) {
      seen.add(item);
      Object.values(item).forEach(collect);
    }
  };
  const clean = (item: unknown): unknown => {
    if (typeof item === 'string') {
      let result = redactGiftCardUrls(item);
      for (const code of codes) {
        const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        result = result.replace(
          new RegExp(`(?<![a-zA-Z0-9])${escaped}(?![a-zA-Z0-9])`, 'g'),
          '[REDACTED]',
        );
      }
      return result;
    }
    if (!item || typeof item !== 'object') return item;
    if (copies.has(item)) return copies.get(item);
    // La copie est enregistrée avant ses enfants, pour qu'un cycle retombe dessus.
    const copy: Record<string, unknown> = (Array.isArray(item) ? [] : {}) as Record<
      string,
      unknown
    >;
    copies.set(item, copy);
    for (const [key, child] of Object.entries(item)) copy[key] = clean(child);
    return copy;
  };
  collect(value);
  return clean(value) as T;
}
