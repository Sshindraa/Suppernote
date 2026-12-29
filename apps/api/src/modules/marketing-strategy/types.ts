/**
 * Seul contrat de la stratégie dont la lecture Studio a besoin. Le moteur à 90 jours, développé à
 * part, complétera ce fichier.
 */
export type Allocation = {
  requestId: string;
  /** Contacts pertinents avant toute protection. */
  relevant: number;
  allocated: string[];
  /** Déjà sollicités ou programmés à moins de 7 jours (faits). */
  alreadyContacted: number;
  /** Retenus pour une annonce plus prioritaire : simulation, rien n'est bloqué. */
  heldForOthers: Record<string, number>;
};
