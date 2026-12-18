# Local database reliability

FuelFlow continues to use `db.json` locally. No server or internet connection is
needed. This update does not change transaction arithmetic, FIFO, cash/bank
definitions, customer balances, supplier payables or the physical station layout.

`src/storage.js` owns structural validation, legacy default filling, durable
temporary-file writes and atomic replacement. Unknown fields are retained and
existing numerical values are never recalculated. Unsupported database versions,
invalid collection shapes and non-finite numbers are rejected before writing.
Missing supported legacy collections and settings are filled idempotently.

An unreadable or malformed database now produces an error instead of opening an
empty writable book. Check the data folder, permissions and disk, or restore a
valid JSON backup. The original file is left untouched.

Restore, reset and sync replacements preserve the previous file under
`_recovery/`. Archive replacement also preserves the previous archive under its
folder's `_recovery/`. A failed recovery copy prevents replacement. Keep these
copies until the replacement has been verified; they are not automatically pruned.
Copy the entire data folder, including `archives/`, for a complete manual backup.
The Settings JSON backup still contains the live book only.

Writes flush the temporary file before renaming. Windows locks are retried; if
replacement still fails, the previous file remains intact and the error is
reported. There is no in-place overwrite fallback. Config and backup output also
use atomic replacement. Only one application instance runs at a time, and Child
mode refuses restore, reset and archive writes as well as normal saves.

Run `npm test` for storage failure/recovery checks and existing sync/archive tests.
The existing local book was also validated read-only. No production records were
changed as part of this update.

## Remaining architectural limits

This is persistence hardening, not a relational database migration. The renderer
still loads and submits the whole book and reports still scan arrays. Archive
files and the live book are not committed as a single filesystem transaction.
Archiving stages the live changes, checks write acknowledgments and preserves
the live book on failure. Retries and merged reports deduplicate transaction IDs
so partially written archives do not count the same transaction twice. Normal
entry actions await save confirmation; failures reload the saved book before
allowing more edits. If that reload fails, editing stays locked until restart. The single
instance guard does not coordinate different PCs writing the same data folder;
keep each PC's live data local and use the existing Parent/Child transport.
Disk flushing reduces risk but does not guarantee survival of every hardware or
power failure. Recovery files on the same disk do not replace external backups.

A future SQLite migration should introduce versioned tables, indexed report
queries and transaction-level commands, with regression tests against the actual
sale, undo, purchase and repayment handlers before replacing the renderer's
whole-book save interface. Those changes are not implemented in this update.
