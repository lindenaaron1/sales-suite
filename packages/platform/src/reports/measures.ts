import type { FieldDef } from '../contracts.js';
import { valueType } from '../records/model.js';
import type { Aggregate } from './body.js';
import { ReportError } from './errors.js';
import { isNumeric, type ReportField } from './fields.js';
import { formatNumber, numberKind, type NumberKind } from './format.js';

/** One summary the database works out for every group: the sum of a column, or the record count. */
export interface Measure {
  /** `RowCount`, or `<column key>:<aggregate>`. */
  readonly key: string;
  readonly name: string;
  readonly label: string;
  readonly field: ReportField | null;
  readonly aggregate: Aggregate;
  readonly kind: NumberKind;
  readonly decimals: { readonly least: number; readonly most: number };
}

/** The names in report designs, and the short ones of summary formulas. */
const NAMES: Readonly<Record<string, Aggregate>> = {
  sum: 'Sum', average: 'Average', avg: 'Average', maximum: 'Maximum', max: 'Maximum', minimum: 'Minimum', min: 'Minimum', median: 'Median', unique: 'Unique', rowcount: 'RowCount',
};
const LABELS: Readonly<Record<Aggregate, string>> = {
  Sum: 'Sum of', Average: 'Average', Maximum: 'Largest', Minimum: 'Smallest', Median: 'Median', Unique: 'Unique Count of', RowCount: 'Record Count',
};

export const ROW_COUNT: Measure = { key: 'RowCount', name: 'RowCount', label: 'Record Count', field: null, aggregate: 'RowCount', kind: 'number', decimals: { least: 0, most: 0 } };

export function mayBeSummarized(field: FieldDef): boolean {
  return isNumeric(field) || valueType(field) === 'boolean';
}

/** All the summaries one run needs, each once, whoever asked for it. */
export class Measures {
  readonly #list: Measure[] = [];

  /** `field` null is the record count. */
  add(field: ReportField | null, aggregateName: string): Measure {
    const aggregate = NAMES[aggregateName.toLowerCase()];
    if (!aggregate) throw new ReportError('INVALID', `"${aggregateName}" is not a way to summarize a column.`);
    if (aggregate === 'RowCount') return ROW_COUNT;
    if (!field) throw new ReportError('INVALID', `Pick the column to show the ${aggregateName.toLowerCase()} of.`);
    if (aggregate !== 'Unique' && !mayBeSummarized(field.def)) throw new ReportError('INVALID', `${field.label} can't be summarized: it is not a number.`);
    if (valueType(field.def) === 'encryptedstring') throw new ReportError('INVALID', `${field.label} is encrypted and can't be summarized.`);
    const key = `${field.key}:${aggregate}`;
    const known = this.#list.find((m) => m.key === key);
    if (known) return known;
    const made: Measure = { key, name: `${field.name}:${aggregate}`, label: `${LABELS[aggregate]} ${field.label}`, field, aggregate, ...form(field, aggregate) };
    this.#list.push(made);
    return made;
  }

  /** Without the record count, which every query gives. */
  get list(): readonly Measure[] {
    return this.#list;
  }
}

function form(field: ReportField, aggregate: Aggregate): Pick<Measure, 'kind' | 'decimals'> {
  if (aggregate === 'Unique') return { kind: 'number', decimals: { least: 0, most: 0 } };
  const kind = numberKind(valueType(field.def));
  const scale = field.def.scale ?? (kind === 'currency' ? 2 : 0);
  // The average of whole numbers or percents is seldom whole.
  const finer = (aggregate === 'Average' || aggregate === 'Median') && kind !== 'currency';
  return { kind, decimals: { least: scale, most: finer ? Math.max(scale, 2) : scale } };
}

export function formatMeasure(value: number | null, measure: Pick<Measure, 'kind' | 'decimals'>): string {
  return value === null ? '' : formatNumber(value, measure.kind, measure.decimals.least, measure.decimals.most);
}

/** `column` holds the measured value of each row. */
export function aggregateSql(aggregate: Aggregate, column: string): string {
  switch (aggregate) {
    case 'Sum': return `sum(${column})`;
    case 'Average': return `avg(${column})`;
    case 'Maximum': return `max(${column})`;
    case 'Minimum': return `min(${column})`;
    case 'Median': return `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${column}::double precision)`;
    case 'Unique': return `count(DISTINCT ${column})`;
    case 'RowCount': return 'count(*)';
  }
}
