import type { RecordValues } from '../contracts.js';
import { advanceData, isDataElement } from './advance-data.js';
import { FormulaFault } from './formulas.js';
import { ConditionLogicError } from './logic.js';
import { SaveError } from '../contracts.js';
import { ELEMENT_KINDS, type FlowConnector, type FlowElement, type FlowWait } from './metadata.js';
import type { Waiting } from './ops.js';
import type { Program } from './program.js';
import { NeedsLookup, type Run } from './run.js';
import { Scope } from './scope.js';
import { movesRecord } from './targets.js';
import { FlowError, isRecord, type FlowValue, type Frame, type Interview, type ValueType } from './types.js';
import { assign, convert, countOf, NotADate, NotANumber, sortRecords, toScalar, copy } from './values.js';
import { waitUntil } from './schedule.js';

/** The limits on one run. */
const MAX_STEPS = 200_000;
const MAX_TEXT = 1_000_000;
const MAX_ITEMS = 50_000;

/** An error an automation's own fault path may take. */
export class ElementFault extends Error {}

/** Everything one step needs. */
export interface Step {
  readonly run: Run;
  readonly program: Program;
  readonly interview: Interview;
  readonly frame: Frame;
  readonly scope: Scope;
  readonly element: FlowElement;
  note(...lines: string[]): void;
  go(connector: FlowConnector | null | undefined): void;
}

export function newFrame(program: Program, startedBy: string | null): Frame {
  return {
    flow: program.name, ...(program.source.id && { design: program.source.id }), version: program.source.version, values: {}, at: program.start, loops: {}, visited: {}, selected: {},
    faultMessage: null, startedBy, screens: [], stage: null, stages: [],
  };
}

/** Sets variables to their default values and then to what was passed in. */
export function fillVariables(scope: Scope, inputs: { readonly [name: string]: FlowValue }): void {
  for (const variable of scope.program.source.body.variables ?? []) {
    const type = scope.program.typeOf(variable.name);
    const given = variable.isInput && variable.name in inputs ? inputs[variable.name]! : undefined;
    scope.frame.values[variable.name] = given !== undefined ? convert(given, type, scope.timeZone)
      : variable.value ? scope.typed(variable.value, type)
      : type.collection ? [] : type.type === 'record' ? { object: type.object ?? '', values: {} } : null;
  }
}

/** Runs one automation until it needs something from outside, shows a screen, waits or ends. */
export function advance(run: Run, interview: Interview, programs: (flow: string, version: number) => Program): Waiting | NeedsLookup | null {
  while (interview.status === 'running') {
    const frame = interview.frames.at(-1)!;
    const program = programs(frame.flow, frame.version);
    if (frame.at === null) {
      if (interview.frames.length === 1) {
        interview.status = 'finished';
        return null;
      }
      finishSubflow(run, interview, programs);
      continue;
    }
    const element = program.elements.get(frame.at);
    if (!element) return fail(interview, program, frame.at, `The element ${frame.at} doesn't exist.`);
    interview.steps += 1;
    run.budget.step();
    if (interview.steps > MAX_STEPS) return fail(interview, program, frame.at, 'The number of iterations is over the limit for one run of an automation.');

    const lines: string[] = [];
    const step: Step = {
      run, program, interview, frame, element, scope: new Scope(run, program, interview, frame),
      note: (...more) => { if (run.trace) lines.push(...more); },
      go: (connector) => { frame.at = connector?.targetReference ?? null; },
    };
    const values = { ...frame.values };
    try {
      frame.visited[element.node.name] = true;
      const waiting = isDataElement(element) ? advanceData(step) : null;
      if (!isDataElement(element)) work(step);
      record(run, step, lines);
      if (waiting) return waiting;
    } catch (error) {
      if (error instanceof NeedsLookup) {
        Object.assign(frame.values, values);
        return error;
      }
      if (!isFault(error)) throw error;
      record(run, step, [...lines, error.message], true);
      takeFault(step, error.message, error instanceof SaveError ? error : undefined);
    }
  }
  return null;
}

function isFault(error: unknown): error is Error {
  return error instanceof FormulaFault || error instanceof ConditionLogicError || error instanceof ElementFault || error instanceof NotADate || error instanceof NotANumber || error instanceof SaveError;
}

export function record(run: Run, step: Pick<Step, 'program' | 'element'>, lines: readonly string[], failed = false): void {
  const { element, program } = step;
  run.trace?.push({
    flow: program.name, element: element.node.name, label: element.node.label ?? element.node.name, kind: ELEMENT_KINDS[element.kind], lines,
    ...(failed ? { failed } : {}),
  });
}

/** Follows the element's fault path, or ends the whole run. */
export function takeFault(step: Pick<Step, 'program' | 'interview' | 'frame' | 'element'>, message: string, custom?: SaveError): void {
  const { frame, element, interview, program } = step;
  frame.visited[`${element.node.name}!`] = true;
  if (element.node.faultConnector && !custom) {
    frame.faultMessage = message;
    frame.at = element.node.faultConnector.targetReference;
    return;
  }
  fail(interview, program, element.node.name, message, custom);
}

export function fail(interview: Interview, program: Program, element: string | null, message: string, custom?: SaveError): null {
  const { source } = program;
  interview.status = 'failed';
  interview.failure = {
    flow: source.name, flowLabel: source.label, version: source.version, element,
    elementLabel: element && (program.elements.get(element)?.node.label ?? element), message, ...(custom ? { custom } : {}),
  };
  return null;
}

export function failureOf(interview: Interview): FlowError {
  return new FlowError(interview.failure!);
}

function work(step: Step): void {
  const { element, scope, frame } = step;
  switch (element.kind) {
    case 'assignments': {
      const trigger = step.interview.trigger;
      const before = trigger && { ...trigger.change.record.values };
      try {
        for (const item of element.node.assignmentItems ?? []) {
          const type = targetType(step, item.assignToReference);
          const current = scope.value(item.assignToReference);
          store(step, item.assignToReference, notTooBig(item.assignToReference, assign(item.operator, current, scope.given(item.value), type, scope.timeZone)));
          step.note(`${item.assignToReference} = ${describe(scope.value(item.assignToReference))}`);
        }
      } catch (error) {
        if (before) replace(trigger.change.record.values, before);
        throw error;
      }
      step.go(element.node.connector);
      return;
    }
    case 'decisions': {
      const rule = (element.node.rules ?? []).find((r) => scope.holds(r.conditionLogic, r.conditions)
        && (!r.doesRequireRecordChangedToMeetCriteria || !metBefore(step, r)));
      for (const r of element.node.rules ?? []) delete frame.visited[r.name];
      if (rule) frame.visited[rule.name] = true;
      step.note(`Outcome: ${rule ? rule.label ?? rule.name : element.node.defaultConnectorLabel ?? 'Default Outcome'}`);
      step.go(rule ? rule.connector : element.node.defaultConnector);
      return;
    }
    case 'loops': {
      const { node } = element;
      let loop = frame.loops[node.name];
      if (!loop) {
        const items = scope.value(node.collectionReference);
        const list = Array.isArray(items) ? [...items] : [];
        loop = { index: -1, items: node.iterationOrder === 'Desc' ? list.reverse() : list };
        frame.loops[node.name] = loop;
      }
      loop.index += 1;
      // A loop inside this one that was left before its end starts anew with the next item.
      for (const inner of step.program.loopsWithin(node.name)) delete frame.loops[inner];
      if (loop.index >= loop.items.length) {
        delete frame.loops[node.name];
        frame.values[node.name] = null;
        step.note('After Last Item');
        step.go(node.noMoreValuesConnector);
        return;
      }
      const item = copy(loop.items[loop.index]!);
      frame.values[node.name] = item;
      if (node.assignNextValueToReference) store(step, node.assignNextValueToReference, item);
      step.note(`Item ${loop.index + 1} of ${loop.items.length}: ${describe(item)}`);
      step.go(node.nextValueConnector ?? { targetReference: node.name });
      return;
    }
    case 'collectionProcessors': return collect(step);
    case 'transforms': return transform(step);
    case 'customErrors': {
      const messages = element.node.customErrorMessages ?? [];
      throw new SaveError(messages.map((m) => ({
        field: m.isFieldError ? m.fieldSelection ?? null : null, message: scope.text(m.errorMessage), code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION',
      })));
    }
    case 'waits': return wait(step, element.node);
    case 'screens':
      step.interview.status = 'screen';
      return;
    default: throw new ElementFault(`The element ${element.node.name} can't run here.`);
  }
}

/** Text or a list added to itself in a loop doubles each time, so it would fill the server's memory long before the other limits. */
function notTooBig(name: string, value: FlowValue): FlowValue {
  if (typeof value === 'string' && value.length > MAX_TEXT) throw new ElementFault(`${name} is too long: a text can have ${MAX_TEXT.toLocaleString('en-US')} characters at most.`);
  if (Array.isArray(value) && value.length > MAX_ITEMS) throw new ElementFault(`${name} has too many items: a collection can have ${MAX_ITEMS.toLocaleString('en-US')} at most.`);
  return value;
}

function metBefore(step: Step, rule: { readonly conditionLogic?: string | null; readonly conditions?: Parameters<Scope['holds']>[1] }): boolean {
  const trigger = step.interview.trigger;
  if (!trigger || trigger.change.isNew || !trigger.change.old) return false;
  return priorScope(step.scope).holds(rule.conditionLogic, rule.conditions);
}

/** The same automation, looking at the triggering record as it was before the save. */
export function priorScope(scope: Scope): Scope {
  const trigger = scope.interview.trigger!;
  const { change } = trigger;
  const was = { ...change, record: { ...change.record, values: change.old!.values } };
  return new Scope(scope.run, scope.program, { ...scope.interview, trigger: { ...trigger, change: was } }, scope.frame);
}

function targetType(step: Step, path: string): ValueType {
  if (/^\$Flow\.(ActiveStages|CurrentStage)$/i.test(path)) return { type: 'string', collection: /ActiveStages$/i.test(path) };
  return step.program.typeOf(path);
}

function replace(values: RecordValues, by: RecordValues): void {
  for (const key of Object.keys(values)) if (!(key in by)) delete values[key];
  Object.assign(values, by);
}

/** Writes to a variable, a field of a record variable, or the triggering record. */
export function store(step: Pick<Step, 'program' | 'interview' | 'frame' | 'scope'>, path: string, value: FlowValue): void {
  // Behind it stands the record that was saved, and an update of it writes to that one.
  if (movesRecord(path)) throw new ElementFault(`${path} can't be given a value: it stands for the record that started the automation.`);
  const { frame, program, scope } = step;
  const [first, ...rest] = path.split('.') as [string, ...string[]];
  const type = program.typeOf(path);
  if (/^\$Flow$/i.test(first)) {
    if (/^currentstage$/i.test(rest[0]!)) frame.stage = value === null ? null : String(value);
    else if (Array.isArray(value)) frame.stages = value.map(String);
    return;
  }
  const converted = type.type === 'any' ? value : convert(value, type, scope.timeZone);
  if (rest.length === 0) {
    frame.values[first] = converted;
    return;
  }
  const field = program.resolve(path)?.field;
  const name = field?.name ?? rest[0]!;
  const stored = converted === null || converted === '' || typeof converted === 'object' ? (type.type === 'boolean' ? false : null) : converted;
  if (first.toLowerCase() === '$record') {
    if (!step.interview.trigger) throw new ElementFault(`${path} can't be given a value: no record started the automation.`);
    step.interview.trigger.change.record.values[name] = stored;
    return;
  }
  const holder = frame.values[first];
  const values = isRecord(holder) ? holder.values : {};
  // A new object each time: a step that is tried again finds the old one untouched.
  frame.values[first] = { object: program.typeOf(first).object ?? '', values: { ...values, [name]: stored } };
}

function collect(step: Step): void {
  const { scope, program } = step;
  if (step.element.kind !== 'collectionProcessors') return;
  const { node } = step.element;
  const found = scope.value(node.collectionReference);
  let items = Array.isArray(found) ? found.map(copy) : [];
  const type = node.collectionProcessorType ?? node.elementSubtype ?? '';
  if (/filter/i.test(type)) {
    const variable = node.assignNextValueToReference ?? `currentItem_${node.name}`;
    const before = step.frame.values[variable];
    items = items.filter((item) => {
      step.frame.values[variable] = item;
      const inner = new Scope(step.run, program, step.interview, step.frame);
      return node.formula ? inner.formula(node.formula) === true : inner.holds(node.conditionLogic, node.conditions);
    });
    step.frame.values[variable] = before ?? null;
  } else {
    items = sortRecords(items, (node.sortOptions ?? []).map((o) => ({
      field: o.sortField ?? null, descending: o.sortOrder === 'Desc', blanksFirst: o.doesPutEmptyStringAndNullFirst === true,
    })));
    const limit = limitOf(scope, node.limit);
    if (limit !== undefined) items = items.slice(0, limit);
  }
  step.frame.values[node.name] = items;
  step.note(`${items.length} item${items.length === 1 ? '' : 's'}`);
  step.go(node.connector);
}

export function limitOf(scope: Scope, limit: Parameters<Scope['given']>[0] | number): number | undefined {
  const value = typeof limit === 'number' ? limit : toScalar(limit ? (scope.given(limit) as number | null) : null, 'int', scope.timeZone);
  return typeof value === 'number' && value > 0 ? value : undefined;
}

/** Maps a collection to another object, or counts and sums it. */
function transform(step: Step): void {
  const { scope, program, frame } = step;
  if (step.element.kind !== 'transforms') return;
  const { node } = step.element;
  const target = program.typeOf(node.name);
  const makeRecord = (item: FlowValue | null, source: string | null): FlowValue => {
    const values: RecordValues = {};
    if (source !== null) frame.values[source] = item;
    const inner = new Scope(step.run, program, step.interview, frame);
    for (const group of node.transformValues ?? []) {
      for (const action of group.transformValueActions ?? []) {
        const field = action.outputFieldApiName ? program.deps.catalog.field(node.objectType ?? '', action.outputFieldApiName) : null;
        if (action.transformType !== 'Map' || !action.outputFieldApiName) continue;
        const value = inner.given(action.value);
        values[field?.name ?? action.outputFieldApiName] = value !== null && typeof value === 'object' ? null : value === '' ? null : value;
      }
    }
    return { object: node.objectType ?? '', values };
  };
  const group = node.transformValues?.find((g) => g.transformValueReference);
  const source = group?.transformValueReference ?? null;
  const items = source ? scope.value(source) : null;
  const total = node.transformValues?.flatMap((g) => g.transformValueActions ?? []).find((a) => a.transformType === 'Count' || a.transformType === 'Sum');
  if (total) {
    const field = total.inputParameters?.find((p) => /field/i.test(p.name))?.value;
    const name = field ? String(scope.given(field) ?? '') : '';
    const list = Array.isArray(items) ? items : [];
    frame.values[node.name] = total.transformType === 'Count' ? countOf(items)
      : list.reduce<number>((sum, i) => Number((sum + Number(isRecord(i) ? i.values[name] ?? 0 : i ?? 0)).toPrecision(15)), 0);
  } else if (Array.isArray(items) && source) {
    const kept = frame.values[source] ?? null;
    const made = items.map((item) => makeRecord(item, source));
    frame.values[source] = kept;
    frame.values[node.name] = target.collection ? made : made[0] ?? null;
  } else frame.values[node.name] = target.collection ? [makeRecord(null, null)] : makeRecord(null, null);
  step.note(describe(frame.values[node.name]!));
  step.go(node.connector);
}

function wait(step: Step, node: FlowWait): void {
  const { scope, run, interview } = step;
  const event = (node.waitEvents ?? []).find((e) => scope.holds(e.conditionLogic, e.conditions));
  if (!event) {
    step.go(node.defaultConnector);
    return;
  }
  const at = waitUntil(scope, event);
  if (!at) throw new ElementFault('The wait element has no time to resume at.');
  step.note(`Waits until ${at.toISOString()}`);
  if (at <= run.ctx.now) {
    step.go(event.connector);
    return;
  }
  interview.status = 'waiting';
  interview.resume = { at: at.toISOString(), element: node.name, connector: event.connector?.targetReference ?? null };
}

/** The subflow is over: its outputs go to the automation that started it. */
function finishSubflow(run: Run, interview: Interview, programs: (flow: string, version: number) => Program): void {
  const done = interview.frames.pop()!;
  const inner = programs(done.flow, done.version);
  const frame = interview.frames.at(-1)!;
  const program = programs(frame.flow, frame.version);
  const element = program.elements.get(done.startedBy!);
  if (element?.kind !== 'subflows') return;
  const outputs: { [name: string]: FlowValue } = {};
  for (const v of inner.source.body.variables ?? []) if (v.isOutput) outputs[v.name] = done.values[v.name] ?? null;
  const scope = new Scope(run, program, interview, frame);
  if (element.node.storeOutputAutomatically) frame.values[element.node.name] = { outputs };
  for (const { name, assignToReference } of element.node.outputAssignments ?? []) store({ program, interview, frame, scope }, assignToReference, outputs[name!] ?? null);
  frame.at = element.node.connector?.targetReference ?? null;
}

/** A value for the step-by-step view. */
export function describe(value: FlowValue | undefined): string {
  if (value === null || value === undefined) return '(blank)';
  if (Array.isArray(value)) return `[${value.length} item${value.length === 1 ? '' : 's'}]`;
  if (typeof value !== 'object') return String(value);
  if ('count' in value) return `[${value.count} items]`;
  if ('outputs' in value) return JSON.stringify(value.outputs);
  return `${value.object} {${Object.entries(value.values).filter(([, v]) => v !== null).slice(0, 12).map(([k, v]) => `${k}: ${String(v).slice(0, 80)}`).join(', ')}}`;
}
