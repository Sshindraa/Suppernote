/**
 * Ce qui a changé entre l'enregistrement d'un brouillon et sa reprise.
 * La provenance d'un texte vient des gestes du gérant, jamais d'une comparaison de textes.
 */
import { formatPrice } from './invitation';

/** `unknown` : brouillon antérieur à la provenance, à conserver tel quel. */
export type TextOrigin = 'composed' | 'manual' | 'unknown';

export type DraftFacts = { date: string; dish: string; priceCents: number | null };

export type FormerFacts = { prices: number[]; dishes: string[] };

export type DraftProvenance = {
  subject: TextOrigin;
  body: TextOrigin;
  facts: DraftFacts;
  /** Valeurs remplacées que le texte cite encore : la contradiction reste connue. */
  former: FormerFacts;
};

export function mentionedPrices(text: string): number[] {
  return Array.from(text.matchAll(/(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?\b)/gi), (match) =>
    Math.round(Number(match[1]!.replace(',', '.')) * 100),
  );
}

/** « 16 € la formule », « La formule est à 16 € » : un montant écrit comme celui de la formule. */
const FORMULA_PRICE =
  /(?:formule|menu)(?:\s+(?:du\s+(?:jour|midi)|midi))?(?:\s+(?:est|reste|passe))?\s*(?:à|:)?\s*\d+(?:[.,]\d{1,2})?\s*(?:€|euros?\b)|\d+(?:[.,]\d{1,2})?\s*(?:€|euros?\b)\s*(?:la|le|pour la|pour le)\s+(?:formule|menu)/gi;

/**
 * Brouillon sans provenance : les montants contredits se lisent dans le texte enregistré, pour que
 * le retoucher ne les fasse pas oublier. Un prix de formule écarte les prix annexes.
 */
export function unrecordedFacts(saved: string, now: DraftFacts): FormerFacts {
  const formula = mentionedPrices((saved.match(FORMULA_PRICE) ?? []).join('\n'));
  const announced = formula.length > 0 ? formula : mentionedPrices(saved);
  return {
    prices: [...new Set(announced)].filter((price) => price !== now.priceCents),
    dishes: [],
  };
}

const normalize = (value: string) => value.toLocaleLowerCase('fr-FR').replace(/’/g, "'");

/** Nom complet, ou premier mot du plat (« blanquette ») quand le nouveau plat en a un autre. */
function citedDish(text: string, former: string, current: string): string | null {
  const haystack = normalize(text);
  if (haystack.includes(normalize(former))) return normalize(former);
  const head = normalize(former).split(' ')[0]!;
  return head.length >= 5 && !normalize(current).includes(head) && haystack.includes(head)
    ? head
    : null;
}

/** Valeurs remplacées depuis l'enregistrement, y compris celles déjà signalées auparavant. */
export function formerFacts(saved: DraftProvenance | undefined, now: DraftFacts): FormerFacts {
  if (!saved || saved.facts.date !== now.date) return { prices: [], dishes: [] };
  const prices = [...saved.former.prices, saved.facts.priceCents].filter(
    (price): price is number => price !== null && price !== now.priceCents,
  );
  const dishes = [...saved.former.dishes, saved.facts.dish].filter(
    (dish) => normalize(dish) !== normalize(now.dish),
  );
  return { prices: [...new Set(prices)], dishes: [...new Set(dishes)] };
}

/** Anciennes valeurs que ce texte cite encore. */
export function staleIn(text: string, former: FormerFacts, now: DraftFacts): FormerFacts {
  const cited = mentionedPrices(text);
  return {
    prices: former.prices.filter((price) => cited.includes(price)),
    dishes: former.dishes.filter((dish) => citedDish(text, dish, now.dish) !== null),
  };
}

export const hasStale = (stale: FormerFacts) => stale.prices.length + stale.dishes.length > 0;

export function staleSentence(
  owner: 'Votre objet' | 'Votre mot',
  text: string,
  stale: FormerFacts,
  now: DraftFacts,
): string | null {
  if (!hasStale(stale)) return null;
  const parts = stale.prices.map((price) =>
    now.priceCents === null
      ? `${formatPrice(price)}, qui n’est pas confirmé pour ce service`
      : `${formatPrice(price)}, le tarif confirmé est ${formatPrice(now.priceCents)}`,
  );
  for (const dish of stale.dishes) {
    parts.push(`« ${citedDish(text, dish, now.dish)} », le plat confirmé est « ${now.dish} »`);
  }
  return `${owner} mentionne ${parts.join(' et ')}.`;
}

/** Ce qui change dans les parties que l'invitation écrit elle-même. */
export function factChanges(saved: DraftProvenance | undefined, now: DraftFacts): string[] {
  if (!saved || saved.facts.date !== now.date) return [];
  const before = saved.facts;
  const changes: string[] = [];
  if (before.priceCents !== now.priceCents) {
    if (now.priceCents === null) {
      changes.push(
        `Le prix n’est plus confirmé. ${formatPrice(before.priceCents)} a été retiré de l’invitation.`,
      );
    } else if (before.priceCents === null) {
      changes.push(`Formule désormais confirmée à ${formatPrice(now.priceCents)}.`);
    } else {
      changes.push(
        `Formule actualisée : ${formatPrice(now.priceCents)} au lieu de ${formatPrice(before.priceCents)}.`,
      );
    }
  }
  if (normalize(before.dish) !== normalize(now.dish)) {
    changes.push(`Plat actualisé : ${now.dish} au lieu de ${before.dish}.`);
  }
  return changes;
}

/** Espace insécable à l'affichage seulement : la saisie du gérant n'est pas modifiée. */
export function keepPunctuationAttached(line: string): string {
  return line.replace(/ (?=[!?;:»])/g, '\u00a0').replace(/« /g, '«\u00a0');
}
