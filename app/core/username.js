// Username rules. The database makes the final decision that a name is free, because two people can ask at once.
// Used by first run. No screen, no network.

/** The form used to compare names: lower case, no spaces around. "Mira" and " mira" are the same name. */
export function usernameKey(input) {
  return String(input ?? '').trim().toLowerCase();
}

/** Checks a name. Input: text. Result: '' when fine, otherwise one plain sentence to show under the field. */
export function usernameProblem(input) {
  const name = String(input ?? '').trim();
  if (name.length < 3) return 'Use at least 3 characters.';
  if (name.length > 24) return 'Use at most 24 characters.';
  if (!/^[A-Za-z0-9._]+$/.test(name)) return 'Use letters, numbers, dots and underscores.';
  if (/^[._]|[._]$|[._]{2}/.test(name)) return 'Dots and underscores go between letters or numbers.';
  return '';
}
