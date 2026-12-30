import type { ImportPlan } from '../../api.js';
import { SaveError, type FieldDef, type FieldError, type ObjectDescribe, type RunContext } from '../../contracts.js';
import type { TableColumn } from '../read/table.js';
import { canMatch, fieldNamed, importableFields, isGuarded, isRequired, matchFields } from './fields.js';

/** A plan with its names looked up: what the rows are read with. */
export interface CheckedPlan {
  readonly plan: ImportPlan;
  readonly describe: ObjectDescribe;
  readonly fields: readonly { readonly index: number; readonly column: string; readonly field: FieldDef; readonly dayFirst?: boolean; readonly pointDecimals?: boolean }[];
  /** One field, or two that must both match; none when records are only added. */
  readonly match: readonly FieldDef[];
}

/** Checks a plan and puts its names in their own spelling. Throws a `SaveError` with everything that is wrong. */
export function checkPlan(ctx: RunContext, describe: ObjectDescribe, columns: readonly TableColumn[], plan: ImportPlan): CheckedPlan {
  const errors: FieldError[] = [];
  const refuse = (message: string, field: string | null = null): void => { errors.push({ field, code: 'BAD_PLAN', message }); };
  const usable = new Set(importableFields(ctx, describe).map((f) => f.name));

  const fields: CheckedPlan['fields'][number][] = [];
  for (const { column, field: name } of plan.mapping) {
    if (!name) continue;
    const from = columns.find((c) => c.name === column);
    const field = fieldNamed(describe, name);
    if (!from) refuse(`The file has no column "${column}".`);
    else if (!field || !usable.has(field.name)) refuse(`"${name}" can't be filled by an import.`, name);
    else if (fields.some((f) => f.field === field)) refuse(`Two columns are mapped to ${field.label}. Choose one of them.`, field.name);
    else fields.push({ index: from.index, column, field, dayFirst: from.dayFirst === true, pointDecimals: from.pointDecimals === true });
  }

  const match: FieldDef[] = [];
  if (plan.mode !== 'insert') {
    const choices = matchFields(ctx, describe);
    const first = choices.find((f) => f.name === fieldNamed(describe, plan.matchField)?.name);
    if (!first) refuse(`Choose the field to match ${describe.labelPlural} by.`);
    else match.push(first);
    if (first && plan.alsoMatch) {
      const second = fieldNamed(describe, plan.alsoMatch);
      if (!second || !usable.has(second.name) || !canMatch(second) || second === first) refuse(`"${plan.alsoMatch}" can't be used to match ${describe.labelPlural}.`);
      else match.push(second);
    }
    for (const field of match) if (!fields.some((f) => f.field === field)) refuse(`Map a column to ${field.label}: the rows are matched by it.`, field.name);
  }
  if (!fields.some((f) => f.field.name !== 'Id' && !match.includes(f.field)) && !plan.campaignId && errors.length === 0 && plan.mode === 'update') refuse('Map at least one column to a field to change.');
  if (fields.length === 0 && errors.length === 0) refuse('Map at least one column to a field.');
  if (plan.campaignId && describe.name !== 'Lead' && describe.name !== 'Contact') refuse('Only leads and contacts can be added to a campaign.');
  if (plan.blankClears && plan.fillOnly) refuse('Choose one: "Blank cells clear the field" or "Fill only empty fields".');
  if (errors.length > 0) throw new SaveError(errors);

  return { plan: { ...plan, object: describe.name, matchField: match[0]?.name ?? null, alsoMatch: match[1]?.name ?? null, runAutomations: plan.runAutomations !== false }, describe, fields, match };
}

export function planWarnings({ plan, describe, fields }: CheckedPlan): string[] {
  const days = fields.filter((f) => f.dayFirst && (f.field.type === 'date' || f.field.type === 'datetime')).map((f) => `The dates in "${f.column}" have the day first, so 03/04/2026 is read as April 3, 2026.`);
  if (plan.mode === 'update') return days;
  const mapped = new Set(fields.map((f) => f.field.name));
  const missing = describe.fields.filter((f) => isRequired(f) && !mapped.has(f.name));
  const ids = plan.mode === 'insert' && mapped.has('Id')
    ? [`Every row becomes a new record, also where the record with that ${fields.find((f) => f.field.name === 'Id')!.field.label} is already here. To change the ${describe.labelPlural} that are here, go back and choose to update them.`] : [];
  return [...ids, ...days, ...missing.map((f) => `${f.label} is required and no column is mapped to it, so new ${describe.labelPlural} will fail.`)];
}

/** A field that existing records are matched by keeps its value. */
export function guardedFields({ plan, describe, fields, match }: CheckedPlan): FieldDef[] {
  return fields.map((f) => f.field).filter((f) => isGuarded(describe.name, f.name) && !(plan.mode === 'update' && match.includes(f)));
}
