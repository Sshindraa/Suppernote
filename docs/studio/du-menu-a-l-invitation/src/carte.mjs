// De la carte PUBLIÉE de Connect à l'invitation d'un service. Règles pures : rien n'est écrit sur le site.
// Un plat n'a pas d'identifiant dans Connect : rien n'est rapproché sur le seul nom ni sur la position.
import { formatDay } from '../../art-direction/invitation-fidele/src/brouillons.bundle.mjs';

const AMBIGU = /formule|menu|pour (deux|2)|à partager|par personne|entrée|dessert|boisson|compris/i;
// Une description qui porte une quantité ou une condition suit le prix, telle qu'écrite. Le doute profite à la mention :
// la recopier à tort n'invente rien, l'oublier change le sens du prix. Repérage partiel, pas une compréhension.
const CONDITION =
  /\d|(?<!\p{L})(une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|douze|demi|douzaine|pièces?|kilo|pour|par|à partir|minimum|avec|selon|uniquement|seulement|sur commande|supplément)(?!\p{L})/iu;
export const mentionDe = (description) => (CONDITION.test(description) ? description : null);
/** Deux écritures qui ne diffèrent que par la ponctuation, les majuscules ou les espaces disent la même chose. */
const sansPonctuation = (t) =>
  t
    .toLocaleLowerCase('fr-FR')
    .replace(/(\d)[.,](?=\d)/g, '$1,')
    .replace(/(?!(?<=\d),(?=\d))\p{P}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const centimes = (t) =>
  /^\s*\d{1,6}([.,]\d{1,2})?\s*$/.test(t ?? '')
    ? Math.round(Number(t.trim().replace(',', '.')) * 100)
    : null;

/** Ce que le public voit aujourd'hui. Ni le brouillon, ni les valeurs de démonstration, ni le lien externe. */
export function cartePubliee(connect) {
  const d = connect.published,
    vide = { plats: [], lien: d?.menuUrl ?? '', publieLe: connect.history?.[0]?.at ?? null };
  if (!d) return { ...vide, etat: 'absente' };
  if (d.hidden.includes('carte')) return { ...vide, etat: 'masquee' };
  const plats = d.menu.flatMap((c) =>
    c.dishes
      .filter((x) => x.name.trim())
      .map((x) => ({
        restaurant: connect.restaurantId,
        categorie: c.name,
        nom: x.name.trim(),
        description: x.description.trim(),
        prixCents: centimes(x.price),
        portee: AMBIGU.test(`${c.name} ${x.name} ${x.description}`) ? 'ambigue' : 'plat',
      })),
  );
  if (!plats.length) return { ...vide, etat: d.menuUrl ? 'lien' : 'vide' };
  return { ...vide, etat: 'ok', plats };
}

const meme = (a, b) => {
  if (a !== b) throw new Error('Ce plat vient d’un autre établissement.');
};
const neuf = (restaurant, offre, source) => ({
  restaurant,
  offre,
  source,
  exception: false,
  vu: null,
  mot: '',
  objet: null,
});
const offreDe = ({ date, service }, plat, prixCents, type, mention) => ({
  date,
  service,
  plat,
  type,
  mention,
  libelle: null,
  composition: '',
  groupeMin: null,
  prixCents,
  prixConfirme: prixCents != null,
});
// « carte » : le prix tel qu'il est écrit, sans « le plat » ni « la formule » que la source ne dit pas.
const typeDe = (portee) => (portee === 'plat' ? 'carte' : null);
const sourceCarte = (p, publieLe) => ({
  genre: 'carte',
  categorie: p.categorie,
  nom: p.nom,
  description: p.description,
  prixCents: p.prixCents,
  portee: p.portee,
  publieLe,
});

/** Le gérant désigne un plat pour un service : ce geste vaut confirmation de sa présence ce jour-là. */
export function depuisPlat(connect, plat, service) {
  if (!plat) return null;
  meme(plat.restaurant, connect.restaurantId);
  return neuf(
    connect.restaurantId,
    offreDe(service, plat.nom, plat.prixCents, typeDe(plat.portee), mentionDe(plat.description)),
    sourceCarte(plat, cartePubliee(connect).publieLe),
  );
}

const JOUR_ECRIT = /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/i;
/** Lecture SCÉNARISÉE d'une ligne collée : quelques repères, aucune compréhension. */
export function lireLigne(texte, { date, service }) {
  const ligne = texte.trim(),
    incertain = [];
  if (/https?:\/\/|www\./i.test(ligne))
    return {
      texte: ligne,
      plat: '',
      prixCents: null,
      type: null,
      incertain: ['Un lien n’est pas ouvert. Collez le texte de votre plat.'],
    };
  const MONTANT = /(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?\b)/gi;
  const montants = [...ligne.matchAll(MONTANT)].map((m) => centimes(m[1]));
  const dit = /\ble plat\b/i.test(ligne)
    ? 'plat'
    : /formule|menu/i.test(ligne)
      ? 'formule'
      : /par personne/i.test(ligne)
        ? 'personne'
        : null;
  const type = montants.length !== 1 ? null : (dit ?? (AMBIGU.test(ligne) ? null : 'carte'));
  const parts = ligne
    .split(/\s*[—–|;]\s*|\s+-\s+/)
    .map((part) =>
      part
        .replace(MONTANT, '')
        .replace(/\b(le plat|la formule|formule|menu|par personne)\b/gi, '')
        .replace(new RegExp(JOUR_ECRIT.source, 'gi'), '')
        .replace(/\b(ce |au )?(midi|soir|déjeuner|dîner)\b/gi, '')
        .replace(/^[\s,.:·]+|[\s,.:·]+$/g, ''),
    )
    .filter(Boolean);
  // Le plat est la plus longue partie sans quantité ni condition ; tout le reste est gardé tel quel, dans l'ordre.
  const sans = parts.filter((x) => !CONDITION.test(x));
  const plat = [...(sans.length ? sans : parts)].sort((a, b) => b.length - a.length)[0] ?? '';
  const mention = parts.filter((x) => x !== plat).join(', ') || null;
  const jour = ligne.match(JOUR_ECRIT)?.[1].toLowerCase(),
    attendu = formatDay(date, { weekday: 'long' });
  const moment = /\b(soir|dîner)\b/i.test(ligne)
    ? 'soir'
    : /\b(midi|déjeuner)\b/i.test(ligne)
      ? 'midi'
      : null;
  if ((jour && jour !== attendu) || (moment && moment !== service))
    incertain.push(
      `La ligne parle de ${[jour, moment].filter(Boolean).join(' ')} : votre invitation est pour ${attendu} ${service}.`,
    );
  if (montants.length > 1) incertain.push('Deux montants dans la ligne : aucun n’est repris.');
  else if (montants.length && !type) incertain.push('La ligne ne dit pas ce que couvre ce prix.');
  if (!plat) incertain.push('Je ne trouve pas le nom du plat.');
  return {
    texte: ligne,
    plat: plat.charAt(0).toUpperCase() + plat.slice(1),
    prixCents: montants.length === 1 ? montants[0] : null,
    type,
    mention,
    incertain,
  };
}
export function depuisLigne(connect, l, service) {
  return l.plat
    ? neuf(connect.restaurantId, offreDe(service, l.plat, l.prixCents, l.type, l.mention ?? null), {
        genre: 'ligne',
        texte: l.texte,
        prixCents: l.prixCents,
      })
    : null;
}

/** Correction pour ce service seulement. La carte publiée reste ce qu'elle est. */
export function corrigerPrix(b, prixCents) {
  return {
    ...b,
    offre: { ...b.offre, prixCents, prixConfirme: prixCents != null },
    exception: prixCents !== b.source.prixCents,
  };
}
export function preciserPortee(b, type) {
  return type === 'sans-prix'
    ? { ...b, offre: { ...b.offre, type: null, prixCents: null, prixConfirme: false } }
    : { ...b, offre: { ...b.offre, type, precise: true } };
}

// La carte dit-elle encore ce que l'invitation reprend ? Nom, prix, portée et mention, où que le plat soit rangé.
const memeNom = (p, s) => sansPonctuation(p.nom) === sansPonctuation(s.nom);
// Une simple phrase d'ingrédients retirée ne change rien à l'invitation ; une quantité ou une condition retirée, si.
const memeMention = (p, s) =>
  sansPonctuation(p.description) === sansPonctuation(s.description) ||
  (!p.description && !mentionDe(s.description));
const soutient = (p, s) =>
  memeNom(p, s) && p.prixCents === s.prixCents && p.portee === s.portee && memeMention(p, s);
const empreinte = (e) =>
  JSON.stringify([
    e.genre,
    e.plat && [e.plat.prixCents, e.plat.portee, sansPonctuation(e.plat.description)],
    e.candidats?.map((p) => [p.categorie, p.prixCents, sansPonctuation(p.description)]),
    e.etat,
  ]);
function comparer(b, connect) {
  meme(b.restaurant, connect.restaurantId);
  if (b.source.genre !== 'carte') return null;
  const c = cartePubliee(connect),
    s = b.source;
  if (c.etat !== 'ok') return { genre: 'carte-retiree', etat: c.etat };
  if (c.plats.some((p) => soutient(p, s))) return null;
  const memes = c.plats.filter((p) => memeNom(p, s)),
    ici = memes.filter((p) => p.categorie === s.categorie);
  if (ici.length !== 1) return { genre: 'introuvable', candidats: memes };
  const [p] = ici,
    mention = !memeMention(p, s);
  return {
    genre: p.prixCents !== s.prixCents ? 'prix' : mention ? 'mention' : 'portee',
    plat: p,
    avant: mention ? s.description : null,
    exception: b.exception,
  };
}
/** La carte publiée dit-elle encore ce que l'invitation a repris, même si le gérant a gardé sa version ? */
export function encorePublie(b, connect) {
  return b.source.genre === 'carte' && !comparer(b, connect);
}
/** L'écart à montrer au gérant, ou null. Un écart déjà vu et gardé n'est pas remontré. */
export function ecart(b, connect) {
  const e = comparer(b, connect);
  return e && b.vu !== empreinte(e) ? e : null;
}
export function garder(b, connect) {
  const e = comparer(b, connect);
  return e ? { ...b, vu: empreinte(e) } : b;
}
/** Sur le geste du gérant : reprendre ce que le même plat affiche. Ce qui n'a pas changé, et son exception, restent. */
export function reprendre(b, plat, connect) {
  meme(b.restaurant, connect.restaurantId);
  meme(plat.restaurant, connect.restaurantId);
  const prixCents = plat.prixCents !== b.source.prixCents ? plat.prixCents : b.offre.prixCents;
  // Une nouvelle mention reprise à la demande est confirmée par le gérant : elle est recopiée même sans repère.
  const mention = memeMention(plat, b.source) ? b.offre.mention : plat.description || null;
  return {
    ...b,
    offre: { ...b.offre, mention, prixCents, prixConfirme: prixCents != null },
    source: sourceCarte(plat, cartePubliee(connect).publieLe),
    exception: prixCents !== plat.prixCents,
    vu: null,
  };
}
/** Sur le geste du gérant : « c'est ce plat-là ». Une exception de prix déjà validée reste. */
export function rattacher(b, plat, connect) {
  meme(b.restaurant, connect.restaurantId);
  meme(plat.restaurant, connect.restaurantId);
  const prix = b.exception ? b.offre.prixCents : plat.prixCents;
  return {
    ...b,
    offre: {
      ...b.offre,
      plat: plat.nom,
      mention: mentionDe(plat.description),
      prixCents: prix,
      prixConfirme: prix != null,
      type: typeDe(plat.portee),
      precise: false,
    },
    source: sourceCarte(plat, cartePubliee(connect).publieLe),
    exception: b.exception && prix !== plat.prixCents,
    vu: null,
  };
}
