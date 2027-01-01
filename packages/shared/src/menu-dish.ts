/**
 * Quel plat de la carte une annonce désigne, et quels montants de son texte sont le prix de ce plat.
 * Une seule règle pour l'écran et le serveur. En cas de doute, on ne choisit pas : on demande.
 */
import type { ConnectDesign, SiteDish } from './connect-site';

export const plainDish = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Le prix écrit dans la carte, en centimes ; `null` s'il ne dit pas un montant et un seul. */
export function menuCents(price: string): number | null {
  const found = /^\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*€?\s*$/.exec(price);
  const cents = found ? Math.round(Number(found[1]!.replace(',', '.')) * 100) : 0;
  return cents > 0 ? cents : null;
}

/** Un montant tel qu'on le cite : « 24 », « 32,50 ». */
export const priceText = (cents: number) =>
  (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100)).replace('.', ',');

/** Le prix de la carte dans une phrase : elle l'écrit « 24 » ou « 24 € ». */
export function menuPriceLabel(price: string): string {
  const cents = menuCents(price);
  return cents ? `${priceText(cents)} €` : price || 'prix non indiqué';
}

export type MenuEntry = { dish: SiteDish; category: string };
export type DishMatch =
  | ({ status: 'found' } & MenuEntry)
  /** Plusieurs plats portent ce nom, à des prix différents. */
  | { status: 'ambiguous'; choices: MenuEntry[] }
  /** `near` : un nom qui commence pareil. Jamais pris pour le plat lui-même. */
  | { status: 'missing'; near?: MenuEntry };

const entries = (design: ConnectDesign | null | undefined): MenuEntry[] =>
  (design?.menu ?? []).flatMap((category) =>
    category.dishes.map((dish) => ({ dish, category: category.name })),
  );

/** Le titre d'une annonce est le nom du plat, coupé à 120 signes. */
const keyOf = (name: string) => plainDish(name.trim().slice(0, 120));

/** `category` : la rubrique choisie à la création, pour départager les homonymes. */
export function findDish(
  design: ConnectDesign | null | undefined,
  name: string,
  category?: string,
): DishMatch {
  const wanted = keyOf(name);
  const all = entries(design);
  const exact = all.filter((entry) => keyOf(entry.dish.name) === wanted);
  if (!exact.length) {
    const near = all.find(({ dish }) => {
      const found = keyOf(dish.name);
      return !!found && (found.startsWith(`${wanted} `) || wanted.startsWith(`${found} `));
    });
    return { status: 'missing', ...(near && { near }) };
  }
  const here = category
    ? exact.filter((entry) => plainDish(entry.category) === plainDish(category))
    : [];
  // La rubrique départage ; sans elle, ou si le plat en a changé, un prix commun suffit.
  const pool = here.length ? here : exact;
  const prices = new Set(pool.map((entry) => menuCents(entry.dish.price)));
  return prices.size === 1
    ? { status: 'found', ...pool[0]! }
    : { status: 'ambiguous', choices: pool };
}

export const dishNames = (design: ConnectDesign | null | undefined) =>
  entries(design).map((entry) => entry.dish.name);

// « 24 € », « 24,50 € », « 24 euros », « 24€50 ».
const AMOUNT = /(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:€(\d{2}(?!\d))?|euros?\b|eur\b)/gi;
// Une phrase, pas une abréviation : « suppl. truffe » reste d'un seul tenant.
const SENTENCE = /[!?;\n]|\.(?=\s+\p{Lu}|\s*$)/gu;
/** Juste avant le montant : ce qui n'est pas le prix du plat. */
const NOT_THE_DISH =
  /(\+|\bsuppl[a-z.]*( [a-z'-]+){0,3}|\ben plus|\bau lieu de|\bacompte|\bremise|\breduction|\bcarte cadeau|\bbon d'achat|\bverre( [a-z'-]+){0,3}|\bbouteille( [a-z'-]+){0,3}|\bformule( [a-z'-]+){0,2}|\bmenu( [a-z'-]+){0,2}|\baccord( [a-z'-]+){0,3})( de| d'| a)? ?:? ?$/;
const AFTER_NOT_THE_DISH =
  /^ ?(de supplement|en supplement|en plus|le verre|la bouteille|d'acompte|de remise|de reduction|offerts?|(en|la) formule|le menu|pour (deux|trois|quatre|\d+)|les (deux|trois|quatre|\d+))\b/;
const QUANTITY =
  /\b(les (deux|trois|quatre|[2-9])|(deux|trois|quatre|[2-9]) (assiettes?|plats?|parts?|personnes?))( [a-z'-]+){0,2} (pour|a) ?$/;

export type Amount = {
  /** Tel qu'écrit, prêt à être cité : « 24 », « 24,50 ». */
  written: string;
  cents: number;
  /** Faux : supplément, formule, quantité ou prix d'un autre plat. */
  ofDish: boolean;
  start: number;
  end: number;
  /** Écrit « 24€50 » : le remplacement reprend aussi le signe. */
  split: boolean;
};

/** Où se termine le dernier nom de plat cité, et s'il s'agit de celui de l'annonce. */
function lastNamed(clause: string, dish: string, others: string[]) {
  let best = { end: -1, length: 0, own: false };
  for (const name of [dish, ...others]) {
    const key = plainDish(name);
    if (!key) continue;
    const at = clause.lastIndexOf(key);
    const end = at + key.length;
    if (at < 0 || end < best.end || (end === best.end && key.length <= best.length)) continue;
    best = { end, length: key.length, own: key === plainDish(dish) };
  }
  return best;
}

/** Tous les montants d'un texte, chacun rattaché ou non au plat annoncé. */
export function priceAmounts(text: string, dish: string, others: string[] = []): Amount[] {
  const found: Amount[] = [];
  const breaks = [...text.matchAll(SENTENCE)].map((match) => match.index + 1);
  let previous = 0;
  for (const match of text.matchAll(AMOUNT)) {
    const [whole, number, tail] = match as unknown as [string, string, string?];
    const start = match.index;
    const from = Math.max(previous, ...breaks.filter((at) => at <= start));
    previous = start + whole.length;
    const split = !!tail && !/[.,]/.test(number);
    const clause = plainDish(text.slice(from, start));
    const after = plainDish(text.slice(previous, previous + 40));
    const named = lastNamed(clause, dish, others);
    const marker = NOT_THE_DISH.exec(clause);
    const ofDish = !(
      AFTER_NOT_THE_DISH.test(after) ||
      QUANTITY.test(clause) ||
      // Un nom de plat cité après le mot l'emporte : « au menu les ravioles à 24 € ».
      (marker && !(named.own && named.end > marker.index)) ||
      (named.end >= 0 && !named.own) ||
      (named.end < 0 && /\b(formule|menu)\b/.test(clause))
    );
    found.push({
      written: split ? `${number},${tail}` : number,
      cents: Math.round(Number(number.replace(',', '.')) * 100) + (split ? Number(tail) : 0),
      ofDish,
      start,
      end: split ? previous : start + number.length,
      split,
    });
  }
  return found;
}

export const toCents = (price: string) => Math.round(Number(price.replace(',', '.')) * 100);

/** Remplace le prix du plat, et lui seul : ni un supplément, ni une formule, ni un autre plat. */
export function replaceDishPrice(
  text: string,
  from: string,
  to: string,
  dish: string,
  others: string[] = [],
) {
  const hits = priceAmounts(text, dish, others).filter(
    (a) => a.ofDish && a.cents === toCents(from),
  );
  const result = [...hits]
    .reverse()
    .reduce(
      (all, a) => all.slice(0, a.start) + (a.split ? `${to} €` : to) + all.slice(a.end),
      text,
    );
  return { text: result, count: hits.length };
}

export type Dish = {
  key: string;
  category: string;
  name: string;
  description: string;
  price: string | null;
  /** Le même prix en euros, pour les faits de l'annonce. */
  amount?: number;
  /** Prix écrit à la carte mais non repris : on ne sait pas ce qu'il couvre. */
  heldPrice?: string;
  image: string;
};

/** La carte ne dit pas ce que couvre le prix (formule, « pour deux »…) : aucun montant n'est repris. */
const AMBIGUOUS_PRICE = /formule|menu|pour (deux|2)|à partager|par personne|compris/i;
/** Dans un plat, ces mots annoncent une offre composée ; en nom de rubrique, ils classent seulement. */
const COMBINED_OFFER = /entrée|dessert|boisson/i;

const formatPrice = (cents: number) =>
  new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);

/** Les plats réellement visibles sur le site publié. */
export function publishedDishes(design: ConnectDesign | null | undefined): Dish[] {
  if (!design || design.hidden.includes('carte')) return [];
  return design.menu.flatMap((category, c) =>
    category.dishes.flatMap((dish, d) => {
      const name = dish.name.trim();
      if (!name) return [];
      const cents = menuCents(dish.price);
      const text = `${name} ${dish.description}`;
      const ambiguous =
        AMBIGUOUS_PRICE.test(`${category.name} ${text}`) || COMBINED_OFFER.test(text);
      return [
        {
          key: `${c}:${d}`,
          category: category.name,
          name,
          description: dish.description.trim(),
          price: !ambiguous && cents ? formatPrice(cents) : null,
          ...(!ambiguous && cents && { amount: cents / 100 }),
          ...(ambiguous && cents && { heldPrice: formatPrice(cents) }),
          image: dish.image,
        },
      ];
    }),
  );
}
