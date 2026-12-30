import type { FilterItem, QuerySpec, RunContext } from '@sales-suite/platform';
import type { Records } from '@sales-suite/platform/records';

type Asked = Pick<QuerySpec, 'object' | 'filters' | 'logic'>;

/** A note can be on several records (`crm_note_records`), so asking for the notes of one record also gives those. */
async function alsoOnSeveral<T extends Asked>({ db }: RunContext, spec: T): Promise<T> {
  if (spec.object !== 'Note' || !spec.filters?.some((f) => f.field === 'ParentId')) return spec;
  const filters: FilterItem[] = [...spec.filters];
  let logic = spec.logic?.trim() || filters.map((_, i) => i + 1).join(' AND ');
  for (const [i, { field, operator, value }] of [...filters].entries()) {
    if (field !== 'ParentId' || operator !== 'equals' || typeof value !== 'string' || value === '') continue;
    const { rows } = await db.query<{ id: string }>('SELECT note_id AS id FROM crm_note_records WHERE record_id = $1', [value]);
    if (rows.length > 0) logic = logic.replace(new RegExp(`\\b${i + 1}\\b`, 'g'), `(${i + 1} OR ${filters.push({ field: 'Id', operator: 'in', value: rows.map((r) => r.id) })})`);
  }
  return { ...spec, filters, logic };
}

export const withNotesOnSeveral = (records: Records): Records => ({
  ...records,
  query: async (ctx, spec) => records.query(ctx, await alsoOnSeveral(ctx, spec)),
  count: async (ctx, spec) => records.count(ctx, await alsoOnSeveral(ctx, spec)),
  matching: async (ctx, spec, params) => records.matching(ctx, await alsoOnSeveral(ctx, spec), params),
});
