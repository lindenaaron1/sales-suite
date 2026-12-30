# Intelligence View

`/sales/o/Lead/pipelineInspection`, and the same for contacts and accounts: tiles that count how the records are being
worked on, and the table of the tile that was pressed. The numbers come from `apps/sales/src/server/intelligence`.

| File | What |
|---|---|
| `IntelligencePage.tsx` | The page: header, filter strip, tiles, table |
| `IntelligenceAction.tsx` | The list's button, which opens the page |
| `FilterStrip.tsx` | Created, Important and the funnel |
| `Tiles.tsx` | The seven numbers and what they mean |
| `ViewTable.tsx` | The table, with changes in its cells, "Mark Important", e-mail and call |
| `ActivityPeek.tsx` | "View Activity": the next and last activity of one record |
| `use-view.ts` | What is asked for and the answer, 50 rows at a time |
