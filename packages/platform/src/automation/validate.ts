import type { DesignProblem } from '../api.js';
import type { FieldDef } from '../contracts.js';
import { fieldType } from './catalog.js';
import { formulaSlips } from '../formula/hints.js';
import { formulaErrors } from './formulas.js';
import { ConditionLogicError, logicNumbers, parseLogic } from './logic.js';
import { blankConditions, matchOf, matchProblems } from './match.js';
import { ELEMENT_KINDS, type FlowElement, type FlowOperator, type FlowValueRef } from './metadata.js';
import { FILTERS } from './ops.js';
import { actionKey, type Program } from './program.js';
import { connectorsOf } from './reach.js';
import { partOf } from './screen-parts.js';
import { recordMovers } from './targets.js';

export type FlowProblem = DesignProblem;

type Say = (severity: FlowProblem['severity'], at: string | null, message: string) => void;

const NAME = /^[A-Za-z](?:[A-Za-z0-9]|_(?!_))*(?<!_)$/;
const BEFORE_SAVE = new Set(['assignments', 'decisions', 'loops', 'recordLookups', 'collectionProcessors', 'customErrors', 'transforms']);
const ORDERED = new Set(['GreaterThan', 'LessThan', 'GreaterThanOrEqualTo', 'LessThanOrEqualTo']);
const TYPES = new Set(['string', 'number', 'currency', 'boolean', 'date', 'datetime', 'time', 'picklist', 'multipicklist', 'sobject']);

export const WAIT_AFTER_SAVE = "A Wait element can't be used in the part that runs right after the save. Put it on a scheduled path.";

/** Everything that keeps an automation from working (errors) or that looks like a slip (warnings), for Save and Activate. */
export function validateFlow(program: Program, active: readonly Program[]): FlowProblem[] {
  const problems: FlowProblem[] = [];
  const say: Say = (severity, at, message) => {
    if (!problems.some((p) => p.at === at && p.message === message)) problems.push({ severity, at, message });
  };
  names(program, say);
  start(program, say);
  paths(program, say);
  references(program, say);
  resources(program, say);
  circles(program, say);
  for (const { name, path } of recordMovers(program.source.body)) say('error', name, `${path} can't be given a value: it stands for the record that started the automation. Use a variable of your own.`);
  for (const element of program.elements.values()) checkElement(program, element, active, say);
  return problems;
}

function names(program: Program, say: Say): void {
  const { body, label } = program.source;
  if (!label.trim()) say('error', null, 'Enter a label.');
  const seen = new Set<string>();
  const all = [
    ...Object.keys(ELEMENT_KINDS).flatMap((k) => (body[k as keyof typeof ELEMENT_KINDS] ?? []).map((n) => n.name)),
    ...[...program.resources.keys()], ...[...program.outcomes.keys()], ...[...program.screenFields.keys()].filter(Boolean),
  ];
  for (const name of all) {
    if (!NAME.test(name)) say('error', name, `The API name "${name}" can include only letters, numbers and single underscores, and must begin with a letter.`);
    if (seen.has(name.toLowerCase())) say('error', name, `The API name "${name}" is used more than once.`);
    seen.add(name.toLowerCase());
  }
}

function start(program: Program, say: Say): void {
  const { body } = program.source;
  const { start: from } = body;
  const scheduled = (from?.scheduledPaths ?? []).filter((p) => p.connector);
  if (!program.start && scheduled.length === 0) say('error', '$start', 'The Start element isn\'t connected to another element.');
  const screenFlow = body.processType === 'Flow';
  if (!screenFlow && body.screens?.length) for (const s of body.screens) say('error', s.name, 'Screens can only be used in a screen automation.');
  if (!from?.object) {
    if (from?.triggerType && from.triggerType !== 'Scheduled') say('error', '$start', 'Choose the object that starts the automation.');
    return;
  }
  const object = program.deps.catalog.find(from.object);
  if (!object) {
    say('error', '$start', `The object ${from.object} doesn't exist.`);
    return;
  }
  for (const f of from.filters ?? []) if (!f.field) say('error', '$start', 'Choose a field in each line.');
  else if (!object.byName.has(f.field.toLowerCase())) say('error', '$start', `The field ${f.field} on ${from.object} doesn't exist.`);
  logic(from.filterLogic, from.filters?.length ?? 0, '$start', say);
  if (from.filterFormula) {
    for (const m of formulaErrors(from.filterFormula, program.env, 'boolean')) say('error', '$start', m);
    slips(program, '$start', from.filterFormula, say);
  }
  for (const p of from.scheduledPaths ?? []) if (p.recordField && !object.byName.has(p.recordField.toLowerCase())) say('error', '$start', `The field ${p.recordField} on ${from.object} doesn't exist.`);
  if (from.triggerType === 'RecordBeforeSave' || from.triggerType === 'RecordAfterSave' || from.triggerType === 'RecordBeforeDelete') {
    for (const { kind, node } of program.elements.values()) {
      if (from.triggerType === 'RecordBeforeSave' && !BEFORE_SAVE.has(kind)) say('error', node.name, `${ELEMENT_KINDS[kind]} can't be used in an automation that runs before the record is saved. Run it after the record is saved.`);
      if (kind === 'recordRollbacks') say('error', node.name, 'Roll Back Records can\'t be used in a record-triggered automation.');
    }
    if (from.triggerType !== 'RecordBeforeSave') for (const name of reachedFrom(program, [program.start])) if (program.elements.get(name)!.kind === 'waits') say('error', name, WAIT_AFTER_SAVE);
  }
}

function reachedFrom(program: Program, starts: readonly (string | null | undefined)[]): Set<string> {
  const reached = new Set<string>();
  const open = [...starts];
  while (open.length > 0) {
    const name = open.pop();
    const element = name ? program.elements.get(name) : undefined;
    if (!element || reached.has(name!)) continue;
    reached.add(name!);
    open.push(...connectorsOf(element).map(([, connector]) => connector?.targetReference));
  }
  return reached;
}

function paths(program: Program, say: Say): void {
  const starts = [program.start, ...(program.source.body.start?.scheduledPaths ?? []).map((p) => p.connector?.targetReference)].filter((n): n is string => Boolean(n));
  const missing = (name: string): boolean => !program.elements.has(name);
  for (const name of starts) if (missing(name)) say('error', '$start', `The path leads to ${name}, which doesn't exist.`);
  const reached = reachedFrom(program, starts);
  for (const name of reached) {
    for (const [, connector] of connectorsOf(program.elements.get(name)!)) if (connector && missing(connector.targetReference)) say('error', name, `The path leads to ${connector.targetReference}, which doesn't exist.`);
  }
  for (const [name, { node }] of program.elements) if (!reached.has(name)) say('warning', name, `Nothing leads to ${node.label ?? name}, so it never runs.`);
}

function references(program: Program, say: Say): void {
  for (const { path, owner } of program.references) {
    if (!path || program.resolve(path) || program.elements.has(path)) continue;
    if (/^\$Record/i.test(path) && !program.source.body.start?.object) say('error', owner, `{!${path}} can only be used in a record-triggered automation.`);
    else say('error', owner, `{!${path}} doesn't exist.`);
  }
}

function slips(program: Program, at: string, formula: string, say: Say): void {
  for (const message of formulaSlips(formula, (path) => percentOr(program, path))) say('warning', at, message);
}

function percentOr(program: Program, path: string): FieldDef['type'] | null {
  const field = program.env.field(path);
  return field && fieldType(field);
}

function resources(program: Program, say: Say): void {
  for (const { kind, node } of program.resources.values()) {
    if ('dataType' in node && node.dataType && !TYPES.has(node.dataType.toLowerCase())) say('error', node.name, `The data type ${node.dataType} can't be used here.`);
    if (kind === 'formulas') for (const message of formulaErrors(node.expression, program.env, fromData(node.dataType))) say('error', node.name, message);
    if (kind === 'formulas') slips(program, node.name, node.expression, say);
    if (kind === 'variables' && node.dataType === 'SObject' && !program.deps.catalog.find(node.objectType)) say('error', node.name, node.objectType ? `The object ${node.objectType} doesn't exist.` : 'Choose an object.');
    if (kind === 'choices' && node.userInput) say('warning', node.name, 'The text box under a choice isn\'t shown. Use a text component that shows when the choice is selected.');
    if (kind === 'dynamicChoiceSets') {
      const object = node.object ?? node.picklistObject;
      if (object && !program.deps.catalog.find(object)) say('error', node.name, `The object ${object} doesn't exist.`);
      if (node.picklistField && !node.picklistObject) say('error', node.name, 'Choose an object.');
      else if (node.picklistField && !program.deps.catalog.field(node.picklistObject!, node.picklistField)) say('error', node.name, `The field ${node.picklistField} on ${node.picklistObject} doesn't exist.`);
      if (node.object) fields(program, node.name, node.object, node.filters, say);
      logic(node.filterLogic, node.filters?.length ?? 0, node.name, say);
    }
  }
}

/** A text, a constant or a choice that needs its own value has none. A formula among formulas is told so by `formulaErrors`. */
function circles(program: Program, say: Say): void {
  const needs = new Map<string, Set<string>>();
  for (const { owner, path } of program.references) {
    if (!['formulas', 'textTemplates', 'constants', 'choices'].includes(program.resources.get(owner)?.kind ?? '')) continue;
    needs.set(owner, (needs.get(owner) ?? new Set()).add(path.split('.')[0]!));
  }
  for (const name of needs.keys()) {
    if (program.resources.get(name)?.kind === 'formulas') continue;
    const all = new Set(needs.get(name));
    for (const next of all) for (const more of needs.get(next) ?? []) all.add(more);
    if (all.has(name)) say('error', name, `${name} uses itself, directly or through another resource. Take {!${name}} out of it.`);
  }
}

function fromData(dataType: string): Parameters<typeof formulaErrors>[2] {
  const types = { string: 'string', number: 'double', currency: 'currency', boolean: 'boolean', date: 'date', datetime: 'datetime', time: 'time' } as const;
  return types[dataType.toLowerCase() as keyof typeof types];
}

function logic(text: string | null | undefined, count: number, at: string, say: Say): void {
  const plain = (text ?? 'and').trim().toLowerCase();
  if (count === 0 || plain === '' || plain === 'and' || plain === 'or') return;
  try {
    const used = new Set(logicNumbers(parseLogic(text!)));
    for (const n of used) if (n < 1 || n > count) say('error', at, `The condition logic uses condition ${n}, which doesn't exist.`);
    for (let n = 1; n <= count; n += 1) if (!used.has(n)) say('error', at, `Condition ${n} isn't used in the condition logic.`);
  } catch (error) {
    if (!(error instanceof ConditionLogicError)) throw error;
    say('error', at, error.message);
  }
}

function fields(program: Program, at: string, object: string, list: readonly { readonly field: string; readonly operator?: FlowOperator }[] | undefined, say: Say, right?: 'createable' | 'updateable'): void {
  for (const { field, operator } of list ?? []) {
    if (!field) {
      say('error', at, 'Choose a field in each line.');
      continue;
    }
    if (operator && !Object.hasOwn(FILTERS, operator)) say('error', at, `Records can't be found with "${operator}".`);
    const def: FieldDef | undefined = program.deps.catalog.path(object, field.split('.'))?.field;
    if (!def) say('error', at, `The field ${field} on ${object} doesn't exist.`);
    else if (right && !def[right]) say('error', at, `The field ${field} on ${object} can't be ${right === 'createable' ? 'set on a new record' : 'changed'}.`);
  }
}

function condition(program: Program, at: string, left: string, operator: string, right: FlowValueRef | null | undefined, say: Say): void {
  if (!left) say('error', at, 'Choose a resource for each condition.');
  const { type } = program.typeOf(left);
  if (ORDERED.has(operator) && (type === 'boolean' || type === 'record')) say('error', at, `${left} can't be compared with "${operator}".`);
  if (right?.formulaExpression) {
    for (const m of formulaErrors(right.formulaExpression, program.env)) say('error', at, m);
    slips(program, at, right.formulaExpression, say);
  }
}

function checkElement(program: Program, element: FlowElement, active: readonly Program[], say: Say): void {
  const { node, kind } = element;
  const at = node.name;
  const { catalog } = program.deps;
  const object = (name: string | null | undefined): boolean => {
    if (name && catalog.find(name)) return true;
    say('error', at, name ? `The object ${name} doesn't exist.` : 'Choose an object.');
    return false;
  };
  const collection = (path: string): void => {
    if (!path) say('error', at, 'Choose a collection.');
    else if (program.resolve(path) && !program.typeOf(path).collection) say('error', at, `${path} is not a collection.`);
  };
  switch (element.kind) {
    case 'assignments':
      if (!element.node.assignmentItems?.length) say('error', at, 'Add at least one assignment.');
      for (const { assignToReference: to } of element.node.assignmentItems ?? []) {
        if (!to) {
          say('error', at, 'Choose a variable for each assignment.');
          continue;
        }
        const resource = program.resources.get(to.split('.')[0]!);
        if (resource && resource.kind !== 'variables') say('error', at, `${to} can't be assigned a value: it is not a variable.`);
        if (/^\$Record__Prior/i.test(to)) say('error', at, 'The values before the save can\'t be changed.');
        const field = /^\$Record\./i.test(to) ? program.resolve(to)?.field : undefined;
        if (field && !field.updateable && !field.createable) say('error', at, `The field ${field.name} can't be changed.`);
      }
      return;
    case 'decisions':
      if (!element.node.rules?.length) say('error', at, 'Add at least one outcome.');
      for (const rule of element.node.rules ?? []) {
        if (!rule.conditions?.length) say('error', at, `The outcome ${rule.label ?? rule.name} has no conditions.`);
        logic(rule.conditionLogic, rule.conditions?.length ?? 0, at, say);
        for (const c of rule.conditions ?? []) condition(program, at, c.leftValueReference, c.operator, c.rightValue, say);
      }
      if (element.node.rules?.length && !element.node.defaultConnector && !element.node.rules.some((r) => r.connector)) say('warning', at, 'Nothing follows this decision on any path, so it changes nothing.');
      return;
    case 'loops': return collection(element.node.collectionReference);
    case 'collectionProcessors':
      collection(element.node.collectionReference);
      if (/filter/i.test(element.node.collectionProcessorType ?? element.node.elementSubtype ?? '')) {
        if (!element.node.formula && !element.node.conditions?.length) say('error', at, 'Add at least one condition.');
        if (element.node.conditions?.some((c) => !c.leftValueReference)) say('error', at, 'Choose a field for each condition.');
      } else if (program.typeOf(element.node.collectionReference).type === 'record' && element.node.sortOptions?.some((o) => !o.sortField)) say('error', at, 'Choose a field to sort by.');
      return logic(element.node.conditionLogic, element.node.conditions?.length ?? 0, at, say);
    case 'recordLookups': case 'recordDeletes': case 'recordUpdates': case 'recordCreates': {
      const matches = element.kind === 'recordCreates' && matchOf(element.node) !== null;
      if (element.kind === 'recordCreates') for (const problem of matchProblems(element.node)) say('error', at, problem);
      if ('inputReference' in node && node.inputReference) {
        const given = program.typeOf(node.inputReference);
        if (program.resolve(node.inputReference) && given.type !== 'record') say('error', at, `${node.inputReference} is not a record.`);
        else if (element.kind === 'recordUpdates' && given.object) {
          fields(program, at, given.object, element.node.filters, say);
          logic(element.node.filterLogic, element.node.filters?.length ?? 0, at, say);
          fields(program, at, given.object, element.node.inputAssignments, say, 'updateable');
        }
        return;
      }
      if (!object((node as { object?: string }).object)) return;
      const name = (node as { object: string }).object;
      if (element.kind !== 'recordCreates' || matches) {
        fields(program, at, name, element.node.filters, say);
        logic(element.node.filterLogic, element.node.filters?.length ?? 0, at, say);
        if (element.kind === 'recordCreates') {
          for (const { field } of blankConditions(element.node)) say('warning', at, `The condition on ${field} has a blank value, so it finds no matching record.`);
        } else if (element.kind !== 'recordLookups' && !element.node.filters?.length) say('error', at, `Without conditions this would ${element.kind === 'recordUpdates' ? 'change' : 'delete'} every ${name} record. Add a condition.`);
      }
      if (element.kind === 'recordLookups') {
        fields(program, at, name, [...(element.node.queriedFields ?? []), element.node.sortField].filter((f): f is string => Boolean(f)).map((field) => ({ field })), say);
      } else if (element.kind === 'recordUpdates') fields(program, at, name, element.node.inputAssignments, say, 'updateable');
      else if (element.kind === 'recordCreates') {
        fields(program, at, name, element.node.inputAssignments, say, 'createable');
        const set = new Set((element.node.inputAssignments ?? []).map((a) => a.field.toLowerCase()));
        for (const f of catalog.find(name)!.fields) {
          if (f.required && f.createable && f.defaultValue === undefined && !f.defaultValueFormula && fieldType(f) !== 'boolean' && f.type !== 'picklist' && f.type !== 'name' && f.name !== 'OwnerId' && !set.has(f.name.toLowerCase())) {
            say('error', at, `The field ${f.name} on ${name} is required.`);
          }
        }
      }
      return;
    }
    case 'actionCalls': {
      const action = program.deps.actions.get(actionKey(element.node.actionType, element.node.actionName));
      if (!action) {
        say('error', at, element.node.actionName ? `The action ${element.node.actionName} isn't available.` : 'Choose an action.');
        return;
      }
      const given = new Set((element.node.inputParameters ?? []).map((p) => p.name));
      for (const input of action.inputs) if (input.required && !given.has(input.name)) say('error', at, `${input.label} is required.`);
      for (const name of given) if (!action.inputs.some((i) => i.name === name)) say('error', at, `The action has no input ${name}.`);
      return;
    }
    case 'subflows': {
      if (!element.node.flowName) {
        say('error', at, 'Choose an automation.');
        return;
      }
      if (element.node.flowName.toLowerCase() === program.name.toLowerCase()) say('error', at, 'An automation can\'t start itself.');
      const inner = active.find((p) => p.name.toLowerCase() === element.node.flowName.toLowerCase());
      if (!inner) say('error', at, `The automation ${element.node.flowName} isn't active or doesn't exist.`);
      else if (inner.source.body.processType === 'Flow' && program.source.body.processType !== 'Flow') say('error', at, `${inner.source.label} has screens and can't be used here.`);
      return;
    }
    case 'transforms':
      if (element.node.dataType.toLowerCase() === 'sobject') object(element.node.objectType);
      if (element.node.transformValues?.some((v) => v.transformValueActions?.some((a) => a.transformType === 'Map' && !a.outputFieldApiName))) say('error', at, 'Choose a target field for each mapping.');
      return;
    case 'customErrors':
      if (!element.node.customErrorMessages?.length) say('error', at, 'Add an error message.');
      return;
    case 'screens':
      if (!element.node.fields?.length) say('warning', at, 'The screen is empty.');
      for (const [name, { screen, field }] of program.screenFields) {
        if (screen !== element.node) continue;
        logic(field.visibilityRule?.conditionLogic, field.visibilityRule?.conditions?.length ?? 0, at, say);
        for (const c of field.visibilityRule?.conditions ?? []) condition(program, at, c.leftValueReference, c.operator, c.rightValue, say);
        const design = { catalog: program.deps.catalog, typeOf: (path: string) => program.resolve(path)?.type ?? null };
        for (const problem of partOf(field)?.problems(field, design) ?? []) say('error', at, problem);
        for (const c of field.choiceReferences ?? []) if (!program.resources.has(c)) say('error', at, `The choice ${c} doesn't exist.`);
        if (['RadioButtons', 'DropdownBox', 'MultiSelectCheckboxes', 'MultiSelectPicklist'].includes(field.fieldType) && !field.choiceReferences?.length) say('error', at, `${field.fieldText || name} has no choices.`);
        if (field.validationRule?.formulaExpression) for (const m of formulaErrors(field.validationRule.formulaExpression, program.env, 'boolean')) say('error', at, m);
      }
      return;
    default: if (kind === 'waits' && !element.node.waitEvents?.length) say('error', at, 'Choose what to wait for.');
  }
}
