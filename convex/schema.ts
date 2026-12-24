// What the database holds. The app keeps its own full copy and sorts and searches that, so the only
// indexes are the ones the server itself looks things up by. Every extra index would slow each save.
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // One row per account. seq counts this account's changes; the app asks for "everything after number N".
  users: defineTable({
    email: v.optional(v.string()),
    username: v.optional(v.string()),
    name: v.optional(v.string()),
    adult: v.optional(v.boolean()),
    seq: v.optional(v.number()),
    settings: v.optional(v.any()),
    settingsVersion: v.optional(v.number()),
    // The profile picture, a small square JPEG as text. "" means it was removed.
    photo: v.optional(v.string()),
  })
    .index("by_email", ["email"])
    .index("by_username", ["username"]),

  // One row per series. entry is the series as the app knows it, or null once deleted for good.
  series: defineTable({
    userId: v.id("users"),
    entryId: v.string(),
    version: v.number(),
    entry: v.any(),
    base: v.optional(v.number()),
    progress: v.optional(v.any()),
  }).index("by_user_entry", ["userId", "entryId"]),

  // What changed, in order. entryId null means the settings changed.
  changes: defineTable({
    userId: v.id("users"),
    seq: v.number(),
    entryId: v.union(v.string(), v.null()),
    opId: v.optional(v.string()),
  }).index("by_user_seq", ["userId", "seq"]),

  // One receipt per accepted operation, so a resend after a lost reply is not applied twice.
  receipts: defineTable({
    userId: v.id("users"),
    opId: v.string(),
    entryId: v.union(v.string(), v.null()),
    op: v.string(),
    version: v.number(),
    chainBase: v.number(),
  }).index("by_user_op", ["userId", "opId"]),

  // When the server last looked up a series on other sites, so ones it cannot find are not searched again every few hours.
  tries: defineTable({
    userId: v.id("users"),
    entryId: v.string(),
    triedAt: v.number(),
  }).index("by_user_entry", ["userId", "entryId"]),

  // Anonymous usage sharing (see app/data/usage-server.js). No account ids anywhere in these tables.
  // Totals per day, app version and counted fact. Never holds an install id.
  usageDaily: defineTable({
    day: v.string(),
    appVersion: v.string(),
    key: v.string(),
    count: v.number(),
  }).index("by_slot", ["day", "appVersion", "key"]).index("by_day", ["day"]),

  // One row per anonymous install: used to count distinct installs, to rate limit and to delete on request.
  usageInstalls: defineTable({
    installId: v.string(),
    firstDay: v.string(),
    lastDay: v.string(),
    appVersion: v.string(),
    lastAt: v.number(),
    dayKey: v.string(),
    dayCount: v.number(),
  }).index("by_install", ["installId"]).index("by_last", ["lastDay"]),

  // Each install's accepted batches, kept 14 days so "Delete my shared data" can take them back out of the totals.
  usageDeltas: defineTable({
    installId: v.string(),
    day: v.string(),
    appVersion: v.string(),
    payload: v.any(),
  }).index("by_install", ["installId"]),

  // How fast screens opened, per day, version and screen. The slow end (p95) is a maximum and cannot be taken back out.
  usageFeel: defineTable({
    day: v.string(),
    appVersion: v.string(),
    screen: v.string(),
    n: v.number(),
    p50: v.number(),
    p95: v.number(),
    jank: v.number(),
    crashes: v.number(),
  }).index("by_slot", ["day", "appVersion", "screen"]).index("by_day", ["day"]),

  // When the daily cleanup last ran, so the next accepted batch can start it again.
  usageMeta: defineTable({
    key: v.string(),
    at: v.number(),
  }).index("by_key", ["key"]),
});
