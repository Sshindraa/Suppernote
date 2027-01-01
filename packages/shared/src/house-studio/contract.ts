/**
 * Contrat `v: 2` de `MarketingCampaignVisual.house`. Il embarque identité, composition et faits :
 * une communication approuvée garde son rendu quand la maison change. Les campagnes existantes
 * n'ont pas de champ `v` et restent rendues par `houseMailHtml`.
 * Faire évoluer le rendu = ajouter une version à côté, sans toucher à celle-ci.
 */
import { marketingEmailFooter } from '../house-mail';
import {
  adaptComposition,
  composeDraft,
  factProblems,
  isOver,
  KICKERS,
  localDateTime,
  weekday,
  mailTextOf,
  type CommunicationFacts,
  type Occasion,
} from './compose';
import { DIRECTION_IDS, type DirectionId } from './directions';
import {
  MAIL_FONTS,
  renderMailHtml,
  renderMailPlain,
  type MailBlock,
  type MailFont,
  type MailIdentity,
} from './mail';
import { usable, type HouseProfile, type Preferences } from './profile';

export type HouseSnapshot = {
  v: 2;
  occasion: Occasion;
  name: string;
  /** Même nom qu'en v1 : la détection d'annonce périmée le lit. */
  headline: string;
  kicker?: string;
  /** Le mot de la maison n'est vrai que le jour même : vérifié à l'envoi. */
  kickerWhen?: 'same-day-evening';
  /** `accent`, `paper`, `day` et `headline` gardent leur nom de la v1 : d'autres écrans les lisent. */
  accent: string;
  paper: string;
  day?: string;
  identity: MailIdentity;
  recipe: MailBlock[];
  facts: CommunicationFacts;
  /** La réservation en ligne est proposée. */
  booking: boolean;
  timezone: string;
  logo?: string;
  ornament?: string;
  source: {
    houseId: string;
    identityVersion: number;
    menuVersion: number;
    decisions: string[];
    direction: DirectionId;
    taste?: Preferences;
    photoId?: string;
    /** Le plat de la carte tel qu'il a été annoncé. Écrit par le serveur. */
    dish?: { name: string; category: string; price?: string };
  };
  /** Relecture du message par son auteur. Écrite par le serveur, jamais reçue du navigateur. */
  review?: { by: string; at: string; message: string };
};

// Validation à la frontière : clés inconnues refusées, listes fermées, tailles bornées.
type Check = (value: unknown, at: string) => void;
const fail = (at: string, why: string): never => {
  throw new Error(`house.${at} : ${why}`);
};
const text =
  (max: number, pattern?: RegExp): Check =>
  (v, at) => {
    if (typeof v !== 'string' || v.length > max || (pattern && !pattern.test(v))) fail(at, 'texte');
  };
const num =
  (min: number, max: number): Check =>
  (v, at) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(at, 'nombre');
  };
const oneOf =
  (...values: unknown[]): Check =>
  (v, at) => {
    if (!values.includes(v)) fail(at, 'valeur inconnue');
  };
const list =
  (item: Check, max: number, min = 0): Check =>
  (v, at) => {
    if (!Array.isArray(v) || v.length > max || v.length < min) return fail(at, 'liste');
    v.forEach((x, i) => item(x, `${at}[${i}]`));
  };
const shape =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (v, at) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(at, 'objet attendu');
    const all = { ...required, ...optional };
    for (const key of Object.keys(v))
      if (!Object.prototype.hasOwnProperty.call(all, key)) fail(`${at}.${key}`, 'clé inconnue');
    for (const [key, check] of Object.entries(all)) {
      const value = (v as Record<string, unknown>)[key];
      if (value !== undefined) check(value, `${at}.${key}`);
      else if (key in required) fail(`${at}.${key}`, 'manquant');
    }
  };

const bool = oneOf(true, false);
const role = oneOf('paper', 'ink', 'accent', 'panel', 'onPanel');
const font = oneOf(...(Object.keys(MAIL_FONTS) as MailFont[]));
const hex = text(7, /^#[0-9a-f]{6}$/i);
// Recopié tel quel dans un attribut `style` : des longueurs et rien d'autre.
const pad = text(40, /^\d{1,3}(px)?( \d{1,3}(px)?){0,3}$/);
const align = oneOf('left', 'center', 'right');
const png = text(200_000, /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
const date = text(10, /^\d{4}-\d\d-\d\d$/);

const look = {
  size: num(8, 96),
  color: role,
  align,
  italic: bool,
  upper: bool,
  tracking: num(0, 1),
  font: oneOf('title', 'body'),
  pad,
};

/** `budget` borne le nombre total de blocs, quelle que soit leur imbrication. */
function blockCheck(budget: { left: number }, depth: number): Check {
  return (v, at) => {
    if (--budget.left < 0 || depth > 3) fail(at, 'composition trop grande');
    const nested = list(blockCheck(budget, depth + 1), 30);
    const t = oneOf(
      'text',
      'message',
      'logo',
      'photo',
      'image',
      'checker',
      'stripes',
      'rule',
      'disc',
      'list',
      'panel',
      'row',
    );
    const kind = (v as { t?: unknown })?.t;
    t(kind, `${at}.t`);
    const stripes = () =>
      shape({ t, colors: list(role, 2, 2) }, { rows: num(1, 6), cell: num(1, 40), pad });
    const shapes: Record<string, () => Check> = {
      text: () =>
        shape({ t, v: oneOf('kicker', 'headline', 'when', 'price', 'signature', 'name') }, look),
      message: () => shape({ t }, look),
      logo: () => shape({ t, w: num(1, 600) }, { align, pad }),
      photo: () => shape({ t }, { w: num(1, 600), pad }),
      image: () => shape({ t, id: oneOf('ornament') }, { w: num(1, 600), pad }),
      checker: stripes,
      stripes,
      rule: () => shape({ t, color: role, w: num(1, 600) }, { h: num(1, 40), pad }),
      disc: () =>
        shape(
          { t, v: oneOf('price'), bg: role, color: role, d: num(20, 300), size: num(8, 96) },
          { pad },
        ),
      list: () => shape({ t }, { size: num(8, 40), pad }),
      panel: () =>
        shape(
          { t, bg: role, blocks: nested },
          {
            pad,
            border: (b, p) => {
              if (!Array.isArray(b) || b.length !== 2) return fail(p, 'bordure');
              num(0, 20)(b[0], `${p}[0]`);
              role(b[1], `${p}[1]`);
            },
          },
        ),
      row: () =>
        shape(
          {
            t,
            cells: list(
              shape(
                { w: num(1, 100), blocks: nested },
                { valign: oneOf('top', 'middle', 'bottom') },
              ),
              4,
              1,
            ),
          },
          { pad },
        ),
    };
    shapes[kind as string]!()(v, at);
  };
}

const lines = list(shape({ label: text(80) }, { value: text(80) }), 20);

/** Lève une erreur si l'objet ne respecte pas le contrat ; sinon le rend inchangé. */
export function parseHouseSnapshot(input: unknown): HouseSnapshot {
  const budget = { left: 60 };
  shape(
    {
      v: oneOf(2),
      occasion: oneOf(
        'presentation',
        'plat',
        'retour',
        'formule',
        'horaires',
        'conges',
        'producteur',
        'habitues',
        'annonce',
      ),
      name: text(120),
      headline: text(120),
      accent: hex,
      paper: hex,
      identity: shape({
        name: text(120),
        signature: text(120),
        colors: shape({ paper: hex, ink: hex, accent: hex, panel: hex, onPanel: hex }),
        fonts: shape({ title: font, body: font }),
      }),
      recipe: list(blockCheck(budget, 1), 40, 1),
      facts: shape(
        {},
        {
          subject: text(120),
          date,
          time: text(5, /^\d\d:\d\d$/),
          meal: oneOf('midi', 'soir'),
          period: shape({ from: date, to: date }),
          price: num(0, 10_000),
          lines,
          commitments: list(
            shape({ text: text(160), confirmedBy: text(80), confirmedAt: text(40) }),
            6,
          ),
        },
      ),
      booking: bool,
      timezone: text(60, /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/),
      source: shape(
        {
          houseId: text(80),
          identityVersion: num(1, 1e9),
          menuVersion: num(1, 1e9),
          decisions: list(text(80), 200),
          direction: oneOf(...DIRECTION_IDS),
        },
        {
          photoId: text(80),
          dish: shape({ name: text(120), category: text(120) }, { price: text(20) }),
          taste: shape(
            {},
            {
              lighter: bool,
              plainer: bool,
              reserved: bool,
              noPhoto: bool,
              direction: oneOf(...DIRECTION_IDS),
            },
          ),
        },
      ),
    },
    {
      kicker: text(60),
      kickerWhen: oneOf('same-day-evening'),
      logo: png,
      ornament: png,
      day: text(10),
      review: shape({ by: text(80), at: text(40), message: text(5_000) }),
    },
  )(input, 'snapshot');
  return input as HouseSnapshot;
}

/** Pour ce qu'envoie un navigateur : la relecture ne s'écrit que côté serveur. */
export function parseDraftSnapshot(input: unknown): HouseSnapshot {
  const snapshot = parseHouseSnapshot(input);
  if (snapshot.review) fail('review', 'écrit par le serveur seulement');
  return snapshot;
}

/** La relecture : l'auteur confirme ce message pour cette communication. */
export function reviewSnapshot(
  profile: HouseProfile,
  snapshot: HouseSnapshot,
  review: { by: string; at: string; message: string },
): HouseSnapshot {
  if (snapshot.source.houseId !== profile.houseId) throw new Error('Autre restaurant');
  if (!profile.identityApprovedAt) throw new Error('L’identité de la maison n’est pas approuvée');
  if (snapshot.source.identityVersion !== profile.identityVersion)
    throw new Error('L’identité a changé depuis ce brouillon : refaites-le');
  const { photoId } = snapshot.source;
  const photo = profile.photos.find((p) => p.id === photoId && p.rights === 'approved');
  if (photoId && !(photo && (photo.kind === 'place' || photo.menuVersion === profile.menuVersion)))
    throw new Error('La photo n’est plus autorisée ou la carte a changé : refaites ce brouillon');
  return parseHouseSnapshot({ ...snapshot, review });
}

/**
 * La photo est retirée, ajoutée ou remplacée : la composition suit, avec les mêmes choix. La
 * relecture ne vaut plus.
 */
export function withPhoto(snapshot: HouseSnapshot, photo: boolean): HouseSnapshot {
  const { review: _review, ...rest } = snapshot;
  const { photoId: _photoId, ...source } = snapshot.source;
  const { direction, taste } = snapshot.source;
  const { lines, commitments } = snapshot.facts;
  return parseHouseSnapshot({
    ...rest,
    recipe: adaptComposition(
      direction,
      {
        photo: photo && !taste?.noPhoto,
        lines: !!(lines?.length || commitments?.length),
        logo: !!snapshot.logo,
      },
      taste,
    ),
    source: { ...source, ...(photo && !taste?.noPhoto && { photoId: 'campaign' }) },
  });
}

/**
 * Un fait change après le brouillon (date, prix, horaires, titre) : la relecture ne vaut plus.
 * Modifier `house` sans passer par ici laisserait l'ancien fait affiché dans l'e-mail.
 */
export function reviseSnapshot(
  snapshot: HouseSnapshot,
  change: Omit<CommunicationFacts, 'commitments'>,
): HouseSnapshot {
  const { review: _review, kickerWhen, day: _day, ...rest } = snapshot;
  const facts = { ...snapshot.facts, ...change };
  return parseHouseSnapshot({
    ...rest,
    ...(kickerWhen && { kicker: KICKERS[snapshot.occasion] }),
    ...(change.subject && { headline: change.subject }),
    ...(facts.date && { day: weekday(facts.date) }),
    facts,
  });
}

/** L'objet fait le titre tel qu'il est écrit ; long ou à personnaliser, pas de grand titre. */
export const freeHeadline = (subject?: string | null): string =>
  subject && subject.length <= 120 && !subject.includes('{{') ? subject.trim() : '';

/** `body` est le modèle de message. */
type FreeMessage = { subject?: string | null; body: string };

/**
 * Un message libre suit ce que son auteur écrit, avec l'identité déjà composée. Le bouton de
 * réservation existe quand le lien est posé dans le message. Une page hors ligne ne le retire pas :
 * c'est le départ qui est retenu.
 */
export function followFreeMessage(
  snapshot: HouseSnapshot,
  { subject, body }: FreeMessage,
): HouseSnapshot {
  const { review: _review, ...rest } = snapshot;
  return parseHouseSnapshot({
    ...rest,
    headline: freeHeadline(subject),
    facts: { ...snapshot.facts, subject: (subject?.trim() || 'Message').slice(0, 120) },
    booking: /{{\s*reservationLink\s*}}/.test(body),
  });
}

/**
 * Une annonce libre, sans type ni date établis, aux couleurs d'une identité approuvée : le même
 * brouillon à l'écran et sur le serveur. `null` sans approbation : l'e-mail reste simple.
 */
export function composeFreeMessage(
  profile: HouseProfile,
  { logo, ...message }: FreeMessage & { logo?: string },
): HouseSnapshot | null {
  if (!profile.identityApprovedAt) return null;
  const draft = composeDraft(
    {
      ...profile,
      logo: logo ? { dataUrl: logo, source: 'restaurateur', rights: 'approved' } : undefined,
      photos: [],
    },
    { occasion: 'annonce', facts: { subject: 'Message' } },
  );
  return draft.ok ? followFreeMessage(draft.snapshot, message) : null;
}

/** Vide = peut partir. À appeler à la programmation et au moment de chaque envoi. */
export function sendProblems(
  snapshot: HouseSnapshot,
  { message, sendAt }: { message: string; sendAt: Date },
): string[] {
  const problems = factProblems(snapshot.occasion, snapshot.facts);
  if (!snapshot.review) problems.push('message non relu');
  else if (snapshot.review.message !== message)
    problems.push('message modifié depuis la relecture');
  if (isOver(snapshot.occasion, snapshot.facts, sendAt, snapshot.timezone))
    problems.push('ce qui est annoncé est déjà passé');
  if (snapshot.kickerWhen && localDateTime(sendAt, snapshot.timezone).date !== snapshot.facts.date)
    problems.push(`« ${snapshot.kicker} » n’est vrai que le jour même`);
  return problems;
}

/** Un e-mail porte un contrat versionné dès que `house` a un champ `v`. */
export const hasMailVersion = (house: unknown): boolean =>
  !!house && typeof house === 'object' && 'v' in house;

/**
 * Même rôle que `composeMarketingEmail` pour une campagne versionnée.
 * `purpose: 'send'` refuse un message non relu ou périmé ; `review.message` se compare au modèle
 * de message (`template`), `body` étant sa version personnalisée.
 */
export function composeHouseMail(
  args: {
    house: unknown;
    body: string;
    photoDataUrl?: string | null;
    restaurant: { name: string; formattedAddress?: string | null };
    reservationUrl: string;
    unsubscribeUrl: string;
    /** `inline` pour un aperçu à l'écran. */
    images?: 'cid' | 'inline';
  } & ({ purpose: 'preview' } | { purpose: 'send'; template: string; sendAt: Date }),
) {
  const snapshot = parseHouseSnapshot(args.house);
  if (args.purpose === 'send') {
    const problems = sendProblems(snapshot, { message: args.template, sendAt: args.sendAt });
    if (problems.length) throw new Error(`Envoi refusé : ${problems.join(', ')}`);
  }
  const data: [string, string | null | undefined][] = [
    ['photo', snapshot.source.photoId ? args.photoDataUrl : null],
    ['logo', snapshot.logo],
    ['ornament', snapshot.ornament],
  ];
  const attachments = data.flatMap(([contentId, dataUrl]) => {
    const [, contentType, content] =
      /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(dataUrl ?? '') ?? [];
    return content && contentType
      ? [{ content, contentType, contentId, filename: `${contentId}.${contentType.slice(6)}` }]
      : [];
  });
  const images = Object.fromEntries(
    attachments.map((a) => [
      a.contentId,
      args.images === 'inline' ? `data:${a.contentType};base64,${a.content}` : `cid:${a.contentId}`,
    ]),
  );
  // Sans réservation (fermeture, horaires, maison sans réservation en ligne) : ni bouton ni adresse.
  const body = (snapshot.booking ? args.body : args.body.replaceAll(args.reservationUrl, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // La désinscription seule sur sa dernière ligne descend avec les mentions, sous la composition.
  const optOut = `\n${body}`.endsWith(`\n${args.unsubscribeUrl}`);
  const content = {
    text: optOut ? body.slice(0, -args.unsubscribeUrl.length).trimEnd() : body,
    footer: [optOut && args.unsubscribeUrl, marketingEmailFooter(args.restaurant)]
      .filter(Boolean)
      .join('\n'),
    reservationUrl: snapshot.booking ? args.reservationUrl : undefined,
    unsubscribeUrl: args.unsubscribeUrl,
  };
  const facts = mailTextOf(snapshot);
  return {
    html: renderMailHtml(snapshot.identity, snapshot.recipe, facts, { ...content, images }),
    text: renderMailPlain(facts, content),
    ...(attachments.length && args.images !== 'inline' ? { attachments } : {}),
  };
}
