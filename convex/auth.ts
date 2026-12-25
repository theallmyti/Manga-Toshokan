// Create an account with an email, a username and a password (8 or more characters), then sign in with either one.
import { components, internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError, v } from "convex/values";
import { verifyPassword } from "password-hash-wasm/argon2id";
import { internalMutation, mutation } from "./_generated/server";
import { MIN_PASSWORD, passwordFormatError, signUpRefusal, unknownName } from "./authRules";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME = /^[a-z0-9]([a-z0-9._]{1,22}[a-z0-9])$/;

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

const limiter = new RateLimiter(components.rateLimiter, {
  // The same numbers the password component uses for an account.
  unknownLogin: { kind: "token bucket", rate: 1, period: MINUTE, capacity: 5 },
  // One count for everyone, as a function is not told where a call comes from: 10 at once, then 20 an hour.
  // The cost of that: heavy use by one caller makes everyone else wait too. Raise these as real sign-ups grow.
  signUp: { kind: "token bucket", rate: 20, period: HOUR, capacity: 10 },
});

type Profile = { email: string; username: string };
// The written types stop TypeScript going in a circle: the generated "internal" list includes this file.
const createUser: Parameters<typeof auth.bindMethod<"password", Profile>>[0]["createUser"] = internal.users.createUser;
const { authMutation } = auth.bindMethod<"password", Profile>({ name: "password", createUser });

/** The same text in the same form every time ("normalizing"). */
const normal = (text: string) => text.trim().toLowerCase();

/**
 * Always throws, so what it wrote is undone. The error says why the password component refuses this password,
 * or null when it accepts it. It lets signUp ask before there is an account.
 */
export const tryNewPassword = internalMutation({
  args: { password: v.string() },
  handler: async (ctx, { password }): Promise<never> => {
    const set = await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, {
      userId: "sign-up-check", password, minimumLength: MIN_PASSWORD,
    });
    throw new ConvexError({ refused: set.success ? null : set.userError.error });
  },
});

/**
 * Makes an account. A badly formed detail throws. A refusal that depends on what the server holds is returned
 * as { error }, so the count of attempts is saved.
 */
export const signUp = authMutation({
  args: { email: v.string(), username: v.string(), password: v.string() },
  handler: async (ctx, args) => {
    const email = normal(args.email);
    const username = normal(args.username);
    if (email.length > 254 || !EMAIL.test(email)) throw new ConvexError("EMAIL_INVALID");
    if (!USERNAME.test(username) || username.includes("..")) throw new ConvexError("USERNAME_INVALID");
    const badForm = passwordFormatError(args.password);
    if (badForm) throw new ConvexError(badForm);

    const refused = await signUpRefusal({
      limit: async () => (await limiter.limit(ctx, "signUp")).ok,
      commonPassword: async () => {
        try {
          return await ctx.runMutation(internal.auth.tryNewPassword, { password: args.password });
        } catch (error) {
          const why = error instanceof ConvexError ? (error.data as { refused?: string | null }).refused : undefined;
          if (why === null) return false;
          if (why === "PASSWORD_TOO_COMMON") return true;
          throw error;
        }
      },
      emailTaken: async () => !!(await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).first()),
      usernameTaken: async () => !!(await ctx.db.query("users").withIndex("by_username", (q) => q.eq("username", username)).first()),
    });
    if (refused) return { error: refused };

    const tokens = await ctx.convexAuth.completeSignUp({ profile: { email, username }, authenticatedBy: components.authPassword });
    const set = await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, {
      userId: tokens.userId, password: args.password, minimumLength: MIN_PASSWORD,
    });
    if (!set.success) throw new ConvexError(set.userError.error);
    return tokens;
  },
});

/** Signs in with an email or a username. A wrong name and a wrong password get the same answer. */
export const signIn = authMutation({
  args: { login: v.string(), password: v.string() },
  handler: async (ctx, args) => {
    const login = normal(args.login);
    const user = login.includes("@")
      ? await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", login)).first()
      : await ctx.db.query("users").withIndex("by_username", (q) => q.eq("username", login)).first();
    if (!user) {
      // No real email or username is longer than 254.
      const limit = async () => (await limiter.limit(ctx, "unknownLogin", { key: login.slice(0, 254) })).ok;
      return { error: await unknownName({ limit, verify: verifyPassword }, args.password) };
    }
    const check = await ctx.runMutation(components.authPassword.public.verifyPassword, { userId: user._id as string, password: String(args.password) });
    // Returned, not thrown: the count of wrong tries must be saved.
    if (!check.success) return { error: check.userError.error === "RATE_LIMITED" ? ("RATE_LIMITED" as const) : ("INVALID_CREDENTIALS" as const) };
    return await ctx.convexAuth.completeSignIn({ userId: user._id as string, profile: { email: String(user.email), username: String(user.username) }, authenticatedBy: components.authPassword });
  },
});

/** True when the password belongs to the signed-in account. Wrong tries are counted and limited. */
export const checkPassword = mutation({
  args: { password: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    return (await ctx.runMutation(components.authPassword.public.verifyPassword, { userId, password: args.password })).success;
  },
});
