// Exclut les réservations de test (`isTest`) des lectures et écritures en masse
// sur le modèle Reservation. Les requêtes ciblées sur un seul `id` (chaîne ou
// `{ equals: chaîne }`) ou qui mentionnent explicitement `isTest` (ex. purge)
// passent telles quelles. `{ id: { not } }` / `{ id: { in } }` restent filtrées :
// ce sont des requêtes de blocage (« hors réservation déplacée »).
/**
 * « Sans résa » annulé : une erreur de saisie, ni une annulation client ni un test. La ligne reste
 * (le journal d'audit est en ajout seul) mais les lectures en masse l'ignorent, sauf si la requête
 * mentionne `source`.
 */
export const VOIDED_WALK_IN_SOURCE = 'WALK_IN_UNDONE';
// `source` est nullable : `{ not }` seul écarterait aussi les lignes sans origine.
const NOT_VOIDED = { OR: [{ source: null }, { source: { not: VOIDED_WALK_IN_SOURCE } }] };
/** Lectures seules : une écriture en masse (anonymisation, suppression) doit tout voir. */
const READ_OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'count',
  'groupBy',
  'aggregate',
]);

const SCOPED_OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'count',
  'groupBy',
  'aggregate',
  'updateMany',
  'deleteMany',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function targetsSingleId(id: unknown): boolean {
  if (typeof id === 'string') return true;
  if (!isRecord(id)) return false;
  const keys = Object.keys(id);
  return keys.length === 1 && keys[0] === 'equals' && typeof id.equals === 'string';
}

export function scopeReservationArgs(operation: string, args: unknown): unknown {
  if (!SCOPED_OPERATIONS.has(operation)) return args;

  const base: Record<string, unknown> = isRecord(args) ? args : {};
  const where = base.where;

  if (isRecord(where) && targetsSingleId(where.id)) return args;

  const scopes: unknown[] = [];
  if (!isRecord(where) || !('isTest' in where)) scopes.push({ isTest: false });
  if (READ_OPERATIONS.has(operation) && (!isRecord(where) || !('source' in where))) {
    scopes.push(NOT_VOIDED);
  }
  if (scopes.length === 0) return args;

  return {
    ...base,
    where: where === undefined || where === null ? { AND: scopes } : { AND: [where, ...scopes] },
  };
}

export const testReservationScopeExtension = {
  query: {
    reservation: {
      $allOperations({
        operation,
        args,
        query,
      }: {
        operation: string;
        args: unknown;
        query: (args: unknown) => Promise<unknown>;
      }) {
        return query(scopeReservationArgs(operation, args));
      },
    },
  },
};
