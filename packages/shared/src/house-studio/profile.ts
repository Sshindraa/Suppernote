/**
 * La mémoire d'une maison : ses informations avec leur provenance, son identité, ses préférences.
 * Fonctions pures : chaque changement rend un nouveau profil, à enregistrer par l'appelant.
 */
import { siteContrast } from '../connect-site';
import type { MailBlock, MailFont, MailIdentity, MailLine } from './mail';

export type Source = 'restaurateur' | 'account' | 'site' | 'menu';
export type Known<T = string> = {
  value: T;
  source: Source;
  observedAt: string;
  validatedAt?: string;
};
/** Vient du compte ou du restaurateur, ou confirmé par lui. Le reste ne se publie pas. */
export const usable = <T>(known: Known<T> | undefined): T | undefined =>
  known && (known.source === 'account' || known.source === 'restaurateur' || known.validatedAt)
    ? known.value
    : undefined;

export type Rights = 'approved' | 'unknown' | 'refused';
/** Logo ou ornement, en PNG `data:`. */
export type ImageResource = { dataUrl: string; source: Source; rights: Rights };
export type Photo = {
  id: string;
  houseId: string;
  kind: 'dish' | 'place';
  /** Ce que la photo montre, confirmé par le restaurateur. */
  subjects: string[];
  rights: Rights;
  width: number;
  /** La carte en cours quand la photo a été approuvée. */
  menuVersion: number;
};

export type HouseInfo = {
  name: Known;
  address?: Known;
  cuisine?: Known;
  phone?: Known;
  hours?: Known<MailLine[]>;
  /** Présente seulement si la réservation en ligne existe réellement. */
  bookingUrl?: Known;
};
/** Ce qu'on a relevé de son apparence : site, fiche Connect ou fichiers fournis. */
export type HouseLook = {
  paper?: Known;
  ink?: Known;
  accent?: Known;
  headingFont?: Known<{ name: string; kind?: 'serif' | 'sans' }>;
  logo?: ImageResource;
  ornament?: ImageResource;
};

/** Des goûts seulement. Aucun champ ne peut retenir un prix, une date, un plat ou une place libre. */
export type Preferences = {
  /** « Trop chargé » : sans motifs ni ornements. */
  lighter?: boolean;
  /** « Trop sophistiqué » : écriture simple. */
  plainer?: boolean;
  /** « On ne parle pas comme ça » : sans les mots de la maison. */
  reserved?: boolean;
  noPhoto?: boolean;
};
const PREFERENCE_KEYS = ['lighter', 'plainer', 'reserved', 'noPhoto'];

export function parsePreferences(input: unknown): Preferences {
  if (!input || typeof input !== 'object') throw new Error('Préférence illisible');
  for (const [key, value] of Object.entries(input))
    if (!PREFERENCE_KEYS.includes(key) || typeof value !== 'boolean')
      throw new Error(`Préférence refusée : ${key}`);
  return { ...(input as Preferences) };
}

export type Decision = {
  id: string;
  at: string;
  by: string;
  change: Preferences;
  revokedAt?: string;
};
/** Une expression de la maison. Sa condition est déclarée, jamais devinée dans ses mots. */
export type StyleWord = {
  text: string;
  occasion: string;
  when: 'always' | 'same-day-evening';
};

export type HouseProfile = {
  houseId: string;
  timezone: string;
  info: HouseInfo;
  identity: MailIdentity;
  composition: MailBlock[];
  words: StyleWord[];
  logo?: ImageResource;
  ornament?: ImageResource;
  photos: Photo[];
  identityVersion: number;
  menuVersion: number;
  /** « C'est nous ». Sans cela, rien ne part. */
  identityApprovedAt?: string;
  decisions: Decision[];
};

const HEX = /^#[0-9a-f]{6}$/i;
const color = (known: Known | undefined) =>
  known && HEX.test(known.value) ? known.value.toLowerCase() : undefined;
const isGrey = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...c) - Math.min(...c) < 40;
};
const readableOn = (fill: string) =>
  siteContrast(fill, '#ffffff') >= siteContrast(fill, '#111111') ? '#ffffff' : '#111111';

function fontFor(font: HouseLook['headingFont']): MailFont {
  const { name = '', kind } = font?.value ?? {};
  if (/round|rounded/i.test(name)) return 'ronde';
  if (/condensed/i.test(name) && kind === 'serif') return 'condensee';
  if (/hand|script|brush|marker/i.test(name)) return 'feutre';
  return kind === 'serif' ? 'classique' : 'neutre';
}

/** Trois ossatures de départ. Une direction faite à la main remplace `composition`. */
const SKELETONS: Record<'carte' | 'enseigne' | 'affiche', MailBlock[]> = {
  carte: [
    { t: 'logo', w: 180, pad: '34px 0 14px' },
    { t: 'rule', color: 'accent', w: 56, pad: '0 0 14px' },
    { t: 'text', v: 'kicker', size: 17, italic: true, color: 'accent', align: 'center' },
    { t: 'photo', w: 440, pad: '18px 20px 0' },
    { t: 'text', v: 'headline', font: 'title', size: 36, align: 'center', pad: '14px 32px 0' },
    { t: 'text', v: 'when', size: 15, upper: true, align: 'center', pad: '12px 32px 0' },
    { t: 'text', v: 'price', size: 22, font: 'title', align: 'center', pad: '8px 32px 0' },
    { t: 'message', pad: '18px 40px 34px', align: 'center' },
  ],
  // Le logo reste toujours sur le papier : sur un bandeau de sa propre couleur, il disparaîtrait.
  enseigne: [
    { t: 'logo', w: 180, pad: '24px 0' },
    { t: 'photo' },
    { t: 'text', v: 'kicker', size: 14, upper: true, color: 'accent', pad: '24px 32px 0' },
    { t: 'text', v: 'headline', font: 'title', size: 40, pad: '6px 32px 0' },
    { t: 'text', v: 'when', size: 18, pad: '10px 32px 0' },
    { t: 'text', v: 'price', size: 26, font: 'title', color: 'accent', pad: '8px 32px 0' },
    { t: 'message', pad: '16px 32px 30px' },
  ],
  affiche: [
    { t: 'logo', w: 180, align: 'left', pad: '26px 32px 0' },
    { t: 'text', v: 'kicker', font: 'title', size: 24, italic: true, color: 'accent' },
    { t: 'photo', pad: '18px 0 0' },
    { t: 'text', v: 'headline', font: 'title', size: 52, upper: true, pad: '18px 32px 0' },
    { t: 'text', v: 'when', font: 'title', size: 24, italic: true, color: 'accent' },
    { t: 'text', v: 'price', size: 20, pad: '6px 32px 0' },
    { t: 'message', pad: '16px 32px 24px' },
    { t: 'rule', color: 'accent', w: 536, h: 8, pad: '0 32px 24px' },
  ],
};

function identityFrom(name: string, look: HouseLook) {
  const paper = color(look.paper) ?? '#ffffff';
  const seenInk = color(look.ink);
  const ink = seenInk && siteContrast(seenInk, paper) >= 4.5 ? seenInk : readableOn(paper);
  const seenAccent = color(look.accent);
  const accent = seenAccent && siteContrast(seenAccent, paper) >= 3 ? seenAccent : ink;
  // Une couleur de marque trop pâle pour du texte garde sa place en bandeau.
  const panel =
    seenAccent && !isGrey(seenAccent) && siteContrast(seenAccent, paper) >= 1.6
      ? seenAccent
      : accent;
  const onPanel = siteContrast(paper, panel) >= 4.5 ? paper : readableOn(panel);
  const title = fontFor(look.headingFont);
  const body: MailFont =
    title === 'classique' || title === 'condensee'
      ? 'livre'
      : title === 'ronde'
        ? 'nette'
        : 'neutre';
  const identity: MailIdentity = {
    name: name.slice(0, 120),
    signature: '',
    colors: { paper, ink, accent, panel, onPanel },
    fonts: { title, body },
  };
  const composition =
    SKELETONS[title === 'condensee' ? 'affiche' : title === 'classique' ? 'carte' : 'enseigne'];
  return { identity, composition };
}

export function createHouseProfile(input: {
  houseId: string;
  timezone: string;
  info: HouseInfo;
  look?: HouseLook;
  words?: StyleWord[];
}): HouseProfile {
  const { houseId, timezone, info, look = {}, words = [] } = input;
  return {
    houseId,
    timezone,
    info,
    ...identityFrom(info.name.value, look),
    words,
    logo: look.logo,
    ornament: look.ornament,
    photos: [],
    identityVersion: 1,
    menuVersion: 1,
    decisions: [],
  };
}

const approved = (r: ImageResource | undefined): ImageResource | undefined =>
  r && r.rights !== 'refused' ? { ...r, rights: 'approved' } : r;

/** « C'est nous » : couvre l'apparence, le logo et l'ornement montrés. Jamais les photos. */
export const approveIdentity = (profile: HouseProfile, at: string): HouseProfile => ({
  ...profile,
  logo: approved(profile.logo),
  ornament: approved(profile.ornament),
  identityApprovedAt: at,
});

export const changeLogo = (profile: HouseProfile, logo: ImageResource): HouseProfile => ({
  ...profile,
  logo,
  identityVersion: profile.identityVersion + 1,
  identityApprovedAt: undefined,
});

/** Nouvelle carte : les photos de plats approuvées avant ne sortent plus. */
export const changeMenu = (profile: HouseProfile): HouseProfile => ({
  ...profile,
  menuVersion: profile.menuVersion + 1,
});

/** « Ce n'est plus nous » : nouvelle apparence à approuver ; les anciens goûts sont levés. */
export function changeIdentity(profile: HouseProfile, look: HouseLook, at: string): HouseProfile {
  return {
    ...profile,
    ...identityFrom(profile.info.name.value, look),
    words: [],
    logo: look.logo,
    ornament: look.ornament,
    identityVersion: profile.identityVersion + 1,
    identityApprovedAt: undefined,
    decisions: profile.decisions.map((d) => (d.revokedAt ? d : { ...d, revokedAt: at })),
  };
}

/** « Toujours ». « Pour ce message » ne passe pas par ici : voir `Communication.once`. */
export function remember(
  profile: HouseProfile,
  change: unknown,
  meta: { id: string; at: string; by: string },
): HouseProfile {
  const decision: Decision = { ...meta, change: parsePreferences(change) };
  return { ...profile, decisions: [...profile.decisions, decision] };
}

/** Revenir sur une décision : elle reste dans l'historique, sans effet. */
export const forget = (profile: HouseProfile, id: string, at: string): HouseProfile => ({
  ...profile,
  decisions: profile.decisions.map((d) => (d.id === id ? { ...d, revokedAt: at } : d)),
});

export const activeDecisions = (profile: HouseProfile): Decision[] =>
  profile.decisions.filter((d) => !d.revokedAt);

export const preferencesFor = (profile: HouseProfile, once: Preferences = {}): Preferences =>
  Object.assign({}, ...activeDecisions(profile).map((d) => d.change), parsePreferences(once));
