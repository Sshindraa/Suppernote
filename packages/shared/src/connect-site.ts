/** Contenu éditorial uniquement. Les disponibilités et coordonnées restent celles du restaurant. */
export const SITE_SECTIONS = [
  'reservation',
  'maison',
  'carte',
  'photos',
  'groupes',
  'experiences',
  'cadeau',
  'horaires',
] as const;
export type SiteSection = (typeof SITE_SECTIONS)[number];
export const SITE_THEMES = {
  Trattoria: ['#b52816', '#fffaed'],
  Maison: ['#623529', '#fff8ee'],
  Signature: ['#e7d4a9', '#201c1a'],
  Riviera: ['#124e85', '#fffae8'],
  Studio: ['#242620', '#f1f3eb'],
  Comptoir: ['#225541', '#fff5dc'],
} as const;
export type SitePhoto = { src: string; alt: string };
export type SiteDish = { name: string; description: string; price: string; image: string };
export type SiteCategory = { name: string; image: string; dishes: SiteDish[] };
export type ConnectDesign = {
  address: string;
  theme: keyof typeof SITE_THEMES;
  font: 'Manuscrite' | 'Classique' | 'Moderne';
  accent: string;
  paper: string;
  logo: string;
  title: string;
  signature: string;
  cover: SitePhoto[];
  action: string;
  call: boolean;
  storyTitle: string;
  story: string;
  portrait: string;
  menu: SiteCategory[];
  menuUrl: string;
  gallery: SitePhoto[];
  groups: string;
  groupUrl: string;
  privateUrl: string;
  groupPhoto: string;
  giftTitle: string;
  access: string;
  instagram: string;
  facebook: string;
  sections: SiteSection[];
  hidden: SiteSection[];
};
export type ConnectVersion = { at: string; design: ConnectDesign };
export type ConnectWorkspaceData = {
  revision: number;
  draft: ConnectDesign | null;
  published: ConnectDesign | null;
  history: ConnectVersion[];
};
export function validConnectAddress(value: string) {
  return /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(value) && !/^[a-z0-9]{8}$/.test(value);
}
// Nginx réserve /r/<8 caractères alphanumériques> à la gestion des réservations par SMS.
export function connectPath(address: string, part = '') {
  return (
    '/r/' +
    encodeURIComponent(address) +
    (part ? '/' + part : /^[a-z0-9]{8}$/i.test(address) ? '/accueil' : '')
  );
}
export function siteContrast(ink: string, paper: string) {
  function luminance(hex: string) {
    return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  const a = luminance(ink),
    b = luminance(paper);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

type Loose = Record<string, unknown>;
const object = (value: unknown): Loose =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Loose) : {};
const string = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) => (Array.isArray(value) ? value.map(object) : []);
const photos = (value: unknown): SitePhoto[] =>
  list(value)
    .map((photo) => ({ src: string(photo.src), alt: string(photo.alt) }))
    .filter((photo) => photo.src);

/**
 * Une version publiée ancienne ou incomplète ne doit faire tomber aucune page : chaque champ absent
 * prend une valeur vide. Sans liste des rubriques masquées, la carte reste masquée.
 */
export function readConnectDesign(value: unknown): ConnectDesign | null {
  const raw = object(value);
  if (!Object.keys(raw).length) return null;
  const sections = (entries: unknown) =>
    Array.isArray(entries)
      ? SITE_SECTIONS.filter((section) => entries.includes(section))
      : undefined;
  const texts = Object.fromEntries(
    (
      [
        'address',
        'logo',
        'title',
        'signature',
        'action',
        'storyTitle',
        'story',
        'portrait',
        'menuUrl',
        'groups',
        'groupUrl',
        'privateUrl',
        'groupPhoto',
        'giftTitle',
        'access',
        'instagram',
        'facebook',
      ] as const
    ).map((key) => [key, string(raw[key])]),
  ) as Pick<ConnectDesign, 'address'>;
  return {
    ...(texts as ConnectDesign),
    theme: string(raw.theme) in SITE_THEMES ? (raw.theme as ConnectDesign['theme']) : 'Maison',
    font: raw.font === 'Moderne' || raw.font === 'Manuscrite' ? raw.font : 'Classique',
    accent: string(raw.accent) || SITE_THEMES.Maison[0],
    paper: string(raw.paper) || SITE_THEMES.Maison[1],
    call: raw.call === true,
    cover: photos(raw.cover),
    gallery: photos(raw.gallery),
    menu: list(raw.menu).map((category) => ({
      name: string(category.name),
      image: string(category.image),
      dishes: list(category.dishes).map((dish) => ({
        name: string(dish.name),
        description: string(dish.description),
        price: string(dish.price),
        image: string(dish.image),
      })),
    })),
    sections: sections(raw.sections) ?? [...SITE_SECTIONS],
    hidden: sections(raw.hidden) ?? ['carte'],
  };
}
