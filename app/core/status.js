// Status of a series: one spelling everywhere, so checks and filters never depend on how it was typed.
// Used when old rows are moved and by sort.js and the status menu. No screen, no network.

export const STATUSES = ['reading', 'on_break', 'season_ended', 'completed', 'cancelled'];
export const LABELS = { reading: 'Reading', on_break: 'On break', season_ended: 'Season ended', completed: 'Completed', cancelled: 'Cancelled' };

const KNOWN = {
  ongoing: 'reading', reading: 'reading', 'on break': 'on_break', hiatus: 'on_break', 'on hold': 'on_break',
  completed: 'completed', finished: 'completed', axed: 'cancelled', cancelled: 'cancelled', canceled: 'cancelled',
};

/**
 * Reads any old spelling. Input: text such as "Ongoing", "Season 2 ended", "Axed".
 * Result: { status, season } (season is a number or null), or null when unknown, so the owner is asked.
 */
export function readStatus(input) {
  const text = String(input ?? '').trim().toLowerCase().replace(/[_\s]+/g, ' ');
  const season = text.match(/^season (\d{1,2}) (ended|completed|finished)$/);
  if (season) return { status: 'season_ended', season: Number(season[1]) };
  if (text === 'season ended') return { status: 'season_ended', season: null };
  return Object.hasOwn(KNOWN, text) ? { status: KNOWN[text], season: null } : null;
}

/** How often a series is checked, in hours: 12 for completed and season ended, otherwise 3. Input: status. */
export function checkEveryHours(status) {
  return status === 'completed' || status === 'season_ended' ? 12 : 3;
}
