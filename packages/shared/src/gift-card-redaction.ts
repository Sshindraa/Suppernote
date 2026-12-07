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
    } else if (item && typeof item === 'object') {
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
    if (Array.isArray(item)) return item.map(clean);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, clean(child)]));
    }
    return item;
  };
  collect(value);
  return clean(value) as T;
}
