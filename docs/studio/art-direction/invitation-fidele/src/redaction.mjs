// Ce que Studio a le droit d'écrire : des faits, des formules d'invitation sans promesse vérifiable,
// des formulations liées à une preuve datée, et les mots que la maison a approuvés.
// C'est une liste de ce qui est permis, pas une liste d'interdits.
import { formatDay } from './brouillons.bundle.mjs';

export const FORMULES = [
  // invitations sans fait nouveau
  { t: 'Nous vous invitons à notre table', role: 'accroche' },
  { t: 'Nous vous invitons {moment}', role: 'accroche' },
  { t: 'Nous serions heureux de vous recevoir', role: 'accroche' },
  { t: 'Au plaisir de vous accueillir', role: 'accroche' },
  { t: 'Voici ce que nous vous proposons', role: 'accroche' },
  { t: 'À bientôt', role: 'accroche' },
  { t: 'À {jour} ?', role: 'accroche' },
  { t: 'À {jour}, peut-être ?', role: 'accroche' },
  { t: 'Au menu', role: 'rubrique' },
  { t: 'Réserver', role: 'action', si: ['reservation'] },
  { t: 'Je réserve', role: 'action', si: ['reservation'] },
  { t: 'Réserver une table', role: 'action', si: ['reservation'] },
  { t: 'Réserver ma table', role: 'action', si: ['reservation'] },
  { t: 'Réserver votre table', role: 'action', si: ['reservation'] },
  { t: 'Réservation en ligne', role: 'mention', si: ['reservation'] },
  { t: 'Pensez à réserver votre table', role: 'mention', si: ['reservation'] },
  // habillage des faits
  { t: 'Horaires : {heures}', role: 'libelle' },
  { t: 'Heures : {heures}', role: 'libelle' },
  { t: 'Service {moment} : {heures}', role: 'libelle' },
  { t: 'Jusqu’à', role: 'libelle', si: ['fermeture'] },
  { t: 'Jusqu’à {fermeture}', role: 'libelle', si: ['fermeture'] },
  { t: 'Fermeture à', role: 'annonce', si: ['fermeture'] },
  { t: 'Nous fermons à {fermeture}', role: 'annonce', si: ['fermeture'] },
  // formulations qui affirment quelque chose : chacune exige sa preuve datée
  { t: 'Servi en terrasse', role: 'accroche', preuve: 'terrasse' },
  { t: 'On vous sert en terrasse', role: 'accroche', preuve: 'terrasse' },
  { t: 'Les dernières places pour {jour}', role: 'accroche', preuve: 'dernieres_places' },
  { t: 'Comme chaque {jour}', role: 'accroche', preuve: 'chaque_semaine' },
  { t: 'Comme chaque {jour}, on vous attend', role: 'accroche', preuve: 'chaque_semaine' },
  // pied
  { t: 'Vous recevez cet e-mail parce que vous avez accepté nos messages', role: 'pied' },
  { t: 'Vous recevez cet e-mail parce que vous avez accepté les messages de {nom}', role: 'pied' },
  { t: 'Se désinscrire', role: 'pied' },
  { t: 'Exemple de démonstration : rien n’a été envoyé', role: 'pied' },
];

export const remplir = (t, faits) =>
  t.replace(/\{+\s*([a-z_0-9]+)\s*\}+/g, (m, k) => faits[k] ?? m);
export const normaliser = (t) =>
  t
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/['’]/g, '’')
    .replace(/\s+/g, ' ')
    .replace(/\s+([?!])/g, '$1')
    .replace(/[.\s]+$/, '')
    .trim()
    .toLocaleLowerCase('fr-FR');

/** Une preuve vaut pour une maison, un service et une date, avec une source. Sans date du jour, aucune fraîcheur. */
function prouve(type, faits, { preuves = [], date, aujourdhui }) {
  if (!date || !aujourdhui || aujourdhui > date) return false;
  return preuves.some(
    (p) =>
      p.type === type &&
      p.source &&
      p.maison &&
      p.maison === faits.maisonId &&
      p.date === date &&
      p.service === faits.service &&
      (!p.jusquau || p.jusquau >= aujourdhui) &&
      // « dernières places » : un nombre relevé ce jour, sous le seuil fixé par la maison. Une date seule ne dit rien.
      (type !== 'dernieres_places' ||
        (p.releve === aujourdhui && p.restantes > 0 && p.restantes <= p.seuil)),
  );
}

// Contrat de réutilisation d'un texte approuvé. Une contrainte que ce code ne sait pas évaluer écarte le texte.
const CHAMPS = ['texte', 'maison', 'portee', 'service', 'jours', 'date', 'jusquau', 'exige'];
const PORTEES = ['style', 'preuve', 'occasion']; // formule de style, expression liée à une preuve, une seule occasion
// Indices d'une affirmation vérifiable, cherchés même dans un texte approuvé. Filet partiel, pas une compréhension
// du français : il n'interdit aucun mot, il demande la preuve, le jour ou le service correspondant.
const INDICES = {
  terrasse: /terrasse/,
  dernieres_places: /\bderni[eè]re?s?\b|\bplus que\b|\breste\b|\bcomplet/,
  chaque_semaine: /\bchaque\b|\btou(s|tes) les\b|\bd’habitude\b/,
};
const SERVICES = { midi: /\b(midi|déjeuner)\b/, soir: /\b(soir|soirée|dîner)\b/ };
const INSTANT = /\b(demain|aujourd’hui|ce soir|ce midi|cette semaine|ce week-end)\b/;

function applicable(a, faits, contexte) {
  const { date, aujourdhui } = contexte,
    n = normaliser(a.texte);
  if (Object.keys(a).some((k) => !CHAMPS.includes(k))) return false;
  if (!PORTEES.includes(a.portee) || !a.maison || a.maison !== faits.maisonId) return false; // sans portée explicite : jamais
  if (a.portee === 'preuve' && !a.exige) return false;
  if (a.portee === 'occasion' && !(a.date && a.service)) return false;
  if (aujourdhui && date && aujourdhui > date) return false;
  if (a.service && a.service !== faits.service) return false;
  if (a.jours && !a.jours.includes(faits.jour)) return false;
  if (a.date && a.date !== date) return false;
  if (a.jusquau && !(aujourdhui && a.jusquau >= aujourdhui)) return false;
  if (
    (n.match(/\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?\b/g) ?? []).some(
      (j) => j.replace(/s$/, '') !== faits.jour,
    )
  )
    return false;
  if (Object.entries(SERVICES).some(([service, re]) => service !== faits.service && re.test(n)))
    return false;
  if (a.portee !== 'occasion' && INSTANT.test(n)) return false;
  if (/\d|€|\beuros?\b/.test(n)) return false; // montants et chiffres viennent de l'offre, jamais d'un texte repris
  const exigees = Object.keys(INDICES).filter((t) => INDICES[t].test(n));
  if (a.exige) exigees.push(a.exige);
  return exigees.every((t) => prouve(t, faits, contexte)); // l'approbation ne remplace jamais la preuve
}

/** La phrase est-elle établie ici et maintenant ? Renvoie la règle qui la porte, ou null. */
export function etablir(phrase, faits, contexte = {}) {
  const n = normaliser(phrase);
  const f = FORMULES.find((x) => normaliser(remplir(x.t, faits)) === n);
  // Une formulation connue est jugée par sa règle seule : les mots approuvés ne la repêchent pas.
  if (f) {
    if ((f.si && !f.si.every((k) => faits[k])) || (f.preuve && !prouve(f.preuve, faits, contexte)))
      return null;
    return { role: f.role, source: f.preuve ? `preuve : ${f.preuve}` : 'formule sans promesse' };
  }
  const mot = (contexte.approuves ?? []).find(
    (a) => normaliser(a.texte) === n && applicable(a, faits, contexte),
  );
  return mot ? { role: 'accroche', source: 'mots approuvés par la maison' } : null;
}

/** L'accroche de la maison utilisable ici : ses mots approuvés, sinon une de ses formules, sinon rien. */
export function accrocheMaison(faits, contexte = {}, formules = []) {
  const siens = (contexte.approuves ?? [])
    .filter((a) => applicable(a, faits, contexte))
    .map((a) => a.texte);
  return (
    [...siens, ...formules.map((t) => remplir(t, faits))].find(
      (t) => etablir(t, faits, contexte)?.role === 'accroche',
    ) ?? ''
  );
}

/** Une proposition libre (par exemple d'un modèle) n'est gardée que si elle est établie. Sinon, pas d'accroche. */
export function choisirAccroche(proposition, faits, contexte = {}) {
  const ok = proposition && etablir(proposition, faits, contexte);
  return ok
    ? { texte: proposition, gardee: true, source: ok.source }
    : { texte: '', gardee: false, source: 'aucune accroche' };
}

export const maj = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** Objet composé à partir des mêmes faits que le corps. */
export function objet(faits, ordre = 'DEFAULT') {
  const quand = `${faits.jour} ${faits.service}`;
  if (faits.fermeture) return `${maj(faits.date)} ${faits.moment} : fermeture à ${faits.fermeture}`;
  const simple = `${maj(quand)} : ${faits.plat.charAt(0).toLowerCase()}${faits.plat.slice(1)}`;
  if (!faits.prix) return simple;
  const libelle = (faits.libelle || '').toLocaleLowerCase('fr-FR');
  const [apres, devant] = {
    plat: [`${libelle || 'le plat'} à ${faits.prix}`, `${faits.prix} le ${libelle || 'plat'}`],
    formule: [`formule à ${faits.prix}`, `${faits.prix} la formule`],
    personne: [`${faits.prix} par personne`, `${faits.prix} par personne`],
    groupe: [
      `${faits.prix} par personne dès ${faits.groupeMin} personnes`,
      `${faits.prix} par personne dès ${faits.groupeMin} personnes`,
    ],
  }[faits.type];
  return ordre === 'PRICE_FIRST' ? `${devant} · ${faits.plat} ${quand}` : `${simple}, ${apres}`;
}
