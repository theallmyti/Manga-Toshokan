// The library server: push applies one change, pull gives back what changed. It follows app/data/demo.js,
// the app's reference server, and uses the app's own row rules so phone and server cannot disagree.
import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
// @ts-ignore plain JavaScript shared with the app
import { DEFAULT_SETTINGS, readEntry, settingsPatch } from "../app/data/model.js";
// @ts-ignore plain JavaScript shared with the app
import { applyOperation, initialRow, readRow } from "../app/data/replica.js";

const TYPES = ["create", "edit", "delete", "settings", "add", "set", "undo"];
const MAX_OP = 200_000;
const PAGE = 1000;

/** The account asking, with its row. Refuses anyone who is not signed in. */
async function account(ctx: QueryCtx | MutationCtx) {
  const userId = (await getAuthUserId(ctx)) as Id<"users"> | null;
  const user = userId && (await ctx.db.get("users", userId));
  if (!user) throw new ConvexError("NOT_SIGNED_IN");
  return user;
}

/** A plain copy without undefined values, which the database does not take. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const seriesRow = (ctx: QueryCtx | MutationCtx, userId: Id<"users">, entryId: string) =>
  ctx.db.query("series").withIndex("by_user_entry", (q) => q.eq("userId", userId).eq("entryId", entryId)).unique();

/** The row in the shape the app reads. */
const wire = (doc: Doc<"series">) =>
  doc.entry === null ? { id: doc.entryId, version: doc.version, entry: null }
    : { id: doc.entryId, version: doc.version, entry: doc.entry, base: doc.base, progress: doc.progress };

/** Writes a series row, new or changed. */
async function keep(ctx: MutationCtx, userId: Id<"users">, doc: Doc<"series"> | null, row: any) {
  const value = plain({ userId, entryId: row.id, version: row.version, entry: row.entry, base: row.base, progress: row.progress });
  if (doc) await ctx.db.replace("series", doc._id, value);
  else await ctx.db.insert("series", value);
}

/** Applies one change from the app, or says it conflicts with what is here. */
export const push = mutation({
  args: { op: v.string(), private: v.boolean() },
  handler: async (ctx, args) => applyPush(ctx, await account(ctx), args),
});

/** Applies one change for a known account. Used by push, and by the server-side checks that edit a series. */
export async function applyPush(ctx: MutationCtx, user: Doc<"users">, args: { op: string; private: boolean }) {
  const refuse = () => new ConvexError("OPERATION_REJECTED");
  if (args.op.length > MAX_OP) throw refuse();
  const op = JSON.parse(args.op);
  if (typeof op?.id !== "string" || !op.id || op.id.length > 128 || !TYPES.includes(op.type)) throw refuse();
  const receipt = (id: string) => ctx.db.query("receipts").withIndex("by_user_op", (q) => q.eq("userId", user._id).eq("opId", id)).unique();
  const prior = await receipt(op.id);
  if (prior) {
    if (prior.op !== args.op) throw refuse();
    return { ok: true };
  }
  const seq = (user.seq ?? 0) + 1;
  let version: number;
  let chainBase: number;
  let entryId: string | null = null;

  if (op.type === "settings") {
    let patch;
    try {
      patch = settingsPatch(op.patch, { ...DEFAULT_SETTINGS, ...user.settings });
    } catch {
      throw refuse();
    }
    if (patch.aiKey !== undefined) throw refuse();
    version = (user.settingsVersion ?? 0) + 1;
    chainBase = version - 1;
    await ctx.db.patch("users", user._id, { settings: plain({ ...user.settings, ...patch }), settingsVersion: version, seq });
  } else {
    if (typeof op.entryId !== "string" || !op.entryId || op.entryId.length > 128) throw refuse();
    entryId = op.entryId as string;
    const doc = await seriesRow(ctx, user._id, entryId);
    const row: any = doc ? wire(doc) : null;
    const canRead = !row?.entry?.private || args.private;
    const privateContent = op.entry?.private || (op.patch?.private && (op.progress || Object.keys(op.patch).some((k) => k !== "private")));
    const before = typeof op.after === "string" ? await receipt(op.after) : null;
    const predecessor = before?.entryId === entryId ? before : null;
    const expected = predecessor && op.version >= predecessor.chainBase && op.version <= predecessor.version ? predecessor.version : op.version;
    const merges = op.type === "add" || op.type === "undo";
    const reading = op.progress ?? op;
    const validTarget = reading.type !== "undo" || row?.progress?.some((p: any) => p.id === reading.targetId && p.type !== "undo");
    const exists = op.type === "create" ? !row?.entry : Boolean(row?.entry);
    if (!canRead || (!args.private && privateContent) || !exists || !validTarget || (!merges && expected !== (row?.version ?? 0))) {
      return { conflict: true, entry: canRead ? (row?.entry ?? null) : null };
    }
    let updated;
    try {
      updated = applyOperation(row, op);
      if (updated.entry) updated = readRow(updated);
    } catch {
      throw refuse();
    }
    await keep(ctx, user._id, doc, updated);
    version = updated.version;
    chainBase = predecessor?.version === version - 1 ? predecessor.chainBase : version - 1;
    await ctx.db.patch("users", user._id, { seq });
  }
  await ctx.db.insert("receipts", { userId: user._id, opId: op.id, entryId, op: args.op, version, chainBase });
  await ctx.db.insert("changes", { userId: user._id, seq, entryId, opId: op.id });
  return { ok: true };
}

/** Everything on the first call (since null); afterwards only what changed after that number. */
export const pull = query({
  args: { since: v.union(v.number(), v.null()), private: v.boolean() },
  handler: async (ctx, args) => {
    const user = await account(ctx);
    const settings = () => ({ id: null, version: user.settingsVersion ?? 0, settings: user.settings ?? {} });
    const shown = (doc: Doc<"series">, applied: string[]) =>
      doc.entry?.private && !args.private ? { id: doc.entryId, version: doc.version, entry: null, hidden: true, applied } : { ...wire(doc), applied };

    if (args.since === null) {
      const docs = await ctx.db.query("series").withIndex("by_user_entry", (q) => q.eq("userId", user._id)).collect();
      const changes: any[] = docs.map((doc) => shown(doc, []));
      if (user.settingsVersion) changes.push({ ...settings(), applied: [] });
      return { changes, cursor: user.seq ?? 0 };
    }
    const since = args.since;
    const news = await ctx.db.query("changes").withIndex("by_user_seq", (q) => q.eq("userId", user._id).gt("seq", since)).take(PAGE);
    const byRow = new Map<string | null, string[]>();
    for (const c of news) byRow.set(c.entryId, [...(byRow.get(c.entryId) ?? []), ...(c.opId ? [c.opId] : [])]);
    const changes: any[] = [];
    for (const [entryId, applied] of byRow) {
      if (entryId === null) changes.push({ ...settings(), applied });
      else {
        const doc = await seriesRow(ctx, user._id, entryId);
        if (doc) changes.push(shown(doc, applied));
      }
    }
    return { changes, cursor: news.length ? news[news.length - 1].seq : since };
  },
});

/** Copies series from the old library, keeping their IDs. Ones already here are left alone. */
export const importEntries = mutation({
  args: { entries: v.string() },
  handler: async (ctx, args) => {
    const user = await account(ctx);
    let seq = user.seq ?? 0;
    let added = 0;
    for (const raw of JSON.parse(args.entries)) {
      let entry;
      try {
        entry = readEntry({ ...raw, version: 1 });
      } catch {
        throw new ConvexError("OPERATION_REJECTED");
      }
      if (await seriesRow(ctx, user._id, entry.id)) continue;
      await keep(ctx, user._id, null, initialRow(entry));
      seq += 1;
      await ctx.db.insert("changes", { userId: user._id, seq, entryId: entry.id });
      added += 1;
    }
    await ctx.db.patch("users", user._id, { seq });
    return { added };
  },
});
