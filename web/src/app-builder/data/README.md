# Data: import and export

The App Builder's "Data" part (`/builder/data`), and the Import and Export windows the list pages of Sales open.

| Address | Screen |
|---|---|
| `data` | "Launch Wizard" and the list of imports (`import/ImportList.tsx`) |
| `data/import` | The wizard (`import/Wizard.tsx`): Choose data, Edit mapping, Review & Start Import |
| `data/import/<id>` | One import (`import/RunView.tsx`): progress, results file, undo. One that never started opens in the wizard; one that failed before its first change (`counts` null) can be previewed again |
| `data/export` | An object, all data, and the files of the last 48 hours (`export/ExportPage.tsx`) |

## For other parts

From `windows.tsx`; they need only `CrmProvider`, `SfArea` and `ToastProvider`:

```tsx
<ImportWindow object="Lead" onClose={close} />
<ExportWindow source={{ list: { object, name, query } }} title="Open leads" object="Lead" total={120} selected={ids} onClose={close} />
```

`source` is `ExportRequest['source']`, so a report (`{ report }`, with `object={null}`) works too. When an import or its undo
ends, `useTellChanges` is told `{ object, id: '*' }`.

## How it works

- `api.ts` holds every request, `import/draft.ts` the rules without a screen, `poll.ts` asks again while the server works.
- The server owns the checks: the preview, the backup and its read-back, what may be cleared, what must be confirmed.
- "Schedule Export" (`export/Schedule.tsx`) sets whether the weekly export runs and on which day (`/data/export-schedule`).
  Its last run comes from `GET /builder/health`.

## Tests

In the repository's folder: `npm run test:web -- src/app-builder/data` and `npm run test:browser -- app-builder/data`. With
`DATA_SHOTS=<folder>` the browser tests save pictures of the screens.
