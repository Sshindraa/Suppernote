/**
 * L'état se lit d'abord par le contraste, sans aplats de couleur : en pointillé = libre,
 * contour net = réservée, pleine = à table. La couleur ne marque que ce qui demande une action.
 * Le plan et la légende lisent la même table.
 */
export const TABLE_TONES = {
  free: 'border-2 border-dashed border-floor-table-muted/70 bg-transparent',
  reserved: 'border-floor-table-muted/50 bg-floor-table-held shadow-sm',
  upcoming: 'border-floor-status-upcoming bg-floor-table-held shadow-sm',
  late: 'border-2 border-floor-status-late bg-floor-table-held shadow-sm',
  seated: 'border-floor-table-lit bg-floor-table-lit shadow-md',
  over: 'border-2 border-floor-status-late bg-floor-table-lit shadow-md',
} as const;

/** La petite touche de couleur, posée devant le texte. */
export const TONE_DOT = 'mr-1 inline-block size-1.5 shrink-0 rounded-full align-middle';
