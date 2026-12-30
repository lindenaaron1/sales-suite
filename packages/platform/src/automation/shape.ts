import { ELEMENT_KINDS, RESOURCE_KINDS } from './metadata.js';
import type { DesignProblem } from '../api.js';

/** What the engine and the checks read as one text. A list in its place would be read in one way here and in another there. */
const TEXTS: ReadonlySet<string> = new Set([
  'name', 'label', 'object', 'objectType', 'dataType', 'processType', 'triggerType', 'recordTriggerType', 'filterLogic', 'conditionLogic', 'filterFormula', 'field', 'operator', 'inputReference', 'outputReference',
  'collectionReference', 'elementReference', 'assignToReference', 'assignNextValueToReference', 'assignRecordIdToReference', 'leftValueReference', 'targetReference', 'transformValueReference', 'resumeDateReference',
  'objectFieldReference', 'defaultSelectedChoiceReference', 'startElementReference', 'flowName', 'actionName', 'actionType', 'operationOneMatchingRecord', 'operationMultMatchingRecords', 'operationMultipleMatchingRecords',
  'formula', 'formulaExpression', 'expression', 'stringValue', 'text', 'choiceText', 'fieldText', 'fieldType', 'extensionName', 'helpText', 'errorMessage', 'fieldSelection', 'sortField', 'sortOrder', 'recordField',
  'collectionProcessorType', 'elementSubtype', 'transformType', 'outputFieldApiName', 'displayField', 'valueField', 'picklistObject', 'picklistField', 'pathType', 'timeSource', 'offsetUnit',
]);
/** The lists at the top of an automation. Each entry has a name that the others call it by. */
const PARTS: ReadonlySet<string> = new Set([...Object.keys(ELEMENT_KINDS), ...Object.keys(RESOURCE_KINDS)]);
/** Lists of groups of settings inside a part. */
const LISTS: ReadonlySet<string> = new Set([
  'filters', 'conditions', 'rules', 'inputAssignments', 'outputAssignments', 'assignmentItems', 'inputParameters', 'outputParameters', 'fields', 'scheduledPaths', 'waitEvents', 'sortOptions', 'transformValues',
  'transformValueActions', 'customErrorMessages',
]);
const TEXT_LISTS: ReadonlySet<string> = new Set(['queriedFields', 'choiceReferences']);
const GROUPS: ReadonlySet<string> = new Set(['start', 'schedule', 'value', 'rightValue', 'defaultValue', 'validationRule', 'visibilityRule', 'userInput', 'isReadOnly', 'isDisabled']);
const isGroup = (key: string): boolean => GROUPS.has(key) || /connector$/i.test(key);

/**
 * The texts without which an entry of this list, or this group, says nothing. They may be blank: a half finished automation is kept.
 * The same list can hold other entries in another part: what goes into a record has a `field`, what goes into a called automation a `name`.
 */
const NEEDED: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries([...PARTS].map((key) => [key, ['name']])),
  subflows: ['name', 'flowName'], actionCalls: ['name', 'actionName', 'actionType'], loops: ['name', 'collectionReference'], collectionProcessors: ['name', 'collectionReference'],
  transforms: ['name', 'dataType'], formulas: ['name', 'dataType', 'expression'], choices: ['name', 'choiceText'],
  filters: ['field', 'operator'], conditions: ['leftValueReference', 'operator'], rules: ['name'], waitEvents: ['name'], fields: ['name'], assignmentItems: ['assignToReference', 'operator'],
  inputAssignments: ['field'], 'subflows.inputAssignments': ['name'], outputAssignments: ['field', 'assignToReference'], 'subflows.outputAssignments': ['name', 'assignToReference'],
  inputParameters: ['name'], outputParameters: ['name', 'assignToReference'], transformValueActions: ['transformType'],
};
const CONNECTOR: readonly string[] = ['targetReference'];
const neededIn = (kind: string, above: string): readonly string[] => NEEDED[`${above}.${kind}`] ?? NEEDED[kind] ?? (/connector$/i.test(kind) ? CONNECTOR : []);

type Members = Readonly<Record<string, unknown>>;
const isMembers = (value: unknown): value is Members => typeof value === 'object' && value !== null && !Array.isArray(value);
const isLeftOut = (value: unknown): boolean => value === null || value === undefined;

/** Why this is no automation at all: something of another kind where one text, a list or a group of settings belongs. It is neither kept nor run. */
export function shapeProblems(body: unknown): readonly DesignProblem[] {
  const found: DesignProblem[] = [];
  const say = (message: string, at: string | null): void => { if (!found.some((p) => p.message === message && p.at === at)) found.push({ severity: 'error', message, at }); };
  if (!isMembers(body)) return [{ severity: 'error', message: 'An automation is a group of settings.', at: null }];

  const look = (value: Members, at: string | null, kind: string, above: string): void => {
    const top = kind === '';
    const own = typeof value['name'] === 'string' && 'label' in value ? value['name'] : at;
    for (const key of neededIn(kind, above)) if (isLeftOut(value[key])) say(`"${key}" is missing in "${kind}".`, own);
    for (const [key, inside] of Object.entries(value)) {
      if (isLeftOut(inside)) continue;
      const isList = LISTS.has(key) || (top && PARTS.has(key));
      if (TEXTS.has(key)) {
        if (typeof inside !== 'string') say(`"${key}" has to be one text.`, own);
      } else if (isList && !(Array.isArray(inside) && inside.every(isMembers))) say(`"${key}" has to be a list of ${top ? 'elements' : 'groups of settings'}.`, own);
      else if (TEXT_LISTS.has(key) && !(Array.isArray(inside) && inside.every((item) => typeof item === 'string'))) say(`"${key}" has to be a list of texts.`, own);
      else if (isGroup(key) && !isMembers(inside)) say(`"${key}" has to be one group of settings.`, key === 'start' ? '$start' : own);
      else if (Array.isArray(inside) && inside.some(isLeftOut)) say(`"${key}" has an empty entry.`, own);
      else for (const item of Array.isArray(inside) ? inside : [inside]) if (isMembers(item)) look(item, own, key, kind);
    }
  };
  look(body, null, '', '');
  return found;
}
