import type { Preferences } from '@suppernote/shared';
import { toZonedInput } from '@/lib/zoned-time';
import { readable, type Meal } from '../campaigns/new/campaign';
import { dayLabel } from './announce';

/** Ce que le gérant a touché ; le reste suit la version enregistrée la plus récente. */
export type Field =
  | 'dish'
  | 'service'
  | 'group'
  | 'recipients'
  | 'subject'
  | 'body'
  | 'photo'
  | 'look';

/** Ce qui se reprend après une fermeture : des choix et du texte, jamais la liste des clients. */
export type Work = {
  dish: string;
  /** Sa rubrique sur la carte : départage les homonymes. */
  category?: string;
  date: string;
  meal: Meal;
  groupId: string;
  subject?: string;
  body?: string;
  /** Le message d'un autre service, gardé pour le proposer à nouveau : jamais appliqué seul. */
  previous?: { key: string; body: string };
  /** Chaîne vide : sans photo ; absente : celle de la carte. */
  photo?: string;
  /** Les retouches de présentation de cette annonce. */
  taste?: Preferences;
  draft?: { id: string; updatedAt: string };
  changed?: Field[];
  /** Destinataires à retrouver après un conflit : en mémoire seulement, jamais écrits. */
  keep?: string[];
};

export type Saved = {
  id: string;
  status: string;
  /** Ne se réenregistre pas depuis « Annoncer un plat » (reprise). */
  elsewhere?: boolean;
  subject: string | null;
  bodyTemplate: string;
  targetServiceStart: string | null;
  updatedAt: string;
  photo: string | null;
  house: {
    headline?: string;
    facts?: { price?: number };
    source?: { taste?: Preferences; dish?: { name: string; category: string } };
  } | null;
  segmentId: string | null;
  recipients: string[];
};

export const parisParts = (at: string) => {
  const local = toZonedInput(new Date(at), 'Europe/Paris');
  return {
    date: local.slice(0, 10),
    meal: (Number(local.slice(11, 13)) < 16 ? 'midi' : 'soir') as Meal,
  };
};

function theirsAsWork(saved: Saved, fallback: Work): Work {
  const service = saved.targetServiceStart ? parisParts(saved.targetServiceStart) : fallback;
  return {
    dish: saved.house?.headline ?? fallback.dish,
    category: saved.house?.source?.dish?.category ?? fallback.category,
    date: service.date,
    meal: service.meal,
    groupId: saved.segmentId ?? '',
    subject: saved.subject ? readable(saved.subject) : undefined,
    body: readable(saved.bodyTemplate).trim(),
    photo: saved.photo ?? '',
    taste: saved.house?.source?.taste,
    draft: { id: saved.id, updatedAt: saved.updatedAt },
  };
}

const aboutMyDish = (changed: Set<Field>) =>
  changed.has('dish') || changed.has('subject') || changed.has('body');

/** Mes changements reposés sur la version récente : un champ que je n'ai pas touché garde le sien. */
export function rebase(mine: Work, saved: Saved): Work {
  const changed = new Set(mine.changed);
  const theirs = theirsAsWork(saved, mine);
  return {
    ...theirs,
    // Son texte reste au brouillon : la page le relit à son plat et à son service, sans le recopier
    // sur les miens. Le mien parle du plat sur lequel je l'ai écrit : ce plat le suit.
    subject: undefined,
    body: undefined,
    ...(aboutMyDish(changed) && { dish: mine.dish, category: mine.category }),
    ...(changed.has('service') && { date: mine.date, meal: mine.meal }),
    ...(changed.has('group') && { groupId: mine.groupId }),
    ...(changed.has('subject') && { subject: mine.subject }),
    ...(changed.has('body') && { body: mine.body }),
    ...(changed.has('photo') && { photo: mine.photo }),
    ...(changed.has('look') && { taste: mine.taste }),
    ...((changed.has('recipients') || changed.has('group')) && { keep: mine.keep }),
    changed: mine.changed,
  };
}

export type Difference = { label: string; mine: string; theirs: string };

const service = ({ date, meal }: Work) =>
  `${dayLabel(date)} · ${meal === 'midi' ? 'Midi' : 'Soir'}`;

/** Seulement ce que j'ai changé et qui n'est pas pareil de l'autre côté. */
export function differences(mine: Work, saved: Saved): Difference[] {
  const changed = new Set(mine.changed);
  const theirs = theirsAsWork(saved, mine);
  // Deux homonymes : le nom seul ne dirait pas qu'il s'agit de deux plats.
  const twins =
    mine.dish === theirs.dish &&
    !!mine.category &&
    !!theirs.category &&
    mine.category !== theirs.category;
  const plate = ({ dish, category }: Work) => (twins ? `${dish} (${category})` : dish);
  const list: Array<[Field, string, string, string]> = [
    ['dish', 'Plat', plate(mine), plate(theirs)],
    ['service', 'Service', service(mine), service(theirs)],
    ['subject', 'Objet', mine.subject ?? '', theirs.subject ?? ''],
    ['body', 'Message', (mine.body ?? '').trim(), theirs.body ?? ''],
    [
      'photo',
      'Photo',
      mine.photo ? 'Une photo' : 'Sans photo',
      theirs.photo ? 'Une photo' : 'Sans photo',
    ],
    ['group', 'Groupe', 'Votre choix', 'Un autre choix'],
    ['recipients', 'Destinataires', 'Votre sélection', `${saved.recipients.length} personne(s)`],
  ];
  return list
    .filter(([field, , a, b]) => {
      if (!(field === 'dish' ? aboutMyDish(changed) : changed.has(field))) return false;
      if (field === 'photo') return (mine.photo ?? '') !== theirs.photo;
      if (field === 'group') return mine.groupId !== theirs.groupId;
      if (field === 'recipients')
        return !!mine.keep && [...mine.keep].sort().join() !== [...saved.recipients].sort().join();
      return a !== b;
    })
    .map(([, label, a, b]) => ({ label, mine: a, theirs: b }));
}
