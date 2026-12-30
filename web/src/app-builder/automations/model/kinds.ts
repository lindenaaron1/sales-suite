import type { IconName } from '../../../ui';
import type { JsonObject } from '../../engine';
import { ELEMENT_KINDS, type ElementKind } from '../flow';
import { beforeSave, flowType, freeName, namesIn, startOf, text, type Element } from './body';

/** One entry of the toolbox. Two entries can make the same kind of element (Collection Sort and Collection Filter). */
export interface Tool {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly group: 'Interaction' | 'Logic' | 'Data';
  readonly icon: IconName;
  /** The colour of its tile, where it is not the icon's. */
  readonly color?: string;
  readonly kind: ElementKind;
  readonly start: JsonObject;
}
const LOGIC = { color: '#DD7A01' };
/** What draws a tool: `<Icon {...iconOf(tool)} />`. */
export const iconOf = ({ icon, color }: Tool): { readonly name: IconName; readonly style?: { readonly backgroundColor: string } } => ({ name: icon, ...(color && { style: { backgroundColor: color } }) });

const tool = (id: string, label: string, group: Tool['group'], icon: IconName, kind: ElementKind, description: string, start: JsonObject = {}): Tool => ({ id, label, group, icon, kind, description, start });

/** In the order the toolbox shows them. */
export const TOOLS: readonly Tool[] = [
  tool('Screen', 'Screen', 'Interaction', 'standard:screen', 'screens', 'Collect information from users who run the automation or show them some information.', { allowBack: true, allowFinish: true, allowPause: false, showFooter: true, showHeader: true }),
  tool('Action', 'Action', 'Interaction', 'standard:lightning_component', 'actionCalls', 'Run an action: one of your own create and update actions, or one that comes with the program.', { actionName: '', actionType: '' }),
  tool('Subflow', 'Subflow', 'Interaction', 'standard:flow', 'subflows', 'Launch another automation that\'s in your program.', { flowName: '', storeOutputAutomatically: true }),
  tool('CustomError', 'Custom Error', 'Interaction', 'standard:incident', 'customErrors', 'Stop the save and show an error message on the record page or by a field.', { customErrorMessages: [{ errorMessage: '', isFieldError: false }] }),
  tool('Assignment', 'Assignment', 'Logic', 'standard:assignment', 'assignments', 'Set variable values within the automation.', { assignmentItems: [{ assignToReference: '', operator: 'Assign' }] }),
  tool('Decision', 'Decision', 'Logic', 'standard:decision', 'decisions', 'Check conditions and go on along the path whose conditions are met.', { defaultConnectorLabel: 'Default Outcome', rules: [] }),
  tool('Loop', 'Loop', 'Logic', 'standard:loop', 'loops', 'Iterate over the items in a collection variable.', { collectionReference: '', iterationOrder: 'Asc' }),
  { ...LOGIC, ...tool('Transform', 'Transform', 'Logic', 'standard:data_model', 'transforms', 'Map data from sources to a target, or count and sum a collection.', { dataType: 'SObject', isCollection: false, transformValues: [] }) },
  { ...LOGIC, ...tool('CollectionSort', 'Collection Sort', 'Logic', 'standard:sort', 'collectionProcessors', 'Sort the items in a collection, and choose how many to keep.', { collectionProcessorType: 'SortCollectionProcessor', elementSubtype: 'SortCollectionProcessor', collectionReference: '', sortOptions: [{ doesPutEmptyStringAndNullFirst: false, sortOrder: 'Asc' }] }) },
  { ...LOGIC, ...tool('CollectionFilter', 'Collection Filter', 'Logic', 'standard:filter', 'collectionProcessors', 'Keep only the items of a collection that meet conditions.', { collectionProcessorType: 'FilterCollectionProcessor', elementSubtype: 'FilterCollectionProcessor', collectionReference: '', conditionLogic: 'and', conditions: [{ leftValueReference: '', operator: 'EqualTo' }] }) },
  tool('WaitDuration', 'Wait for Amount of Time', 'Logic', 'standard:waits', 'waits', 'Pause the automation for a number of minutes, hours, days or months.', { elementSubtype: 'WaitDuration' }),
  tool('WaitDate', 'Wait Until Date', 'Logic', 'standard:waits', 'waits', 'Pause the automation until a date and time, or until some time before or after it.', { elementSubtype: 'WaitDate' }),
  tool('CreateRecords', 'Create Records', 'Data', 'standard:record_create', 'recordCreates', 'Create records using values from the automation.', { object: '', inputAssignments: [], storeOutputAutomatically: true }),
  tool('UpdateRecords', 'Update Records', 'Data', 'standard:record_update', 'recordUpdates', 'Update records using values from the automation.', { filterLogic: 'and', filters: [], inputAssignments: [], object: '' }),
  tool('GetRecords', 'Get Records', 'Data', 'standard:record_lookup', 'recordLookups', 'Find records and store their field values in the automation.', { assignNullValuesIfNoRecordsFound: false, filterLogic: 'and', filters: [], getFirstRecordOnly: true, object: '', storeOutputAutomatically: true }),
  tool('DeleteRecords', 'Delete Records', 'Data', 'standard:record_delete', 'recordDeletes', 'Delete records that meet conditions, or that a variable holds.', { filterLogic: 'and', filters: [], object: '' }),
  tool('RollBackRecords', 'Roll Back Records', 'Data', 'standard:return_order', 'recordRollbacks', 'Undo the changes the automation made since the last screen, and go on.', {}),
];

/** Why some elements are missing from a "Fast Field Updates" flow. */
export const BEFORE_SAVE_NOTE = 'This automation runs before the record is saved, so Update Records can\'t be used. To change the record, add an Assignment that sets a field of $Record.';
const BEFORE_SAVE: ReadonlySet<ElementKind> = new Set<ElementKind>(['assignments', 'decisions', 'loops', 'recordLookups', 'collectionProcessors', 'customErrors', 'transforms']);

/** The tools this automation can use. What the engine can't run in it is not offered. */
export function toolsFor(body: JsonObject, hasActions: boolean): readonly Tool[] {
  const type = flowType(body);
  const before = beforeSave(body);
  return TOOLS.filter(({ kind }) => {
    if (before) return BEFORE_SAVE.has(kind);
    switch (kind) {
      case 'screens': case 'recordRollbacks': return type === 'screen';
      case 'customErrors': return type === 'record';
      case 'waits': return type !== 'screen';
      case 'actionCalls': return hasActions;
      default: return true;
    }
  });
}

export function toolOf(kind: string, node: JsonObject): Tool {
  const all = TOOLS.filter((t) => t.kind === kind);
  if (kind === 'collectionProcessors') return all.find((t) => t.id === (/filter/i.test(text(node['collectionProcessorType']) || text(node['elementSubtype'])) ? 'CollectionFilter' : 'CollectionSort'))!;
  if (kind === 'waits') return all.find((t) => t.start['elementSubtype'] === node['elementSubtype']) ?? { ...all[0]!, id: 'Wait', label: 'Wait' };
  return all[0]!;
}
/** The grey word under an element's name. */
export const kindLabel = (kind: string, node: JsonObject): string => (kind in ELEMENT_KINDS ? toolOf(kind, node).label : kind);

/** A new element, named after its tool until the person types a label. */
export function newElement(body: JsonObject, { kind, label, start }: Tool): Element {
  const taken = new Set(namesIn(body));
  const name = freeName(taken, label.replace(/[^A-Za-z0-9]+/g, '_'));
  taken.add(name.toLowerCase());
  const node: JsonObject = { ...start, label: name === label.replace(/[^A-Za-z0-9]+/g, '_') ? label : `${label} ${name.slice(name.lastIndexOf('_') + 1)}`, name, locationX: 0, locationY: 0 };
  if (kind === 'decisions') return { kind, node: { ...node, rules: [{ conditionLogic: 'and', conditions: [{ leftValueReference: '', operator: 'EqualTo' }], label: 'New Outcome', name: freeName(taken, 'New_Outcome') }] } };
  if (kind === 'waits') return { kind, node: { ...node, waitEvents: [{ conditionLogic: 'and', label: 'Resumed', name: freeName(taken, 'Resumed'), ...(start['elementSubtype'] === 'WaitDuration' ? { offset: 1, offsetUnit: 'Days' } : {}) }] } };
  return { kind, node };
}

const TRIGGERS: Readonly<Record<string, string>> = { Create: 'A record is created', Update: 'A record is updated', CreateAndUpdate: 'A record is created or updated', Delete: 'A record is deleted' };
export const triggerWords = (body: JsonObject): string => TRIGGERS[text(startOf(body)['recordTriggerType'])] ?? '';
