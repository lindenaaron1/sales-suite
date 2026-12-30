# Formulas

Formulas: one parser and checker, one evaluator (one record, in TypeScript) and one compiler to PostgreSQL 16 (lists, reports). `index.ts` is the only file to import from.

| File | What it holds |
|---|---|
| `lexer.ts`, `parser.ts` | Text to tree, with positions |
| `bind.ts`, `resolve.ts`, `check.ts` | What each name means, type rules, Check Syntax |
| `functions/` | Every function and operator: its types, its value and its SQL side by side; `catalog.ts` is the Insert Function list |
| `hints.ts` | What a correct formula may still get wrong: `^` beside `*`, percent fields, summaries of a new record |
| `html.ts` | Whether a formula's text is HTML, read from its source alone |
| `evaluate.ts`, `run.ts` | The evaluator |
| `compiler.ts`, `layout.ts`, `plan.ts` | The SQL, and what is worked out once per record |
| `decimal.ts`, `datetime.ts`, `text.ts`, `markup.ts`, `values.ts` | Arithmetic, dates, text, links and pictures, conversion to and from record values |

## Using it

- Build one `FormulaEnv` per object and design version and reuse it: formulas are checked once per environment.
- For a query, call `planFormulaFields(paths, env, context)`, put `plan.joins` after the FROM clause and its joins, and use `plan.fields.get(path).sql` anywhere in the query. `compileFormula` gives one expression that stands alone.
- `.error` is a condition for `#Error!`; `sql` is then null. The evaluator's counterpart is `evaluateFormulaDetailed`.
- Sort text keys with `COLLATE "C"`, so that the order does not depend on the server's language.
- `$User`, the clock and labels are worked out while compiling, so compile again for each request.
- A field with `computedBy` uses `env.computed[name]`; without an entry there, the field's own formula is used.

## Where the behaviour is easy to get wrong

- Blank text and `''` are the same; other comparisons with a blank are blank, and blank counts as false in IF, AND and OR.
- An error in any argument of CASE or BLANKVALUE counts, even in one that is not chosen. IF, AND and OR stop early.
- `^` binds looser than `*` and a minus sign, and goes from left to right: `2*3^2` is 36, `-2^2` is 4, `2^3^2` is 64. An exponent that is not whole is an error. `/` ranks like `*`.
- PRIORVALUE on a record that is being created gives the current value.
- `$Record` works only in flows; everywhere else Check Syntax refuses it.
- Every kind of formula stops at 3,900 characters.
- PRIORVALUE, ISCHANGED, ISNEW, ISCLONE, REGEX and the page encoders have no SQL form and are refused in formula fields.
- VLOOKUP is not supported.

## Tests

`npx vitest run test/formula`. More random formulas: `FORMULA_ROUNDS=200`. Speed over 100,000 records: `FORMULA_SPEED=<report file>` with `test/formula/speed`.
