/** La couleur de toute la table porte son état ; le plan et la légende lisent la même table. */
export const TABLE_TONES = {
  free: 'border-floor-status-free/70 bg-floor-status-free/25',
  reserved: 'border-floor-table-muted/30 bg-floor-table-held',
  upcoming: 'border-floor-status-upcoming bg-floor-status-upcoming/40',
  late: 'border-floor-status-late bg-floor-status-late/45',
  seated: 'border-floor-table-muted/25 bg-floor-table-lit shadow-md',
  over: 'border-floor-status-occupied bg-floor-status-occupied shadow-md',
} as const;
