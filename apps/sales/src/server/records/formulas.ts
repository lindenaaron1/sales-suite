import type { FieldDef, FieldValue, RecordValues } from '@sales-suite/platform';
import { evaluateFormula, type FormulaKind, type ResultType } from '@sales-suite/platform/formula';
import type { SalesCall } from '../http/route.js';
import { typeOf } from './display.js';

const NAMES = /\$?[A-Za-z_]\w*(?:\.\w+)*/g;

export interface FormulaFor {
  /** The object whose fields the formula names, and its record when there is one. */
  readonly object: string;
  readonly record: RecordValues | null;
  /** The field the result goes into. */
  readonly target: FieldDef;
  readonly kind: FormulaKind;
}

/** One formula worked out here and now, for a form that is not saved yet. Null when it can't be used. */
export async function valueOf(call: SalesCall, formula: string, { object, record, target, kind }: FormulaFor): Promise<FieldValue> {
  const { core, ctx, views } = call;
  const fields = new Map<string, FieldDef | null>();
  // A quick action writes `Lead.Company` for its own record's field.
  const own = (path: string): string => (path.startsWith(`${object}.`) ? path.slice(object.length + 1) : path);
  for (const name of new Set(formula.replace(/"(?:[^"\\]|\\.)*"/g, '').match(NAMES) ?? [])) {
    const ofUser = /^\$User\.(.+)$/i.exec(name)?.[1];
    if (ofUser) fields.set(name, await views.schemas.field('User', ofUser));
    else if (!name.startsWith('$')) fields.set(name, await views.schemas.field(object, own(name)));
  }
  const paths = [...fields].filter(([name, field]) => field && !name.startsWith('$')).map(([name]) => own(name));
  const values = record && paths.length > 0 ? await core.platform.records.readPaths(ctx, { object, values: record }, paths) : {};
  const type = typeOf(target);
  const result: ResultType = type === 'picklist' || type === 'multipicklist' || type === 'formula' || type === 'rollup' ? 'string' : type;
  try {
    return evaluateFormula(formula, { object, kind, blankAsZero: false, labels: core.labels, result: { type: result, scale: target.scale }, field: (path) => fields.get(path) ?? null }, {
      values: (path) => values[own(path)] ?? null, isNew: record === null, user: ctx.user, now: ctx.now, timeZone: ctx.user.timeZone,
    });
  } catch {
    return null;
  }
}
