import type { DesignKind, Json, JsonObject } from '../contracts.js';
import type { DatabaseTx } from '../db/database.js';
import { pageDetails, readPage, type PartNames } from '../page-engine/index.js';
import { diffBodies, isObject, itemName, keyWords, shownParts, type Voice } from './diff.js';
import { FIELD_KEYS, FORMULA_KEYS, objectOf, TARGET_KEYS } from './references.js';
import type { BodyChange } from './types.js';

/** Levels of a body that only hold the next one. */
const SILENT: ReadonlySet<string> = new Set([
  'valueSetDefinition', 'dashboardComponent', 'stringValue', 'numberValue', 'booleanValue', 'dateValue', 'dateTimeValue', 'elementReference', 'layoutItems', 'platformActionListItems', 'criteriaItems', 'quickActionLayoutItems', 'quickActionLayoutColumns', 'customValue',
]);

const KEY_WORDS: Readonly<Record<string, string>> = {
  masterLabel: 'Label', fullName: 'Name', valueSet: 'Values', valueSetName: 'Shared list of values', layoutSections: 'Sections', layoutColumns: 'Columns', platformActionList: 'Actions',
  quickActionLayout: 'Fields', dashboardGridComponents: 'Widgets', groupingsDown: 'Row groups', groupingsAcross: 'Column groups', inlineHelpText: 'Help text', referenceTo: 'Related to',
  inputAssignments: 'Values to set', doesRequireRecordChangedToMeetCriteria: 'Only when the record starts to meet the conditions', locationX: 'Place from the left', locationY: 'Place from the top',
  compactLayoutAssignment: 'Compact layout', layoutAssignment: 'Page layout', sobjectType: 'Object', baseObject: 'Object', scale: 'Decimal places', precision: 'Digits in all', deleteConstraint: 'When the other record is deleted',
  columnIndex: 'Column', rowIndex: 'Row', colSpan: 'Width', rowSpan: 'Height', pathAssistantSteps: 'Steps', picklistValueName: 'Step', info: 'Guidance', fieldNames: 'Key fields',
  connector: 'Next', targetReference: 'Goes to', chartSummary: 'Shows', chartSummaries: 'Shows', literalValue: 'Value', mapping: 'Copied', shown: 'Fields shown', matches: 'Compared', recordCreates: 'New records', recordUpdates: 'Changed records', recordLookups: 'Records looked up', recordDeletes: 'Deleted records', operation: 'Condition', mapsTo: 'Goes to', formulaTreatBlanksAs: 'Blank fields count as', trackHistory: 'Keep the history',
};

/** What stands under these was written by a person and is shown as it is. */
const OWN_WORDS: ReadonlySet<string> = new Set([
  'label', 'masterLabel', 'pluralLabel', 'title', 'subtitle', 'header', 'footer', 'description', 'text', 'fieldText', 'helpText', 'inlineHelpText', 'info', 'errorMessage', 'stringValue', 'value',
  'literalValue', 'valueName', 'fullName', 'startsWith', 'relationshipLabel', 'interviewLabel', 'displayFormat', 'elementReference', 'targetReference', 'assignToReference', 'category', 'stage', 'body', 'subject', 'html',
]);

/** Names inside the program, and where things stand on a canvas: nothing to say about a part that came or went as a whole. */
const LEFT_OUT: ReadonlySet<string> = new Set(['locationX', 'locationY', 'columnIndex', 'rowIndex', 'colSpan', 'rowSpan', 'sortOrder', 'actionType', 'keyPrefix', 'uiType', 'custom']);

const CHOICES: Readonly<Record<string, string>> = { Readonly: 'Read-only', Asc: 'Ascending', Desc: 'Descending', RowCount: 'Number of records', LogACall: 'Log a Call' };

/** Lists that hang on a record without a lookup of their own. */
const STANDARD_LISTS: Readonly<Record<string, string>> = {
  RelatedNoteList: 'Notes & Attachments', RelatedEntityHistoryList: 'History', RelatedActivityList: 'Open Activities', RelatedHistoryList: 'Activity History', RelatedContactRoleList: 'Contact Roles',
  RelatedFileList: 'Files', RelatedActivityAttachmentList: 'Attachments', RelatedOpportunityHistoryList: 'Stage History', RelatedEventAttendeeAccept: 'Guests who accepted',
  RelatedEventAttendeeDecline: 'Guests who declined', RelatedEventAttendeeNotDecided: 'Guests without an answer',
};

const STANDARD_TABS: Readonly<Record<string, string>> = { home: 'Home', report: 'Reports', dashboard: 'Dashboards' };

/** The name a person knows for a design; null when there is none under this name. */
type Labels = (kind: DesignKind, name: string) => { readonly label: string; readonly plural: string | null } | null;

/** `Boat_Length__c` as "Boat Length", `OwnerId` as "Owner". */
const readable = (name: string): string => {
  const last = name.replace(/__[cr]$/, '').replace(/(?<=[a-z])Id$/, '');
  return name.endsWith('__c') || name.includes('_') ? last.replaceAll('_', ' ') : keyWords(last);
};

const RANGES: Readonly<Record<string, string>> = {
  AGO: '', LAST: 'Last', THIS: 'This', NEXT: 'Next', CURRENT: 'This', CUR: 'This', PREV: 'Last', CURNEXT: 'This and the next', CURPREV: 'This and the last', PREVCUR: 'The last and this', LASTTHIS: 'The last and this', THISNEXT: 'This and the next',
};
const UNITS: Readonly<Record<string, string>> = { WEEK: 'week', MONTH: 'month', Q: 'quarter', Y: 'year', FY: 'year' };

/** The date range of a report: `CURNEXTQ` as "This and the next quarter", `LAST7` as "Last 7 days". */
function rangeWords(range: string): string {
  const [, first = '', count = '', unit = ''] = /^(AGO|LASTTHIS|LAST|THISNEXT|THIS|NEXT|CURRENT|CURNEXT|CURPREV|CUR|PREVCUR|PREV)(\d*)(WEEK|MONTH|Q|FY|Y)?$/.exec(range) ?? [];
  if (!first) return keyWords(range.toLowerCase());
  const [many, one] = [Number(count) > 1, UNITS[unit] ?? (Number(count) > 6 ? 'day' : 'quarter')];
  if (first === 'AGO') return `${count} ${one}s ago`;
  return [RANGES[first], many ? count : '', many ? `${one}s` : one].filter(Boolean).join(' ');
}

/** A choice as it is kept, such as `greaterOrEqual`, `RowCount` or `INTERVAL_TODAY`. */
function choiceWords(value: string): string {
  if (CHOICES[value]) return CHOICES[value];
  if (value.startsWith('INTERVAL_')) return rangeWords(value.slice(9));
  if (/^[A-Z]+(_[A-Z\d]+)+$/.test(value)) return keyWords(value.toLowerCase());
  return /^[A-Za-z]+$/.test(value) && /[a-z][A-Z]/.test(value) ? keyWords(value) : value;
}

function namesFrom(labels: Labels, own: string | null): PartNames {
  const field = (path: string, object: string | null = own): string => {
    const clean = path.replace(/^\$?Record\./, '').replace('$', '.');
    const found = (object && labels('field', `${object}.${clean}`)) || (clean.includes('.') && labels('field', clean)) || null;
    if (found) return found.label;
    const steps = clean.split('.');
    // A report writes the object in front of its own field.
    return (steps.length > 1 && labels('object', steps[0]!) ? steps.slice(1) : steps).map(readable).join(' > ');
  };
  const design = (kind: DesignKind, name: string): string => {
    if (kind === 'tab') return tab(name);
    const alone = !name.includes('.');
    // Actions such as Log a Call belong to tasks and stand on the pages of every object.
    const found = (own && alone && labels(kind, `${own}.${name}`)) || labels(kind, name) || (kind === 'quickAction' && alone && labels(kind, `Task.${name}`));
    return found ? found.label : readable(name.split('.').at(-1)!);
  };
  const objects = (name: string): string => { const found = labels('object', name); return found?.plural ?? found?.label ?? readable(name); };
  const tab = (name: string): string => {
    const standard = /^standard-(.+)$/i.exec(name)?.[1];
    if (standard) return STANDARD_TABS[standard.toLowerCase()] ?? objects(standard);
    return labels('tab', name)?.label ?? objects(name);
  };
  return { field, design, list: (name) => STANDARD_LISTS[name] ?? (name.includes('.') ? objects(name.split('.')[0]!) : readable(name)) };
}

function voiceOf(names: PartNames): Voice {
  const word = (value: string, key: string): string => {
    // The default of a checkbox, as its own page says it.
    if (key === 'defaultValue' && /^(true|false)$/i.test(value)) return /^true$/i.test(value) ? 'Checked' : 'Unchecked';
    if (FORMULA_KEYS.has(key) || OWN_WORDS.has(key)) return value;
    if (key === 'icon') return keyWords(value.slice(value.indexOf(':') + 1));
    if ((key === 'mapsTo' || key === 'shown' || key === 'matches') && value.includes('.')) return `${names.design('object', value.split('.')[0]!)}: ${names.field(value.slice(value.indexOf('.') + 1), value.split('.')[0]!)}`;
    if (key === 'relationship' || key === 'relationshipName') return readable(value);
    if (key === 'relatedList') return names.list(value);
    if (FIELD_KEYS.has(key)) return names.field(value);
    const kind = TARGET_KEYS[key];
    return kind ? names.design(kind, value) : choiceWords(value);
  };

  const whole = (value: Json | undefined, key: string): string => {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return word(value, key);
    if (Array.isArray(value)) return value.map((v) => whole(v, key)).filter(Boolean).join(value.some(isObject) ? '; ' : ', ');
    const { field, column, operator, operation, value: against, aggregate, mapsTo, behavior } = value;
    const [compared, named] = [operator ?? operation, field ?? column];
    // One condition: "City equals Ashton". One sum: "Average of Amount". One value to set: "Priority: High".
    if (typeof aggregate === 'string') return typeof named === 'string' ? `${choiceWords(aggregate)} of ${names.field(named)}` : choiceWords(aggregate);
    if (typeof named === 'string') {
      const label = names.field(named);
      if (typeof compared === 'string') return [label, keyWords(compared).toLowerCase(), whole(against, 'value')].filter(Boolean).join(' ');
      if (typeof mapsTo === 'string') return `${label} to ${word(mapsTo, 'mapsTo')}`;
      if (typeof behavior === 'string') return behavior === 'Edit' ? label : `${label}, ${choiceWords(behavior).toLowerCase()}`;
      const set = whole(against ?? value['literalValue'], 'value');
      if (set !== '') return `${label}: ${set}`;
    }
    if (typeof value['actionName'] === 'string') return names.design('quickAction', value['actionName']);
    const hasLabel = typeof value['label'] === 'string' && value['label'] !== '';
    const said = Object.entries(value).filter(([k]) => !LEFT_OUT.has(k) && !(hasLabel && ['name', 'fullName', 'valueName'].includes(k)))
      .map(([k, v]) => [voice.key(k, v), v === false ? '' : whole(v, k)] as const).filter(([, text]) => text !== '');
    return said.map(([label, text]) => (label === null ? text : `${label}: ${text}`)).join(', ');
  };

  const voice: Voice = {
    // `value` holds a list or a wrapped value more often than one of its own.
    key: (key, value) => (SILENT.has(key) || (key === 'value' && typeof value === 'object') ? null : KEY_WORDS[key] ?? keyWords(key)),
    item: (name, item, key) => {
      if (!isObject(item)) return word(name, key);
      const inner = isObject(item['dashboardComponent']) ? item['dashboardComponent'] : item;
      for (const k of ['label', 'masterLabel', 'title', 'header']) if (typeof inner[k] === 'string' && inner[k] !== '') return inner[k];
      if (typeof item['column'] === 'string') return names.field(item['column']);
      const under = Object.keys(item).find((k) => item[k] === name) ?? key;
      return word(name, under);
    },
    nth: (index, item, key) => {
      if (key === 'layoutColumns' || key === 'quickActionLayoutColumns') return `Column ${index + 1}`;
      const widget = isObject(item) && isObject(item['dashboardComponent']) ? item['dashboardComponent'] : null;
      if (widget) return whole(widget['title'] || widget['header'] || widget['report'], widget['title'] || widget['header'] ? 'title' : 'report') || `Number ${index + 1}`;
      const name = itemName(item);
      return name === null ? `Number ${index + 1}` : voice.item(name, item, key);
    },
    text: (value, key) => { const text = whole(value, key); return text === '' ? null : text; },
  };
  return voice;
}

export interface ChangeWords {
  readonly changes: readonly BodyChange[];
  readonly names: PartNames;
}

/** What differs between two versions of a design, in the words of the App Builder: no internal name and no code. */
export async function changesInWords(db: DatabaseTx, design: { readonly kind: DesignKind; readonly name: string }, before: JsonObject, after: JsonObject): Promise<ChangeWords> {
  const own = objectOf(design.kind, design.name, after) ?? (isObject(after['start']) && typeof after['start']['object'] === 'string' ? after['start']['object'] : null);
  const say = (names: PartNames): readonly BodyChange[] => {
    if (design.kind === 'page') {
      try {
        return pageDetails(readPage(before), readPage(after), names).map((c) => ({ ...c, ...shownParts(c.before, c.after) }));
      } catch {
        // A page put together so oddly that it can't be read is saved all the same.
      }
    }
    return diffBodies(before, after, voiceOf(names));
  };
  // Once to hear which names it asks for, and once with their labels.
  const asked = new Set<string>();
  say(namesFrom((kind, name) => { asked.add(`${kind}:${name.toLowerCase()}`); return null; }, own));
  const { rows } = asked.size === 0 ? { rows: [] } : await db.query<{ id: string; label: string; plural: string | null }>(
    `SELECT d.kind || ':' || lower(d.name) AS id, d.label, v.body->>'pluralLabel' AS plural
     FROM crm_designs d JOIN crm_design_versions v ON v.design_id = d.id AND v.version = d.version
     WHERE d.deleted_at IS NULL AND d.kind || ':' || lower(d.name) = ANY($1::text[])`, [[...asked]]);
  const found = new Map(rows.map((r) => [r.id, r]));
  const names = namesFrom((kind, name) => found.get(`${kind}:${name.toLowerCase()}`) ?? null, own);
  return { changes: say(names), names };
}
