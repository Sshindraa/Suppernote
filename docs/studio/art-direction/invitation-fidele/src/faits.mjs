// Faits publiables d'une offre datée. Tout ce qui part chez le client vient d'ici ;
// ce qui ne peut pas partir devient une note pour le gérant, jamais un texte pour le client.
import { formatPrice, formatDay } from './brouillons.bundle.mjs';

export const TYPES = {
  plat: 'Plat seul',
  formule: 'Formule',
  personne: 'Prix par personne',
  groupe: 'Tarif de groupe',
};
const jourLong = (d) => formatDay(d, { weekday: 'long', day: 'numeric', month: 'long' });
const socle = (date, service, maison) => ({
  maisonId: maison.id,
  nom: maison.nom,
  adresse: maison.adresse,
  service,
  date: jourLong(date),
  jour: formatDay(date, { weekday: 'long' }),
  jour_num: String(Number(date.slice(8))),
  mois: formatDay(date, { month: 'long' }),
  moment: service === 'midi' ? 'au déjeuner' : 'au dîner',
});
// Un libellé n'est gardé que s'il nomme le type actuel : « Plat du jour » ne survit pas au passage en formule.
const libelleDuType = ({ type, libelle }) =>
  libelle &&
  ((type === 'formule' && /formule|menu/i.test(libelle)) ||
    (type === 'plat' && !/formule|menu/i.test(libelle)))
    ? libelle
    : null;
const insecable = (t) => (t.length <= 24 ? t.replace(/ /g, '\u00a0') : t);

export function faitsPublies({ offre, maison, lien = { etat: 'ok' } }) {
  const s = maison.services[offre.service],
    notes = [],
    libelle = libelleDuType(offre);
  let prix = null,
    unite = null;
  const montant =
    offre.prixConfirme && offre.prixCents != null ? formatPrice(offre.prixCents) : null;
  if (!montant)
    notes.push('Le prix n’est pas confirmé : aucun montant ne figure dans l’invitation.');
  else if (!TYPES[offre.type] || (offre.type === 'groupe' && !offre.groupeMin))
    notes.push(
      `${montant} est confirmé, mais on ne sait pas ce qu’il couvre. Précisez-le pour l’afficher.`,
    );
  else {
    prix = montant;
    unite =
      offre.type === 'plat'
        ? insecable(libelle || 'le plat')
        : offre.type === 'formule'
          ? insecable(libelle || 'la formule') +
            (offre.composition ? ` : ${offre.composition}` : '')
          : offre.type === 'personne'
            ? 'par\u00a0personne'
            : `par personne, à partir de ${offre.groupeMin} personnes`;
  }
  return {
    etat: 'ok',
    notes,
    faits: {
      ...socle(offre.date, offre.service, maison),
      plat: offre.plat,
      type: offre.type ?? null,
      libelle,
      groupeMin: offre.groupeMin ?? null,
      prix,
      unite,
      heures: `de ${s.debut} à ${s.fin}`,
      reservation: Boolean(maison.reservation && lien.etat === 'ok'),
    },
  };
}

/** Sans offre pour ce service : on demande de compléter, rien n'est hérité d'un autre jour. */
export function offreDuService(offres, date, service) {
  const o = offres.filter((x) => x.date === date && x.service === service);
  if (o.length === 1) return { etat: 'ok', offre: o[0] };
  return o.length
    ? { etat: 'bloque', raison: 'Deux offres différentes pour ce service.' }
    : { etat: 'a_completer', raison: 'Aucun plat enregistré pour ce service.' };
}

const minutes = (h) => {
  const [a, b] = h.split(' h');
  return Number(a) * 60 + Number(b.trim() || 0);
};
export function faitsFermeture({ fermetures, date, service, maison }) {
  const f = fermetures.filter((x) => x.date === date && x.service === service);
  if (f.length !== 1)
    return {
      etat: f.length ? 'bloque' : 'a_completer',
      raison: f.length
        ? 'Deux heures de fermeture différentes pour ce jour.'
        : 'Aucune fermeture enregistrée.',
    };
  const s = maison.services[service];
  if (minutes(f[0].heure) <= minutes(s.debut) || minutes(f[0].heure) >= minutes(s.fin))
    return {
      etat: 'bloque',
      raison: `L’heure de fermeture (${f[0].heure}) ne tombe pas pendant le service.`,
    };
  return {
    etat: 'ok',
    notes: [],
    faits: {
      ...socle(date, service, maison),
      titre: 'Fermeture anticipée',
      quand: jourLong(date),
      fermeture: f[0].heure.replace(' ', '\u00a0'),
      reservation: false,
    },
  };
}
