/**
 * Une communication = des faits structurés, un mot de style, et le message du restaurateur.
 * Suppernote n'écrit que ce que les faits disent : aucun avantage, place libre ni promesse.
 * Le texte libre n'est pas analysé : son auteur le relit avant envoi (voir contract.ts).
 */
import type { HouseSnapshot } from './contract';
import { DIRECTIONS, type DirectionId } from './directions';
import type { MailBlock, MailIdentity, MailLine, MailText } from './mail';
import {
  activeDecisions,
  defaultVoice,
  preferencesFor,
  usable,
  type HouseProfile,
  type Photo,
  type Preferences,
} from './profile';

export type Occasion =
  | 'presentation'
  | 'plat'
  | 'retour'
  | 'formule'
  | 'horaires'
  | 'conges'
  | 'producteur'
  | 'habitues'
  | 'annonce';

/** 1. Faits structurés et vérifiables, saisis par le restaurateur. */
export type CommunicationFacts = {
  /** Le nom d'un plat, d'un producteur : le titre. */
  subject?: string;
  date?: string;
  time?: string;
  meal?: 'midi' | 'soir';
  period?: { from: string; to: string };
  /** En euros. */
  price?: number;
  lines?: MailLine[];
  /** 4. Engagements commerciaux : écrits et confirmés par le restaurateur, jamais proposés. */
  commitments?: { text: string; confirmedBy: string; confirmedAt: string }[];
};
export type Communication = {
  occasion: Occasion;
  facts: CommunicationFacts;
  /** Ce qu'une photo doit montrer pour accompagner ce message. */
  subjectKey?: string;
  /** La description du plat, telle que la carte l'écrit. */
  description?: string;
  /** « Pour ce message » seulement. */
  once?: Preferences;
};

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const isDate = (date: string) =>
  /^\d{4}-\d\d-\d\d$/.test(date) &&
  !Number.isNaN(noon(date).getTime()) &&
  noon(date).toISOString().startsWith(date);

export function localDateTime(at: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** La date affichée, toujours calculée : jamais enregistrée en texte. */
export function whenLabel(facts: CommunicationFacts, occasion: Occasion): string {
  const day = (date: string) =>
    new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    })
      .format(noon(date))
      .replace(/ 1 /, ' 1er ');
  const capital = (s: string) => s.replace(/^./, (x) => x.toUpperCase());
  const { period, date, time, meal } = facts;
  if (period)
    return capital(
      period.from === period.to
        ? `le ${day(period.from)}`
        : `du ${day(period.from)} au ${day(period.to)}`,
    );
  if (!date) return '';
  // Des horaires ou une formule commencent un jour : ils ne s'y limitent pas.
  if (occasion === 'horaires' || occasion === 'formule') return `À partir du ${day(date)}`;
  const hour = time?.replace(/^0?(\d+):00$/, '$1 h').replace(/^0?(\d+):(\d\d)$/, '$1 h $2');
  const moment = hour ?? (meal === 'midi' ? 'au déjeuner' : meal === 'soir' ? 'au dîner' : '');
  return [capital(day(date)), moment].filter(Boolean).join(' · ');
}

/** Ce qui manque ou se contredit dans les faits eux-mêmes. */
export function factProblems(occasion: Occasion, facts: CommunicationFacts): string[] {
  const out: string[] = [];
  const needsSubject = ['plat', 'retour', 'producteur', 'annonce'].includes(occasion);
  if (needsSubject && !facts.subject?.trim()) out.push('titre manquant');
  if (facts.date && !isDate(facts.date)) out.push('date illisible');
  if (facts.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(facts.time)) out.push('heure illisible');
  if (facts.price !== undefined && !(facts.price > 0 && facts.price < 10_000))
    out.push('prix illisible');
  const { period } = facts;
  if (period && !(isDate(period.from) && isDate(period.to) && period.from <= period.to))
    out.push('période illisible ou à l’envers');
  if (occasion === 'conges' && !period) out.push('dates de fermeture manquantes');
  if (occasion === 'horaires' && !facts.lines?.length) out.push('nouveaux horaires manquants');
  if (occasion === 'formule' && !(facts.lines?.length && facts.price !== undefined))
    out.push('contenu ou prix de la formule manquant');
  if (facts.commitments?.some((c) => !c.text.trim() || !c.confirmedBy || !c.confirmedAt))
    out.push('engagement non confirmé');
  return out;
}

/** Ce qui est annoncé est-il déjà passé au moment de l'envoi, à l'heure du restaurant ? */
export function isOver(
  occasion: Occasion,
  facts: CommunicationFacts,
  sendAt: Date,
  timezone: string,
): boolean {
  const now = localDateTime(sendAt, timezone);
  if (facts.period) return facts.period.to < now.date;
  // Une formule ou des horaires « à partir du » restent vrais après leur début.
  if (!facts.date || occasion === 'formule' || occasion === 'horaires') return false;
  const end = facts.time ?? (facts.meal === 'midi' ? '14:00' : '23:00');
  return facts.date < now.date || (facts.date === now.date && now.time >= end);
}

/** De la maison, du bon sujet, autorisée, assez grande, et de la carte en cours. Sinon aucune. */
export function pickPhoto(profile: HouseProfile, subjectKey?: string): Photo | undefined {
  return profile.photos.find(
    (p) =>
      p.houseId === profile.houseId &&
      p.rights === 'approved' &&
      !!subjectKey &&
      p.subjects.includes(subjectKey) &&
      p.width >= 600 &&
      (p.kind === 'place' || p.menuVersion === profile.menuVersion),
  );
}

export const KICKERS: Record<Occasion, string> = {
  presentation: '',
  plat: 'À la carte',
  retour: 'De retour',
  formule: 'La formule',
  horaires: 'À noter',
  conges: 'À noter',
  producteur: 'Une soirée avec',
  habitues: 'Pour vous',
  annonce: 'À noter',
};

function kickerFor(
  profile: HouseProfile,
  { occasion, facts }: Communication,
  sendAt: Date | undefined,
  preferences: Preferences,
): { text: string; when?: 'same-day-evening' } {
  if (occasion === 'presentation') return { text: usable(profile.info.cuisine) ?? '' };
  const evening =
    !!sendAt &&
    facts.date === localDateTime(sendAt, profile.timezone).date &&
    facts.meal !== 'midi' &&
    (facts.time ?? '') >= '18:00';
  const word = profile.words.find(
    (w) => w.occasion === occasion && (w.when === 'always' || evening),
  );
  if (!word || preferences.reserved) return { text: KICKERS[occasion] };
  return { text: word.text, ...(word.when === 'same-day-evening' && { when: word.when }) };
}

/**
 * Proposition de message, à relire et modifier. Elle ne dit que ce que la fiche établit. Le titre,
 * la date et le prix sont déjà écrits par l'e-mail : le message ne les répète pas.
 */
export function suggestedMessage(
  profile: HouseProfile,
  { occasion, description }: Pick<Communication, 'occasion' | 'description'>,
  preferences: Preferences = {},
): string {
  if (occasion === 'plat') {
    const { greeting } = profile.voice;
    // « Plus sobre » ne touche que la formule de la maison d'essai, jamais celle qu'elle a écrite.
    const closing =
      preferences.reserved && profile.voice.closing === defaultVoice(true).closing
        ? defaultVoice(false).closing
        : profile.voice.closing;
    // La carte dit le plat mieux qu'une phrase d'annonce. Ces signes désigneraient des champs.
    const text = description?.replace(/[«»{}[\]]/g, '').trim();
    return [
      // Sans texte à saluer, « Bonjour » resterait seul devant le bouton.
      text && greeting,
      text,
      usable(profile.info.bookingUrl) && '«Lien de réservation»',
      `${closing}\n«Restaurant»`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  if (occasion === 'horaires') return 'Voici nos nouveaux horaires.';
  if (occasion !== 'presentation') return '';
  if (usable(profile.info.bookingUrl)) return 'Vous pouvez réserver votre table en ligne.';
  if (usable(profile.info.hours)) return 'Voici nos horaires.';
  const phone = usable(profile.info.phone);
  return phone ? `Pour nous joindre : ${phone}.` : '';
}

const flat = (blocks: MailBlock[]): MailBlock[] =>
  blocks.flatMap((b) =>
    b.t === 'panel' ? flat(b.blocks) : b.t === 'row' ? b.cells.flatMap((c) => flat(c.blocks)) : [b],
  );
const walk = (blocks: MailBlock[], f: (b: MailBlock) => MailBlock[]): MailBlock[] =>
  blocks.flatMap((b) => {
    if (b.t === 'panel') {
      const inside = walk(b.blocks, f);
      return inside.length ? f({ ...b, blocks: inside }) : [];
    }
    if (b.t === 'row') {
      const cells = b.cells
        .map((cell) => ({ ...cell, blocks: walk(cell.blocks, f) }))
        .filter((cell) => cell.blocks.length);
      return cells.length ? f({ ...b, cells }) : [];
    }
    return f(b);
  });
/** La composition choisie, pliée à ce qu'on a : mêmes règles pour toutes les maisons. */
export function adaptComposition(
  direction: DirectionId,
  has: { photo: boolean; lines: boolean; logo?: boolean },
  preferences: Preferences = {},
): MailBlock[] {
  let blocks: MailBlock[] = DIRECTIONS[direction][has.photo ? 'photo' : 'bare'];
  // La vitrine signe par son logo en bas ; sans image, le nom répéterait la formule juste au-dessus.
  if (direction === 'vitrine' && !has.logo) blocks = blocks.filter((b) => b.t !== 'logo');

  if (has.lines && !flat(blocks).some((b) => b.t === 'list')) {
    const list: MailBlock = { t: 'list', pad: '12px 32px 4px' };
    let placed = false;
    const insert = (items: MailBlock[]): MailBlock[] =>
      items.flatMap((b): MailBlock[] => {
        if (b.t === 'panel') return [{ ...b, blocks: insert(b.blocks) }];
        if (b.t !== 'message' || placed) return [b];
        placed = true;
        return [list, b];
      });
    blocks = insert(blocks);
    if (!placed) blocks = [...blocks, list];
  }

  // « Moins chargé » : ni motifs, ni filets, ni ornement, ni aplat de couleur ni cadre.
  if (preferences.lighter)
    blocks = walk(blocks, (b) => {
      if (b.t === 'checker' || b.t === 'stripes' || b.t === 'image' || b.t === 'rule') return [];
      if (b.t === 'disc')
        return [{ t: 'text', v: 'price', size: 22, align: 'center', pad: '10px 32px 0' }];
      // Sorti de son aplat, un texte reprend l'encre du papier.
      if (b.t === 'panel')
        return b.blocks.map((x) =>
          'color' in x && (x.color === 'onPanel' || x.color === 'paper')
            ? ({ ...x, color: undefined } as MailBlock)
            : x,
        );
      return [b];
    });
  if (preferences.plainer)
    blocks = walk(blocks, (b) =>
      b.t === 'text'
        ? [
            {
              ...b,
              italic: false,
              upper: false,
              tracking: 0,
              font: b.v === 'headline' ? 'body' : b.font,
              size: Math.min(b.size ?? 17, 34),
            },
          ]
        : [b],
    );

  return blocks;
}

/** Champ `day` de la v1, encore lu par la vignette des campagnes. */
export const weekday = (date: string) =>
  new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' }).format(noon(date));

const priceLabel = (price: number) => `${String(price).replace('.', ',')} €`;
/** Les textes affichés par la composition, tirés des seuls faits enregistrés. */
export function mailTextOf(
  snapshot: Pick<HouseSnapshot, 'headline' | 'kicker' | 'occasion' | 'facts'>,
): MailText {
  const { facts } = snapshot;
  const lines = [
    ...(facts.lines ?? []),
    ...(facts.commitments ?? []).map((c) => ({ label: c.text })),
  ];
  return {
    kicker: snapshot.kicker,
    headline: snapshot.headline,
    when: whenLabel(facts, snapshot.occasion),
    price: facts.price === undefined ? undefined : priceLabel(facts.price),
    lines: lines.length ? lines : undefined,
  };
}

export type Draft =
  | { ok: false; problems: string[] }
  | { ok: true; snapshot: HouseSnapshot; photo?: Photo; suggestedMessage: string };

/**
 * Le brouillon d'une communication. La photo choisie reste à part, comme aujourd'hui. Sans `sendAt`,
 * rien n'est dit périmé : un brouillon se garde, le départ est contrôlé à l'envoi.
 */
export function composeDraft(
  profile: HouseProfile,
  communication: Communication,
  { sendAt }: { sendAt?: Date } = {},
): Draft {
  const { occasion, subjectKey, once } = communication;
  const hours = occasion === 'presentation' ? usable(profile.info.hours) : undefined;
  const facts = { ...communication.facts, ...(hours && { lines: hours }) };
  const problems = factProblems(occasion, facts);
  if (sendAt && isOver(occasion, facts, sendAt, profile.timezone))
    problems.push('ce qui est annoncé est déjà passé');
  if (problems.length) return { ok: false, problems };

  const preferences = preferencesFor(profile, once);
  const photo = preferences.noPhoto ? undefined : pickPhoto(profile, subjectKey);
  const identity: MailIdentity = preferences.plainer
    ? { ...profile.identity, fonts: { title: 'neutre', body: 'neutre' } }
    : profile.identity;
  const fallback: Partial<Record<Occasion, string>> = {
    presentation: identity.name,
    horaires: 'Nos horaires changent',
    conges: 'Fermeture pour congés',
    formule: 'Notre formule',
    habitues: `Des nouvelles de ${identity.name}`.slice(0, 120),
  };
  const direction = preferences.direction ?? profile.directions[0]!;
  const shown = (r: HouseProfile['logo']) => (r && r.rights !== 'refused' ? r.dataUrl : undefined);
  const logo = shown(profile.logo);
  const ornament = preferences.lighter ? undefined : shown(profile.ornament);
  const headline = facts.subject?.trim() || fallback[occasion]!;
  const kicker = kickerFor(profile, communication, sendAt, preferences);

  const snapshot: HouseSnapshot = {
    v: 2,
    occasion,
    name: identity.name,
    headline,
    ...(kicker.text && { kicker: kicker.text }),
    ...(kicker.when && { kickerWhen: kicker.when }),
    accent: identity.colors.accent,
    paper: identity.colors.paper,
    ...(facts.date && { day: weekday(facts.date) }),
    identity,
    recipe: adaptComposition(
      direction,
      {
        photo: !!photo,
        lines: !!(facts.lines?.length || facts.commitments?.length),
        logo: !!logo,
      },
      preferences,
    ),
    facts,
    booking: !!usable(profile.info.bookingUrl) && occasion !== 'conges' && occasion !== 'horaires',
    timezone: profile.timezone,
    ...(logo && { logo }),
    ...(ornament && { ornament }),
    source: {
      houseId: profile.houseId,
      identityVersion: profile.identityVersion,
      menuVersion: profile.menuVersion,
      decisions: activeDecisions(profile).map((d) => d.id),
      direction,
      // Gardé pour rouvrir le brouillon, ou changer sa photo, avec les mêmes choix.
      ...(Object.keys(preferences).length && { taste: preferences }),
      ...(photo && { photoId: photo.id }),
    },
  };
  return {
    ok: true,
    snapshot,
    photo,
    suggestedMessage: suggestedMessage(profile, communication, preferences),
  };
}

export type Announcement = {
  dish: string;
  description?: string;
  /** Absente tant que le service n'est pas choisi : rien n'est alors annoncé pour un jour. */
  date?: string;
  meal: 'midi' | 'soir';
  price?: number;
  /** Une photo de ce plat accompagne l'annonce. */
  photo: boolean;
  /** Le logo en PNG `data:`, préparé par le navigateur. */
  logo?: string;
  once?: Preferences;
};

/** « Annoncer un plat » : le même brouillon à l'écran et sur le serveur. */
export function composeAnnouncement(profile: HouseProfile, input: Announcement): Draft {
  const { dish, description, date, meal, price, photo, logo, once } = input;
  const subject = dish.slice(0, 120);
  return composeDraft(
    {
      ...profile,
      logo: logo ? { dataUrl: logo, source: 'restaurateur', rights: 'approved' } : undefined,
      photos: photo
        ? [
            {
              id: 'campaign',
              houseId: profile.houseId,
              kind: 'dish',
              subjects: [subject],
              rights: 'approved',
              width: 1200,
              menuVersion: profile.menuVersion,
            },
          ]
        : [],
    },
    {
      occasion: 'plat',
      subjectKey: subject,
      description,
      facts: { subject, date, meal, ...(price !== undefined && { price }) },
      once,
    },
  );
}

/** « Ça ne nous ressemble pas » : la composition qui suit celle affichée. */
export function nextDirection(profile: HouseProfile, shown: DirectionId): DirectionId {
  const { directions } = profile;
  return directions[(directions.indexOf(shown) + 1) % directions.length]!;
}

const CORRECTIONS = [
  ['lighter', 'Moins chargé'],
  ['plainer', 'Écriture plus simple'],
  ['reserved', 'Ton plus sobre'],
  ['noPhoto', 'Sans photo'],
] as const;

export type Correction = {
  key: keyof Preferences;
  say: string;
  /** Déjà appliquée : la choisir la retire. */
  on: boolean;
  /** Les choix « pour cette annonce » une fois celui-ci fait. */
  once: Preferences;
};

/**
 * Les retouches qui changent réellement ce qui est à l'écran. `render` rend ce que le restaurateur
 * verrait : une réponse qui ne le modifie pas n'est jamais proposée.
 */
export function suggestCorrections(
  profile: HouseProfile,
  announcement: Announcement,
  render: (draft: Extract<Draft, { ok: true }>) => string,
): Correction[] {
  const shown = (once: Preferences) => {
    const draft = composeAnnouncement(profile, { ...announcement, once });
    return draft.ok ? render(draft) : '';
  };
  const once = announcement.once ?? {};
  const current = shown(once);
  if (!current) return [];
  // Ce qui est retenu sans rien dire : une retouche revenue à cette valeur disparaît des choix.
  const retained = preferencesFor(profile);
  const effective = preferencesFor(profile, once);
  const choose = <K extends keyof Preferences>(key: K, value: Preferences[K]): Preferences => {
    const { [key]: _old, ...rest } = once;
    const usual =
      key === 'direction'
        ? (retained.direction ?? profile.directions[0])
        : (retained[key] ?? false);
    return value === usual ? rest : { ...rest, [key]: value };
  };

  const found: Correction[] = CORRECTIONS.map(([key, say]) => ({
    key,
    say,
    on: !!effective[key],
    once: choose(key, !effective[key]),
  })).filter((correction) => shown(correction.once) !== current);

  let direction = effective.direction ?? profile.directions[0]!;
  for (let i = 1; i < profile.directions.length; i++) {
    direction = nextDirection(profile, direction);
    const next = choose('direction', direction);
    if (shown(next) === current) continue;
    found.push({ key: 'direction', say: 'Autre mise en page', on: false, once: next });
    break;
  }
  return found;
}
