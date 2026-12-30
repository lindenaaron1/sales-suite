# Reports and dashboards

The report builder and the dashboard builder, and the four report screens Sales shows. The numbers come from `packages/platform/src/reports`.

| Where | What |
|---|---|
| `index.tsx` | The Builder's section: which address opens what |
| `sales.tsx`, `sales-pages.tsx`, `sales-places.ts` | `REPORT_PAGES` for Sales: Reports, Dashboards, a report, a dashboard |
| `api.ts` | Every request of these screens |
| `places.tsx` | Addresses, which differ between the Builder and Sales |
| `model/` | Changes to a body, without React: groups, columns, filters, buckets, charts, widgets, undo |
| `home/` | The lists with folders, recent and favorites |
| `builder/`, `filters/` | The report builder; the filters are also used on the run page |
| `run/`, `view/` | A run report: the table, the chart, drill-down |
| `dashboard/` | The grid, the view, the builder and its windows; `PlacedDashboard` is the Dashboard component of a page |
| `editor/`, `windows/` | What both builders share: undo, saving, the bar, Save As and folders; `SubscribeWindow` for a report or dashboard by e-mail (`apps/sales/src/server/subscriptions`) |

Good to know:

- The server refuses a preview of a dashboard with one wrong widget. A widget without a report is therefore left out of it.
- A widget may have no id. `withIds` gives it one before the first change, because filters and numbers are matched by id.
- `model/` imports nothing with SQL from the engine: only `body.ts` and `format.ts`, or types.
- Which field of its report a widget uses for each filter of the dashboard is in the widget's `dashboardFilterColumns`, in the order of the filters (`model/filter-fields.ts`). A filter leaves a widget without one as it is.
- A report or dashboard without a folder is private.

Tests, in the repository's folder: `npm run test:web -- src/app-builder/reports` and `npm run test:browser -- reports`.
