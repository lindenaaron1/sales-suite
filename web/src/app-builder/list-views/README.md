# List Views

| File | What |
|---|---|
| `Lists.tsx` | Every list view, of one object or of all |
| `ListEditor.tsx` | One list as its own page shows it: the first 50 records, the List View Controls, the filters. The filter panel is the one of Sales (`sales/lists/FiltersPanel`), so both places work the same |
| `Windows.tsx` | New, Clone, Rename, Select Fields to Display, Delete |
| `requests.ts` | The calls of these windows |

Tests, in the repository's folder: `npm run test:web -- src/app-builder/list-views` and `npm run test:browser -- app-builder/list-views`.
