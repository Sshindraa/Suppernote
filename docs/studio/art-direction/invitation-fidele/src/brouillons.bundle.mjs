// Produit par moteurs/build.mjs, ne pas modifier à la main.
// source 9d65897cd298f471 apps/dashboard/src/features/studio/draft-changes.ts
// source 1d0f65931af78209 apps/dashboard/src/features/studio/invitation.ts
// source 8e20f1d598bfdc1b apps/dashboard/src/lib/format.ts
// euros:euros
var eurFormat = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

// apps/dashboard/src/features/studio/invitation.ts
function formatDay(date, options) {
  return /* @__PURE__ */ new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', options);
}
var capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);
function formatPrice(priceCents) {
  if (typeof priceCents !== 'number') return null;
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: priceCents % 100 === 0 ? 0 : 2,
  }).format(priceCents / 100);
}
function composeInvitation(args) {
  const moment = `${formatDay(args.date, { weekday: 'long' })} ${args.period}`;
  const dish = args.menu.charAt(0).toLowerCase() + args.menu.slice(1);
  const price = formatPrice(args.priceCents);
  const subject = !price
    ? `${capitalize(moment)} : ${dish}`
    : args.order === 'PRICE_FIRST'
      ? `${price} la formule · ${args.menu} ${moment}`
      : `${capitalize(moment)} : ${dish}, formule à ${price}`;
  return { subject, body: '' };
}

// apps/dashboard/src/features/studio/draft-changes.ts
function mentionedPrices(text) {
  return Array.from(text.matchAll(/(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?\b)/gi), (match) =>
    Math.round(Number(match[1].replace(',', '.')) * 100),
  );
}
var FORMULA_PRICE =
  /(?:formule|menu)(?:\s+(?:du\s+(?:jour|midi)|midi))?(?:\s+(?:est|reste|passe))?\s*(?:à|:)?\s*\d+(?:[.,]\d{1,2})?\s*(?:€|euros?\b)|\d+(?:[.,]\d{1,2})?\s*(?:€|euros?\b)\s*(?:la|le|pour la|pour le)\s+(?:formule|menu)/gi;
function unrecordedFacts(saved, now) {
  const formula = mentionedPrices((saved.match(FORMULA_PRICE) ?? []).join('\n'));
  const announced = formula.length > 0 ? formula : mentionedPrices(saved);
  return {
    prices: [...new Set(announced)].filter((price) => price !== now.priceCents),
    dishes: [],
  };
}
var normalize = (value) => value.toLocaleLowerCase('fr-FR').replace(/’/g, "'");
function citedDish(text, former, current) {
  const haystack = normalize(text);
  if (haystack.includes(normalize(former))) return normalize(former);
  const head = normalize(former).split(' ')[0];
  return head.length >= 5 && !normalize(current).includes(head) && haystack.includes(head)
    ? head
    : null;
}
function formerFacts(saved, now) {
  if (!saved || saved.facts.date !== now.date) return { prices: [], dishes: [] };
  const prices = [...saved.former.prices, saved.facts.priceCents].filter(
    (price) => price !== null && price !== now.priceCents,
  );
  const dishes = [...saved.former.dishes, saved.facts.dish].filter(
    (dish) => normalize(dish) !== normalize(now.dish),
  );
  return { prices: [...new Set(prices)], dishes: [...new Set(dishes)] };
}
function staleIn(text, former, now) {
  const cited = mentionedPrices(text);
  return {
    prices: former.prices.filter((price) => cited.includes(price)),
    dishes: former.dishes.filter((dish) => citedDish(text, dish, now.dish) !== null),
  };
}
var hasStale = (stale) => stale.prices.length + stale.dishes.length > 0;
function staleSentence(owner, text, stale, now) {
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
function factChanges(saved, now) {
  if (!saved || saved.facts.date !== now.date) return [];
  const before = saved.facts;
  const changes = [];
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
export {
  composeInvitation,
  factChanges,
  formatDay,
  formatPrice,
  formerFacts,
  staleIn,
  staleSentence,
  unrecordedFacts,
};
