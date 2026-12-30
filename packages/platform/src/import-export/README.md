# import-export

Bulk import and export without screens. Start at `createImportExport(options)` in `index.ts`.

| Folder | What |
|---|---|
| `read/` | CSV and Excel to rows, as streams: encodings, separators, dates, headings made unique |
| `write/` | Rows to CSV, Excel and zip, as streams |
| `files/` | `FileStore`: where uploads, backups and exports are kept, in a folder (`localFileStore`) |
| `imports/` | The import: `service.ts` is what the server calls, `work.ts` its long steps, `rows.ts` what becomes of a row, `undo.ts` the way back |
| `exports/` | `tables.ts` a list, an object or a report as a table; `full.ts` everything in one zip: each object, the field history and the server's own tables (`fullTables`, read by `stored.ts`); `service.ts` what the server calls |
| `migrations/` | `importExportMigrations()`, applied after `migratePlatform` |

Good to know:

- An import goes `uploaded` > `planned` > `previewed` > `backing-up` > `running` > `done`, and from there to `undone`. The long steps run in the background; `get` tells how far they are, `finished(id)` waits.
- Each batch of 200 rows is saved in one transaction with what became of its rows and how far the import is. So `resume`, on any server, goes on without saving a row twice. A server holds an import with a lease that each batch and a timer renew (`lease.ts`); the timer stops when nothing has moved for 10 minutes, so a read that hangs doesn't hold it for good. When the person `stillMay` not do it, or has no User record any more, work that is taken up stops with a message, and the owner can go on with it. The same is asked before every batch of an import, a preview and an undo and every 1,000 rows of an export (`userFor`, then `stillMay` with the object), and the batch is done as the person is at that moment. A preview is never taken up again: it goes back to `planned` with a message, so a file that brings the server down can't do it again at the next start.
- The preview saves every batch for real, with all checks and the automations the import will run, and undoes it (`ctx.dryRun`). It cannot see what a batch does to a later one, except a unique value that comes twice. It is good for a day.
- `runAutomations` of the plan: off, everything the import and its undo save has `ctx.withoutAutomations`, and the hooks with `mayFail` (the automations people made) are left out. Every other hook, and the validation rules, run either way.
- Everything an import saves, however nested, has `ctx.within` 'import'; its undo has 'undo'. An automation that an import set off writes no e-mail. A path that a person's own save set off stays that person's when an import moves it.
- The undo leaves alone every record whose SystemModstamp is not the one the import left, and added records that gained a child. It puts back the fields of the record itself, also those automations changed after the save; what automations did to other records stays. It reads each record again before it says "Put back". Only the last import of an object that changed or added something can be undone. The undo is held to required lookup filters, as the import is: a record whose old value fits no more stays as it is and is listed.
- An undo deletes the added records of a batch with `records.removeMany`: together, unless they hang together or an automation runs on a delete. Then they take turns, because each one finds the later ones still there.
- When the clocks go back, an hour comes twice. An export writes the name of the time behind the second one ("11/1/2026 1:30 AM CST"; in Excel by the format of the cell, which stays a date), and the import reads it. A time without a name is the first.
- "Fill only empty fields" counts the cells that say something else than the record (`counts.kept`). It takes a box nobody ticked for empty, so a tick is applied; a number 0 is a value and stays.
- How a cell is written before it is stored is in `../cells` (phones, states) and `imports/values.ts` (the rest). Both sides of a match go through it. A ZIP code of four digits gets its first zero back only where the row or the record it changes says United States, or a US state and no country. A year of two digits: 60 to 99 are 1960 to 1999, 00 to 59 are 2000 to 2059.
- Only the person who uploaded a file and those who `maySeeOthers` can work with that import or download its results; everyone else sees that it happened. The same goes for the files of exports; the full export is for those who `mayTakeAll`. It is read as the server (`source` 'job'), whoever starts it. Without these options, only the role `owner` passes.
- Messages about rows come from `rowMessage`, by error code. Text of the database never gets into them.
- Every transaction that saves for an import starts with `holdImport`, before it locks records. A server that was overtaken stops there, writes nothing and sends no notice. Backups and exports have a file name per attempt, so it can't overwrite its successor's either.
- Backups (`imports/<id>/<attempt>-backup.ndjson.gz`, the one that counts is in `crm_imports.backup`) are never deleted here. Uploads and results go after 30 days, exports after 48 hours (`purge`).
- Errors of PostgreSQL and of file readers quote values: only `safeReason(error)` may go into a log.
- A crafted file must not take the server down: it has 1,000 columns at most, and the readers let other requests have a turn (`read/limits.ts`). In an Excel file the parts that are held in memory have limits (`read/xlsx.ts`), and XML is only read with `elements` and `tags`, which go through a text once. No patterns with `[\s\S]*?` between two tags.
- Excel holds 32,767 characters in a cell: a longer text is cut in an .xlsx export, and the export's `message` says so.
- Text that Excel would run as a formula gets an apostrophe in CSV files; the import takes it off again.
- `npx tsx packages/platform/test/speed/import-export.ts` measures 100,000 made-up rows.
