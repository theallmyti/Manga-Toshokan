// When notifications may be shown: quiet hours and one summary about every 5 to 6 hours.
// Used by the background check. Times of day are minutes after midnight on the phone's own clock. No screen, no network.

/** Shortest time between two summaries. The phone decides the exact moment, so it lands around 5 to 6 hours. */
export const SUMMARY_MS = 5 * 3_600_000;

/** True during quiet hours. Input: minute of the day, { on, start, end }. Works over midnight. Same start and end means no quiet time. */
export function isQuiet(minute, { on, start, end }) {
  if (!on || start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/**
 * Should a summary be shown now? Input: { now, minute, lastShown, waiting, quiet }.
 * Result: true or false. In quiet hours chapters are collected and not shown. A clock set back does not block it forever.
 */
export function showSummary({ now, minute, lastShown, waiting, quiet }) {
  if (!(waiting > 0) || isQuiet(minute, quiet)) return false;
  return lastShown == null || lastShown > now || now - lastShown >= SUMMARY_MS;
}
