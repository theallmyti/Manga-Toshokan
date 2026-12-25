// The order of the sign-in and sign-up checks, kept apart from the database so node can test it.

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 100;

/**
 * An argon2id hash of a random text nobody kept, made once with hashPassword from password-hash-wasm 0.0.0
 * and its default settings. A name with no account is checked against it. Make a new one if those settings change.
 */
export const DUMMY_HASH = "$argon2id$v=19$m=16384,t=3,p=1$fsYvYZu7a7d0dN81//sRuQ$F+0vDUPvAULmLui7LsgKLVfyGe5z6i6ZCn0a2vHyzAc";

/** What is wrong with the form of a password, or null. The same rules the password component applies. */
export function passwordFormatError(password: string) {
  const length = [...password].length;
  if (length < MIN_PASSWORD) return "PASSWORD_TOO_SHORT" as const;
  if (length > MAX_PASSWORD) return "PASSWORD_TOO_LONG" as const;
  if (/^\s|\s$/u.test(password)) return "PASSWORD_HAS_SURROUNDING_WHITESPACE" as const;
  return null;
}

type UnknownName = {
  /** Counts one try and says whether it is still allowed. */
  limit: () => Promise<boolean>;
  verify: (password: string, hash: string) => Promise<boolean>;
};

/**
 * The answer for a name with no account. It takes the same steps in the same order as the password component
 * does for an account: count the try, check the form, then check the hash.
 */
export async function unknownName({ limit, verify }: UnknownName, password: string) {
  if (!(await limit())) return "RATE_LIMITED" as const;
  if (!passwordFormatError(password)) await verify(password.normalize("NFC"), DUMMY_HASH);
  return "INVALID_CREDENTIALS" as const;
}

type SignUp = {
  /** Counts one sign-up and says whether it is still allowed. */
  limit: () => Promise<boolean>;
  commonPassword: () => Promise<boolean>;
  emailTaken: () => Promise<boolean>;
  usernameTaken: () => Promise<boolean>;
};

/**
 * Why a sign-up with well-formed details is refused, or null. Every attempt is counted first. The caller must
 * return this answer, not throw it: a throw undoes the count.
 */
export async function signUpRefusal({ limit, commonPassword, emailTaken, usernameTaken }: SignUp) {
  if (!(await limit())) return "RATE_LIMITED" as const;
  if (await commonPassword()) return "PASSWORD_TOO_COMMON" as const;
  if (await emailTaken()) return "EMAIL_TAKEN" as const;
  if (await usernameTaken()) return "USERNAME_TAKEN" as const;
  return null;
}
