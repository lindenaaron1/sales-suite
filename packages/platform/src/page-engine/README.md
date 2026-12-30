# page-engine

What a page is made of, and the rules for drawing it. No React and nothing from Node: the server, the Sales app and the App Builder's canvas all use the same code. The drawing itself is in `web/src/sales/page`.

A page is a `PageBody` (`types.ts`).

| File | What |
|---|---|
| `types.ts` | `ComponentDef`, `PropertyDef`, `TemplateDef` |
| `templates.ts` | The templates with their regions and widths; which ones a page type may use |
| `catalogue/` | Every component: name, group, icon, where it fits, its properties, how often it may be used |
| `read.ts` | `readPage` fills in what a saved page leaves out; finds components; reads one property |
| `parts.ts` | Tabs, accordion sections, field sections and highlight fields: components that hold other components |
| `edit.ts` | A new component with its starting values, a new page, Change Template, fields on the page itself, the default pages |
| `logic.ts` | `1 AND (2 OR 3)` |
| `visibility.ts` | Whether a rule shows its component |
| `layout.ts` | Page layouts, compact layouts and Path as the screens read them |
| `assignment.ts` | Which page opens: app and role, then app, then everyone |
| `validate.ts` | What Save refuses and warns about |
| `analyze.ts` | The Builder's Analyze button |

## How a page is stored

- A page has regions. `type: 'Region'` are the template's; `type: 'Facet'` hold what is inside a component. Tabs are the longest chain: `flexipage:tabset` has a property `tabs` that names a facet; in it each `flexipage:tab` has a property `body` that names another facet; that one holds the components.
- Every property value is text (`"true"`, `"6"`). A list is in `valueList`. A list property has no `value`.
- A field that is on the page itself is a `fieldInstance` with `fieldItem: 'Record.Status'` and `uiBehavior` none, readonly or required.

## Good to know

- A visibility rule compares text without looking at capitals. A field that is missing, or that the person may not see, makes its line false.
- `NE` with nothing to compare with never hides anything. "Is not blank" is `NOT_BLANK`.
- "Pinned" templates behave like their unpinned twins, because there are no console tabs.
