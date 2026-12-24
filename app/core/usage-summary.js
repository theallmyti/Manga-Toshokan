// Pure maths for the "What I use most" section: top screens, top actions and the day x time heat grid.
// Used by screens/profile-usage.js and tests. Reads counters only; knows nothing about storage or the DOM.

export const MIN_TAPS = 20;
export const BLOCK_NAMES = ['late night', 'early morning', 'morning', 'afternoon', 'evening', 'night'];
export const BLOCK_HEADS = ['12a', '4a', '8a', '12p', '4p', '8p'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Display order is Monday first; values are Date.getDay() indexes. */
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const SETTINGS_SCREENS = ['settings', 'appearance', 'barvibration', 'notifications', 'sites', 'suggestions',
  'coverstorage', 'background', 'backup', 'privacy'];
export const SCREEN_LABELS = {
  library: 'Library', updates: 'Updates', notify: 'Updates', foryou: 'For You', search: 'Search', account: 'Profile',
  private: 'Private', trash: 'Trash', stats: 'Stats',
  ...Object.fromEntries(SETTINGS_SCREENS.map((id) => [id, 'Settings'])),
};
/** Plain-English action names. Anything not listed (navigation, panel buttons) is hidden on purpose. */
export const ACT_LABELS = {
  plus: '+1 a chapter', set: 'Set chapter', edit: 'Edit series', status: 'Change status', add: 'Add a series',
  open: 'Open reading link', filter: 'Filter the Library', checkNow: 'Check for chapters', remove: 'Delete a series',
};

/** Adds up counts under a shared label so several Settings screens read as one row. */
function byLabel(entries, labelOf) {
  const sums = new Map();
  for (const [key, count] of entries) {
    const label = labelOf(key);
    if (label) sums.set(label, (sums.get(label) || 0) + count);
  }
  return [...sums].sort((a, b) => b[1] - a[1]);
}

/** Returns up to five {label, count, percent} rows; percent is the share of all counted screen taps. */
export function topScreens(usage, limit = 5) {
  const all = Object.values(usage?.screens || {}).reduce((sum, n) => sum + n, 0);
  return byLabel(Object.entries(usage?.screens || {}), (id) => SCREEN_LABELS[id])
    .slice(0, limit).map(([label, count]) => ({ label, count, percent: all ? Math.round(count / all * 100) : 0 }));
}

/** Returns up to five {label, count, percent} rows for known actions; percent is the share of the shown actions. */
export function topActions(usage, limit = 5) {
  const rows = byLabel(Object.entries(usage?.acts || {}), (key) => ACT_LABELS[key.slice(key.indexOf(':') + 1)]);
  const all = rows.reduce((sum, [, n]) => sum + n, 0);
  return rows.slice(0, limit).map(([label, count]) => ({ label, count, percent: all ? Math.round(count / all * 100) : 0 }));
}

/** Total taps counted in the heat grid. */
export function gridTotal(usage) {
  return (usage?.grid || []).flat().reduce((sum, n) => sum + n, 0);
}

/** Folds 24 hours into six four-hour blocks, Monday first. Cells carry share of all taps and strength 0.08 to 0.85. */
export function heatGrid(usage) {
  const total = gridTotal(usage);
  const blocks = DAY_ORDER.map((day) => ({
    day,
    cells: BLOCK_NAMES.map((name, b) => {
      const count = (usage?.grid?.[day] || []).slice(b * 4, b * 4 + 4).reduce((sum, n) => sum + n, 0);
      return { day, block: b, count, share: total ? count / total : 0 };
    }),
  }));
  const max = Math.max(0, ...blocks.flatMap((row) => row.cells.map((cell) => cell.count)));
  for (const cell of blocks.flatMap((row) => row.cells)) {
    cell.strength = max && cell.count ? Number((0.08 + 0.77 * cell.count / max).toFixed(3)) : 0.08;
    cell.percent = Math.round(cell.share * 100);
    cell.label = `${DAYS[cell.day]} ${BLOCK_NAMES[cell.block]}, ${cell.count && cell.percent < 1 ? 'less than 1' : cell.percent}% of taps`;
  }
  return blocks;
}

/** Names the busiest cell, for example "Most active: Sat evening". Empty text until enough taps exist. */
export function busiest(usage) {
  if (gridTotal(usage) < MIN_TAPS) return '';
  const top = heatGrid(usage).flatMap((row) => row.cells).reduce((a, b) => (b.count > a.count ? b : a));
  return top.count ? `Most active: ${SHORT_DAYS[top.day]} ${BLOCK_NAMES[top.block]}` : '';
}

export { SHORT_DAYS };
