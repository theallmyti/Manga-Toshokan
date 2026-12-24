// Create an account with an email, a username and a password (8 or more characters), then sign in with either one.
import { components, internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 100;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME = /^[a-z0-9]([a-z0-9._]{1,22}[a-z0-9])$/;

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

type Profile = { email: string; username: string };
// The written types stop TypeScript going in a circle: the generated "internal" list includes this file.
const createUser: Parameters<typeof auth.bindMethod<"password", Profile>>[0]["createUser"] = internal.users.createUser;
const { authMutation } = auth.bindMethod<"password", Profile>({ name: "password", createUser });

/** The same text in the same form every time ("normalizing"). */
const normal = (text: string) => text.trim().toLowerCase();

/** Makes an account. A refused detail throws, which undoes everything the call had done. */
export const signUp = authMutation({
  args: { email: v.string(), username: v.string(), password: v.string() },
  handler: async (ctx, args) => {
    const email = normal(args.email);
    const username = normal(args.username);
    if (email.length > 254 || !EMAIL.test(email)) throw new ConvexError("EMAIL_INVALID");
    if (!USERNAME.test(username) || username.includes("..")) throw new ConvexError("USERNAME_INVALID");
    if (args.password.length < MIN_PASSWORD) throw new ConvexError("PASSWORD_TOO_SHORT");
    if (args.password.length > MAX_PASSWORD) throw new ConvexError("PASSWORD_TOO_LONG");
    if (await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).first()) throw new ConvexError("EMAIL_TAKEN");
    if (await ctx.db.query("users").withIndex("by_username", (q) => q.eq("username", username)).first()) throw new ConvexError("USERNAME_TAKEN");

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
    if (!user) return { error: "INVALID_CREDENTIALS" as const };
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
