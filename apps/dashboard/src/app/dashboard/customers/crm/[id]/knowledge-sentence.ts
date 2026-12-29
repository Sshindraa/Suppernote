import type { CustomerKnowledge } from '@/types/api';

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const SEASONS = {
  hiver: 'en hiver',
  printemps: 'au printemps',
  ete: 'en été',
  automne: 'en automne',
};

const s = (count: number) => (count > 1 ? 's' : '');

/** Ce qui est prouvé, ce qu'on ignore, puis seulement les habitudes établies. */
export function knowledgeSentence(known: CustomerKnowledge, lastVisit: string): string {
  const { provenVisits: proven, unknownBookings: unknown } = known;
  const parts = [
    proven
      ? `Présence prouvée : ${proven} visite${s(proven)}, la dernière le ${lastVisit}.`
      : 'Aucune visite prouvée.',
  ];
  if (unknown) {
    parts.push(`Présence inconnue pour ${unknown} réservation${s(unknown)} passée${s(unknown)}.`);
  }
  const day = known.usualWeekday?.value;
  if (day) parts.push(`Visites surtout le ${WEEKDAYS[day.day]} (${day.visits} sur ${day.of}).`);
  const service = known.usualService?.value;
  if (service) {
    const meal = service.service === 'midi' ? 'déjeuner' : 'dîner';
    parts.push(`Visites surtout au ${meal} (${service.visits} sur ${service.of}).`);
  }
  const season = known.season?.value;
  if (season) parts.push(`Visites surtout ${SEASONS[season.season]}.`);
  const gap = known.daysBetweenVisits?.value;
  if (gap) parts.push(`Environ ${gap.days} jour${s(gap.days)} entre deux visites.`);
  else if (known.daysBetweenVisits?.why === 'too_many_unknown') {
    parts.push('Rythme indéterminé : trop de présences inconnues.');
  }
  const half = known.lastSixMonths?.value;
  if (half && half.recent + half.previous > 0) {
    parts.push(
      `${half.recent} visite${s(half.recent)} ces six derniers mois, ${half.previous} les six précédents.`,
    );
  }
  const party = known.usualPartySize?.value;
  if (party) {
    parts.push(`Réserve en général pour ${party.size} personne${s(party.size)}.`);
  }
  return parts.join(' ');
}
