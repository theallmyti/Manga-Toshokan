# New library database

Apply `001_library.sql`, `002_library_rpc.sql`, then `003_move_old_library.sql` as the same trusted database owner. The owner needs access to the Auth foreign keys and the legacy tables. Each numbered script has a matching `.undo.sql` script. Run undo scripts in reverse order. Removing the schema with the 001 undo drops the new tables and their data.

`test-supabase.sql` is for the local PGlite tests. It supplies synthetic roles, users and request claims. Run `node --test "tests/database/*.test.mjs"` with the installed dev dependency.

## Read and write paths

- The authenticated API writes via `apply_operation(op, private_access)`. The database scopes writes to the authenticated subject, serializes an account's transactions, and checks ownership, private access, operation IDs and versions. Receipt hashes allow exact retries without retaining full edit bodies. A preceding receipt advances an operation's expected version only within its uninterrupted chain. Rejected operations leave the ID free.
- `pull_library(since_cursor, private_access)` returns current snapshots, receipt IDs, settings and tombstones for the current account. Checker results advance the cursor while preserving the owner's edit version. A null cursor requests a full read. Request a full read after unlocking private data. Locked private rows are redacted, so an ambiguous push can be retried to confirm its receipt.
- Direct authenticated table reads use RLS. Operations, unlock counters and internal tables have no client read grant. Direct reads of private rows require an `x-private-access` header that matches a current grant for the signed-in session. The RPCs take the grant as an argument.
- A trusted server component calls the service-only `issue_private_proof` after verifying fresh sign-in, password recovery or an emailed code. The database consumes the resulting short-lived, single-use proof through `try_private_unlock(proof_token, require_recovery)`. The optional flag restricts the call to verified recovery proofs even when the server has no active wait. A local device lock cannot issue a proof. The Auth verification and delivery component is outside these migrations.
- Only the service role can submit checker findings and clear Trash. Candidate matches stay pending until an owner decides. Deleting the Auth user cascades to their new library data.

New writes are bounded per account. Limits include 2,000 active entries, 10,000 tracked entry IDs, 100,000 operation receipts, 16 sources per entry, 50,000 sightings, 2,000 match candidates and 2,000 discoveries. Individual text, lists and JSON bodies also have limits. Receipt and tombstone retention is bounded by these quotas.

## Legacy copy

The 003 migration installs `move_old_library(expected_entries, expected_sightings)` and `undo_old_library()`. Applying the migration alone leaves the library empty. The service-only copy locks both old tables for a consistent read. Supply counts from the approved snapshot to reject a different input. Unreadable rows appear in the SQL error detail by table, ID and field. Both source tables remain unchanged. Legacy timestamps without a zone are interpreted as UTC.

The copy is repeatable for the same input. Undo removes only pristine imports and emits their tombstones. It fails atomically if an imported series has acquired later owner or checker data. Unrelated new-library entries stay in place.

PGlite verifies SQL behavior with synthetic request context and a non-superuser owner. It serializes transactions through one connection. Live Supabase role grants and API exposure, signed JWT and session behavior, Auth proof delivery, independent-session lock races, production backup and restore, and the actual legacy snapshot require separate verification.
