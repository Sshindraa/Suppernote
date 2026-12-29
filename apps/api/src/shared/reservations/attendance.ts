/** « Venu » : une attestation de l'équipe au journal, corrigeable, qu'aucune absence n'écrase. */
export const ATTENDANCE_EVENT = 'attendance_attested';

export class PresenceAttestedError extends Error {
  readonly statusCode = 409;
  readonly code = 'PRESENCE_ATTESTED' as const;

  constructor() {
    super('Un collègue a indiqué que ce client est venu. L’absence n’a pas été enregistrée.');
    this.name = 'PresenceAttestedError';
  }
}

/** Seul un responsable déclare absent un client dont la venue a été attestée. */
export function mayContradictPresence(role: string | undefined): boolean {
  return role === 'OWNER' || role === 'MANAGER' || role === 'ORG_MEMBER';
}
