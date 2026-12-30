import type { IconName } from '../../ui';
import type { DesignKind, DesignRef, PageBody } from '../engine';
import { settingPage } from '../engine';
import { pathTo } from '../frame/routes';

/** The API name that follows from a label: `Lead page (new)` gives `Lead_page_new`. */
export function apiNameFrom(label: string): string {
  const name = label.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (/^\d/.test(name) ? `X${name}` : name).slice(0, 80).replace(/_+$/, '');
}

/** What is wrong with an API name; null when it is right. */
export function apiNameProblem(name: string): string | null {
  if (name.trim() === '') return 'Complete this field.';
  if (name.length > 80) return 'The API name can be at most 80 characters long.';
  if (name === 'new') return 'The API name "new" is used by the App Builder itself. Choose another one, for example "New".';
  if (/^[A-Za-z](?:[A-Za-z0-9]|_(?!_))*$/.test(name) && !name.endsWith('_')) return null;
  return 'The API name can only contain underscores and alphanumeric characters. It must be unique, begin with a letter, not include spaces, not end with an underscore, and not contain two consecutive underscores.';
}

/** The name without the object in front: `Lead.Lead Layout` gives `Lead Layout`. */
export const partName = (name: string): string => name.slice(name.indexOf('.') + 1);
export const objectOf = (name: string): string | null => (name.includes('.') ? name.slice(0, name.indexOf('.')) : null);

/** What a list of deleted designs says about the end of its entries. */
export const ERASED_LATER = 'After 15 days they are erased by themselves, except what your AI deleted.';
export const erasedAt = (expiresAt: string | null, moment: (at: string) => string): string => (expiresAt === null ? 'Never by itself' : moment(expiresAt));

interface KindInfo {
  readonly one: string;
  readonly many: string;
  readonly icon: IconName;
  /** Where one opens in the Builder; null when it is changed together with something else. */
  readonly open: (name: string) => string | null;
}
const nowhere = (): null => null;
const ofObject = (section: string) => (name: string): string => pathTo('objects', objectOf(name) ?? name, section, partName(name));

export const KINDS: Readonly<Record<DesignKind, KindInfo>> = {
  object: { one: 'Object', many: 'Objects', icon: 'standard:entity', open: (n) => pathTo('objects', n) },
  field: { one: 'Field', many: 'Fields', icon: 'standard:textbox', open: ofObject('fields') },
  validationRule: { one: 'Validation Rule', many: 'Validation Rules', icon: 'standard:approval', open: ofObject('validation-rules') },
  layout: { one: 'Page Layout', many: 'Page Layouts', icon: 'standard:record_update', open: ofObject('page-layouts') },
  compactLayout: { one: 'Compact Layout', many: 'Compact Layouts', icon: 'standard:record', open: ofObject('compact-layouts') },
  searchLayout: { one: 'Search Layout', many: 'Search Layouts', icon: 'standard:search', open: ofObject('search-layouts') },
  listViewButtons: { one: 'List View Button Layout', many: 'List View Button Layouts', icon: 'standard:radio_button', open: ofObject('list-view-buttons') },
  quickAction: { one: 'Action', many: 'Actions', icon: 'standard:quick_text', open: ofObject('actions') },
  button: { one: 'Button or Link', many: 'Buttons and Links', icon: 'standard:link', open: ofObject('buttons') },
  path: { one: 'Path', many: 'Paths', icon: 'standard:sales_path', open: (n) => pathTo('objects', objectOf(n) ?? n, 'path') },
  globalValueSet: { one: 'Picklist Value Set', many: 'Picklist Value Sets', icon: 'standard:picklist_type', open: nowhere },
  page: { one: 'Page', many: 'Pages', icon: 'standard:lightning_component', open: (n) => pathTo('pages', n) },
  pageAssignment: { one: 'Page Assignment', many: 'Page Assignments', icon: 'standard:assignment', open: nowhere },
  listView: { one: 'List View', many: 'List Views', icon: 'standard:lead_list', open: (n) => pathTo('list-views', objectOf(n) ?? n, partName(n)) },
  flow: { one: 'Automation', many: 'Automations', icon: 'standard:flow', open: (n) => pathTo('automations', n) },
  reportType: { one: 'Report Type', many: 'Report Types', icon: 'standard:report_type', open: nowhere },
  reportFolder: { one: 'Report Folder', many: 'Report Folders', icon: 'standard:folder', open: nowhere },
  report: { one: 'Report', many: 'Reports', icon: 'standard:report', open: (n) => pathTo('reports', 'report', n) },
  dashboardFolder: { one: 'Dashboard Folder', many: 'Dashboard Folders', icon: 'standard:folder', open: nowhere },
  dashboard: { one: 'Dashboard', many: 'Dashboards', icon: 'standard:dashboard', open: (n) => pathTo('reports', 'dashboard', n) },
  app: { one: 'App', many: 'Apps', icon: 'standard:app', open: (n) => pathTo('apps', n) },
  tab: { one: 'Tab', many: 'Tabs', icon: 'standard:apps', open: (n) => pathTo('apps', 'tab', n) },
  text: { one: 'Text', many: 'Texts', icon: 'standard:text', open: (n) => pathTo('texts', 'text', n) },
  emailTemplate: { one: 'Email Template', many: 'Email Templates', icon: 'standard:email', open: (n) => pathTo('texts', 'template', n) },
  setting: { one: 'Setting', many: 'Settings', icon: 'standard:settings', open: (n) => { const own = settingPage(n); return own ? pathTo('objects', own.object, own.page) : pathTo('texts', 'setting', n); } },
};

/** Two layouts of one object with the same words can't be told apart where one is chosen. */
export const layoutNameTaken = (label: string, others: readonly { readonly label: string }[]): string | null =>
  (others.some((l) => l.label.trim().toLowerCase() === label.trim().toLowerCase()) ? `There is already a page layout named "${label.trim()}".` : null);

export const openPath = (ref: DesignRef): string | null => KINDS[ref.kind].open(ref.name);

export const PAGE_TYPES: Readonly<Record<PageBody['type'], string>> = { RecordPage: 'Record Page', HomePage: 'Home Page', AppPage: 'App Page' };
