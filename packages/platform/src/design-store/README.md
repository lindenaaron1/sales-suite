# design-store

Everything the Builder edits is a design: a JSON body with a name, a kind and versions.

- `types.ts` has the `DesignStore` interface. Refusals are `DesignError` with a `code` and a message for the person.
- Each save makes a version and needs the version that was being edited (`STALE` otherwise). A page needs activating the first time, a flow every time, everything else is live when saved (`activation.ts`).
- `seed` is the build's own way in, and the only one that writes locked designs or locked parts. It leaves out a design that a person deleted or renamed (`deleted` in its answer), also after the bin was emptied: the history knows every name there ever was. Locks always become the build's, also on a design it keeps as it is.
- Running servers keep the designs in memory (`snapshots.ts`) and ask at most once a second for the generation number of a kind, which every change raises.
- `references.ts` says which fields, flows and other designs a body mentions; `where-used.ts` turns that round. A new kind of design needs its references there, or things it uses can be deleted. A column belongs to the object of its place (`reference-objects.ts`): the related list's object, or the report type's, which is looked up when somebody asks (`report-objects.ts`).
- Deleting a field takes it off layouts and search layouts (`take-off.ts`); anything else that uses it refuses the deletion.
- Deleting an object (`object-bin.ts`) puts it in the bin with every design that belongs to it (`object-parts.ts`). They share one `deleted_at` that nothing else in the bin has: that is how Undelete tells them from parts deleted earlier. Its table and records stay until it is erased; what hangs on them is hidden and erased by `records/schema/object-bin.ts`, and what a program keeps elsewhere by its `ObjectHook`. A new table with an object's name or a record id in it needs a line in one of the two.
- Deleting an app (`app-bin.ts`) can take along what was made only for it: `app-parts.ts` follows what the app shows and what that needs, and leaves out whatever came with the program or is used outside. All of it gets the app's id in `deleted_with`; the bin shows only the app, and Undelete, Erase and the purge job treat the group as one. Automations come back switched off.
- Where-used knows only the newest and the active versions. So a version or a design that comes back (Restore, Undelete, Activate of an older version) is checked for names that were deleted or renamed since (`checks.ts`). A layout or search layout leaves out a deleted field instead, and the answer's `note` says so.
- `take-out.ts` leaves a design out of a body that mentions it, for "Remove it from here": only from lists of what is shown (columns, fields of a layout, tabs, page items) and automation steps nothing else reads (`take-out-flow.ts`). It counts the mentions before and after with the rules of where-used, and gives a reason where one would be left.
- A field that the program's own code reads has locked parts (`type`, and `unique` where it matters): then it can't be deleted or renamed either, while its label and help text stay open.
- An object names its layout and compact layout (`layoutAssignment`, `compactLayoutAssignment`); those can't be deleted.
- `folder-access.ts` says what a person may do with a report, a dashboard or their folders: null means that for them it is not there. Every read and change here asks it, so nothing else has to. `managesReports` names who manages all of them.
- `opensFor` names who may change a design that is locked for everybody else: for them it has no lock (`seenBy` in `write.ts`). Its locked parts stay locked.
- `DesignApplier` lets another part act in the same transaction: the records' schema changes tables with it.
