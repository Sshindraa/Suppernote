// Sépare le dessin du texte : le gabarit garde ses formes et ses couleurs, mais chaque texte visible
// est recomposé à partir des faits ou d'une formulation établie. Le texte fixe d'un gabarit n'a aucun privilège.
import { faitsPublies, faitsFermeture } from './faits.mjs';
import { etablir, accrocheMaison, objet, remplir, normaliser, maj } from './redaction.mjs';

const BLOCS =
  'p,h1,h2,h3,h4,h5,h6,li,td,th,div,a,button,caption,figcaption,blockquote,dt,dd,label,text,body';
const RELIANT = /^(?:le|de|à|du|[\s·,:;.\-–|])*$/i;
const CHAMP = /\{\{\s*([a-z_0-9]+)\s*\}\}/g;

/** Retire tout ce qui pourrait porter du texte hors du flux : attributs, images, CSS « content », liens. */
function purger(doc) {
  const w = doc.createTreeWalker(doc, 128),
    commentaires = [];
  while (w.nextNode()) commentaires.push(w.currentNode);
  commentaires.forEach((c) => c.remove());
  doc
    .querySelectorAll(
      'script,img,picture,video,audio,iframe,object,embed,canvas,noscript,template,svg title,svg desc',
    )
    .forEach((e) => e.remove());
  doc.querySelectorAll('*').forEach((e) => {
    for (const a of [...e.attributes])
      if (
        /^(title|alt|placeholder|value|aria-label|aria-description|aria-roledescription)$/.test(
          a.name,
        ) ||
        (a.name.startsWith('data-') && !/^data-(si|sans)$/.test(a.name))
      )
        e.removeAttribute(a.name);
    if (e.hasAttribute('href') && e.tagName.toLowerCase() === 'a') e.setAttribute('href', '#');
    if (e.hasAttribute('style')) e.setAttribute('style', propre(e.getAttribute('style')));
  });
  doc.querySelectorAll('style').forEach((s) => {
    s.textContent = propre(s.textContent);
  });
}
const propre = (css) =>
  css
    .replace(/content\s*:\s*(?!(""|'')\s*[;}!])[^;}]+/gi, 'content:""')
    .replace(/url\((?!\s*["']?(data:font\/|[\w.-]+\.woff2))[^)]*\)/gi, 'none')
    .replace(/@import[^;]+;/gi, '');

function groupes(doc) {
  const w = doc.createTreeWalker(doc.body, 4),
    g = new Map();
  while (w.nextNode()) {
    const t = w.currentNode;
    if (!t.textContent.trim() || t.parentElement.closest('style,[data-manuel]')) continue;
    const bloc = t.parentElement.closest(BLOCS) ?? doc.body;
    if (!g.has(bloc)) g.set(bloc, []);
    g.get(bloc).push(t);
  }
  return [...g].map(([bloc, noeuds]) => ({
    bloc,
    noeuds,
    gabarit: noeuds
      .map((n) => n.textContent)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  }));
}

function ecrire(groupe, texte) {
  if (!texte) {
    groupe.noeuds.forEach((n) => {
      n.textContent = '';
    });
    if (!groupe.bloc.textContent.trim() && !groupe.bloc.querySelector('svg')) groupe.bloc.remove();
    return;
  }
  groupe.noeuds.forEach((n, i) => {
    n.textContent = i ? '' : texte;
  });
}

export function composer(
  doc,
  {
    offre,
    fermeture,
    maison,
    lien,
    ordre = 'DEFAULT',
    contexte = {},
    voix = null,
    allege = false,
    mot = '',
  },
) {
  const source = fermeture
    ? faitsFermeture({ ...fermeture, maison })
    : faitsPublies({ offre, maison, lien });
  if (source.etat !== 'ok') {
    doc.body.replaceChildren();
    return { etat: source.etat, raison: source.raison, objet: '', journal: [], notes: [] };
  }
  const faits = source.faits,
    ctx = { ...contexte, date: fermeture ? fermeture.date : offre.date };
  const journal = [],
    emis = new Set();

  purger(doc);
  doc.querySelectorAll('[data-si]').forEach((e) => {
    if (!faits[e.dataset.si]) e.remove();
  });
  doc.querySelectorAll('[data-sans]').forEach((e) => {
    if (faits[e.dataset.sans]) e.remove();
  });

  const liste = groupes(doc);
  const dit = new Set();
  if (liste.some((g) => /\{\{\s*jour_num\s*\}\}/.test(g.gabarit))) dit.add('date').add('quand');
  let annonce = false,
    voixPosee = false;

  for (const g of liste) {
    const champs = [...g.gabarit.matchAll(CHAMP)].map((m) => m[1]);
    const lettres = g.gabarit.replace(CHAMP, ' ').trim();
    const action = Boolean(g.bloc.closest('[data-si="reservation"]')) && g.bloc.matches('a,button');
    const restants = champs.filter((c) => !dit.has(c) && faits[c] != null);
    const lesFaits = () =>
      restants.length
        ? maj(restants.map((c) => faits[c]).join(restants.includes('prix') ? ' ' : ', '))
        : '';
    if (champs.includes('titre')) annonce = true;

    if (RELIANT.test(lettres)) {
      if (restants.length === champs.length) {
        for (const n of g.noeuds)
          n.textContent = n.textContent.replace(CHAMP, (m, k) => faits[k] ?? '');
        const premier = g.noeuds[0];
        if (champs[0] === 'moment') premier.textContent = maj(premier.textContent.trimStart());
      } else ecrire(g, lesFaits());
    } else {
      const phrase = remplir(g.gabarit, faits),
        regle = etablir(phrase, faits, ctx);
      const libre = !regle || ['accroche', 'rubrique', 'mention'].includes(regle.role);
      if (voix && action) ecrire(g, voix === 'directe' ? 'Je réserve' : 'Réserver');
      else if (voix && libre && !g.bloc.closest('.pied') && !fermeture) {
        ecrire(
          g,
          !voixPosee && voix === 'directe' ? accrocheMaison(faits, ctx, maison.formules) : '',
        );
        voixPosee = true;
      } else if (regle && !(regle.role === 'annonce' && annonce)) {
        if (regle.role === 'annonce') annonce = true;
        // Établie : on remplit les champs à leur place, la mise en forme et les espaces du gabarit restent.
        for (const n of g.noeuds)
          n.textContent = n.textContent.replace(CHAMP, (m, k) => faits[k] ?? '');
      } else {
        let remplacement;
        if (regle?.role === 'annonce') remplacement = 'Jusqu’à';
        else if (action) remplacement = 'Réserver une table';
        else remplacement = lesFaits();
        journal.push({
          avant: phrase,
          apres: remplacement,
          raison: regle ? 'annonce déjà faite' : 'tournure non établie',
        });
        ecrire(g, remplacement);
      }
    }
  }
  const titre = objet(faits, ordre);
  doc.title = titre;

  const style = doc.createElement('style');
  style.textContent =
    'h1,h2,.plat,.titre,[data-si="prix"],[data-si="prix"] *{text-wrap:balance}h1,h2,.plat,.titre{hyphens:manual!important;overflow-wrap:break-word!important}' +
    (allege
      ? '.mail,.mail *:not([data-si="reservation"] a),body>*,body>* *:not([data-si="reservation"] a){background:transparent!important;color:#22201c!important;border-color:#d8d0bd!important;box-shadow:none!important}.mail,body{background:#fbf8f1!important}[data-si="reservation"] a{border-radius:8px}'
      : '');
  doc.head.appendChild(style);
  if (allege) {
    doc.querySelectorAll('svg,[aria-hidden="true"]').forEach((e) => e.remove());
    doc.querySelectorAll('td,div,span').forEach((e) => {
      if (!e.textContent.trim() && !e.children.length) e.remove();
    });
  }
  if (mot) {
    const p = doc.createElement('p');
    p.setAttribute('data-manuel', '');
    p.style.cssText =
      'margin:18px 24px;font-size:17px;line-height:1.5;text-align:center;white-space:pre-wrap';
    p.textContent = mot;
    const avant = doc.querySelector('[data-si="reservation"], .pied');
    if (avant) avant.before(p);
    else doc.body.appendChild(p);
  }
  for (const g of groupes(doc)) emis.add(normaliser(g.gabarit));
  doc.__studio = { emis, objet: titre, faits, ctx, ordre };
  return { etat: 'ok', objet: titre, journal, notes: source.notes, faits };
}

/** Le bloc n'est-il fait que de faits de l'offre, liés par de la ponctuation ou de petits mots ? */
function queDesFaits(texte, faits) {
  let reste = normaliser(texte);
  const valeurs = Object.values(faits)
    .filter((v) => typeof v === 'string' && v)
    .map(normaliser)
    .sort((a, b) => b.length - a.length);
  for (const v of valeurs)
    reste = reste.replace(
      new RegExp(
        `(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`,
        'gu',
      ),
      ' ',
    );
  return RELIANT.test(reste);
}

/**
 * Contrôle du rendu final. Il ne croit pas la composition sur parole : chaque texte visible et l'objet sont
 * rejugés d'après les faits, et les preuves à la date de `contexte` (par défaut, celle de la composition).
 */
export function controler(doc, objetAffiche = doc.title, contexte = null) {
  const s = doc.__studio,
    ecarts = [];
  if (!s) return ['pièce non composée'];
  const ctx = contexte ? { ...contexte, date: s.ctx.date } : s.ctx;
  for (const g of groupes(doc)) {
    const extrait = g.gabarit.slice(0, 60);
    if (!etablir(g.gabarit, s.faits, ctx) && !queDesFaits(g.gabarit, s.faits))
      ecarts.push(`texte non admissible : « ${extrait} »`);
    else if (!s.emis.has(normaliser(g.gabarit)))
      ecarts.push(`texte ajouté après composition : « ${extrait} »`);
  }
  for (const e of doc.body.querySelectorAll('*'))
    for (const p of ['::before', '::after', '::marker']) {
      const c = doc.defaultView?.getComputedStyle(e, p).content;
      if (c && !['none', 'normal', '""', "''"].includes(c)) ecarts.push(`texte en CSS : ${c}`);
    }
  if (doc.querySelector('img,picture,video,canvas,iframe,object,embed'))
    ecarts.push('image ou média : son contenu ne peut pas être vérifié');
  if (objetAffiche !== s.objet) ecarts.push('objet modifié après composition');
  else if (objetAffiche !== objet(s.faits, s.ordre))
    ecarts.push('objet non admissible : il ne vient pas des faits de l’offre');
  return ecarts;
}
