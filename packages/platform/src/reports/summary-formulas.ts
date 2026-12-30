/** Summary formulas: worked out for every group from its summaries (`Fee__c:SUM / RowCount`). */
import type { FieldDef } from '../contracts.js';
import { checkFormula, evaluateFormulaDetailed, type FormulaEnv } from '../formula/index.js';
import type { FormulaItem } from './body.js';
import { ReportError } from './errors.js';
import { formulaResult } from './fields.js';
import { formatNumber, numberKind } from './format.js';
import type { Grouping } from './groupings.js';
import { formatMeasure, type Measure } from './measures.js';
import type { GroupNode, Totals } from './totals.js';

/** What a formula reads: a summary, of this group or of another one. */
interface Reading {
  /** Joined reports: the block the summary is of. */
  readonly block: string | null;
  readonly measure: Measure;
  readonly from: Context | null;
}

interface Context {
  readonly kind: 'parent' | 'previous';
  readonly summary: string;
  /** Grouping columns, or null for a grand total. */
  readonly places: readonly (string | null)[];
  readonly back: number;
}

/** Gives the summary a name stands for, or null when there is none. */
export type MeasureFinder = (block: string | null, column: string | null, aggregate: string) => Measure | null;
/** The numbers a formula reads, by block. */
export type TotalsFinder = (block: string | null) => Totals | null;

export interface SummaryValue {
  readonly value: number | null;
  readonly label: string;
}

const SUMMARY = /^(?:(\w+)#)?(.+):(SUM|AVG|MAX|MIN|MEDIAN|UNIQUE)$/i;
const COUNT = /^(?:(\w+)#)?RowCount$/i;
const CONTEXT = /\b(PARENTGROUPVAL|PREVGROUPVAL)\s*\(\s*([^\s,()]+)\s*,\s*([\w.$]+)\s*(?:,\s*([\w.$]+)\s*)?\)/gi;
const GRAND = /^(ROW_|COLUMN_)?GRAND_SUMMARY$/i;

const numberField = (name: string, measure: Measure): FieldDef => ({
  object: '', name: name.slice(name.lastIndexOf('.') + 1), label: measure.label, type: measure.kind === 'number' ? 'double' : measure.kind, custom: true, createable: false, updateable: false,
});

export class SummaryFormula {
  readonly name: string;
  readonly label: string;
  readonly #source: string;
  readonly #env: FormulaEnv;
  readonly #readings = new Map<string, Reading>();
  readonly #contexts: Context[] = [];

  constructor(readonly item: FormulaItem, find: MeasureFinder, private readonly down: readonly Grouping[], private readonly across: readonly Grouping[]) {
    this.name = item.name;
    this.label = item.label;
    // The engine knows no group functions, so each becomes the name of the value it stands for.
    this.#source = item.formula.replace(CONTEXT, (_, name: string, summary: string, first: string, second?: string) => {
      const isParent = name.toUpperCase() === 'PARENTGROUPVAL';
      const places = isParent && second !== undefined ? [first, second] : [first];
      this.#contexts.push({ kind: isParent ? 'parent' : 'previous', summary, places: places.map((p) => (GRAND.test(p) ? null : p)), back: isParent ? 0 : Number(second ?? 1) });
      return `Context_${this.#contexts.length - 1}`;
    });
    const result = formulaResult(item);
    this.#env = { object: '', kind: 'formulaField', blankAsZero: true, result, field: (path) => this.#field(path, find) };
    const { errors } = checkFormula(this.#source, this.#env, result.type);
    if (errors.length > 0) throw new ReportError('INVALID', `The formula "${item.label}" is not right. ${errors[0]!.message}`);
    for (const { kind, places, back } of this.#contexts) {
      if (kind === 'previous' && (places[0] === null || !(back >= 1 && back <= 12))) throw new ReportError('INVALID', `PREVGROUPVAL in "${item.label}" needs a grouping, and may go 1 to 12 groups back.`);
      for (const place of places) if (place !== null && !this.#axisOf(place)) throw new ReportError('INVALID', `"${item.label}" refers to the group ${place}, but the report is not grouped by it.`);
    }
    for (const place of [item.down, item.across]) {
      if (place !== null && !GRAND.test(place) && !this.#axisOf(place)) throw new ReportError('INVALID', `"${item.label}" is to be shown at the group ${place}, but the report is not grouped by it.`);
    }
  }

  #field(path: string, find: MeasureFinder): FieldDef | null {
    const known = this.#readings.get(path.toLowerCase());
    if (known) return numberField(path, known.measure);
    const place = /^Context_(\d+)$/.exec(path);
    const from = place ? this.#contexts[Number(place[1])] ?? null : null;
    const summary = from?.summary ?? path;
    const count = COUNT.exec(summary);
    const match = SUMMARY.exec(summary);
    const block = (count ?? match)?.[1] ?? null;
    const measure = count ? find(block, null, 'RowCount') : match ? find(block, match[2]!, match[3]!) : null;
    if (!measure) return null;
    this.#readings.set(path.toLowerCase(), { block, measure, from });
    return numberField(path, measure);
  }

  #axisOf(column: string): { readonly axis: 'down' | 'across'; readonly level: number } | null {
    const wanted = column.toLowerCase();
    for (const axis of ['down', 'across'] as const) {
      const level = this[axis].findIndex((g) => g.field.name.toLowerCase() === wanted || g.field.key === wanted);
      if (level >= 0) return { axis, level };
    }
    return null;
  }

  /** Whether the formula is to be shown at this place ("All summary levels", "Grand summary only", one grouping). */
  showsAt(down: GroupNode | null, across: GroupNode | null): boolean {
    const fits = (wanted: string | null, node: GroupNode | null, axis: 'down' | 'across'): boolean => {
      if (wanted === null) return true;
      if (GRAND.test(wanted)) return node === null;
      const place = this.#axisOf(wanted);
      return place?.axis === axis && node?.level === place.level;
    };
    return fits(this.item.down, down, 'down') && fits(this.item.across, across, 'across');
  }

  evaluate(totalsOf: TotalsFinder, down: GroupNode | null, across: GroupNode | null): SummaryValue {
    const { value, error } = evaluateFormulaDetailed(this.#source, this.#env, {
      values: (path) => {
        const reading = this.#readings.get(path.toLowerCase())!;
        const totals = totalsOf(reading.block);
        if (!totals) return null;
        const place = reading.from ? this.#move(reading.from, totals, down, across) : { down, across };
        return place && totals.value(reading.measure, place.down, place.across);
      },
      user: { id: '', role: '', timeZone: 'UTC', values: {} }, now: new Date(0), timeZone: 'UTC',
    });
    if (error) return { value: null, label: '#Error!' };
    if (typeof value === 'number') return { value, label: formatNumber(value, numberKind(formulaResult(this.item).type), this.item.scale) };
    return { value: null, label: value === null ? '' : String(value) };
  }

  #move(context: Context, totals: Totals, down: GroupNode | null, across: GroupNode | null): { readonly down: GroupNode | null; readonly across: GroupNode | null } | null {
    const at = { down, across };
    const [first, second] = context.places;
    if (context.kind === 'parent') {
      if (first === null && second === undefined) return { down: null, across: null };
      for (const [i, place] of context.places.entries()) {
        if (place === null) {
          at[i === 0 ? 'down' : 'across'] = null;
          continue;
        }
        const { axis, level } = this.#axisOf(place!)!;
        let node = at[axis];
        while (node && node.level > level) node = node.parent;
        // Above the group it asks for there is no such parent.
        if (!node || node.level < level) return null;
        at[axis] = node;
      }
      return at;
    }
    const { axis, level } = this.#axisOf(first!)!;
    const node = at[axis];
    if (!node || node.level !== level) return null;
    const brothers = node.parent ? node.parent.children : totals[axis];
    const previous = brothers[node.index - context.back];
    if (!previous) return null;
    at[axis] = previous;
    return at;
  }
}

export function measureValue(measure: Measure, totals: Totals, down: GroupNode | null, across: GroupNode | null): SummaryValue {
  const value = totals.value(measure, down, across);
  return { value, label: formatMeasure(value, measure) };
}
