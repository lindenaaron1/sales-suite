# Automations (Flow Builder)

`/builder/automations` is the list, `/builder/automations/<API name>` the editor, `?version=3` an older version. `/builder/automations/trigger-explorer/<object>?event=Update` is the Flow Trigger Explorer.

The screens edit the automation's own JSON and never turn it into something else. So a setting they don't know stays where it is, and an automation that is opened and saved unchanged is the same file. Types, references, checks and formulas come from `packages/platform/src/automation`, through `flow.ts`, the only file that imports it.

| Folder | What |
|---|---|
| `model/` | The rules without React: ways between elements (`slots`, `graph`), what stands under what and where branches meet (`plan`), adding, deleting, copying (`edit`), renaming, locks, what each toolbox entry makes (`kinds`, `resources`, `screens`), what a value box offers (`scope`), Undo (`state`) |
| `canvas/` | Auto-Layout (`layout.ts` turns the plan into positions), the cards, the + menu, zoom |
| `toolbox/` | The left panel: Elements and Manager |
| `panels/` | One panel per element at the right; `ElementPanel` picks it |
| `resources/` | The resource picker, the value boxes, the formula editor, New Resource |
| `screens/` | The Screen element's own editor |
| `editor/` | The page around it: header, toolbar, save, versions, errors, shortcuts |
| `debug/` | Debug and Run on a record the person picks (`RecordBox.tsx`) |
| `list/` | The list and New Automation |
| `explorer/` | The Flow Trigger Explorer, and "Flow Triggers" on an object's page. The numbers for a new order come from the engine's `order.ts` |

Things worth knowing:

- Every edit is a new body sent to `editFlow` (`model/state.ts`). It checks the locked parts there, so no panel has to.
- What the engine can't run is not offered (`toolsFor`). It is still drawn and kept when a file has it.
- The server makes a new version with every save, and a save never touches the version that runs. Only "Edit Order" in the explorer does: a new version with another Trigger Order is active at once, and a newer draft stays a draft.
- The ways of a Decision, a Wait and a Loop come together again where their connectors name the same element. A way without a connector, while the others go on, has ended.
- The Action element appears when the server lists actions (`GET /builder/flows/actions`). An action with `objects` is offered only in automations about one of them (`actionsFor`). A subflow is an element of its own.
- The bigger screen components (Lookup, Email, Phone, Address, File Upload, Data Table) are "parts" in the engine (`screen-parts.ts`); `screens/PartSettings.tsx` has their settings, `web/src/sales/record/FlowParts.tsx` and `FlowTable.tsx` draw them in a run.

Tests, in the repository's folder: `npm run test:web -- src/app-builder/automations` and `npm run test:browser -- automations`.
