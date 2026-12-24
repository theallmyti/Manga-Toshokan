// The account rows.
import { getAuthUserId } from "@convex-dev/auth/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { closeAccess, purgePage } from "./accountDelete";
// @ts-ignore plain JavaScript shared with the app
import { deleteInstall } from "../app/data/usage-server.js";

/** Makes the row for a new account. "internal" means only the server's own code can call it. */
export const createUser = internalMutation({
  args: { method: v.object({ name: v.literal("password"), profile: v.object({ email: v.string(), username: v.string() }) }) },
  returns: v.id("users"),
  handler: async (ctx, { method }) => await ctx.db.insert("users", method.profile),
});

/** The signed-in account, or null. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    const user = userId && (await ctx.db.get("users", userId));
    return user ? { id: user._id, email: user.email, username: user.username, name: user.name ?? null, adult: user.adult ?? null } : null;
  },
});

/** Saves name and age. A username is chosen once, when the account is made: any later one is ignored. */
export const saveProfile = mutation({
  args: { name: v.string(), username: v.string(), adult: v.union(v.boolean(), v.null()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const user = userId && (await ctx.db.get("users", userId));
    if (!user) throw new ConvexError("NOT_SIGNED_IN");
    const name = args.name.trim();
    const username = user.username || args.username.trim().toLowerCase();
    if (!name || name.length > 120) throw new ConvexError("NAME_INVALID");
    if (!/^[a-z0-9]([a-z0-9._]{1,22}[a-z0-9])$/.test(username) || username.includes("..")) throw new ConvexError("USERNAME_INVALID");
    const holder = await ctx.db.query("users").withIndex("by_username", (q) => q.eq("username", username)).first();
    if (holder && holder._id !== user._id) throw new ConvexError("USERNAME_TAKEN");
    await ctx.db.patch("users", user._id, { name, username, adult: args.adult ?? undefined });
    return { name, username, adult: args.adult };
  },
});

/** The account's profile picture: null when none was ever saved, "" when it was removed. */
export const photo = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    const user = userId && (await ctx.db.get("users", userId));
    if (!user) throw new ConvexError("NOT_SIGNED_IN");
    return user.photo ?? null;
  },
});

/** Saves or removes the profile picture. Only a small JPEG is taken. */
export const savePhoto = mutation({
  args: { photo: v.string() },
  handler: async (ctx, { photo }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("NOT_SIGNED_IN");
    if (photo && (photo.length > 300_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo))) throw new ConvexError("PHOTO_INVALID");
    await ctx.db.patch("users", userId, { photo });
  },
});

/**
 * Deletes the signed-in account for good: sign-ins, password, library, trash, settings, profile and picture.
 * It never takes an account from the caller: only the one the sign-in proves. Usage sharing is anonymous and has no
 * account, so the phone passes its install id and that install's rows go too. Safe to call again: with no account left
 * it answers gone. A big library is erased page by page; done is false while the rest is still being erased on the server.
 */
export const deleteMe = mutation({
  args: { installId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
    if (!userId) return { done: true, gone: true };
    await closeAccess(ctx, userId);
    if (args.installId) await deleteInstall(ctx.db, args.installId);
    const more = await purgePage(ctx, userId);
    if (more) await ctx.scheduler.runAfter(0, internal.accountDelete.next, { userId });
    return { done: !more, gone: false };
  },
});
