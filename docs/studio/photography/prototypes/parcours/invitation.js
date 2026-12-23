// Composition d'une invitation, commune aux deux parcours. Chaque fait est dit une fois :
// le jour, puis le plat, puis les horaires. La phrase facultative n'est gardée que si elle apporte un fait.
const flat = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
const terms = (s) =>
  flat(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 3);

/** null si la phrase est vide ou redit le plat, le jour ou les horaires. */
export function extraLine(line, { dishName, when, hours }) {
  const text = String(line ?? '').trim();
  if (!terms(text).length) return null;
  const said = new Set(terms(`${dishName} ${when} ${hours}`));
  const repeats = terms(text).some((t) => said.has(t)) || /\b\d{1,2}\s?h\b/i.test(text);
  return repeats ? null : text;
}

export function words({ dishName, when, hours, note }, houseName) {
  return {
    when,
    dish: dishName,
    hours: hours ? `Service ${hours}` : null,
    note: extraLine(note, { dishName, when, hours }),
    sign: houseName,
    subject: `${when}, ${dishName.charAt(0).toLocaleLowerCase('fr-FR')}${dishName.slice(1)}`,
  };
}

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(Boolean));
  return n;
};

/** La création complète. Sans image, la composition typographique prend toute la place. */
export function card(support, facts, houseName, src) {
  const w = words(facts, houseName);
  const line = (className, textContent) => textContent && el('p', { className, textContent });
  return el(
    'article',
    { className: `invite ${support}${src ? '' : ' typo'}` },
    support === 'email' && line('subject', `Objet : ${w.subject}`),
    src && el('img', { className: `media ${support}`, src, alt: `${w.dish}, photo de la maison` }),
    el(
      'div',
      { className: 'words' },
      line('when', w.when),
      line('dish', w.dish),
      line('hours', w.hours),
      line('note-line', w.note),
      line('sign', w.sign),
    ),
  );
}
