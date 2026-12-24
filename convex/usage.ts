// Anonymous usage sharing: one public mutation to hand over a day's batch and one to delete an install's data.
// There is no sign-in here on purpose: the phone sends a random install id and counts, never an account.
// There is no way to read the totals from the app; reading them is a separate private job.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation } from "./_generated/server";
// @ts-ignore plain JavaScript shared with the app
import { claimCleanup, deleteInstall, ingestBatch } from "../app/data/usage-server.js";

const counts = v.optional(v.record(v.string(), v.number()));

/** The batch's shape. Unknown fields are refused here; the allowed names and sizes are checked again in ingestBatch. */
const batch = v.object({
  v: v.number(),
  day: v.string(),
  appVersion: v.string(),
  os: v.optional(v.string()),
  osMajor: v.optional(v.number()),
  locale: v.optional(v.string()),
  screenBucket: v.optional(v.string()),
  libraryBucket: v.optional(v.string()),
  taps: counts,
  visits: counts,
  grid: v.optional(v.array(v.array(v.number()))),
  feel: v.optional(v.record(v.string(), v.object({ n: v.number(), p50: v.number(), p95: v.number(), jank: v.number() }))),
  errors: counts,
  flags: v.optional(v.record(v.string(), v.boolean())),
});

/** Takes one day's batch from one anonymous install. Answers accepted, rejected (with a short reason) or rate_limited. */
export const ingest = mutation({
  args: { installId: v.string(), batch },
  handler: async (ctx, args) => {
    const now = Date.now();
    const result = await ingestBatch(ctx.db, args.installId, args.batch, now);
    // Old rows are cleared by a job that starts itself from here at most once a day, so no cron file is needed.
    if (result.status === "accepted" && (await claimCleanup(ctx.db, now))) {
      await ctx.scheduler.runAfter(0, internal.usageCleanup.run, {});
    }
    return result;
  },
});

/** Removes one install and takes its kept batches (the last 14 days) back out of the totals. */
export const deleteMine = mutation({
  args: { installId: v.string() },
  handler: async (ctx, args) => deleteInstall(ctx.db, args.installId),
});
