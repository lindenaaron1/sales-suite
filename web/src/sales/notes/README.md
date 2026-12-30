# The Notes tab

`/sales/o/Note/list`: the notes at the left, the open one at the right, saved while it is typed. The server part and its
rules: `apps/sales/src/server/notes/README.md`.

| File | What |
|---|---|
| `NotesPage.tsx` | The split view and its lists |
| `NoteEditor.tsx` | The open note: saving, the records it is on, the buttons; in a team the box "Private" and the people it is shared with |
| `NoteBody.tsx`, `pictures.ts` | Its text, and the pictures in it |
| `VersionsWindow.tsx` | "View Version History" |
| `NewNoteAction.tsx` | The button "New Note" of a record |
| `calls.ts` | The requests |
