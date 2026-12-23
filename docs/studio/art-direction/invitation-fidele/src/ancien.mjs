// Le comportement de la treizième maison, conservé pour rejouer les deux échecs : on remplit le gabarit
// tel quel et l'objet vient de la règle du dashboard (copiée dans brouillons.bundle.mjs).
import { composeInvitation, formatPrice, formatDay } from './brouillons.bundle.mjs';

export function objet(offre, ordre = 'DEFAULT') {
  return composeInvitation({
    period: offre.service,
    date: offre.date,
    menu: offre.plat,
    priceCents: offre.prixConfirme ? offre.prixCents : null,
    order: ordre,
  }).subject;
}

export function composer(document, { offre, maison, ordre }) {
  const s = maison.services[offre.service];
  const prix = offre.prixConfirme ? formatPrice(offre.prixCents) : null;
  const f = {
    nom: maison.nom,
    adresse: maison.adresse,
    date: formatDay(offre.date, { weekday: 'long', day: 'numeric', month: 'long' }),
    jour: formatDay(offre.date, { weekday: 'long' }),
    jour_num: String(Number(offre.date.slice(8))),
    mois: formatDay(offre.date, { month: 'long' }),
    moment: offre.service === 'midi' ? 'au déjeuner' : 'au dîner',
    plat: offre.plat,
    prix,
    unite: prix ? offre.libelle : null,
    heures: `de ${s.debut} à ${s.fin}`,
    reservation: maison.reservation,
  };
  document.querySelectorAll('[data-si]').forEach((e) => {
    if (!f[e.dataset.si]) e.remove();
  });
  const w = document.createTreeWalker(document.body, 4),
    textes = [];
  while (w.nextNode()) textes.push(w.currentNode);
  for (const t of textes)
    t.textContent = t.textContent.replace(/\{\{\s*([a-z_0-9]+)\s*\}\}/g, (m, k) => f[k] ?? '');
  return { objet: objet(offre, ordre) };
}
