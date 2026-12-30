import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allRoutes } from '../../src/server/routes/index.js';
import { teamWorld, type As, type TeamWorld } from './world.js';

/**
 * Names say something too: `Layoffs__c` does. An object that a role doesn't see, a field that is hidden from it and an app that is
 * not on for the person are named by no route, to the person or to their AI program.
 */
let world: TeamWorld;
let ada: As, a1: As;
let since = 0;
let account = '';
const D = '/builder/designs';
/** Everything of the closed things has this word in its name or its label. */
const WORD = /Zebra/;
const NUMBERS = {
  title: 'Numbers', folder: 'Sales_Dashboards', dashboardType: 'LoggedInUser', gridColumns: 12,
  dashboardGridComponents: [{ columnIndex: 0, rowIndex: 0, colSpan: 3, rowSpan: 4, dashboardComponent: { title: 'Counted', componentType: 'Metric', report: 'Quiet_Report', chartSummary: { aggregate: 'RowCount' } } }],
};

beforeAll(async () => {
  world = await teamWorld();
  [ada, a1] = [world.as('ada'), world.as('a1')];
  since = (await ada.good('GET', '/changes')).version;
  const field = (object: string, name: string, body: object) => ada.good('POST', `/builder/fields/${object}`, { name: `${name}__c`, label: name.replaceAll('_', ' '), body: { label: name.replaceAll('_', ' '), type: 'Text', length: 40, ...body } });
  await ada.good('POST', '/builder/objects', { name: 'Zebra_Layoffs__c', label: 'Zebra Layoff', pluralLabel: 'Zebra Layoffs', nameField: { type: 'Text', label: 'Zebra Name' } });
  await field('Zebra_Layoffs__c', 'Zebra_Severance', {});
  await field('Zebra_Layoffs__c', 'Zebra_Account', { type: 'Lookup', length: undefined, referenceTo: 'Account', relationshipName: 'Zebra_Layoffs' });
  await field('Account', 'Zebra_Rating', { access: { rep: 'hidden' } });
  await field('Account', 'Linked_To', { type: 'Lookup', length: undefined, referenceTo: 'Zebra_Layoffs__c', relationshipName: 'Accounts_Linked' });
  await field('Account', 'Open_Field', {});
  await ada.good('POST', D, { kind: 'app', name: 'Zebra_Board', label: 'Zebra Board', body: { label: 'Zebra Board', navType: 'Standard', uiType: 'Lightning', formFactors: ['Large'], tabs: ['Zebra_Layoffs__c'] } });
  await ada.good('POST', D, { kind: 'report', name: 'Zebra_Report', label: 'Zebra Report', body: { name: 'Zebra Report', format: 'Tabular', reportType: 'Zebra_Layoffs__c', showDetails: true, columns: [{ field: 'Name' }] } });
  await ada.good('POST', D, { kind: 'listView', name: 'Zebra_Layoffs__c.Zebra_List', label: 'Zebra List', body: { fullName: 'Zebra_List', label: 'Zebra List', columns: ['Name'], filterScope: 'Everything' } });
  await ada.good('POST', D, { kind: 'button', name: 'Zebra_Layoffs__c.Zebra_Press', label: 'Zebra Press', body: { masterLabel: 'Zebra Press', displayType: 'button', linkType: 'url', openType: 'replace', url: 'https://example.com/' } });
  const hidden = [{ field: 'Name' }, { field: 'Zebra_Rating__c' }];
  for (const [name, reportType, more] of [['Quiet_Report', 'Zebra_Layoffs__c', {}], ['Open_Report', 'Account', { columns: hidden }], ['Filtered_Report', 'Account', { filter: { criteriaItems: [{ column: 'Zebra_Rating__c', operator: 'equals', value: 'x' }] } }]] as const) {
    await ada.good('POST', D, { kind: 'report', name, label: name, body: { name, format: 'Tabular', reportType, showDetails: true, columns: [{ field: 'Name' }], ...more } });
  }
  await ada.good('POST', D, { kind: 'dashboard', name: 'Numbers', label: 'Numbers', body: NUMBERS });
  await ada.good('POST', D, { kind: 'quickAction', name: 'Account.Make_One', label: 'Make one', body: { type: 'Create', label: 'Make one', targetObject: 'Zebra_Layoffs__c' } });
  const link = { displayType: 'button', linkType: 'url', openType: 'newWindow' };
  await ada.good('POST', D, { kind: 'button', name: 'Account.Rated', label: 'Rated', body: { ...link, masterLabel: 'Rated', url: 'https://example.com/?r={!Account.Zebra_Rating__c}' } });
  await ada.good('POST', D, { kind: 'button', name: 'Account.List_Them', label: 'List them', body: { ...link, masterLabel: 'List them', url: '/lightning/o/Zebra_Layoffs__c/list' } });
  const buttons = [['Account.Make_One', 'QuickAction'], ['Account.Rated', 'CustomButton'], ['Account.List_Them', 'CustomButton']].map(([actionName, actionType], i) => ({ actionName, actionType, sortOrder: 100 + i }));
  // The page layout of an open object names what is closed as well.
  const { body: layout, name: layoutName, version: baseVersion, label } = (await ada.good('GET', '/objects/Account/layout')).layout;
  const [first, ...rest] = layout.layoutSections;
  await ada.good('PUT', `${D}/layout/${encodeURIComponent(layoutName)}`, { baseVersion, label, body: {
    ...layout, platformActionList: { ...layout.platformActionList, platformActionListItems: [...layout.platformActionList?.platformActionListItems ?? [], ...buttons] }, relatedLists: [...layout.relatedLists ?? [], { relatedList: 'Zebra_Layoffs__c.Zebra_Account__c', fields: ['Name'] }],
    layoutSections: [{ ...first, layoutColumns: first.layoutColumns.map((c: { layoutItems?: object[] }, i: number) => (i === 0 ? { ...c, layoutItems: [...c.layoutItems ?? [], { behavior: 'Edit', field: 'Zebra_Rating__c' }, { behavior: 'Edit', field: 'Open_Field__c' }] } : c)) }, ...rest],
  } });
  const { others, program } = (await ada.good('GET', '/team/roles')).roles.find((r: { id: string }) => r.id === 'rep');
  await ada.good('PUT', '/team/roles/rep', { objects: { Zebra_Layoffs__c: { see: false } }, others, program });
  await world.set('a1', { apps: ['Sales'] });
  account = await world.make('Account', { Name: 'Everybody knows it', Zebra_Rating__c: 'Zebra bad' }, 'a1');
}, 180_000);
afterAll(() => world.close());

describe('the names of what is closed', () => {
  it('are not among the changes that a page hears of, and all others are', async () => {
    const heard = async (who: As): Promise<string[]> => (await who.good('GET', `/changes?since=${since}`)).designs.map((d: { kind: string; name: string }) => `${d.kind} ${d.name}`);
    const all = await heard(ada);
    expect(all).toEqual(expect.arrayContaining(['object Zebra_Layoffs__c', 'field Zebra_Layoffs__c.Zebra_Severance__c', 'field Account.Zebra_Rating__c', 'app Zebra_Board', 'field Account.Open_Field__c']));
    for (const names of [await heard(a1), (await a1.ai('GET', `/changes?since=${since}`)).body.designs.map((d: { name: string }) => d.name)]) {
      expect(names.filter((name: string) => WORD.test(name))).toEqual([]);
      expect(names.join()).toContain('Account.Open_Field__c');
    }
    // The count goes on, so that the page still hears that something is new.
    expect((await a1.good('GET', '/changes')).version).toBe((await ada.good('GET', '/changes')).version);
  });

  it('come out of no other route that a person or their AI program may ask', async () => {
    await a1.good('PUT', '/ai', { mode: 'records' });
    const { rows: [design] } = await world.core.db.query<{ id: string }>("SELECT id FROM crm_designs WHERE kind = 'object' AND name = 'Zebra_Layoffs__c'");
    const PLACES: readonly Readonly<Record<string, string>>[] = [
      { object: 'Account', id: account, kind: 'report', name: 'Zebra_Report', pageName: 'Zebra_Page', view: 'Zebra_List', recordId: account, field: 'Linked_To__c' },
      { object: 'Zebra_Layoffs__c', id: design!.id, kind: 'dashboard', name: 'Zebra_Layoffs__c', pageName: 'Zebra_Board', view: 'Zebra_List', recordId: account, field: 'Zebra_Account__c' },
      { object: 'Contact', id: world.id.a1, kind: 'report', name: 'Account', pageName: 'Home', view: 'AllContacts', recordId: account, field: 'AccountId' },
      { object: 'Account', id: account, kind: 'report', name: 'Quiet_Report', pageName: 'x', view: 'AllAccounts', recordId: account, field: 'Name' },
      { object: 'Account', id: account, kind: 'report', name: 'Open_Report', pageName: 'x', view: 'AllAccounts', recordId: account, field: 'Name' },
      { object: 'Account', id: account, kind: 'report', name: 'Filtered_Report', pageName: 'x', view: 'AllAccounts', recordId: account, field: 'Name' },
      { object: 'Account', id: account, kind: 'dashboard', name: 'Numbers', pageName: 'Sales', view: 'AllAccounts', recordId: account, field: 'OwnerId' },
    ];
    const queries = ['', '?object=Account', `?since=${since}`, `?object=Zebra_Layoffs__c&kind=report&name=Zebra_Report&app=Zebra_Board&recordId=${account}&since=${since}&q=Zebra`];
    const faults: string[] = [];
    let answered = 0;
    for (const { method, path } of allRoutes(world.core)) {
      if (method !== 'GET' || path.startsWith('/builder/')) continue;
      for (const place of PLACES) {
        for (const query of queries) {
          const at = path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(place[name] ?? 'x')) + query;
          for (const [who, { status, body }] of [['the person', await a1.call('GET', at)], ['the AI', await a1.ai('GET', at)]] as const) {
            if (status === 200) answered += 1;
            // What a refusal says back is a name that the request had itself.
            else if (WORD.test(at)) continue;
            for (const found of JSON.stringify(body).match(/.{0,60}Zebra.{0,40}/g) ?? []) faults.push(`${who}: ${at}: ${found}`);
          }
        }
      }
    }
    expect(answered).toBeGreaterThan(200);
    expect(faults).toEqual([]);
    const buttons = async (who: As): Promise<string[]> => (await who.good('GET', `/pages/record/Account/${account}`)).actions.map((a: { name: string }) => a.name);
    expect(await buttons(ada)).toEqual(expect.arrayContaining(['Account.Make_One', 'Account.Rated', 'Account.List_Them']));
    expect((await buttons(a1)).filter((name) => name.startsWith('Account.'))).toEqual(['Account.Rated']);
    for (const name of ['Quiet_Report', 'Filtered_Report']) expect(await a1.call('GET', `/reports/${name}`), name).toMatchObject({ status: 400, body: { message: expect.stringContaining('closed to you') } });
    expect((await a1.good('GET', '/dashboards/Numbers')).components['0'].error).toContain('closed to you');
    expect((await a1.call('GET', '/reports/Open_Report/design')).status).toBe(403);
    expect((await a1.good('GET', '/objects/Account/describe')).fields.find((f: { name: string }) => f.name === 'Linked_To__c').referenceTo).toEqual([]);
    expect((await ada.good('GET', '/objects/Account/describe')).fields.find((f: { name: string }) => f.name === 'Linked_To__c').referenceTo).toEqual(['Zebra_Layoffs__c']);
  }, 300_000);
});
