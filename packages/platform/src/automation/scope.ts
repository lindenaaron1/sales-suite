import type { FieldDef, FieldValue, RecordValues } from '../contracts.js';
import type { EvaluationContext } from '../formula/types.js';
import { FormulaFault, runFormula } from './formulas.js';
import { holds } from './logic.js';
import type { FlowCondition, FlowValueRef } from './metadata.js';
import type { Program } from './program.js';
import { replaceMerges } from './references.js';
import type { Run } from './run.js';
import { isOutputs, isRecord, type FlowRecord, type FlowValue, type Frame, type Interview, type ValueType } from './types.js';
import { compare, convert, dayIn } from './values.js';

/** Reads values for one automation at one moment: references, formulas, texts and conditions. */
export class Scope {
  private context: EvaluationContext | undefined;
  /** Resources inside each other, and what has been worked out for the one that was asked for. */
  private inside = 0;
  private work = 0;

  constructor(readonly run: Run, readonly program: Program, readonly interview: Interview, readonly frame: Frame) {}

  get timeZone(): string {
    return this.run.user.timeZone;
  }

  /** The value of `Get_Lead.Status`, `$Record.Phone`, `varTotal`. */
  value(path: string): FlowValue {
    const [first, ...rest] = path.split('.') as [string, ...string[]];
    if (first.startsWith('$')) return this.global(path, first.toLowerCase(), rest);
    const resource = this.program.resources.get(first);
    if (resource && rest.length === 0) {
      switch (resource.kind) {
        case 'formulas': return this.within(first, () => this.formula(resource.node.expression, resource.node.scale));
        case 'textTemplates': return this.within(first, () => this.text(resource.node.text));
        case 'constants': return this.within(first, () => this.typed(resource.node.value, this.program.typeOf(first)));
        case 'choices': return this.within(first, () => this.choiceValue(first));
        case 'stages': return resource.node.label ?? first;
        default: break;
      }
    }
    if (this.program.outcomes.has(first) && rest.length === 0) return this.frame.visited[first] === true;
    const base = this.frame.values[first];
    if (base === undefined) return null;
    if (rest.length === 0) return base;
    if (isRecord(base)) return this.recordValue(base.values, base.object, rest);
    if (isOutputs(base)) {
      const output = base.outputs[rest[0]!] ?? null;
      return rest.length > 1 && isRecord(output) ? this.recordValue(output.values, output.object, rest.slice(1)) : output;
    }
    return null;
  }

  /**
   * Works out a resource that can name others. One that names itself would never end, and forty that each name the one
   * before twice would take years.
   */
  within<T extends FlowValue>(name: string, make: () => T): T {
    if (this.inside === 0) this.work = 0;
    if (this.inside >= 50) throw new FormulaFault(`${name} uses itself, or too many others inside each other.`);
    this.inside += 1;
    try {
      const made = make();
      this.work += 1_000 + (typeof made === 'string' ? made.length : 0);
      if (this.work > 10_000_000) throw new FormulaFault(`${name} uses too many others.`);
      return made;
    } finally {
      this.inside -= 1;
    }
  }

  private choiceValue(name: string): FlowValue {
    const choice = this.program.resources.get(name);
    if (choice?.kind !== 'choices') return null;
    return choice.node.value ? this.typed(choice.node.value, this.program.typeOf(name)) : this.text(choice.node.choiceText);
  }

  private global(path: string, first: string, rest: readonly string[]): FlowValue {
    const { run } = this;
    const name = rest[0] ?? '';
    switch (first) {
      case '$record': case '$record__prior': {
        const record = this.triggering(first === '$record__prior');
        if (!record) return null;
        if (rest.length === 0) return { object: this.interview.trigger!.object, values: record };
        const field = this.program.resolve(path)?.field;
        if (field?.type === 'formula') return this.formula(`{!${path}}`);
        if (field?.type === 'rollup' && rest.length === 1 && !(field.name in record)) return this.summary(field);
        return this.recordValue(record, this.interview.trigger!.object, rest);
      }
      case '$user':
        if (/^id$/i.test(name)) return run.user.id;
        if (this.program.resolve(path)?.field?.type === 'formula') return this.formula(`{!${path}}`);
        return this.recordValue({ Id: run.user.id, ...run.user.values }, 'User', rest);
      case '$flow':
        switch (name.toLowerCase()) {
          case 'currentdatetime': return run.ctx.now.toISOString();
          case 'currentdate': return dayIn(run.ctx.now, this.timeZone);
          case 'faultmessage': return this.frame.faultMessage;
          case 'interviewguid': return this.interview.id;
          case 'interviewstarttime': return this.interview.startedAt;
          case 'currentrecord': return this.triggering(false)?.['Id'] ?? null;
          case 'currentstage': return this.frame.stage;
          case 'activestages': return this.frame.stages;
          default: return null;
        }
      case '$label': return this.program.deps.labels?.[name] ?? null;
      case '$globalconstant': return /^emptystring$/i.test(name) ? '' : /^true$/i.test(name);
      default: return null;
    }
  }

  /** A save knows only what the record itself stores. A summary of its child records is read from the database, where a new record has none. */
  private summary(field: FieldDef): FlowValue {
    const { object, change } = this.interview.trigger!;
    const known = this.run.related(object, change.record.id);
    if (known) return known[field.name] ?? null;
    return field.rollup?.operation === 'count' || field.rollup?.operation === 'sum' ? 0 : null;
  }

  private triggering(prior: boolean): RecordValues | null {
    const change = this.interview.trigger?.change;
    return (prior ? change?.old?.values : change?.record.values) ?? null;
  }

  fieldOf(record: FlowRecord, name: string): FlowValue {
    return this.recordValue(record.values, record.object, [name]);
  }

  private recordValue(values: RecordValues, object: string, path: readonly string[]): FlowValue {
    const joined = path.join('.');
    if (path.length > 1 && joined in values) return values[joined] ?? null;
    const { catalog } = this.program.deps;
    if (path.length === 1) {
      const field = catalog.field(object, path[0]!);
      const value = values[field?.name ?? path[0]!] ?? null;
      return value === null && field?.type === 'boolean' ? false : value;
    }
    const lookup = catalog.find(object)?.byRelationship.get(path[0]!.toLowerCase());
    const id = lookup && values[lookup.name];
    const target = id ? catalog.target(lookup, String(id)) : null;
    if (!target) return null;
    const related = this.run.related(target.def.name, String(id));
    return related && this.recordValue(related, target.def.name, path.slice(1));
  }

  /** The value written in an element: a fixed value, a reference, or a text with references in it. */
  given(ref: FlowValueRef | null | undefined): FlowValue {
    if (!ref) return null;
    if (ref.elementReference) return this.value(ref.elementReference);
    if (typeof ref.stringValue === 'string') return this.text(ref.stringValue);
    if (ref.formulaExpression) return this.formula(ref.formulaExpression);
    return ref.numberValue ?? ref.booleanValue ?? ref.dateValue ?? ref.dateTimeValue ?? null;
  }

  typed(ref: FlowValueRef | null | undefined, type: ValueType): FlowValue {
    return convert(this.given(ref), type, this.timeZone);
  }

  text(template: string): string {
    return template.includes('{!') ? replaceMerges(template, (path) => this.shown(path)) : template;
  }

  /** A value as a text shows it: dates and times as the person writes them. */
  shown(path: string): string {
    return showValue(this.value(path), this.program.typeOf(path).type, this.timeZone);
  }

  formula(expression: string, scale?: number | null): FieldValue {
    return runFormula(expression, this.program.env, this.evaluation(), scale);
  }

  private evaluation(): EvaluationContext {
    if (!this.context) {
      const plain = (path: string): FieldValue => {
        const value = this.value(path);
        return typeof value === 'object' ? null : value;
      };
      const { run } = this;
      this.context = {
        values: plain,
        prior: (path) => plain(path.replace(/^\$Record\./i, '$Record__Prior.')),
        isNew: this.interview.trigger?.change.isNew ?? false,
        user: run.user, now: run.ctx.now, timeZone: this.timeZone,
        label: (name) => this.program.deps.labels?.[name] ?? null,
        global: plain,
      };
    }
    return this.context;
  }

  /** `asFilter`: text is compared as a filter for records does it, without regard to capitals, and an empty text is a blank. */
  holds(logic: string | null | undefined, conditions: readonly FlowCondition[] | undefined, asFilter = false): boolean {
    const list = conditions ?? [];
    return holds(logic, list.length, (i) => this.condition(list[i]!, asFilter));
  }

  condition({ leftValueReference: left, operator, rightValue }: FlowCondition, asFilter = false): boolean {
    const right = rightValue ?? null;
    if (operator === 'IsChanged') return this.changed(left) === (this.given(right) !== false);
    if (operator === 'WasSelected') return (this.frame.selected[left] === true) === (this.given(right) !== false);
    if (operator === 'WasVisited') return (this.frame.visited[left] === true) === (this.given(right) !== false);
    if (operator === 'HasError') return (this.frame.visited[`${left}!`] === true) === (this.given(right) !== false);
    const type = this.program.typeOf(left);
    const value = this.value(left);
    if (operator === 'IsNull' || operator === 'IsEmpty' || operator === 'IsBlank' || operator === 'WasSet') return compare(operator, value, this.given(right), type.type);
    const list = operator === 'In' || operator === 'NotIn';
    const isOne = Array.isArray(value) && operator === 'Contains';
    const wanted = this.typed(right, { ...type, collection: list || (type.collection && !isOne) });
    const same = asFilter && !EXACT.has(type.type) ? inOneCase : (v: FlowValue): FlowValue => v;
    return compare(operator, same(value), same(wanted), type.type);
  }

  /** Changed by this save. A new record's fields all count as changed when they hold something. */
  changed(path: string): boolean {
    const now = this.value(path);
    const before = this.value(path.replace(/^\$Record\b/i, '$Record__Prior'));
    if (this.interview.trigger?.change.isNew) return now !== null && now !== false;
    return JSON.stringify(now) !== JSON.stringify(before);
  }
}

const EXACT: ReadonlySet<string> = new Set(['id', 'reference']);

function inOneCase(value: FlowValue): FlowValue {
  if (Array.isArray(value)) return value.map((v) => inOneCase(v as FlowValue)) as FlowValue;
  return typeof value === 'string' ? value.toLowerCase() || null : value;
}

export function showValue(value: FlowValue, type: ValueType['type'], timeZone: string): string {
  if (value === null) return '';
  if (Array.isArray(value)) return `[${value.map((v) => showValue(v, type, timeZone)).join(', ')}]`;
  if (typeof value === 'object') return isRecord(value) ? String(value.values['Name'] ?? value.values['Id'] ?? '') : '';
  if (type === 'date') {
    const [year, month, day] = String(value).split('-').map(Number);
    return `${month}/${day}/${year}`;
  }
  if (type === 'datetime') {
    return new Date(String(value)).toLocaleString('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(',', '').replace(/\u202f/g, ' ');
  }
  return String(value);
}
