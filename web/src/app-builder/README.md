# The App Builder's screens

Everything under `/builder`: pages, objects and fields, apps and tabs, list views, automations, buttons and texts, reports and dashboards, import and export, history. The rules (what a page may hold, what a filter means) are in `packages/platform`; the screens reach them only through `engine.ts`. The look comes from `../ui`, the page on the canvas from `../sales`.

| Folder | What | Address after `/builder` |
|---|---|---|
| `AppBuilder.tsx`, `BuilderApp.tsx` | What the program loads; the same with a transport of your own | |
| `frame/` | Menu, addresses, the warning before leaving, the shared server access | |
| `home/` | "Build with AI", the tiles and the last changes | nothing |
| `designs/` | The list of designs with its row menu, the windows for names, delete, versions, locked | |
| `pages/`, `pages/editor/` | Pages: list, wizard, the page editor | `/pages`, `/pages/new`, `/pages/<name>?version=3&from=/sales/...` |
| `visibility/` | "Set Component Visibility" | |
| `apps/` | The list of apps, an app's settings (with its icon and color, and its utility bar), and the page of a tab | `/apps`, `/apps/<name>`, `/apps/tab/<name>` |
| `texts/` | Button names, messages and other words, e-mail templates and settings that are one value | `/texts`, `/texts/<name>` |
| `objects/record-settings/` | Lead Conversion, Duplicate Rules and List View Settings of an object, each a `setting` design | `/objects/<object>/<section>` |
| `history/` | Every change with before, after and Restore; the bin | `/history`, `/bin` |
| `objects/`, `list-views/`, `automations/`, `reports/`, `data/` | One part each: `index.tsx` exports `(props: SectionProps)` | `/objects/<object>/<section>/<name>`, ... |

`designs/names.ts` holds where each kind of design opens (`openPath`), its names and its icon.

## For the parts of the Builder

- `Frame({ section, children })` draws the menu and the page. An editor that takes the whole screen leaves it out and uses `lb-builder`, `BuilderHeader` and `BuilderToolbar`.
- `useApi()`, `useCrm()`, `useSession()`, `useDescribe(object)`, `useDesigns(kind, object)`, `useLoad(key, load)`, `usePersonName()`, `useMoment()` from `frame/context`.
- `frame/Shell` draws the strip of apps and the header; `Frame` puts the Builder's menu in it. Questions sent with POST must be listed in `api/repeatable.ts`, or the guard against double clicks gives the old answer for 4 seconds.
- `useGo()` to move (it asks first when something is not saved), `useUnsaved(dirty)`, `useAskToLeave()` from `frame/leave`.
- `DesignTable`, `NameFields`, `CloneWindow`, `RenameWindow`, `DeleteWindow`, `VersionsWindow`, `LockedNotice`, `useRequest` from `designs/`.
- `useNeeds(anyway)` from `designs/needs`: send every change that can break another design through its `guard`, and draw its `question`. The server refuses such a change with `current: { missing }` until the request says `confirmMissing: true`.
- `Visibility` and `SelectField` from `visibility/`.
- `frame/changed-elsewhere` tells an open editor that its design was changed somewhere else, for example by an AI. What is being edited stays.

## What the Builder writes, for the program that draws it

A component's property values are texts. These have a form of their own:

| Property kind | Value |
|---|---|
| Related list | `RelatedActivityList`, or `Object.Field` for a list by its lookup |
| Parent record | `Record.Id`, or `Record.<relationship>` |
| Filters of a related list | each item one JSON text `{"field","operator","value"}` |
| Launchpad items | the name of a tab, or `Label=https://...` |
| Inputs of a flow | `name=value`, or `name={!Record.Id}` |
| Choices in an order (`choiceList`) | the names of what shows, one item each |

The body of an `app` has `brand { headerColor, logo (a data address), shouldOverrideOrgTheme }`, `icon` (the name of a drawing) and `color` (`#RRGGBB`); without an icon the strip shows the first letters of the app. `emptyHome: true` is an app whose standard home page starts empty. The utility bar is a `page` of the type `UtilityBar`; its template property `isLeftAligned` is `"false"` for "Centered". An app page opens from a `tab` whose body has `page: <page name>`; the Builder makes that tab when the page is activated.

## Tests

In the repository's folder:

- `npm run test:web -- src/app-builder`
- `npm run test:browser -- app-builder`: the built program on an empty database of its own (`web/e2e/support/server.ts`). Run `npm run build` first.
