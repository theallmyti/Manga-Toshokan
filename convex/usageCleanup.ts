// Deletes expired anonymous usage rows: batches after 14 days, daily totals and installs after 400 days.
// Internal: started by usage.ingest at most once a day, and runs again by itself while a page was full.
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
// @ts-ignore plain JavaScript shared with the app
import { cleanupPage } from "../app/data/usage-server.js";

export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await cleanupPage(ctx.db, Date.now())) await ctx.scheduler.runAfter(0, internal.usageCleanup.run, {});
  },
});
