# Objects and Fields

Everything about an object: its fields, layouts, buttons, rules. Every save is a design, so it is in History with Restore.

| Folder | What |
|---|---|
| `object/` | The list of objects, New Custom Object, Delete and Deleted Objects (`DeleteObject.tsx`), Details, the warning about many fields |
| `fields/` | The list, the New Custom Field wizard, Edit, Change Field Type, Delete and Deleted Fields. `types.ts` knows what each type has, `draft.ts` turns a design's body into boxes and back, `lookup-filter.ts` does that for a lookup's filter, and writes one that nobody changed back exactly as it was stored |
| `dependencies/` | Field Dependencies: the list, the matrix and Preview. A dependency is stored with the dependent picklist (`valueSet.controllingField` and `valueSettings`); `model.ts` turns that into the matrix and back |
| `formula/` | `FormulaEditor`: Insert Field, operators, functions, Check Syntax on the server |
| `filters/` | A row of field, operator and value, as roll-ups and list views keep them |
| `layouts/` | The page layout editor. `model.ts` is the layout while it is edited, `undo.ts` its steps; `SectionCanvas` and `Trough` also draw the layout of an action |
| `actions/` | Quick actions with their layout and predefined values, buttons and links |
| `compact-layouts/`, `validation-rules/`, `path/`, `search/`, `record-settings/` | One page or a few of the object's menu each |

`shared.tsx` has the frame of an object, `SetupCard`, `useOpenDesign` and `useSaveDesign`. `objects.css` holds the `ob-` classes.

What the Builder has no box for stays in the body: `bodyOf(draft, before)`, `layoutBody`, `actionBody` and `pathBody` keep
the keys they don't know. `test/seeds.test.ts` opens and saves every design that comes with the program to prove it.

Tests, in the repository's folder: `npm run test:web -- src/app-builder/objects` and `npm run test:browser -- app-builder/objects`.
`SHOTS=<folder>` keeps pictures.
