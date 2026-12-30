import type { QuerySpec, RecordValues } from '../contracts.js';
import { isHiddenFrom } from '../records/access.js';
import { fieldType } from './catalog.js';
import { describe, ElementFault, limitOf, store, type Step } from './advance.js';
import type { FieldAssignment, FlowElement, FlowValueRef } from './metadata.js';
import { plain, queryFor, sortOf, type CreateMatch, type Op, type OpResult, type Waiting } from './ops.js';
import { actionKey } from './program.js';
import { mergePaths } from './references.js';
import { isRecord, type FlowRecord, type FlowValue, type ValueType } from './types.js';
import { MATCH_BY_HAND, MATCH_BY_WHAT, matchOf, withoutBlankMatches } from './match.js';
import { convert, NotADate, NotANumber } from './values.js';

const DATA = new Set(['recordLookups', 'recordCreates', 'recordUpdates', 'recordDeletes', 'recordRollbacks', 'actionCalls', 'subflows']);

export function isDataElement(element: FlowElement): boolean {
  return DATA.has(element.kind);
}

/** Works out what the element asks for. The driver does it and hands the result back through `done`. */
export function advanceData(step: Step): Waiting {
  const { element, scope, frame, program, interview, run } = step;
  const wait = (op: Op, done: (result: OpResult) => void): Waiting => ({
    interview, op, at: `${frame.flow}@${frame.version}/${element.node.name}`,
    done: (result) => {
      done(result);
      step.go(element.node.connector);
    },
  });
  switch (element.kind) {
    case 'recordLookups': {
      const { node } = element;
      const one = node.getFirstRecordOnly !== false;
      const needs = program.needsOf(node);
      const spec = queryFor(scope, node.object, needs.fields, node.filters, node.filterLogic, sortOf(node.sortField, node.sortOrder), one ? 1 : limitOf(scope, node.limit ?? null));
      step.note(...describeFilters(spec));
      return wait({ kind: 'get', node, spec, countOnly: needs.countOnly }, (result) => {
        const value: FlowValue = 'count' in result ? (result.count > 0 ? { count: result.count } : null)
          : !('records' in result) || result.records.length === 0 ? null
          : one ? result.records[0]! : [...result.records];
        run.trace?.push({ flow: program.name, element: node.name, label: node.label ?? node.name, kind: 'Result', lines: [value === null ? 'No records found.' : describe(value)] });
        if (node.outputReference) {
          if (value !== null || node.assignNullValuesIfNoRecordsFound) store(step, node.outputReference, value);
        } else if (node.outputAssignments?.length) {
          const values = isRecord(value) ? value.values : null;
          for (const { field, assignToReference } of values || node.assignNullValuesIfNoRecordsFound ? node.outputAssignments : []) store(step, assignToReference, values?.[field!] ?? null);
        } else frame.values[node.name] = value;
      });
    }
    case 'recordCreates': {
      const { node } = element;
      const given = node.inputReference ? scope.value(node.inputReference) : null;
      const records: FlowRecord[] = node.inputReference ? recordsIn(given) : [{ object: node.object!, values: assigned(step, node.object!, node.inputAssignments) }];
      const object = records[0]?.object ?? node.object ?? '';
      const values = records.map((r) => writable(step, r, 'createable'));
      const choice = matchOf(node);
      if (choice && node.inputReference) throw new ElementFault(MATCH_BY_HAND);
      if (choice && !node.filters?.length) throw new ElementFault(MATCH_BY_WHAT);
      const wanted = choice && queryFor(scope, object, ['Id'], node.filters, node.filterLogic, sortOf('LastModifiedDate', 'Desc'), 2);
      const match: CreateMatch | null = wanted && { ...choice!, spec: withoutBlankMatches(wanted), changes: writable(step, { object, values: assigned(step, object, node.inputAssignments, true) }, 'updateable') };
      step.note(...(wanted ? describeFilters(wanted) : []), ...values.map((v) => describe({ object, values: v })));
      return wait({ kind: 'create', object, values, ...(match && { match }) }, (result) => {
        const ids = 'ids' in result ? result.ids : [];
        if (node.inputReference) {
          const made = records.map((r, i): FlowRecord => ({ object: r.object, values: { ...r.values, Id: ids[i] ?? null } }));
          if (!node.inputReference.includes('.') && !node.inputReference.startsWith('$')) store(step, node.inputReference, Array.isArray(given) ? made : made[0] ?? null);
        } else if (node.assignRecordIdToReference) store(step, node.assignRecordIdToReference, ids[0] ?? null);
        else frame.values[node.name] = ids[0] ?? null;
      });
    }
    case 'recordUpdates': {
      const { node } = element;
      if (node.inputReference) {
        const records = recordsIn(scope.value(node.inputReference));
        const trigger = /^\$Record$/i.test(node.inputReference) ? interview.trigger : null;
        const given = records[0] ? assigned(step, records[0].object, node.inputAssignments, true) : {};
        const items = records.map((r) => {
          const id = r.values['Id'];
          if (typeof id !== 'string') throw new ElementFault(faultText('update', 'MISSING_ARGUMENT: Id not specified in an update call'));
          return { id, values: { ...asItIs(step, r.object, writable(step, r, 'updateable', trigger ? trigger.original : undefined)), ...given } };
        }).filter((i) => Object.keys(i.values).length > 0);
        if (trigger && node.filters?.length && items[0]) {
          const spec = onlyRecord(queryFor(scope, records[0]!.object, ['Id'], node.filters, node.filterLogic), items[0].id);
          step.note(...describeFilters(spec), describe({ object: spec.object, values: items[0].values }));
          return wait({ kind: 'updateWhere', spec, values: items[0].values }, () => undefined);
        }
        step.note(...items.map((i) => `${i.id}: ${describe({ object: records[0]!.object, values: i.values })}`));
        return wait({ kind: 'updateRecords', object: records[0]?.object ?? '', items }, () => undefined);
      }
      const values = assigned(step, node.object!, node.inputAssignments, true);
      const spec = queryFor(scope, node.object!, ['Id'], node.filters, node.filterLogic);
      step.note(...describeFilters(spec), describe({ object: node.object!, values }));
      return wait({ kind: 'updateWhere', spec, values }, () => undefined);
    }
    case 'recordDeletes': {
      const { node } = element;
      if (node.inputReference) {
        const ids = recordsIn(scope.value(node.inputReference)).map((r) => ({ object: r.object, id: String(r.values['Id'] ?? '') }));
        return wait({ kind: 'deleteRecords', ids }, () => undefined);
      }
      const spec = queryFor(scope, node.object!, ['Id'], node.filters, node.filterLogic);
      step.note(...describeFilters(spec));
      return wait({ kind: 'deleteWhere', spec }, () => undefined);
    }
    case 'actionCalls': {
      const { node } = element;
      const action = run.deps.actions.get(actionKey(node.actionType, node.actionName));
      const inputs: { [name: string]: FlowValue } = {};
      for (const { name, value } of node.inputParameters ?? []) {
        const input = action?.inputs.find((i) => i.name === name);
        const type = input?.type;
        const given = scope.given(value);
        // A time written as text is one in the program's time zone, as in a field of Create Records.
        inputs[name] = type === 'date' || type === 'datetime' ? converted(step, given, { type, collection: false }, input!.label) : given;
      }
      step.note(...Object.entries(inputs).map(([k, v]) => `${k} = ${describe(v)}`));
      return wait({ kind: 'action', node, inputs }, (result) => {
        if (run.leavesOut(action)) step.note('Not run: this test is rolled back.');
        const outputs = 'outputs' in result ? { ...result.outputs } : {};
        if (node.storeOutputAutomatically !== false) frame.values[node.name] = { outputs };
        for (const { name, assignToReference } of node.outputParameters ?? []) store(step, assignToReference, outputs[name!] ?? null);
      });
    }
    case 'subflows': {
      const inputs: { [name: string]: FlowValue } = {};
      for (const { name, value } of element.node.inputAssignments ?? []) inputs[name] = scope.given(value);
      step.note(...Object.entries(inputs).map(([k, v]) => `${k} = ${describe(v)}`));
      return wait({ kind: 'subflow', flow: element.node.flowName, inputs, startedBy: element.node.name }, () => undefined);
    }
    default: return wait({ kind: 'rollback' }, () => undefined);
  }
}

/** The same query, for one record only. */
function onlyRecord(spec: QuerySpec, id: string): QuerySpec {
  const filters = [...(spec.filters ?? []), { field: 'Id', operator: 'equals' as const, value: id, literal: true }];
  return { ...spec, filters, logic: spec.logic ? `(${spec.logic}) AND ${filters.length}` : null };
}

function recordsIn(value: FlowValue): FlowRecord[] {
  const list = Array.isArray(value) ? value : value === null ? [] : [value];
  return list.filter(isRecord);
}

/**
 * A run that is done for a person holds a blank for every field that is hidden from them. What it works out for such a
 * field of a record that is there could only empty it or spoil it, so the field is left as it is.
 */
function blankToRun(step: Step, object: string, name: string): boolean {
  const { ctx } = step.run;
  const field = ctx.forPerson === true ? step.program.deps.catalog.field(object, name) : null;
  if (!field || !isHiddenFrom(ctx.user, field)) return false;
  step.note(`${field.label} is left as it is: the field is hidden from the person this runs for.`);
  return true;
}

/** A value that the automation names itself: nothing of a record was read for it. */
const isFixed = (ref: FlowValueRef | null | undefined): boolean => !ref?.elementReference && !ref?.formulaExpression && !(typeof ref?.stringValue === 'string' && mergePaths(ref.stringValue).length > 0);

/** The values of a record that the run holds, without the fields that are blank to it. */
function asItIs(step: Step, object: string, values: RecordValues): RecordValues {
  return Object.fromEntries(Object.entries(values).filter(([name]) => !blankToRun(step, object, name)));
}

/** `changing`: for a record that is there. A new record is filled as the automation says. */
function assigned(step: Step, object: string, assignments: readonly FieldAssignment[] | undefined, changing = false): RecordValues {
  const values: RecordValues = {};
  for (const { field, value } of assignments ?? []) {
    if (changing && !isFixed(value) && blankToRun(step, object, field)) continue;
    const known = step.program.deps.catalog.field(object, field);
    const given = step.scope.given(value);
    const type: ValueType = { type: known ? fieldType(known) : 'any', collection: false };
    values[known ? known.name : field] = plain(converted(step, given, type, known?.label ?? field));
  }
  return values;
}

/** The value in the type of its input or field. A text that is no date or no number takes the fault path and names what it was for. */
function converted(step: Step, value: FlowValue, type: ValueType, label: string): FlowValue {
  try {
    return convert(value, type, step.scope.timeZone);
  } catch (error) {
    if (error instanceof NotANumber) throw new ElementFault(`${label}: ${error.message}`);
    throw error instanceof NotADate ? new ElementFault(`${label} is not a date.`) : error;
  }
}

/** The fields of a record that a save may set; with `original`, only those that differ from it. */
function writable(step: Step, record: FlowRecord, right: 'createable' | 'updateable', original?: RecordValues): RecordValues {
  const values: RecordValues = {};
  for (const [name, value] of Object.entries(record.values)) {
    const field = step.program.deps.catalog.field(record.object, name);
    if (!field || !field[right] || (original && (original[name] ?? null) === value)) continue;
    values[name] = value;
  }
  return values;
}

function describeFilters(spec: { readonly object: string; readonly filters?: readonly { readonly field: string; readonly operator: string; readonly value: unknown }[] }): string[] {
  const words = (f: { readonly operator: string; readonly value: unknown }): string => (f.operator === 'isNull' ? `is ${f.value === false ? 'not ' : ''}blank` : `${f.operator} ${f.value === null ? '(blank)' : String(f.value)}`);
  return [`${spec.object} where`, ...(spec.filters ?? []).map((f, i) => `${i + 1}. ${f.field} ${words(f)}`)];
}

const DOING = { create: 'create', update: 'update', delete: 'delete', get: 'look up' } as const;

const NESTED = ': CANNOT_EXECUTE_FLOW_TRIGGER: ';

/** Of automations that set each other off, only the first and the last one are named: the reason stands at the end. */
export function faultText(doing: keyof typeof DOING, detail: string): string {
  const last = detail.lastIndexOf(NESTED);
  const reason = last < 0 ? detail : detail.slice(last + 2);
  return `This error occurred when the automation tried to ${DOING[doing]} records: ${reason.replace(/\.$/, '')}.`;
}
