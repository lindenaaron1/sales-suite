import type { JsonObject } from '../../contracts.js';
import type { SaveDesign } from '../../design-store/types.js';

export interface NewObject {
  /** `Client_Meeting__c` */
  readonly name: string;
  readonly label: string;
  readonly pluralLabel: string;
  readonly description?: string;
  /** `custom:custom22` */
  readonly icon?: string;
  readonly nameField: { readonly label: string; readonly type: 'Text' } | { readonly label: string; readonly type: 'AutoNumber'; readonly displayFormat: string; readonly startingNumber?: number };
  readonly allowActivities?: boolean;
  readonly trackHistory?: boolean;
  readonly searchable?: boolean;
}

/** The first free prefix of the custom range `a00` to `aZZ`. */
export function nextKeyPrefix(taken: ReadonlySet<string>): string {
  const letters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  for (const b of letters) for (const c of letters) if (!taken.has(`a${b}${c}`)) return `a${b}${c}`;
  throw new Error('There is no key prefix left for a new object.');
}

/** What is made along with a custom object: its page layout, its lists "All" and "Recently Viewed", its record page, its tab and its report type. */
export function designsOfNewObject(object: NewObject, keyPrefix: string, pageName: string): (Omit<SaveDesign, 'baseVersion'>)[] {
  const { name, label, pluralLabel, nameField } = object;
  const body: JsonObject = {
    label, pluralLabel, description: object.description ?? null, keyPrefix, icon: object.icon ?? 'custom:custom1', deploymentStatus: 'Deployed', sharingModel: 'ReadWrite',
    layoutAssignment: `${label} Layout`, enableActivities: object.allowActivities ?? false, enableHistory: object.trackHistory ?? false, enableSearch: object.searchable ?? true, enableReports: true,
    nameField: { label: nameField.label, type: nameField.type, ...(nameField.type === 'AutoNumber' && { displayFormat: nameField.displayFormat, startingNumber: nameField.startingNumber ?? 1 }) },
  };
  return [
    { kind: 'object', name, label, body },
    { kind: 'layout', name: `${name}.${label} Layout`, label: `${label} Layout`, body: layout(nameField.type === 'AutoNumber') },
    { kind: 'listView', name: `${name}.All`, label: 'All', body: { fullName: 'All', label: 'All', columns: ['Name'], filterScope: 'Everything', filters: [], booleanFilter: null, sortField: 'Name', sortOrder: 'Asc' } },
    { kind: 'listView', name: `${name}.RecentlyViewed`, label: 'Recently Viewed', body: { fullName: 'RecentlyViewed', label: 'Recently Viewed', columns: ['Name'], filterScope: 'RecentlyViewed', filters: [], booleanFilter: null } },
    { kind: 'page', name: pageName, label: `${label} Record Page`, body: recordPage(name, `${label} Record Page`, object.allowActivities === true), activate: true },
    { kind: 'tab', name, label: pluralLabel, body: { customObject: true, object: name, label: pluralLabel, icon: object.icon ?? 'custom:custom1', description: null } },
    { kind: 'reportType', name, label: pluralLabel, body: { label: pluralLabel, category: 'Other Reports', baseObject: name, deployed: true } },
  ];
}

function layout(autoNumber: boolean): JsonObject {
  const item = (field: string, behavior: string): JsonObject => ({ field, behavior, emptySpace: null });
  const section = (label: string, left: JsonObject[], right: JsonObject[]): JsonObject => ({
    label, customLabel: true, detailHeading: true, editHeading: true, style: 'TwoColumnsTopToBottom', layoutColumns: [{ layoutItems: left }, { layoutItems: right }],
  });
  return {
    layoutSections: [
      section('Information', [item('Name', autoNumber ? 'Readonly' : 'Required')], [item('OwnerId', 'Edit')]),
      section('System Information', [item('CreatedById', 'Readonly')], [item('LastModifiedById', 'Readonly')]),
    ],
    relatedLists: [], customButtons: [], excludeButtons: [], platformActionList: null,
  };
}

function recordPage(object: string, label: string, activities: boolean): JsonObject {
  const component = (componentName: string): JsonObject => ({
    componentInstance: { componentName, identifier: componentName.replace(':', '_'), componentInstanceProperties: [], visibilityRule: null }, fieldInstance: null,
  });
  const region = (name: string, ...components: string[]): JsonObject => ({ name, type: 'Region', itemInstances: components.map(component) });
  return {
    type: 'RecordPage', sobjectType: object, masterLabel: label, description: null, template: { name: 'flexipage:recordHomeTemplateDesktop' },
    flexiPageRegions: [region('header', 'force:highlightsPanel'), region('main', 'force:detailPanel'), region('sidebar', ...(activities ? ['runtime_sales_activities:activityPanel'] : []), 'force:relatedListContainer')],
  };
}
