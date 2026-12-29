/**
 * Ce qu'on relève sur le site officiel du restaurant : sa couleur de thème et sa police de titres.
 * La page est une donnée non fiable : seuls une couleur `#rrggbb` et un nom de police borné en sortent,
 * jamais un texte, une consigne ni une image. Lecture SSRF-sûre (voir safe-fetch.ts).
 */
import { fetchSitePage, parseSiteUrl } from '../../connect/embed-check/safe-fetch';

export type SiteObservation = {
  url: string;
  observedAt: string;
  read: boolean;
  themeColor?: string;
  headingFont?: { name: string; kind: 'serif' | 'sans' };
};

/** Leurs couleurs et polices sont les leurs, pas celles du restaurant. */
const PLATFORMS =
  /(^|\.)(facebook|instagram|tripadvisor|thefork|lafourchette|google|goo|ubereats|deliveroo|linktr|zenchef|sevenrooms|wixsite)\.[a-z.]+$/i;
const SERIFS =
  /^(Playfair|Cormorant|Lora|EB Garamond|Garamond|Merriweather|Libre Baskerville|Libre Caslon|DM Serif|Crimson|Instrument Serif|Fraunces|PT Serif|Noto Serif|Bodoni|Spectral)/i;
/** Polices d'interface chargées par les gabarits : elles ne disent rien de la maison. */
const SYSTEM_FONTS = /icons?|symbols|^(Roboto|Open Sans|Lato)$/i;

export function readObservation(html: string): Pick<SiteObservation, 'themeColor' | 'headingFont'> {
  const meta = (html.match(/<meta\b[^>]{0,300}>/gi) ?? []).find((tag) =>
    /name\s*=\s*["']theme-color["']/i.test(tag),
  );
  const hex = /content\s*=\s*["']\s*#([0-9a-f]{6}|[0-9a-f]{3})\s*["']/i.exec(meta ?? '')?.[1];
  const themeColor =
    hex && `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`.toLowerCase();
  const families = [
    ...html.matchAll(/fonts\.(?:googleapis|bunny)\.(?:com|net)\/css2?\?([^"'<>\s]{1,600})/gi),
  ]
    .flatMap((link) => [...link[1]!.matchAll(/family=([^&:;]{1,80})/g)])
    .map((found) => found[1]!.replaceAll('+', ' ').replaceAll('%20', ' ').trim())
    .flatMap((name) => name.split('|'))
    .filter((name) => /^[A-Za-z0-9 ]{2,40}$/.test(name) && !SYSTEM_FONTS.test(name));
  // Les gabarits chargent d'abord la police des titres.
  const name = families[0];
  return {
    ...(themeColor && { themeColor }),
    ...(name && { headingFont: { name, kind: SERIFS.test(name) ? 'serif' : 'sans' } }),
  };
}

export function isOwnSite(url: string): boolean {
  const parsed = parseSiteUrl(url);
  return !!parsed && !PLATFORMS.test(parsed.hostname);
}

const MONTH_MS = 30 * 24 * 3_600_000;

/** Relu au plus une fois par mois et par adresse ; un échec est retenu aussi. */
export async function observeSite(
  url: string,
  known: SiteObservation | undefined,
  now: Date,
  fetchPage: typeof fetchSitePage = fetchSitePage,
): Promise<SiteObservation> {
  if (known?.url === url && now.getTime() - Date.parse(known.observedAt) < MONTH_MS) return known;
  const base = { url, observedAt: now.toISOString() };
  try {
    const page = await fetchPage(url);
    // Une redirection vers une plateforme n'est pas le site de la maison.
    if (!isOwnSite(page.finalUrl)) return { ...base, read: false };
    return { ...base, read: true, ...readObservation(page.html) };
  } catch {
    return { ...base, read: false };
  }
}
