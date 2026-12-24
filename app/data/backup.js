// Versioned backup files for the store. Validation has no storage or transport effects.
import { DEFAULT_SETTINGS, isRecord, readEntry, settingsPatch } from './model.js';

/** Creates backup text from entries the caller is allowed to export. Omits the local AI key. */
export function writeBackup(entries, settings) {
  const { aiKey, ...preferences } = settings;
  return JSON.stringify({ version: 1, entries, settings: preferences });
}

/** Checks backup text and returns detached entries and settings. Throws a generic error for any invalid file. */
export function readBackup(text) {
  try {
    if (typeof text !== 'string') throw new Error();
    return validateBackup(JSON.parse(text));
  } catch {
    throw new Error('Invalid backup file.');
  }
}

/** Revalidates parsed backup data before any restore. Throws without echoing file contents. */
export function validateBackup(value) {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.entries) ||
    !isRecord(value.settings) || Object.hasOwn(value.settings, 'aiKey') ||
    Object.keys(value).some((key) => !['version', 'entries', 'settings'].includes(key))) {
    throw new Error('Invalid backup file.');
  }
  const entries = Array.from(value.entries, readEntry);
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) throw new Error('Duplicate backup entries.');
  const { aiKey, ...defaults } = DEFAULT_SETTINGS;
  return { version: 1, entries, settings: settingsPatch({ ...defaults, ...value.settings }) };
}
