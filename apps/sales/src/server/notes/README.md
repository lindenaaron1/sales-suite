# Notes

The server part of the Notes tab. Shapes and routes: `packages/platform/src/notes-api.ts`.

| File | What |
|---|---|
| `notes.ts` | The list, one note, the records it is on, the people it is shared with |
| `on-several.ts` | Notes that are on several records |
| `versions.ts` | What a note said before, and putting that back |
| `pictures.ts` | Pictures in a note, kept with the other files |
| `save-hook.ts` | On every save of a note, whichever way it comes in: the versions |

A note on one record keeps it in `ParentId`; on several, all of them are in `crm_note_records` and `ParentId` is empty,
because a record that is deleted takes the notes along whose `ParentId` it is.

The people a note is shared with are in `crm_note_shares`. In a team the rule for who sees a note reads that table and
the box `IsPrivate` (`team/rows.ts`, `docs/TEAM-RIGHTS.md` 1.2); where one person works alone neither is shown.
