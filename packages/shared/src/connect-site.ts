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
