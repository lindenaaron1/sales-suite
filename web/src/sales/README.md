# The screens of Sales

React screens on `/api/crm` (the shapes are in `packages/platform/src/api.ts`), drawn with `../ui`. What a page
holds is a design (`packages/platform/src/page-engine`); these files only draw it.

`SalesArea.tsx` is what opens at `/sales`, and at `/apps/<name>` for an app made in the App Builder. `SalesApp.tsx` is the
same with a transport and extensions of your own:

```tsx
<SalesApp transport={httpTransport()} base="/sales" rail={rail} extensions={extensions} />
```

Other parts bring their screens through `extensions` (`shell/extensions.tsx`): `windows` by a standard button's target
(`Convert`, `Import`), `pages` by the first parts of the address (`o/Report/home`), `exportWindow`, `notices` for the bell,
`relatedButtons` for the buttons of a related list by its name, and more entries for the menus. All of them may be `lazy()`.
`SalesApp` brings those of this repository itself (`shell/data-windows.tsx`, `shell/own-screens.tsx`).

`/sales/app/<name>` opens another app that came with the program (`shell/apps.tsx`). The choice stays in the browser and
goes along with `/session` and every page. The app's utility bar is a page of its own (`shell/Utilities.tsx`; the panels are
in `shell/panels.tsx`).

A request to `/api/crm` that only asks but goes out as a POST has `repeatable: true` (`api/client.ts`): the write guard
(`../lib/write-guard.ts`) would give the same question within four seconds its old answer.

An open page loads its design again when somebody changed it, here or through an AI (`../lib/design-changes.ts`). What is
being typed stays.

## Folders

| Folder | What |
|---|---|
| `api/` | The calls (`Crm`), the session (`useSession`), what a table looks like (`useDescribe`), loading (`useLoad`), and telling the page that records changed (`useChanges`) |
| `nav/` | Every address of the app (`links`), and plain links that open without a reload |
| `fields/` | A field's value, its input, a form with its messages |
| `page/` | `PageRenderer`, the regions of each template, the list of components by API name |
| `components/` | The standard components of a page |
| `sales/` | Components of Sales only, such as the stage of an opportunity |
| `record/` | The record page, its windows (edit, delete, quick actions, flows) and what each button does |
| `composers/` | E-mail, call, task and event at the foot of the page |
| `lists/` | List views: table, Kanban, split view, filters, controls, charts |
| `calendar/`, `campaigns/`, `actionable-lists/`, `convert/`, `duplicates/`, `intelligence/`, `notes/` | One part each, with a README |
| `shell/` | Header, navigation bar, search, utility bar, recycle bin |
| `styles/` | `sales.css`; every rule starts with `.sf-area` or `.dl-` |

## A page inside the App Builder

```tsx
import { CrmProvider, PageRenderer, createCrm, type PageEditHooks } from '../sales';

const hooks: PageEditHooks = {
  component: ({ component, def, place }, drawn) => <CanvasFrame id={component.identifier} label={def?.label} place={place}>{drawn}</CanvasFrame>,
  field: ({ field, spot, label, place }, drawn) => <CanvasFrame id={field.identifier} label={label} place={place}>{drawn}</CanvasFrame>,
  region: ({ name, label, kind, owner, items }, drawn) => <DropArea region={name} label={label}>{drawn}</DropArea>,
  openPart: (owner) => openTabs[owner.identifier],
  onOpenPart: (owner, part) => openTab(owner.identifier, part.identifier),
  flowLabel: (name) => flows.find((f) => f.name === name)?.label,
};

<SfArea><ToastProvider>
  <CrmProvider crm={crm} session={session}>
    <PageRenderer mode="edit" resolved={{ ...resolved, page: { ...resolved.page, body } }} hooks={hooks} />
  </CrmProvider>
</ToastProvider></SfArea>
```

- `resolved` is the answer of `crm.page({ type: 'record', object, id })` for the record of the preview, with the body that is
  being edited put into it. With `record: null` the page shows made-up values.
- `session` is the answer of `crm.session()`.
- The hooks are plain functions that get what was drawn and give back what to show; for React hooks such as `useDroppable`
  give back an element of your own component. The types are in `page/types.ts`.
- `place` is `{ region, index }`, the same names `insertItem` and `movePageItem` of the page engine take. For a component
  in a tab, `region` is the tab's facet.
- `region` is called for every region of the template, every open tab or accordion section (`kind: 'part'`, `owner` is the
  tabset or accordion) and every column of a field section (`kind: 'fields'`). `drawn` has one entry per item; put a
  `DropLine` between two of them. It is empty for an empty region.
- Everything but tabs, accordions, field sections and the Dynamic Highlights Panel is `inert`: a click lands on the frame
  around it. Tabs and accordion headings work, so their parts can be opened.
- A component whose visibility rule does not hold is drawn all the same. `isVisible` of the page engine tells whether it
  would show.
- Gaps between the components of a region are the region hook's own: put `drawn` in an element with the class `dl-stack`.

## Adding a component

1. Its entry in the page engine's catalogue.
2. A React component that takes `ComponentProps` (`page/registry.tsx`), added to a list in `components/index.ts` or
   `sales/index.ts`. A test fails while a catalogue entry has no component.

## What is remembered

Density, timeline filters, tabs a person added, a list's widths, sort order, charts and Kanban settings (`ui/kept.ts`).
The server keeps them; the browser holds a copy.

## What comes from a design

New Task, New Event, Log a Call, New Contact and New Opportunity draw the layout of their action (`Task.NewTask`,
`Event.NewEvent`, `Task.LogACall`, `Contact.NewContact`, `Opportunity.NewOpportunity`). Without an active design they show the
fields the object can't do without. `Attendees` on that layout is no field: each attendee is a record of its own. The words
Subject offers are in `fields/SubjectInput.tsx`, because Subject is text.

## Tests

In the repository's folder:

- `npm run test:web -- src/sales`
- `npm run test:browser -- sales`: the built program with made-up records (`web/e2e/support/records.ts`). Run `npm run build`
  first.
