// Transport contract shared by the demo, read-only legacy library and new server adapter.
/**
  * Each API instance is bound to one account and device. Account identity for a future
  * implementation comes from an authenticated session. The payload never contains an account,
  * AI key, or unlock proof other than the proof sent to the optional unlock method.
  *
  * push(op, { privateAccess } = {}) returns { ok: true } or { conflict: true, entry }.
  * A conflict entry is the current visible entry or null (missing or access withheld).
  * A thrown error means the outcome is unknown. An accepted operation ID must return success
  * on every retry, without applying the operation again, even after a lost reply or deletion.
  * Operation IDs are unique across an account's devices. Operation types are create (entry),
  * edit (patch and optional core set/undo in progress, committed as one versioned change),
  * delete, settings (patch, entryId null), and the core add, set, undo shapes.
  * Operations carry id, entryId, at, version and after. Version is the expected row version
  * (zero for a new ID). When after names the preceding accepted operation on the same row,
  * its resulting version takes precedence only within the same uninterrupted chain.
  * Add and undo may merge across versions on an
  * existing row, but undo must refer to an operation on the same row. Rejections do not
  * reserve an ID. A server must enforce account and private access on reads and writes.
  * Moving a public row into private may send a flag-only edit while locked.
  * Creating or editing private content requires access.
  *
  * pull(since, { privateAccess } = {}) returns { changes, cursor }. The cursor is opaque
  * and null requests the full stream. A change is { id, version, entry, base, progress,
  * applied }, with applied containing operation IDs represented by the cursor advance.
  * Changes may coalesce a row to its latest state. An absent entry is a tombstone, or a
  * redaction when hidden is true. Deliver redactions even when a currently private row
  * was previously public. Do not include private entry fields or history without access.
  * The settings change has id null and settings in place of entry and history.
  * A pull after a successful push must include that push's effects and applicable receipts.
  *
  * Optional unlock(proof, { recovering } = {}) returns an opaque access token or null.
  * When recovering is true, only verified account recovery may grant access. Optional lock(token)
  * revokes it. Tokens are kept in memory and passed only to push and pull. A future
  * implementation must provide its own expiration, proof verification and server-side waits.
  * server.js exchanges { kind: 'password' | 'code', token } from a trusted proof issuer.
  * Its loadProfile() reads the account profile or null. saveProfile({ name, username, adult })
  * returns the saved profile and rejects with code USERNAME_TAKEN for a unique-name conflict.
  *
  * A standalone demo can optionally accept the store's injected text adapter via
  * useDemoStorage(storage) before its first request. It uses a separate account key.
  * The live transport sets readOnly: true and takes the store account in pull options.
  * The store never pushes to it or removes local work based on live pull receipts.
  *
  * @typedef {object} DataApi
  */
export {};
