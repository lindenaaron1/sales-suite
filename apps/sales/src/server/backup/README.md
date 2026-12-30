# Backups

One file holds everything of an installation: every table, the files people added, and the key of the encrypted fields. The same
file serves for the daily copy, for a new computer, and for the way from a computer to a server and back. It goes between Windows,
Mac and Linux, and needs no program beside this one.

**Guard the file.** Whoever has it can read everything. Passwords are in it only scrambled, and encrypted fields only encrypted, but
the key of those fields lies beside them: without it nobody could ever read them again. Sessions, open invitations and the keys of AI
programs are never in it.

## The file

A ZIP file (with the large form of ZIP when it needs it):

| Name | What |
|---|---|
| `tables/<table>.copy` | All rows of one table, as `COPY … TO STDOUT` writes them: text in UTF-8, one row in each line, every value as exact as PostgreSQL keeps it |
| `data/field-key` | The key of the encrypted fields |
| `data/files/…` | The files of the data folder under their own names |
| `data/office/…` | What makes the main computer of an office known to the others, when there is one |
| `backup.json` | The list of contents. It is written last |

`backup.json` holds `app` (`sales-suite`), `format` (2), `version` of the program, `madeAt`, `team` (id, name, mode; null for one
person), `migrations` (the numbered files that made the tables, with their checksums), `tables` (columns with their types, primary
key, number of rows, and a sum), `sequences`, `parts` (size and SHA-256 of every file), `missing` (files that a record speaks of and
that were not there) and `leftOut` (tables and files that are not Sales Suite's).

The `sum` of a table: of each row the SHA-256 of its text, of that the first 15 hex digits as a number, and all of them added up.

Backups of format 1 are copies of the database's own files, made by earlier versions of the installed program. Only that program
opens them, on the same kind of computer.

## How it is written (`write.ts`)

All tables are read in one transaction that sees them as they were at one moment, while people go on working. They are locked against
changes of their columns for that time, so a change of a design waits up to 10 seconds and then says so. The job that erases files for
good waits too. Files come after the tables: a file is on the disk before its record is, and never changes afterwards.

Everything streams, so the memory stays the same whatever the size. The file is written as `<file>.part`, put on the disk, read again
and compared, and only then gets its name.

## How it is restored (`restore.ts`, `changeover.ts`)

1. The file is checked as a whole: names, kinds, sizes, sums, rows, program, version. Nothing is written before that.
2. Beside the present database a second one is made, by the same numbered files as in a new installation, as far as the backup knows
   them. The tables of the objects are made from their description, which may hold six types of columns and nothing else. No command
   to the database is ever read from the file, so a file that somebody changed can't do more than hold wrong records.
3. The rows go in, and rows and sum of every table are compared with the list.
4. The program itself starts on the new state. What a newer version adds to the tables comes here, as after any update.
5. The two databases change names in one step, then the files. Until then the old state is untouched. A note in the data folder
   (`restoring.json`) lets the next start finish or undo what a power cut ended, so data and files always belong together.

A backup made in a team brings back passwords, authenticators, roles and who was switched off as they were on its day. So step 4
also empties the tables of sessions, invitations, AI keys and counted tries, and closes the sign-in to everybody but an admin until
one has looked at the list of people (`team/after-restore.ts`): in an office an admin at the main computer itself, on a server the
admin named with `--admin=<sign-in name>`. The command says so when it is done, and the log of the team has a line.

On a server everybody signs in over the internet, and whoever was switched off since the backup was made is on again in it. So when
the backup has more than one admin who can sign in, `restore` without `--admin=` stops right after step 1 with exit code 1 and says
what to type; with one such admin, or none, no name is needed. `check` ends with the line `Admins who can sign in: dana, mia` for a
team's backup that has any (sign-in names, sorted, a comma and a space between them), read from the file itself (`admins.ts`).

The user of the database must be allowed to make databases, and there must be room for both states at once. A table of a deleted
object comes back with its rows; its indexes come with the object, when somebody takes it out of the bin.

## The daily one (`daily.ts`)

Its settings belong to the one computer and its drives, so they lie in the data folder (`daily-backup.json`) and are in no backup. It is
due from the chosen hour on until there is a good one, so a computer that was off makes up for it. A folder that is missing is never
made: it would lie on the wrong disk. Old files go only after a new one is good, and only those that this installation wrote itself.
