# reports

Reports and dashboards over the records. Start at `createReportEngine` (`engine.ts`).

```ts
const reports = createReportEngine({ computed, labels, encryptionKey, maySeeEncrypted, userFor, mayViewAs, unreported: ['Note'], rows });
reports.connect(platform);
await migrate(db, await reportMigrations()); // the table of stored dashboard results
```

| File | What |
|---|---|
| `body.ts` | Designs in, one shape out |
| `schema.ts`, `fields.ts` | Report types: which objects give rows, and what a column name means; buckets, row-level formulas, field access |
| `filters.ts`, `groupings.ts`, `measures.ts` | The parts of a report as SQL |
| `rows.ts` | The FROM of a statement, on top of the records' own `Select` |
| `plan.ts` | Checks a body and makes it ready to run; collects every problem |
| `totals.ts`, `details.ts` | The two questions to the database: all groups at once, then the rows shown |
| `summary-formulas.ts` | Formulas over groups |
| `run.ts`, `joined.ts`, `chart.ts` | The answer: one report, several blocks, a chart ready to draw |
| `widget.ts`, `dashboard.ts`, `store.ts` | Dashboards, and their stored results |
| `export.ts` | A report as rows for the CSV and Excel writers |
| `describe.ts` | Report types and fields for the builder |
| `guard.ts` | Time limit, read-only transaction, a few reports at a time |

Good to know:

- A column is a path from the main object (`Company`, `Who.Company`) or starts with an object of the report type (`Task$Subject`). Without a report type design, `Lead` and `Lead$Task.WhoId` work too.
- Totals are by `<down key>!<across key>`: `0_1` is the second group in the first one, `T` stands for all.
- Totals cover every record, also when only the first 2,000 rows are shown.
- `unreported` keeps whole objects out of every report, `rows` single records (`RowRule` in `contracts.ts`).
- A hidden field is left out as a column. As a filter or a group it is an error, because leaving it out would change the numbers.
- An error meant for the person is a `ReportError`; `problems` lists where in the body each one is.
- `npx tsx packages/platform/test/reports/speed.ts` measures 100,000 made-up leads.
