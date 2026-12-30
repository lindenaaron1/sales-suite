import type { DesignKind, Json, JsonObject } from '../contracts.js';
import { componentNamed } from '../page-engine/catalogue/index.js';

/** The ready related lists, by the objects whose fields they show. The history lists show no fields of an object. */
const STANDARD_LISTS: Readonly<Record<string, readonly string[]>> = {
  RelatedActivityList: ['Task', 'Event'], RelatedHistoryList: ['Task', 'Event'],
  RelatedFileList: ['ContentDocumentLink'], RelatedActivityAttachmentList: ['ContentDocumentLink'],
  RelatedNoteList: ['Note'], RelatedContactRoleList: ['OpportunityContactRole'],
};

/** The objects a related list shows: `Contact.AccountId` shows contacts. */
export function relatedListObjects(list: string): readonly string[] {
  if (list.includes('.')) return [list.slice(0, list.indexOf('.'))];
  return STANDARD_LISTS[list] ?? (list.startsWith('RelatedEventAttendee') ? ['EventRelation'] : []);
}

function nearest(parents: readonly JsonObject[], key: string): string | null {
  for (let i = parents.length - 1; i >= 0; i--) {
    const value = parents[i]![key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
}

/**
 * The objects a field named at this place belongs to; `own` is the design's own. A report's columns start at its report
 * type, which can change without the report: they are kept as `reportType:<name>`, a dashboard's as `report:<name>`, and
 * followed when somebody asks (see report-objects.ts).
 */
export function fieldObjects(kind: DesignKind, own: string | null, key: string, parents: readonly JsonObject[]): readonly (string | null)[] {
  if (kind === 'layout') {
    const list = nearest(parents, 'relatedList');
    return list === null ? [own] : relatedListObjects(list);
  }
  if (kind === 'report') {
    const crossed = key === 'primaryTableColumn' ? null : nearest(parents, 'relatedTable');
    if (crossed) return [crossed];
    const type = nearest(parents, 'reportType');
    return [type && `reportType:${type}`];
  }
  if (kind === 'dashboard') {
    const report = nearest(parents, 'report');
    return [report && `report:${report}`];
  }
  if (kind === 'reportType' && key === 'field') return [nearest(parents, 'object') ?? own];
  // An action that makes a record names the fields of what it makes; its formulas read the record it stands on.
  if (kind === 'quickAction' && (key === 'field' || key === 'targetParentField') && parents[0]?.['type'] !== 'Update') {
    const made = parents[0]?.['targetObject'];
    return [typeof made === 'string' && made !== '' ? made : own];
  }
  return [own];
}

/** The object whose fields a component's setting lists, when that is not the page's own: the opportunity's lead panel lists lead fields. */
export function listedObject(parents: readonly JsonObject[], property: string): string | null {
  const component = nearest(parents, 'componentName');
  return (component && componentNamed(component)?.properties.find((p) => p.name === property)?.object) || null;
}

/** The setting of a page component, from anywhere inside that component. */
export function siblingProperty(parents: readonly JsonObject[], name: string): string | null {
  for (let i = parents.length - 1; i >= 0; i--) {
    const properties: Json | undefined = parents[i]!['componentInstanceProperties'];
    if (!Array.isArray(properties)) continue;
    const found = properties.find((p) => typeof p === 'object' && p !== null && !Array.isArray(p) && p['name'] === name) as JsonObject | undefined;
    return typeof found?.['value'] === 'string' ? found['value'] : null;
  }
  return null;
}
