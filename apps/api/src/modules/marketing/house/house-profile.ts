/**
 * Comprendre une maison à partir de ce que Suppernote sait déjà, sans rien lui demander. Ordre de
 * confiance : ce que le restaurateur a saisi ou publié, puis ses annonces envoyées, puis son site.
 * Une source plus faible comble un manque ; elle ne remplace jamais une donnée confirmée.
 * Fonction pure : la lecture de la base est dans house.service.ts.
 */
import {
  activeDecisions,
  createHouseProfile,
  isGrey,
  siteContrast,
  SITE_THEMES,
  type ConnectDesign,
  type Decision,
  type DirectionId,
  type HouseLook,
  type HouseProfile,
  type MailIdentity,
  type Source,
  type Voice,
} from '@suppernote/shared';
import type { SiteObservation } from './house-website';

/** Ce qui est retenu d'une maison. Aucun prix, date, plat ni disponibilité. */
export type HouseMemory = {
  decisions: Decision[];
  /** « C'est nous » : l'apparence reste celle-là, même si le site change. */
  approved?: {
    at: string;
    by: string;
    identity: MailIdentity;
    direction: DirectionId;
    warm: boolean;
  };
  site?: SiteObservation;
};

export type Confidence = 'confirmé' | 'approuvé' | 'à confirmer' | 'par défaut';
export type Knowledge = { label: string; value: string; from: string; confidence: Confidence };

/**
 * La place réservée à une future intelligence visuelle ou éditoriale : des suggestions, jamais des
 * faits. Elles passent après le restaurateur, et aucune n'est produite aujourd'hui.
 */
export type HouseAdvice = { direction?: DirectionId; warm?: boolean };

export type HouseSources = {
  advice?: HouseAdvice;
  restaurantId: string;
  name: string;
  timezone: string;
  formattedAddress: string | null;
  hasBookingPage: boolean;
  /** Version publiée de la page Connect. */
  design: ConnectDesign | null;
  /** Textes des annonces réellement envoyées, la plus récente d'abord. */
  sentBodies: string[];
  memory: HouseMemory;
};

/**
 * Seules des formules sans nom propre sont reprises : un message envoyé à une seule personne ne doit
 * pas ressortir chez les autres.
 */
const GREETING =
  /^(bonjour|bonsoir|salut|chers? amis|chères clientes, chers clients)( «Prénom»| à tous| à toutes et à tous|, chers amis)?\s*[,!]?$/i;
const CLOSING =
  /^(à (très )?bientôt|au plaisir( de vous (recevoir|accueillir|revoir|retrouver))?|à très vite|bien à vous|cordialement|gourmandement|amicalement|à (votre )?table)\s*[,!.]?$/i;

export function habitsFrom(bodies: string[]): Partial<Pick<Voice, 'greeting' | 'closing'>> {
  const lines = bodies.map((body) =>
    body
      .replace(/{{\s*customer\.(firstName|name)\s*}}/g, '«Prénom»')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  );
  // La formule la plus fréquente ; à égalité, la plus récente.
  const usual = (pattern: RegExp) => {
    const found = lines.flatMap((body) => body.filter((line) => pattern.test(line)).slice(0, 1));
    const count = (line: string) => found.filter((other) => other === line).length;
    return [...found].sort((a, b) => count(b) - count(a))[0];
  };
  const greeting = usual(GREETING);
  const closing = usual(CLOSING);
  return { ...(greeting && { greeting }), ...(closing && { closing }) };
}

const WRITING = {
  Manuscrite: { name: 'hand', kind: 'serif' },
  Classique: { name: 'classique', kind: 'serif' },
  Moderne: { name: 'moderne', kind: 'sans' },
} as const;

export function buildHouse(sources: HouseSources): {
  profile: HouseProfile;
  knowledge: Knowledge[];
} {
  const { design, memory, restaurantId } = sources;
  const site = memory.site?.read ? memory.site : undefined;
  const at = new Date(0).toISOString();
  const known = <T>(value: T, source: Source) => ({ value, source, observedAt: at });
  const knowledge: Knowledge[] = [];
  const note = (label: string, value: string, from: string, confidence: Confidence) =>
    knowledge.push({ label, value, from, confidence });

  const name = design?.title.trim() || sources.name;
  note('Nom', name, design?.title.trim() ? 'Votre page' : 'Votre compte', 'confirmé');

  const look: HouseLook = {};
  // La couleur d'un thème jamais retouché n'a pas été choisie : celle du site officiel est plus sûre.
  const untouched = !!design && design.accent === SITE_THEMES[design.theme]?.[0];
  const theirs =
    site?.themeColor &&
    !isGrey(site.themeColor) &&
    siteContrast(site.themeColor, design?.paper || '#ffffff') >= 3
      ? site.themeColor
      : undefined;
  if (design?.paper) look.paper = known(design.paper, 'restaurateur');
  if (theirs && (!design || untouched)) {
    look.accent = known(theirs, 'site');
    note('Couleur', theirs, 'Votre site officiel', 'à confirmer');
  } else if (design?.accent) {
    look.accent = known(design.accent, 'restaurateur');
    note('Couleur', design.accent, 'Votre page', untouched ? 'par défaut' : 'confirmé');
    if (theirs && theirs !== design.accent.toLowerCase())
      note('Autre couleur vue', theirs, 'Votre site officiel, non appliquée', 'à confirmer');
  }
  if (design) {
    look.headingFont = known(WRITING[design.font] ?? WRITING.Classique, 'restaurateur');
    note('Titres', `Écriture ${design.font.toLowerCase()}`, 'Votre page', 'confirmé');
  } else if (site?.headingFont) {
    look.headingFont = known(site.headingFont, 'site');
    note('Titres', site.headingFont.name, 'Votre site officiel', 'à confirmer');
  }
  if (design?.logo) note('Logo', 'Repris tel quel', 'Votre page', 'confirmé');
  if (design?.signature.trim()) {
    look.signature = known(design.signature.trim(), 'restaurateur');
    note('Signature', design.signature.trim(), 'Votre page', 'confirmé');
  }
  if (design?.story.trim()) look.story = known(design.story.trim(), 'restaurateur');

  const dishes = design?.hidden.includes('carte')
    ? []
    : (design?.menu.flatMap((category) => category.dishes) ?? []);
  look.dishTexts = dishes.map((dish) => `${dish.name} ${dish.description}`.trim());
  if (dishes.length) {
    const photos = dishes.filter((dish) => dish.image).length;
    note(
      'Carte',
      `${dishes.length} plat${dishes.length > 1 ? 's' : ''}, ${photos} avec photo`,
      'Votre page',
      'confirmé',
    );
  }

  const habits = habitsFrom(sources.sentBodies);
  const formulas = [habits.greeting, habits.closing].filter(Boolean).join(' … ');
  if (formulas) note('Vos formules', formulas, 'Vos annonces envoyées', 'approuvé');

  if (memory.site && !memory.site.read)
    note('Site officiel', 'Page illisible', memory.site.url, 'à confirmer');

  const built = createHouseProfile({
    houseId: restaurantId,
    timezone: sources.timezone,
    info: {
      name: known(name, design?.title.trim() ? 'restaurateur' : 'account'),
      ...(sources.formattedAddress && { address: known(sources.formattedAddress, 'account') }),
      // L'adresse exacte est écrite à l'envoi : ici, seule l'existence compte.
      ...(sources.hasBookingPage && { bookingUrl: known('en ligne', 'account') }),
    },
    look,
    habits,
  });
  const { approved } = memory;
  const { advice } = sources;
  if (advice && !approved)
    note('Suggestion', 'Présentation ajustée', 'Lecture automatique', 'à confirmer');
  const profile: HouseProfile = {
    ...built,
    ...(advice?.direction && {
      directions: [
        advice.direction,
        ...built.directions.filter((direction) => direction !== advice.direction),
      ],
    }),
    ...(advice?.warm !== undefined && { voice: { ...built.voice, warm: advice.warm } }),
    decisions: memory.decisions,
    ...(approved && {
      // Le nom et la signature restent ceux d'aujourd'hui ; l'apparence, celle qui a été approuvée.
      identity: {
        ...approved.identity,
        name: built.identity.name,
        signature: built.identity.signature,
      },
      directions: [
        approved.direction,
        ...built.directions.filter((direction) => direction !== approved.direction),
      ],
      voice: { ...built.voice, warm: approved.warm },
      identityApprovedAt: approved.at,
    }),
  };
  return { profile, knowledge };
}

/** Change dès que la proposition affichée change : on n'enregistre pas ce qui n'a pas été vu. */
export const houseKey = (profile: HouseProfile) =>
  JSON.stringify([
    profile.identity,
    profile.directions[0],
    profile.voice,
    activeDecisions(profile).map((decision) => decision.change),
    // La page de réservation décide du bouton : sa mise en ligne change le rendu.
    !!profile.info.bookingUrl,
  ]);
