import type { IconName } from '../../../ui';
import type { DescribeView, FieldDef, JsonObject } from '../../engine';
import { Catalog, partOf, Program, SCREEN_COMPONENTS, type CatalogObject, type FlowBody, type InvocableAction, type Resolved, type ValueType } from '../flow';
import { elementsOf, flowType, labelOf, nameOf, objects, resourcesOf, screenFields, startOf, text } from './body';
import { toolOf } from './kinds';
import { inputText, isLookup, isPart, screenToolOf } from './screens';
import { dataTypeLabel } from './values';

/** An action as the server lists it. */
export type ActionInfo = Omit<InvocableAction, 'run'>;

/** Something a value box or a condition can take. */
export interface Pick {
  /** As it is written in the automation: `Get_Lead`, `$Record`, `$Flow.CurrentDate`. */
  readonly path: string;
  readonly label: string;
  readonly note: string;
  readonly group: string;
  readonly icon: IconName;
  readonly type: ValueType;
  /** Of a single record or of an element with outputs: what is inside can be chosen too. */
  readonly inside: 'fields' | 'outputs' | null;
  /** Only what is inside has a value. An element as a whole can still be asked "Was Visited"; a component can't. */
  readonly onlyInside?: 'element' | 'component';
}

/** What another automation gives back. */
export interface FlowOutputs { readonly name: string; readonly body: JsonObject }

/** How a list offers a pick: to choose as it is, to step into, or both. */
export interface Offer { readonly whole: boolean; readonly opens: boolean }
export interface OfferTo {
  readonly accepts: (type: ValueType, path: string) => boolean;
  /** Only what a value can be written to. */
  readonly writable?: boolean;
  /** The box also takes elements themselves, for "Was Visited". */
  readonly elements?: boolean;
}

const VARIABLE_TYPES: Readonly<Record<string, ValueType['type']>> = { string: 'string', number: 'double', currency: 'currency', boolean: 'boolean', date: 'date', datetime: 'datetime', time: 'time', picklist: 'picklist', multipicklist: 'multipicklist', sobject: 'record' };
export const variableType = (v: JsonObject): ValueType => ({ type: VARIABLE_TYPES[text(v['dataType']).toLowerCase()] ?? 'any', collection: v['isCollection'] === true, ...(typeof v['objectType'] === 'string' && { object: v['objectType'] }) });

const TYPE_ICONS: Readonly<Record<string, IconName>> = {
  boolean: 'utility:toggle', date: 'utility:date_input', datetime: 'utility:date_time', time: 'utility:clock', double: 'utility:number_input', int: 'utility:number_input', percent: 'utility:number_input',
  currency: 'utility:currency_input', record: 'utility:record', picklist: 'utility:picklist_type', multipicklist: 'utility:multi_picklist', reference: 'utility:linked',
};
export const typeIcon = (type: ValueType): IconName => (type.collection ? 'utility:collection_variable' : TYPE_ICONS[type.type] ?? 'utility:text');
const WORDS: Readonly<Record<string, string>> = { boolean: 'Boolean', date: 'Date', datetime: 'Date/Time', time: 'Time', double: 'Number', int: 'Number', percent: 'Percent', currency: 'Currency', picklist: 'Picklist', multipicklist: 'Multi-Select Picklist', record: 'Record', any: 'Any type' };
export const typeWords = (type: ValueType): string => {
  const word = type.type === 'record' && type.object ? type.object : WORDS[type.type] ?? 'Text';
  return type.collection ? `${word} collection` : word;
};

const lower = <T extends { readonly name: string }>(list: readonly T[]): Map<string, T> => new Map(list.map((f) => [f.name.toLowerCase(), f]));
const asCatalogObject = (view: DescribeView): CatalogObject => ({
  def: view, fields: view.fields, byName: lower(view.fields),
  byRelationship: new Map(view.fields.flatMap((f) => (f.relationshipName ? [[f.relationshipName.toLowerCase(), f]] : []))),
});
export const catalogOf = (views: Iterable<DescribeView>): Catalog => new Catalog(new Map([...views].map((v) => [v.name.toLowerCase(), asCatalogObject(v)])));

const GLOBALS: readonly Pick[] = [
  { path: '$Flow.CurrentDate', label: 'Current Date', note: '$Flow.CurrentDate' }, { path: '$Flow.CurrentDateTime', label: 'Current Date and Time', note: '$Flow.CurrentDateTime' },
  { path: '$Flow.FaultMessage', label: 'Fault Message', note: '$Flow.FaultMessage' }, { path: '$Flow.InterviewGuid', label: 'Interview Id', note: '$Flow.InterviewGuid' },
  { path: '$Flow.InterviewStartTime', label: 'Interview Start Time', note: '$Flow.InterviewStartTime' }, { path: '$Flow.CurrentStage', label: 'Current Stage', note: '$Flow.CurrentStage' },
].map((g) => ({ ...g, group: 'System Variables', icon: 'utility:system_and_global_variable', type: { type: /Date$/.test(g.path) ? 'date' : /DateTime$/.test(g.path) ? 'datetime' : 'string', collection: false }, inside: null }));

/** Everything an automation can refer to, with its type. Made anew after each change. */
export class FlowScope {
  readonly program: Program;
  readonly picks: readonly Pick[];

  constructor(readonly name: string, readonly body: JsonObject, readonly catalog: Catalog, readonly actions: readonly ActionInfo[], readonly objectLabel: (name: string) => string, readonly flows: readonly FlowOutputs[] = []) {
    const known = new Map(actions.map((a) => [`${a.type}:${a.name}`.toLowerCase(), a as InvocableAction]));
    this.program = new Program({ name, label: '', version: 0, body: body as unknown as FlowBody }, { catalog, actions: known });
    this.picks = [...this.#records(), ...this.#resources(), ...this.#screens(), ...this.#outcomes(), ...this.#elements(), ...this.#globals()];
  }

  resolve = (path: string): Resolved | null => this.program.resolve(path);
  typeOf = (path: string): ValueType => this.program.typeOf(path);
  field = (path: string): FieldDef | undefined => this.program.resolve(path)?.field;
  objectOf = (path: string): string | null => { const type = this.typeOf(path); return type.type === 'record' ? type.object ?? null : null; };

  #pick(path: string, label: string, group: string, icon?: IconName, note?: string): Pick {
    const type = this.typeOf(path);
    const inside = type.type === 'record' && !type.collection ? 'fields' : null;
    return { path, label, group, type, inside, icon: icon ?? typeIcon(type), note: note ?? typeWords(type) };
  }

  #records(): Pick[] {
    const object = text(startOf(this.body)['object']);
    const own = object ? [this.#pick('$Record', `Triggering ${this.objectLabel(object)}`, 'Record (Single) Variables', 'utility:record', '$Record')] : [];
    const prior = object && startOf(this.body)['triggerType'] !== 'Scheduled' ? [this.#pick('$Record__Prior', `Triggering ${this.objectLabel(object)} (Prior Values)`, 'Record (Single) Variables', 'utility:record', '$Record__Prior')] : [];
    const found = elementsOf(this.body).flatMap(({ kind, node }): Pick[] => {
      const name = nameOf(node);
      if (kind === 'recordLookups' && !node['outputReference'] && !objects(node['outputAssignments']).length) {
        const many = node['getFirstRecordOnly'] === false;
        return [this.#pick(name, `${this.objectLabel(text(node['object']))}${many ? 's' : ''} from ${labelOf(node)}`, many ? 'Record Collection Variables' : 'Record (Single) Variables', undefined, name)];
      }
      if (kind === 'loops') return [this.#pick(name, `Current Item from Loop ${labelOf(node)}`, 'Record (Single) Variables', undefined, name)];
      if (kind === 'collectionProcessors') return [this.#pick(name, `${toolOf(kind, node).label === 'Collection Filter' ? 'Filtered' : 'Sorted'} items from ${labelOf(node)}`, 'Record Collection Variables', undefined, name)];
      if (kind === 'transforms') return [this.#pick(name, `Result from ${labelOf(node)}`, this.typeOf(name).collection ? 'Record Collection Variables' : 'Variables', undefined, name)];
      if (kind === 'recordCreates' && !node['inputReference'] && node['storeOutputAutomatically'] === true) return [this.#pick(name, `${this.objectLabel(text(node['object']))}Id from ${labelOf(node)}`, 'Variables', undefined, name)];
      return [];
    });
    return [...own, ...prior, ...found];
  }

  #resources(): Pick[] {
    const groups: Readonly<Record<string, string>> = { constants: 'Constants', formulas: 'Formulas', textTemplates: 'Text Templates', stages: 'Stages', choices: 'Choices', dynamicChoiceSets: 'Choice Sets' };
    return resourcesOf(this.body).map(({ kind, node }) => {
      const name = nameOf(node);
      const type = this.typeOf(name);
      const group = kind !== 'variables' ? groups[kind]! : type.type !== 'record' ? (type.collection ? 'Collection Variables' : 'Variables') : type.collection ? 'Record Collection Variables' : 'Record (Single) Variables';
      return this.#pick(name, name, group, kind === 'formulas' ? 'utility:formula' : kind === 'textTemplates' ? 'utility:text_template' : kind === 'constants' ? 'utility:constant' : kind === 'choices' ? 'utility:choice' : undefined, 'dataType' in node ? `${dataTypeLabel(text(node['dataType']))}${node['isCollection'] === true ? ' collection' : ''}` : '');
    });
  }

  #screens(): Pick[] {
    const inputs = new Set(['InputField', 'LargeTextArea', 'RadioButtons', 'DropdownBox', 'MultiSelectCheckboxes', 'MultiSelectPicklist', 'PasswordField', 'ObjectProvided']);
    return elementsOf(this.body).filter((e) => e.kind === 'screens').flatMap(({ node }) => screenFields(node).filter((f) => nameOf(f) !== '').flatMap((f): Pick[] => {
      const name = nameOf(f);
      if (inputs.has(text(f['fieldType']))) return [this.#pick(name, name, 'Screen Components', undefined, labelOf(node))];
      return isPart(f) ? [{ path: name, label: name, note: labelOf(node), group: 'Screen Components', icon: screenToolOf(f)?.icon ?? 'utility:component_customization', type: { type: 'any', collection: false }, inside: 'outputs', onlyInside: 'component' }] : [];
    }));
  }

  /** Null: not in this list. */
  offer(p: Pick, { accepts, writable = false, elements = false }: OfferTo): Offer | null {
    const whole = (p.onlyInside === undefined || (p.onlyInside === 'element' && elements)) && accepts(p.type, p.path);
    const opens = p.inside === 'fields' ? p.type.object !== undefined : p.inside === 'outputs' && !writable && this.outputsOf(p.path).length > 0;
    return whole || opens ? { whole, opens } : null;
  }

  /** What an action, a subflow or a screen component gives back for the other elements. */
  outputsOf(name: string): readonly { readonly name: string; readonly label: string; readonly type: ValueType }[] {
    const element = this.program.elements.get(name);
    if (element?.kind === 'subflows') {
      if (element.node.storeOutputAutomatically !== true) return [];
      const variables = objects(this.flows.find((f) => f.name === element.node.flowName)?.body['variables']);
      return variables.filter((v) => v['isOutput'] === true).map((v) => ({ name: nameOf(v), label: nameOf(v), type: variableType(v) }));
    }
    if (element?.kind === 'actionCalls') {
      if (element.node.storeOutputAutomatically === false) return [];
      const action = this.actions.find((a) => a.name === element.node.actionName && a.type === element.node.actionType);
      return (action?.outputs ?? []).map((o) => ({ name: o.name, label: o.label, type: { type: o.type, collection: o.collection === true } }));
    }
    const component = this.program.screenFields.get(name)?.field;
    return ((component && partOf(component)?.outputs) ?? []).map((o) => ({ ...o, type: this.typeOf(`${name}.${o.name}`) }));
  }

  #outcomes(): Pick[] {
    return elementsOf(this.body).filter((e) => e.kind === 'decisions').flatMap(({ node }) => objects(node['rules']).map((r) => this.#pick(nameOf(r), labelOf(r), 'Decision Outcomes', 'utility:outcome', labelOf(node))));
  }

  /** Elements themselves, for "Was Visited"; actions and subflows also hold what they gave back. */
  #elements(): Pick[] {
    return elementsOf(this.body).filter(({ kind }) => kind === 'subflows' || kind === 'actionCalls' || kind === 'screens').map(({ kind, node }): Pick => ({
      path: nameOf(node), label: kind === 'screens' ? labelOf(node) : `Outputs from ${labelOf(node)}`, note: nameOf(node), group: 'Elements', icon: kind === 'screens' ? 'utility:screen' : 'utility:flow',
      type: { type: 'any', collection: false }, inside: kind === 'screens' ? null : 'outputs', onlyInside: 'element',
    }));
  }

  #globals(): Pick[] {
    const user: Pick = { path: '$User', label: 'Running User', note: '$User', group: 'Global Variables', icon: 'utility:user', type: { type: 'record', collection: false, object: 'User' }, inside: 'fields' };
    return [...GLOBALS.filter((g) => flowType(this.body) === 'screen' || g.path !== '$Flow.CurrentStage'), user];
  }

  /** The words for a reference: `Lead from Get Lead > Company`. The reference itself when nothing has that name. */
  labelFor(path: string): string {
    const whole = this.picks.find((p) => p.path === path);
    if (whole) return whole.label;
    const [head, ...rest] = path.split('.');
    const pick = this.picks.find((p) => p.path === head);
    if (!pick || rest.length === 0) return path;
    const words: string[] = [];
    let object = pick.type.object;
    if (pick.inside === 'outputs') {
      const output = this.outputsOf(pick.path).find((o) => o.name === rest[0]);
      if (!output) return `${pick.label} > ${rest.join('.')}`;
      words.push(output.label);
      rest.shift();
      object = output.type.object;
    }
    let at = object ? this.catalog.find(object) : null;
    for (const [i, step] of rest.entries()) {
      const field = i === rest.length - 1 ? at?.byName.get(step.toLowerCase()) : at?.byRelationship.get(step.toLowerCase());
      words.push(field?.label ?? step);
      at = field?.referenceTo?.[0] ? this.catalog.find(field.referenceTo[0]) : null;
    }
    return [pick.label, ...words].join(' > ');
  }

  /** Whether something is only an element, for the questions a condition can ask. */
  isPlainElement = (path: string): boolean => { const e = this.program.elements.get(path); return e !== undefined && ['screens', 'subflows', 'actionCalls', 'assignments', 'decisions', 'recordUpdates', 'recordDeletes'].includes(e.kind); };
  isChoice = (path: string): boolean => this.program.resources.get(path)?.kind === 'choices';
}

export const componentInputs = (name: string): (typeof SCREEN_COMPONENTS)[number] | undefined => SCREEN_COMPONENTS.find((c) => c.name === name);

/** An action that suits only some objects is there for an automation about one of them, or about no object yet. */
export function actionsFor(body: JsonObject, actions: readonly ActionInfo[]): readonly ActionInfo[] {
  const used = objectsUsed(body).filter((o) => o !== 'User');
  return actions.filter((a) => !a.objects || used.length === 0 || a.objects.some((o) => used.includes(o)));
}

/** Every object the automation touches, for the descriptions to load. */
export function objectsUsed(body: JsonObject): readonly string[] {
  const names = new Set<string>(['User']);
  const add = (value: unknown): void => { if (typeof value === 'string' && value) names.add(value); };
  add(startOf(body)['object']);
  for (const { kind, node } of [...elementsOf(body), ...resourcesOf(body)]) {
    for (const key of ['object', 'objectType', 'picklistObject']) add(node[key]);
    if (kind === 'screens') screenFields(node).filter(isLookup).forEach((f) => add(inputText(f, 'objectApiName')));
  }
  return [...names];
}
