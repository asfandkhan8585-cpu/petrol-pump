# Database reliability

FuelFlow stores its book in PostgreSQL through the API in `backend/`. This does not
change transaction arithmetic, FIFO, cash/bank definitions, customer balances,
supplier payables or the physical station layout.

## Tables

| Table | Holds |
|---|---|
| `book` | One row (`id = 1`): the whole live book as `jsonb` (the shape of the old `db.json`), its revision `rev` and `saved_at`. |
| `archives` | One row per closed year: `{ meta, families }` exactly as the desktop `archive-YYYY.json` files. |
| `login_fails` | Wrong-password counters per IP and overall, each valid for 15 minutes; shared by every serverless instance. |
| `recovery` | Copy of whatever restore, reset or an archive replacement overwrote, with the reason and time. Never pruned automatically. |

Tables are created, and the default book (hardware only, no business data) inserted,
once per server or serverless instance, on its first request. Startup also fills collections or settings that were added to
`defaultDB()` after the stored book was saved. An invalid stored book stops startup
instead of being replaced.

## Saving

`backend/src/storage.js` validates every book before it is written: `meta` and
`settings` objects, `meta.version === 1`, array collections holding objects, station
hardware present. Unknown fields are kept and no numerical value is recalculated.
Invalid books are refused with HTTP 400 and the stored book is unchanged.

The browser sends only the top-level collections that changed since its last load or save (`{rev, patch}`); a save with no changes sends nothing. The server validates just those collections with the same rules, merges them into the stored book in one statement (`data || patch`) and stamps `meta.savedAt` itself. `{rev, db}` still replaces the whole book. Reading the book returns the revision as an ETag, so reloading an unchanged book costs one tiny query and no download. The health check runs `SELECT 1` instead of reading the book.

Every save carries the revision it was based on. The update only applies when that
revision is still current (`UPDATE … WHERE rev = $base`), so two PCs can never silently
overwrite each other: the later one gets HTTP 409, its screen reloads the saved book and
the operator re-enters the change. The browser locks input while a save is in flight and
discards the unsaved change on any failure, exactly as the desktop app did.

Restore and reset write the recovery copy and the new book in one SQL statement, so
both happen or neither does.

## Backups

**Download backup** returns the live book with the owner password encrypted
(`backend/src/ownersecret.js`, same format as the desktop app, so old backups restore).
Archived years are not in that file; they stay in the `archives` table. Use your
PostgreSQL provider's backups as well for a complete copy.

## Remaining architectural limits

The browser still loads and submits the whole book, and reports still scan arrays.
Year-end archiving keeps the live book small, and saves are gzip-compressed, so this
stays fast for years of station data. Archive rows and the live book are written in
separate requests: archiving writes each year first and the reduced book last, and
retries deduplicate transaction IDs, so a failure part-way never double-counts.

Run `npm test` for the accounting regression tests and the API tests against an
in-process PostgreSQL.
