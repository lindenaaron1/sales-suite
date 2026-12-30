import { describe, expect, it } from 'vitest';
import type { DescribeView, ListViewsView, RecordView } from '../../../../packages/platform/src/api.js';
import type { Design, FieldDef, JsonObject } from '../../../../packages/platform/src/contracts.js';
import { monthTitle } from '../components/activities';
import { flowInputs } from '../components/misc';
import { adminFilters } from '../components/related';
import { filterText, filterWords, showsNothing, usualTimeline } from '../components/timeline-settings';
import { columnsOf } from '../composers/ActivityForm';
import { addressesIn } from '../composers/addresses';
import type { PathBody } from '../../../../packages/platform/src/page-engine/index.js';
import { CrmError } from '../api/client';
import { fitting } from '../composers/context';
import { errorsOf, partsOfField } from '../fields/draft';
import { mayMail } from '../fields/kinds';
import { celebrates } from '../ui/confetti';
import { logicProblem, logicWith, logicWithout, rowsAtOnce, statusLine } from '../lists/body';
import { groupsOf, slicesOf, sumOf, withTotals } from '../lists/groups';
import { firstList } from '../lists/ListPage';
import { designsOfNewObject } from '../../../../packages/platform/src/records/schema/new-object.js';
import { flowOf, fromKept, linksUnder } from '../nav/links';
import { bodyOfTab, hrefOfTab, tabOfPath } from '../nav/tabs';
import { navItems } from '../shell/NavEditor';
import { placeOf, previewOf } from '../shell/routes';

const design = (name: string, body: object): Design => ({ kind: 'tab', id: name, name, label: name, body, version: 1, activeVersion: 1, locked: false, lockReason: null, ownerId: null, updatedAt: '', updatedBy: '' }) as unknown as Design;
const LEADS = design('standard-Lead', { object: 'Lead' });
const PLANS = design('Plans', { page: 'Plans' });
const HOME = design('standard-home', { component: 'home' });

describe('an e-mail address', () => {
  it('is no link for somebody who wants no e-mail', () => {
    const may = (values: RecordView['values'], path = 'Email'): boolean => mayMail({ values }, path);
    expect([may({}), may({ HasOptedOutOfEmail: false }), may({ 'Contact.HasOptedOutOfEmail': true })]).toEqual([true, true, true]);
    expect([may({ HasOptedOutOfEmail: true }), may({ 'Contact.HasOptedOutOfEmail': true }, 'Contact.Email')]).toEqual([false, false]);
  });
});

describe('addresses', () => {
  const links = linksUnder('/sales');
  it('reads each kind of address', () => {
    const none = new URLSearchParams();
    expect(placeOf('page/home', none)).toEqual({ kind: 'home' });
    expect(placeOf('n/Plans', none)).toEqual({ kind: 'tab', name: 'Plans' });
    expect(placeOf('o/Lead/list', new URLSearchParams('filterName=My_Leads'))).toEqual({ kind: 'list', object: 'Lead', name: 'My_Leads' });
    expect(placeOf('o/Lead/new', none)).toEqual({ kind: 'new', object: 'Lead' });
    expect(placeOf('r/Lead/00QX/view', none)).toEqual({ kind: 'record', object: 'Lead', id: '00QX', edit: false });
    expect(placeOf('r/Lead/00QX/edit', none)).toMatchObject({ kind: 'record', edit: true });
    expect(placeOf('r/Lead/00QX/related/Tasks/view', none)).toEqual({ kind: 'related', object: 'Lead', id: '00QX', name: 'Tasks', from: null });
    expect(placeOf('search', new URLSearchParams('q=ash&object=Lead'))).toEqual({ kind: 'search', q: 'ash', object: 'Lead' });
    expect(placeOf('r/Lead', none)).toEqual({ kind: 'unknown' });
    expect(placeOf('o/%E0%A4%A/list', none)).toMatchObject({ kind: 'list' });
  });
  it('reads what its own links write', () => {
    const at = (href: string) => { const [path = '', query = ''] = href.split('?'); return placeOf(path.replace('/sales/', ''), new URLSearchParams(query)); };
    expect(at(links.record('Lead', '00QX'))).toMatchObject({ kind: 'record', object: 'Lead', id: '00QX' });
    expect(at(links.list('Lead', 'AllOpenLeads'))).toEqual({ kind: 'list', object: 'Lead', name: 'AllOpenLeads' });
    expect(at(links.home())).toEqual({ kind: 'home' });
  });
  it('opens a page of the App Builder that is not active yet', () => {
    expect(previewOf(new URLSearchParams('preview=Lead_Page&version=3'))).toEqual({ page: 'Lead_Page', version: 3 });
    expect(previewOf(new URLSearchParams('preview=Lead_Page&version=x'))).toEqual({ page: 'Lead_Page' });
    expect(previewOf(new URLSearchParams())).toBeNull();
  });
  it('turns an address kept in a design or a formula into its own', () => {
    const objectOf = (id: string) => (id.startsWith('00Q') ? 'Lead' : undefined);
    expect(fromKept(links, '/lightning/n/Plans', objectOf)).toBe('/sales/n/Plans');
    expect(fromKept(links, '/00Q000000000001AAA', objectOf)).toBe(links.record('Lead', '00Q000000000001AAA'));
    expect(fromKept(links, 'https://example.com', objectOf)).toBeNull();
  });
  it('marks the tab a page belongs to', () => {
    const tabs = [HOME, LEADS, PLANS];
    expect(tabOfPath(tabs, links, '/sales/r/Lead/00QX/view')).toBe(LEADS);
    expect(tabOfPath(tabs, links, '/sales/n/Plans')).toBe(PLANS);
    expect(tabOfPath(tabs, links, '/sales/page/home')).toBe(HOME);
    expect(tabOfPath(tabs, links, '/sales/o/Contact/list')).toBeNull();
    expect(tabs.map((t) => hrefOfTab(t, links))).toEqual(['/sales/page/home', links.list('Lead'), '/sales/n/Plans']);
    const outside = (url: string) => hrefOfTab(design('Outside', { url }), links);
    expect(['https://example.com', '/screener', 'tel:+15555550143', 'mailto:a@example.com', '//example.com'].map(outside))
      .toEqual(['https://example.com', '/screener', '/sales/n/Outside', '/sales/n/Outside', '/sales/n/Outside']);
  });
  it('opens the list of a custom object from its tab, also from one kept in the older form', () => {
    const made = designsOfNewObject({ name: 'Meeting__c', label: 'Meeting', pluralLabel: 'Meetings', icon: 'custom:custom22', nameField: { label: 'Meeting Name', type: 'Text' } }, 'a00', 'Meeting_Record_Page').find((d) => d.kind === 'tab')!;
    for (const tab of [design(made.name, made.body), design('Meeting__c', { customObject: true, label: 'Meetings', motif: 'custom:custom22' })]) {
      expect(hrefOfTab(tab, links)).toBe(links.list('Meeting__c'));
      expect(bodyOfTab(tab).icon).toBe('custom:custom22');
      for (const href of [links.list('Meeting__c', 'All'), links.record('Meeting__c', 'a00X')]) expect(tabOfPath([LEADS, tab], links, href.split('?')[0]!)).toBe(tab);
    }
  });
  it('reads the address that starts an automation', () => {
    expect(flowOf('/flow/Review_Lead?launchMode=list&retURL=/lightning/o/Lead/list?filterName=My_Leads')).toEqual({ name: 'Review_Lead', recordId: null, inputs: { launchMode: 'list' }, retURL: '/lightning/o/Lead/list?filterName=My_Leads' });
    expect(flowOf('/flow/Set_Reminder?recordId=00QX')).toEqual({ name: 'Set_Reminder', recordId: '00QX', inputs: {}, retURL: null });
    expect([flowOf('/flow'), flowOf('/lightning/n/Plans'), flowOf('https://example.com/flow/X')]).toEqual([null, null, null]);
  });
  it('opens the calendar from the tab of events, and marks that tab on their lists too', () => {
    const events = design('standard-Event', { object: 'Event' });
    expect(hrefOfTab(events, links)).toBe('/sales/o/Event/home');
    expect(links.calendar({ startDate: '2026-12-22', view: 'day' })).toBe('/sales/o/Event/home?startDate=2026-12-22&view=day');
    for (const href of [links.calendar(), links.list('Event'), links.record('Event', '00UX')]) expect(tabOfPath([LEADS, events], links, href)).toBe(events);
  });
  it('keeps new tabs of the app beside the person\'s own order', () => {
    const app = design('Sales', { tabs: ['a', 'b', 'c'] });
    expect(navItems(app, null, ['a', 'c'])).toEqual([{ tab: 'a' }, { tab: 'c' }]);
    expect(navItems(app, [{ tab: 'x', label: 'Mine' }, { tab: 'b' }], ['a', 'b', 'c', 'x'])).toEqual([{ tab: 'a' }, { tab: 'x', label: 'Mine' }, { tab: 'b' }, { tab: 'c' }]);
    expect(navItems(app, [{ tab: 'c' }, { tab: 'a' }, { tab: 'x' }], ['a', 'b', 'c', 'x']).map((i) => i.tab)).toEqual(['c', 'a', 'b', 'x']);
    expect(navItems(app, [{ tab: 'c' }, { tab: 'a' }], ['a', 'c']).map((i) => i.tab)).toEqual(['c', 'a']);
  });
});

describe('activities', () => {
  it('names the months', () => {
    expect(monthTitle('2026-12', '2026-12-21')).toEqual({ title: 'December • 2026', note: 'This Month' });
    expect(monthTitle('2026-11', '2026-12-21').note).toBe('Last Month');
    expect(monthTitle('2026-01', '2026-12-21').note).toBe('11 Months Ago');
    expect(monthTitle('2025-12', '2026-12-21').note).toBe('1 Year Ago');
    expect(monthTitle('2027-01', '2026-12-21').note).toBeUndefined();
  });
  it('says what the timeline shows', () => {
    const TIMELINE = usualTimeline({ componentName: 'runtime_sales_activities:activityPanel', identifier: 'a', componentInstanceProperties: [], visibilityRule: null });
    expect(filterText(TIMELINE)).toBe('Within 2 months • All activities • All types');
    expect(filterWords({ range: 'last7', mine: true, types: ['call'], newest: true })).toBe('last7,mine,call,newest');
    const voice = { ...TIMELINE, types: ['voice'] } as const;
    expect([filterWords(voice), showsNothing(voice), showsNothing({ ...voice, types: ['voice', 'task'] }), showsNothing(TIMELINE)]).toEqual(['months2', true, false, false]);
  });
  it('takes the fields of a composer from the layout of its action', () => {
    const describe = { fields: [{ name: 'Subject', required: true, createable: true }, { name: 'Done', type: 'boolean', required: true, createable: true }, { name: 'Description', createable: true }] } as unknown as DescribeView;
    const layout: JsonObject = { quickActionLayout: { quickActionLayoutColumns: [{ quickActionLayoutItems: [{ field: 'Subject', uiBehavior: 'Required' }, { emptySpace: true }, { field: 'Attendees', uiBehavior: 'Edit' }, { field: 'Own_Field__c', uiBehavior: 'Readonly' }] }] } };
    expect(columnsOf(layout, describe)).toEqual([[{ field: 'Subject', behavior: 'required' }, { field: 'Attendees', behavior: 'edit' }, { field: 'Own_Field__c', behavior: 'readonly' }]]);
    expect(columnsOf(null, describe)).toEqual([[{ field: 'Subject', behavior: 'required' }]]);
  });
  it('reads e-mail addresses', () => {
    expect(addressesIn('a@example.com; b@example.com')).toEqual({ all: ['a@example.com', 'b@example.com'], wrong: null });
    expect(addressesIn('a@example.com, nobody').wrong).toBe('nobody');
  });
});

describe('list views', () => {
  it('takes a filter out of the logic', () => {
    expect(logicWithout('1 AND (2 OR 3)', 2)).toBe('1 AND 2');
    expect(logicWithout('(1 OR 2) AND NOT 3', 3)).toBe('(1 OR 2)');
    expect(logicWithout('1', 1)).toBeNull();
  });
  it('adds a filter beside the whole logic', () => {
    expect(logicWith('1 OR 2', 3)).toBe('(1 OR 2) AND 3');
    expect(logicWith(null, 1)).toBeNull();
  });
  it('loads every record opened last for their board', () => {
    expect([rowsAtOnce('RecentlyViewed', 'kanban'), rowsAtOnce('RecentlyViewed', 'table'), rowsAtOnce('All', 'kanban')]).toEqual([200, undefined, undefined]);
  });
  it('explains logic that cannot be used', () => {
    expect(logicProblem('1 AND (2 OR 3)', 3)).toBeNull();
    expect(logicProblem('1 AND 4', 3)).toBe('There is no filter 4.');
    expect(logicProblem('1 AND 2', 3)).toBe('The filter logic must include filter 3.');
    expect(logicProblem('(1 AND 2', 2)).toBe('Check the parentheses.');
    expect(logicProblem('1; 2', 2)).toMatch(/^Use only/);
  });
  it('writes the line under the title', () => {
    const describeLead = { fields: [{ name: 'Status', label: 'Lead Status' }] } as unknown as DescribeView;
    const body = { filterScope: 'Everything', filters: [{ field: 'Status', operation: 'equals', value: 'New' }], columns: [] } as unknown as Parameters<typeof statusLine>[0]['body'];
    expect(statusLine({ shown: 50, total: 120, sort: 'Company', body, describe: describeLead, plural: 'Leads', updated: 'a few seconds ago' }))
      .toBe('50+ items • Sorted by Company • Filtered by All leads - Lead Status • Updated a few seconds ago');
  });
  it('groups records in the order of the picklist', () => {
    const field = { name: 'StageName', label: 'Stage', type: 'picklist', picklist: [{ value: 'New', label: 'New' }, { value: 'Won', label: 'Won' }] } as unknown as FieldDef;
    const record = (id: string, stage: string, amount: number) => ({ id, values: { StageName: stage, Amount: amount }, display: {} }) as unknown as RecordView;
    const rows = [record('1', 'Won', 5), record('2', 'Old', 7), record('3', 'Won', 6)];
    expect(groupsOf(rows, field).map((g) => [g.label, g.records.length])).toEqual([['New', 0], ['Won', 2], ['Old', 1]]);
    expect(sumOf(rows, 'Amount')).toBe(18);
  });
  it('counts and adds up every record of a Kanban column, also those without a card', () => {
    const field = { name: 'StageName', label: 'Stage', type: 'picklist', picklist: [{ value: 'New', label: 'New' }, { value: 'Won', label: 'Won' }] } as unknown as FieldDef;
    const cards = groupsOf([{ id: '1', values: { StageName: 'Won', Amount: 5 }, display: {} } as unknown as RecordView], field);
    const told = (whole: Parameters<typeof withTotals>[1]) => withTotals(cards, whole, field, 'Amount').map((g) => [g.label, g.records.length, g.count, g.sum]);
    expect(told(null)).toEqual([['New', 0, 0, 0], ['Won', 1, 1, 5]]);
    const groups = [{ value: 'Won', label: 'Won', count: 300, sum: 900, numbers: 300 }, { value: 'Old', label: 'Old', count: 40, sum: 8, numbers: 2 }];
    expect(told({ groups, rest: { count: 0, sum: 0, numbers: 0 } })).toEqual([['New', 0, 0, 0], ['Won', 1, 300, 900], ['Old', 0, 40, 8]]);
  });
  it('draws the 20 largest values of a field and the others as one', () => {
    const field = { name: 'City', label: 'City', type: 'string' } as unknown as FieldDef;
    const groups = Array.from({ length: 22 }, (_, i) => ({ value: i === 0 ? '' : `Town ${i}`, label: i === 0 ? '' : `Town ${i}`, count: 100 - i, sum: 10, numbers: 2 }));
    const slices = slicesOf({ groups, rest: { count: 1, sum: 20, numbers: 1 } }, field, 'Count');
    expect([slices.length, slices[0]!.name, slices.at(-1)]).toEqual([21, 'Not specified', { name: 'Other', value: 80 + 79 + 1 }]);
    expect(slicesOf({ groups, rest: { count: 1, sum: 20, numbers: 1 } }, field, 'Average').at(-1)).toEqual({ name: 'Other', value: 8 });
  });
  it('opens the asked, the pinned or the recent list', () => {
    const views = { pinned: 'B', lists: [{ name: 'A' }, { name: 'B' }, { name: 'RecentlyViewedLeads' }] } as unknown as ListViewsView;
    expect([firstList(views, 'A'), firstList(views, 'gone'), firstList({ ...views, pinned: null }, null)]).toEqual(['A', 'B', 'RecentlyViewedLeads']);
    // A new installation: nothing was opened yet, and the sample lead has to be seen.
    const fresh = { pinned: null, lists: ['NewThisWeek', 'RecentlyViewedLeads', 'AllOpenLeads', 'AllLeads'].map((n) => ({ name: n })) } as unknown as ListViewsView;
    expect([firstList(fresh, null, false), firstList({ ...fresh, pinned: 'AllOpenLeads' }, null, false), firstList(fresh, 'NewThisWeek', false)]).toEqual(['AllLeads', 'AllOpenLeads', 'NewThisWeek']);
    const only = (...names: string[]) => firstList({ pinned: null, lists: names.map((n) => ({ name: n })) } as unknown as ListViewsView, null, false);
    expect([only('CompletedTasks', 'OpenTasks', 'RecentlyViewedTasks'), only('RecentlyViewed', 'Mine'), only('RecentlyViewed'), only()]).toEqual(['OpenTasks', 'Mine', 'RecentlyViewed', null]);
  });
});

describe('confetti', () => {
  const step = (picklistValueName: string, celebrate: boolean) => ({ picklistValueName, celebrate, fieldNames: [], info: '' });
  const path = (more: object = {}) => ({ active: true, celebrations: true, celebrationFrequency: 'Sometimes', picklistField: 'StageName', pathAssistantSteps: [step('Closed Won', true), step('Closed Lost', false)], ...more }) as unknown as PathBody;
  it('falls only for a celebrated step of an active path, as often as the path says', () => {
    expect([celebrates(path(), 'Closed Won', 0.3), celebrates(path(), 'Closed Won', 0.5), celebrates(path({ celebrationFrequency: 'Always' }), 'Closed Won', 0.99)]).toEqual([true, false, true]);
    expect([celebrates(path(), 'Closed Lost', 0), celebrates(path({ active: false }), 'Closed Won', 0), celebrates(path({ celebrations: false }), 'Closed Won', 0), celebrates(null, 'Closed Won', 0)]).toEqual([false, false, false, false]);
  });
});

describe('a refused save', () => {
  it('says at the top what is wrong with a field that is not on the page', () => {
    const refused = new CrmError(422, 'Not saved.', [{ field: 'City', message: 'Too long.' }, { field: 'Website', message: 'Not an address.' }] as unknown as CrmError['errors']);
    expect(errorsOf(refused, new Set(['City']))).toMatchObject({ fields: { City: 'Too long.' }, page: ['Not an address.'] });
    const needed = new CrmError(422, 'Not saved.', [{ field: 'Serial__c', message: 'Complete this field.', code: 'REQUIRED_FIELD_MISSING' }] as unknown as CrmError['errors']);
    expect(errorsOf(needed, new Set(), { fields: [{ name: 'Serial__c', label: 'Serial Number' }] }).page).toEqual(['Serial Number: Complete this field.']);
  });
  it('shows a place as its two numbers', () => {
    expect(partsOfField({ name: 'Office__c', type: 'location' })).toEqual(['Office__Latitude__s', 'Office__Longitude__s']);
  });
});

describe('the windows at the bottom of the page', () => {
  const open = (...ids: string[]) => ids.map((id) => ({ id, state: 'open' as const }));
  const shown = (items: ReturnType<typeof fitting>): string[] => items.filter((i) => i.state === 'open').map((i) => i.id);
  it('stand side by side as far as they fit; the oldest wait', () => {
    const all = open('a', 'b', 'c');
    expect(fitting(all, 1920)).toBe(all);
    expect(shown(fitting(all, 1249))).toEqual(['b', 'c']);
    expect(shown(fitting(all, 1249, 'a'))).toEqual(['a', 'c']);
    expect(shown(fitting(all, 300))).toEqual(['c']);
    expect(fitting(all, 300)).toHaveLength(3);
  });
});

describe('settings of components', () => {
  it('hands a flow its values from the record', () => {
    expect(flowInputs(['recordId={!Record.Id}', 'city={!Record.City}', 'quick=true', 'broken'], { id: '00QX', values: { City: 'Springfield' } })).toEqual({ recordId: '00QX', city: 'Springfield', quick: true });
  });
  it('reads the filters of a related list', () => {
    expect(adminFilters([])).toEqual([]);
  });
});
