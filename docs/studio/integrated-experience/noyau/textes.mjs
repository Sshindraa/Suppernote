// Ce que disent les créations. Les textes composés suivent les faits du moment ; un texte écrit par le
// gérant n'est jamais réécrit : on le signale s'il contredit un fait (logique du lot C.2, reprise telle quelle).
import {
  composeInvitation,
  formatDay,
  formerFacts,
  staleIn,
  staleSentence,
  factChanges,
} from '../moteurs/brouillons.bundle.mjs';

const lowerFirst = (s) => s.charAt(0).toLocaleLowerCase('fr-FR') + s.slice(1);
export const longDay = (date) =>
  formatDay(date, { weekday: 'long', day: 'numeric', month: 'long' });
export const clock = (hhmm) => hhmm.replace(':00', ' h').replace(':', ' h ');

/** Les faits d'une occasion, tels qu'on les connaît maintenant. */
export function occasion(m, key) {
  const [kind, date] = key.split(':');
  const known = m.facts.dish[date];
  const dish = known && m.house.dishes[known.dishId];
  return {
    kind,
    date,
    dishId: dish?.id ?? null,
    dish: dish?.name ?? null,
    priceCents: m.house.priceLabel ? (m.facts.price?.value ?? null) : null,
  };
}

export function compose(m, draft) {
  const facts = occasion(m, draft.key);
  const { house } = m;
  if (facts.kind === 'fermeture') {
    const meal = house.period === 'midi' ? 'déjeuner' : 'dîner';
    return {
      ...facts,
      subject: draft.subject ?? `Pas de ${meal} ${longDay(facts.date)}`,
      mot: draft.mot ?? '',
      manual: { subject: draft.subject !== undefined, mot: draft.mot !== undefined },
    };
  }
  const usual = house.dishes[facts.dishId]?.mot ?? '';
  const preferred = m.preferences.mot?.value;
  const composed = facts.dish
    ? composeInvitation({
        period: house.period,
        date: facts.date,
        menu: facts.dish,
        priceCents: facts.priceCents,
        order: 'DEFAULT',
      }).subject
    : '';
  return {
    ...facts,
    subject: draft.subject ?? composed,
    mot: draft.mot ?? preferred ?? usual,
    manual: { subject: draft.subject !== undefined, mot: draft.mot !== undefined },
  };
}

/** Ce qu'on fige au moment d'une validation (ou du premier enregistrement d'un brouillon). */
export const snapshot = (content) => ({
  date: content.date,
  dishId: content.dishId,
  dish: content.dish,
  priceCents: content.priceCents,
  subject: content.subject,
  mot: content.mot,
  manual: content.manual,
});

/** Ce qui a changé depuis : les parties composées d'un côté, les textes du gérant de l'autre. */
export function changes(saved, m, content) {
  if (!saved?.dish || content.kind !== 'service') return { composed: [], manual: [] };
  const now = { date: content.date, dish: content.dish ?? '', priceCents: content.priceCents };
  const provenance = {
    facts: { date: saved.date, dish: saved.dish, priceCents: saved.priceCents },
    former: { prices: [], dishes: [] },
  };
  const former = formerFacts(provenance, now);
  const manual = [
    ['Votre objet', content.subject, content.manual.subject],
    ['Votre mot', content.mot, content.manual.mot],
  ]
    .filter(([, , isManual]) => isManual)
    .map(([owner, text]) => staleSentence(owner, text, staleIn(text, former, now), now))
    .filter(Boolean);
  return { composed: factChanges(provenance, now), manual };
}

export { lowerFirst };
