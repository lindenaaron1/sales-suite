# The App Builder's routes

`builderRoutes(deps)` gives every route under `/api/crm/builder` that changes or explains a design: designs with their
versions, activation, history and recycle bin, new objects and fields, formula checks, page analysis, Debug and health.
`apps/sales/src/server/routes/builder.ts` puts them into the one server.

This package never imports the server: what it needs from it comes through `BuilderDeps` (`src/deps.ts`).

- `src/http/` reads what was sent (`Input`: 400 with a plain message) and has the refusals. The other routes use it too.
- `src/problems.ts` says what is wrong with a design before it is saved or activated.

The tests run through the server: `apps/sales/test/server`.
