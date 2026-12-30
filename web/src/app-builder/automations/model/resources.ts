import type { JsonObject } from '../../engine';
import type { ResourceKind } from '../flow';
import { text, type Resource } from './body';

/** One entry of "Resource Type" in the New Resource window. */
export interface ResourceTool {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly kind: ResourceKind;
  readonly start: JsonObject;
}
const tool = (id: string, label: string, kind: ResourceKind, description: string, start: JsonObject): ResourceTool => ({ id, label, kind, description, start });

export const RESOURCE_TOOLS: readonly ResourceTool[] = [
  tool('Variable', 'Variable', 'variables', 'Store a value that can be used and changed throughout the automation.', { dataType: '', isCollection: false, isInput: false, isOutput: false }),
  tool('Constant', 'Constant', 'constants', 'Store a value that can be used but not changed throughout the automation.', { dataType: '' }),
  tool('Formula', 'Formula', 'formulas', 'Calculate a value when the formula is used in the automation.', { dataType: '', expression: '' }),
  tool('TextTemplate', 'Text Template', 'textTemplates', 'Store text that can be used and changed throughout the automation.', { isViewedAsPlainText: true, text: '' }),
  tool('Choice', 'Choice', 'choices', 'Create a choice option to be used in a screen component.', { choiceText: '', dataType: 'String' }),
  tool('CollectionChoiceSet', 'Collection Choice Set', 'dynamicChoiceSets', 'Generate a set of choices from a collection of records.', { collectionReference: '', dataType: 'String', displayField: '', valueField: 'Id' }),
  tool('RecordChoiceSet', 'Record Choice Set', 'dynamicChoiceSets', 'Generate a set of choices using a filtered list of records.', { dataType: 'String', displayField: '', filterLogic: 'and', object: '', valueField: 'Id' }),
  tool('PicklistChoiceSet', 'Picklist Choice Set', 'dynamicChoiceSets', 'Choices taken from the values of a picklist field.', { dataType: 'Picklist', picklistField: '', picklistObject: '' }),
  tool('Stage', 'Stage', 'stages', 'Identify different phases in the automation to track user progress.', { isActive: false, label: '', stageOrder: 1 }),
];

export function resourceToolOf({ kind, node }: Resource): ResourceTool {
  const id = kind !== 'dynamicChoiceSets' ? null : 'collectionReference' in node ? 'CollectionChoiceSet' : 'picklistField' in node ? 'PicklistChoiceSet' : 'RecordChoiceSet';
  return RESOURCE_TOOLS.find((t) => (id ? t.id === id : t.kind === kind))!;
}

/** What still has to be filled in, by the key of the setting. */
export function missingIn(resource: Resource): Readonly<Record<string, string>> {
  const { kind, node } = resource;
  const id = resourceToolOf(resource).id;
  const needed: Readonly<Record<string, readonly string[]>> = {
    Variable: node['dataType'] === 'SObject' ? ['dataType', 'objectType'] : ['dataType'], Constant: ['dataType'], Formula: ['dataType', 'expression'], TextTemplate: ['text'], Choice: ['choiceText', 'dataType'],
    CollectionChoiceSet: ['collectionReference', 'displayField', 'valueField'], RecordChoiceSet: ['object', 'displayField', 'valueField'], PicklistChoiceSet: ['picklistObject', 'picklistField'], Stage: ['label'],
  };
  return Object.fromEntries((needed[id] ?? []).filter((key) => text(node[key]).trim() === '').map((key) => [key, kind === 'formulas' && key === 'expression' ? 'Enter a formula.' : 'Complete this field.']));
}
