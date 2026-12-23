// Retouche et texte du gérant. La lecture du motif est SCÉNARISÉE : quelques mots repères, aucune compréhension.
import {
  formatPrice,
  formerFacts,
  staleIn,
  staleSentence,
  unrecordedFacts,
} from './brouillons.bundle.mjs';
import { TYPES, faitsPublies } from './faits.mjs';

const CHARGE = /charg|trop de |fouillis|lourd|encombr|plus simple|épur/i;
const VOIX =
  /\bparle|on ne dit|comme ça qu|pas notre (ton|façon|style)|les mots|la phrase|le texte|formulation/i;
export function lireMotif(motif = '') {
  const c = CHARGE.test(motif),
    v = VOIX.test(motif);
  return c === v ? 'ambigu' : c ? 'charge' : 'voix';
}

export function retoucher(courant, motif, photo) {
  const lu = lireMotif(motif);
  if (lu === 'charge')
    return {
      gabarit: photo ? 'balance' : courant.gabarit,
      voix: courant.voix,
      allege: true,
      motif: lu,
      message:
        'La composition est allégée, le texte est le même.' +
        (photo ? ' Elle s’inspire aussi de votre photo (simulée).' : ''),
    };
  if (lu === 'voix')
    return {
      gabarit: courant.gabarit,
      voix: courant.voix === 'directe' ? 'sobre' : 'directe',
      allege: courant.allege,
      motif: lu,
      message:
        'La façon de le dire a changé, la composition est la même.' +
        (photo ? ' Votre photo n’a rien changé : vous parliez des mots.' : ''),
    };
  return {
    gabarit: photo ? 'balance' : courant.gabarit === 'premier-jet' ? 'second-jet' : 'premier-jet',
    voix: courant.voix,
    allege: false,
    motif: lu,
    message: photo
      ? 'Voici une autre piste, inspirée de votre photo (simulée).'
      : 'Voici une autre piste. Si quelque chose vous gêne encore, dites quoi avec vos mots.',
  };
}

const MONTANT = /(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?\b)/gi;
const JOURS = /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/gi;
const plate = (t) => t.replace(/[\u00a0\u202f]/g, ' ');

/** Écarts entre un texte écrit par le gérant et l'offre. On montre, on ne modifie jamais. */
export function ecartsTexte(texte, faits, qui = 'Votre mot') {
  const ecarts = [];
  for (const m of texte.matchAll(MONTANT)) {
    const cite = formatPrice(Math.round(Number(m[1].replace(',', '.')) * 100));
    if (faits.prix && plate(cite) === plate(faits.prix)) continue;
    ecarts.push(
      faits.prix
        ? {
            extrait: m[0],
            message: `${qui} mentionne ${m[0]}, le tarif confirmé est ${faits.prix}.`,
            remplacement: texte.slice(0, m.index) + faits.prix + texte.slice(m.index + m[0].length),
          }
        : {
            extrait: m[0],
            message: `${qui} mentionne ${m[0]}, qui n’est pas confirmé pour ce service.`,
          },
    );
  }
  const formule = texte.match(/\bformule\b|\bmenu à\b/i);
  if (formule && faits.type && faits.type !== 'formule')
    ecarts.push({
      extrait: formule[0],
      message: `${qui} parle d’une formule ; l’offre enregistrée est : ${TYPES[faits.type].toLowerCase()}.`,
    });
  for (const j of texte.match(JOURS) ?? [])
    if (j.toLowerCase() !== faits.jour)
      ecarts.push({
        extrait: j,
        message: `${qui} parle de ${j.toLowerCase()} ; l’invitation est pour ${faits.jour}.`,
      });
  return ecarts;
}

/** Rouvre un brouillon manuel avec l'offre d'aujourd'hui, avec les règles de reprise du dashboard. */
export function reprendreBrouillon(
  brouillon,
  offre,
  maison = { nom: '', adresse: '', reservation: false, services: { midi: {}, soir: {} } },
) {
  const now = {
    date: offre.date,
    dish: offre.plat,
    priceCents: offre.prixConfirme ? offre.prixCents : null,
  };
  const faits = faitsPublies({ offre, maison }).faits,
    ecarts = [];
  if (brouillon.facts && brouillon.facts.date !== offre.date)
    ecarts.push({ message: 'Ce texte avait été écrit pour un autre jour.' });
  const anciens = brouillon.facts
    ? formerFacts(brouillon, now)
    : unrecordedFacts(brouillon.mot, now);
  const phrase = staleSentence(
    'Votre mot',
    brouillon.mot,
    staleIn(brouillon.mot, anciens, now),
    now,
  );
  if (phrase) ecarts.push({ message: phrase });
  if (!brouillon.facts)
    ecarts.push(...ecartsTexte(brouillon.mot, faits).filter((e) => !phrase || !e.remplacement));
  return { mot: brouillon.mot, ecarts };
}
