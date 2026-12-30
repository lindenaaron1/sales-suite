import { SaveError, type FilterItem, type RecordValues } from '@sales-suite/platform';
import type { RecordView } from '@sales-suite/platform/api';
import { duplicateRulesOf, duplicateSetting, type DuplicateRules } from '@sales-suite/platform/page-engine';
import type { SalesCall } from '../http/route.js';

/** The design "Duplicate rules" of an object, without the fields that were deleted since. A value of a unique field that is taken is refused by the save itself. */
export async function duplicateRules({ core, ctx, views }: Pick<SalesCall, 'core' | 'ctx' | 'views'>, object: string): Promise<DuplicateRules> {
  const design = await core.platform.designs.getActive(ctx, { kind: 'setting', name: duplicateSetting(object) });
  const { rules, columns } = duplicateRulesOf(object, design?.body as Readonly<Record<string, unknown>> | undefined);
  const known = new Set((await views.schemas.describe(object)).fields.map((f) => f.name));
  return { rules: rules.filter((r) => r.fields.every((f) => known.has(f))), columns: columns.filter((c) => known.has(c)) };
}

/** `changed`: on an edit only the rules run that hold a changed field. */
export async function duplicatesOf(call: SalesCall, object: string, values: RecordValues, changed: ReadonlySet<string> | null = null): Promise<readonly RecordView[]> {
  const found = new Map<string, RecordView>();
  const { rules, columns } = await duplicateRules(call, object);
  for (const { fields: rule } of rules) {
    if (rule.some((field) => !values[field]) || (changed && !rule.some((field) => changed.has(field)))) continue;
    const filters: FilterItem[] = rule.map((field) => ({ field, operator: 'equals', value: values[field]!, literal: true }));
    if (values['Id']) filters.push({ field: 'Id', operator: 'notEqual', value: values['Id'] });
    if (object === 'Lead') filters.push({ field: 'IsConverted', operator: 'equals', value: false });
    const { records } = await call.views.query({ object, fields: columns, filters, limit: 10 });
    for (const record of records) found.set(record.id, record);
  }
  return [...found.values()];
}

/** The warning on a form. Saving again with `allowDuplicate` saves the record. */
export async function warnOfDuplicates(call: SalesCall, object: string, values: RecordValues, edited: string | null = null): Promise<void> {
  const fields = [...new Set((await duplicateRules(call, object)).rules.flatMap((r) => r.fields))];
  const stored = edited && fields.length > 0 ? (await call.core.platform.records.get(call.ctx, object, edited, fields))?.values : null;
  const matches = await duplicatesOf(call, object, { ...stored, ...values, ...(edited && { Id: edited }) }, edited ? new Set(Object.keys(values)) : null);
  if (matches.length === 0) return;
  throw new SaveError([{ field: null, code: 'DUPLICATES_DETECTED', message: matches.length === 1 ? 'This record looks like an existing record. Make sure to check any potential duplicate records before saving.' : `This record looks like ${matches.length} existing records. Make sure to check any potential duplicate records before saving.` }]);
}
