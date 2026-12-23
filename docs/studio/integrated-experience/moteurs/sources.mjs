const api = 'apps/api/src/modules';
const studio = 'apps/dashboard/src/features/studio';

export const BUNDLES = [
  {
    out: 'arbitre.bundle.mjs',
    entry: `export { decideService } from './${api}/marketing-arbiter/arbiter';
export { contactPressure, PILOT_GAP_HOURS } from './${api}/marketing-arbiter/pressure';
export { SERVICE_BOOK_CAPTURE_TOLERANCE_SECONDS, SERVICE_BOOK_MIN_COMPARABLES_FOR_COMPARISON } from './${api}/service-book-memory/service-book-memory.constants';`,
    sources: [
      `${api}/marketing-arbiter/arbiter.ts`,
      `${api}/marketing-arbiter/pressure.ts`,
      `${api}/marketing-arbiter/constants.ts`,
      `${api}/service-book-memory/service-book-memory.constants.ts`,
      `${api}/service-book-memory/service-book-memory.read.ts`,
    ],
  },
  {
    out: 'brouillons.bundle.mjs',
    entry: `export { formerFacts, staleIn, staleSentence, factChanges, unrecordedFacts } from './${studio}/draft-changes';
export { composeInvitation, formatPrice, formatDay } from './${studio}/invitation';`,
    sources: [
      `${studio}/draft-changes.ts`,
      `${studio}/invitation.ts`,
      'apps/dashboard/src/lib/format.ts',
    ],
  },
];
