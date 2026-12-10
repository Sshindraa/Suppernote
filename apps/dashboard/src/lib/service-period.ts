/** Service d'une réservation : midi avant 16 h, soir ensuite (heure locale de l'écran). */
export const serviceOf = (reservedAt: string): 'Midi' | 'Soir' =>
  new Date(reservedAt).getHours() < 16 ? 'Midi' : 'Soir';
