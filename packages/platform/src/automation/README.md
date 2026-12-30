# Automations

Runs the automations (flows) that the App Builder makes.

```ts
const automation = createAutomationEngine({ logDb: db, actions, computed, labels });
const platform = createPlatform({ db, computed, labels, hooks: [automation.hook, ...lockedRules] });
automation.connect(platform);
await migrate(db, await automationMigrations());
```

- `automation.hook` runs record-triggered automations around every save, for a whole batch at once. An automation that fails refuses the record, except where another hook's `mustSave` says that the record must be saved: then only the automation's own work is left out, and the failure is logged.
- `automation.screens` runs screen automations: `start`, `next`, `previous`, and `refresh` (answers that are not final but decide which components show). Between clicks a run is a row in `crm_flow_sessions`; each click is one transaction. The option `beforeScreens` runs before the first one, `checkAnswers` can refuse the answers of a click, `afterAnswers` runs once the automation went on from them, and `onScreen` can change a screen right before it is shown.
- `automation.run` runs one without screens, `automation.debug` rehearses one step by step, `automation.validate` finds problems for Save and Activate.
- `automation.runDue` is a job; the server calls it every five minutes: scheduled paths, waits and schedules. One that cannot be run at all is tried three times, then logged and set aside (`set_aside` in `crm_flow_jobs`); a schedule goes on at its next time. A schedule that works through records makes one job for every 200 of them (`kind` `schedule`), each with its own transaction, which reads and filters them again. A path or wait that an import or its undo set off keeps that (`caused_by`), and its later run gets the same `within`; a path belongs to the last save that moved it, except that an import or undo that moves a person's path leaves it to that person.
- `automation.purge` is a job for once a day: it deletes screens that nobody finished in 7 days, and failures and jobs set aside that are older than 90 days.

| File | What |
|---|---|
| `metadata.ts` | The parts of a flow's design that are read |
| `program.ts`, `references.ts`, `catalog.ts` | A flow made ready: its parts by name, the type of everything it refers to, the fields each query needs |
| `advance.ts`, `advance-data.ts` | Runs one flow until it needs the database |
| `match.ts` | Create Records that checks for matching records: its settings and what is wrong with them. A condition with a blank value matches nothing |
| `driver.ts`, `perform.ts` | Runs many side by side and does their queries and saves together |
| `scope.ts`, `values.ts`, `logic.ts`, `formulas.ts` | Values, comparisons, assignments, formulas |
| `triggered.ts`, `sessions.ts`, `screens.ts`, `choices.ts`, `jobs.ts`, `debug.ts` | The ways a flow is started |
| `screen-parts.ts`, `screen-part.ts` | The ready screen components, by extension name, and what each of them has to say: its outputs and their types, its default, what it takes from an answer, what is wrong with its settings. The server looks everything up itself: a browser sends ids only |
| `screen-access.ts` | What a screen leaves out because a field is hidden from the person. Texts, labels and formulas show what the automation puts in them |
| `screen-lookup.ts` | Lookup (`flowruntime:lookup`): works like one lookup field, gives back `recordId` and `recordName` |
| `screen-inputs.ts`, `pattern.ts` | Email, Phone and Address (`flowruntime:email`, `phone`, `address`); a phone's pattern is tested for 50 ms at most |
| `screen-upload.ts` | File Upload (`forceContent:fileUpload`): takes only files the person uploaded to the app's file store (`ContentDocument`) |
| `screen-table.ts` | Data Table (`flowruntime:datatable`): only its columns go to the browser, and only rows of its Source Collection can be selected |
| `order.ts`, `explorer.ts` | In what order automations of one moment run, the numbers that give a wanted order, and what the Flow Trigger Explorer lists |
| `validate.ts`, `reach.ts` | What the Builder says about a flow; where its paths lead, and which objects' records it can show. A lookup that can point at several objects (`What.Name` of a task) counts for all of them that have the field |
| `store.ts`, `migrations/` | Sessions, jobs and failed runs |

The app gives the actions (`InvocableAction` in `types.ts`); one with `objects` suits only automations about these objects, and the Builder offers it only there.

A run is plain data (`Interview` in `types.ts`), so it can wait in the database. A related record that is not loaded yet stops an element with `NeedsLookup`; the driver fetches it for every run and tries the element again.
