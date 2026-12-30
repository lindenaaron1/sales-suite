# records

Records of every object, stored in tables made from the designs. Start at `createPlatform` (`../platform.ts`).

| Folder | What |
|---|---|
| `model*.ts`, `models.ts` | Objects and fields as the engines use them, built from the designs once per change |
| `query/` | `QuerySpec` to one SQL statement: filters, logic, dates in the person's time zone, sorting, search. A list is searched in all its texts; the search page only in the fields of the object's search layout (`searchLayoutOnly`) |
| `save/` | The save, a batch at a time: read, lock, default, before hooks, checks, validation rules, write, history, after hooks |
| `schema/` | Tables, indexes, checks of field designs, type changes, new objects |
| `recycle-bin.ts` | Delete, undelete, erase |
| `replace.ts` | One picklist value into another, or into blank, on every record |
| `formula.ts` | Where records meet the formula engine |
| `html-formulas.ts` | Which formula fields are HTML (`htmlFormatted`): those with a link, a picture or a line break, and those that name one |

Good to know:

- Formulas and roll-ups are never stored: each query works them out, so they are always right. A changed child does not save its parent again.
- Only `page`, `import` and `builder` contexts are held to the role's field access. `automation`, `job` and `migration` act for the system.
- A comma in a filter value separates alternatives. Code that filters by an exact text sets `literal: true` or uses `in`. `100,300` for a number is one hundred thousand three hundred; `100, 300` is two numbers; `1,5` is refused, because it may be meant as 1.5.
- Blanks sort first going up and last going down, unless the sort says `nulls`.
- Id and lookup columns are `text COLLATE "C"`: ids go by their bytes on every server, and records that tie in a sort go by id. A new table of ids that is joined to a large object table should say the same, or its own index does not serve the join.
- A deleted field's column stays under another name (`deleted_<design id>_0`) until it is erased.
