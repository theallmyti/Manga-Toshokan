// Deleting an account for good. users.deleteMe starts it; this file holds the page-by-page work and the audit.
// A big library cannot be erased in one go (each call may read and write only so much), so each run takes one page
// from every table, and while any page was full it schedules itself again. The users row goes last, in the run that
// finds every table empty, so a late write by the chapter checker can never leave rows behind for a missing account.
import { components, internal } from "./_generated/api";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";

// Rows per table per run. Series and receipts can be large (a receipt keeps its whole operation), so their pages are small.
const PAGE = { series: 50, receipts: 50, changes: 200, tries: 200 };

/** Deletes one page of every table that holds this account's rows. True when any table still has more. */
export async function purgePage(ctx: MutationCtx, userId: Id<"users">): Promise<boolean> {
  let more = false;
  const series = await ctx.db.query("series").withIndex("by_user_entry", (q) => q.eq("userId", userId)).take(PAGE.series);
  for (const row of series) await ctx.db.delete("series", row._id);
  const receipts = await ctx.db.query("receipts").withIndex("by_user_op", (q) => q.eq("userId", userId)).take(PAGE.receipts);
  for (const row of receipts) await ctx.db.delete("receipts", row._id);
  const changes = await ctx.db.query("changes").withIndex("by_user_seq", (q) => q.eq("userId", userId)).take(PAGE.changes);
  for (const row of changes) await ctx.db.delete("changes", row._id);
  const tries = await ctx.db.query("tries").withIndex("by_user_entry", (q) => q.eq("userId", userId)).take(PAGE.tries);
  for (const row of tries) await ctx.db.delete("tries", row._id);
  more = series.length === PAGE.series || receipts.length === PAGE.receipts || changes.length === PAGE.changes || tries.length === PAGE.tries;
  if (!more && (await ctx.db.get("users", userId))) await ctx.db.delete("users", userId);
  return more;
}

/** Ends every sign-in of the account and makes its password unusable. The password component has no delete, so the stored hash is replaced by one of a random value nobody knows. */
export async function closeAccess(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId });
  if (sessions.length) await ctx.runMutation(components.auth.public.revokeSessions, { sessionIds: sessions.map((s) => s.sessionId) });
  const unknown = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, { userId, password: unknown, minimumLength: 8 });
}

/** The next page of a started deletion. Internal: only users.deleteMe schedules it, and it only ever removes this one account's rows. */
export const next = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    if (await purgePage(ctx, userId)) await ctx.scheduler.runAfter(0, internal.accountDelete.next, { userId });
  },
});

/** How many rows of this account are left in every table. All zeros means the account is gone. Run from the command line to check a deletion. */
export const audit = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const count = async (rows: Promise<unknown[]>) => (await rows).length;
    return {
      users: (await ctx.db.get("users", userId)) ? 1 : 0,
      series: await count(ctx.db.query("series").withIndex("by_user_entry", (q) => q.eq("userId", userId)).collect()),
      changes: await count(ctx.db.query("changes").withIndex("by_user_seq", (q) => q.eq("userId", userId)).collect()),
      receipts: await count(ctx.db.query("receipts").withIndex("by_user_op", (q) => q.eq("userId", userId)).collect()),
      tries: await count(ctx.db.query("tries").withIndex("by_user_entry", (q) => q.eq("userId", userId)).collect()),
      sessions: (await ctx.runQuery(components.auth.public.listSessions, { userId })).length,
    };
  },
});
