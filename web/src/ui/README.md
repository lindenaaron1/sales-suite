# The screen parts

React components every page uses. Styles and icons come in part from a third-party design system: see `THIRD_PARTY_NOTICES.md`.

## Use

```tsx
import { SfArea, ToastProvider, Button, useToast } from '../ui';

<SfArea density="comfy">
  <ToastProvider>...</ToastProvider>
</SfArea>
```

- Everything sits inside one `SfArea`. Outside it nothing has a style, and none of its styles reach the rest of the page. `look="builder"` switches to the App Builder's own blue. Windows, menus and messages are drawn in a second
  `.sf-area` at the end of the page.
- Components hold no data and fetch nothing. The page gives a value and an `onChange`.
- Dates are `"2026-12-31"`, times `"14:30"`, a date with a time is an ISO moment shown in the area's time zone.
  A percent of `0.85` means 0.85%.
- Icons are named `"utility:edit"`, `"standard:lead"`. TypeScript knows the names. For a name that comes from data use
  `iconOr(name, fallback)`.
- Cards do not space themselves: put them in a grid or a flex box with `gap: var(--sf-gutter)`.
- Colours in your own CSS: only the variables of `styles/tokens.css`.
- Anything that can be dragged needs one `DragArea` around it. `KanbanBoard` and `SortableList` bring their own.
- A page of the app: `<div className="sf-frame">` with `AppRail`, `GlobalHeader`, `NavBar`, `<main className="sf-frame-main">`
  and `UtilityBar`. The App Builder: `<div className="sf-builder">` with `BuilderHeader`, `BuilderToolbar` and a row
  of `Panel`, canvas, `Panel`.

## Folders

| Folder | What |
|---|---|
| `components/` | The components; `data-table/` is the list table |
| `charts/` | Charts as SVG, their palettes and scales |
| `format/` | Showing and reading numbers, money, dates, phones, addresses |
| `core/` | The area, keyboard rules, windows and menus on top, dragging |
| `icons/` | The names of the bundled icons |
| `vendor/` | The design system's styles, icon symbols and pictures, with their licences. Never change an icon or a picture. |
| `styles/` | `tokens.css` (all values) and one file per group |
| `build/` | Serves the licences with the program |
| `gallery/` | Every component on made-up data. Development only, never in the build. |
| `test/` | Unit tests. Tests in the browser are in `e2e/ui`. |

## Checks

| What | Command |
|---|---|
| The gallery | in the folder `web`: `npx vite -c src/ui/gallery/vite.config.ts`, then <http://localhost:5287/src/ui/gallery/index.html> |
| Unit tests | `npm test` |
| Browser tests | `npm run test:ui`. With `SHOTS=<folder>` they also save a picture of every page. |
