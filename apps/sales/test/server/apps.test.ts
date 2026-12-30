import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import { UTILITY_COMPONENTS } from '../../../app-builder/src/utility-bar.js';
import { serverWorld, type Answer, type ServerWorld } from './world.js';

interface Item { readonly identifier: string; readonly component: string; readonly label: string; readonly icon: string; readonly width: number; readonly height: number; readonly startAutomatically: boolean; readonly properties?: Readonly<Record<string, string | readonly string[]>> }
interface Screen {
  readonly UTILITY_ITEMS: readonly Omit<Item, 'identifier' | 'startAutomatically'>[];
  readonly writeUtilityBar: (label: string, bar: { readonly centered: boolean; readonly items: readonly Item[] }) => JsonObject;
}
// By a path in a variable: the web app has a type-check of its own, with other settings.
const SCREEN = fileURLToPath(new URL('../../../../web/src/app-builder/apps/body.ts', import.meta.url));

let world: ServerWorld;
let screen: Screen;
beforeAll(async () => {
  world = await serverWorld({ leads: 0 });
  screen = (await import(SCREEN)) as Screen;
}, 180_000);
afterAll(() => world.close());

const APP = '/builder/designs/app/Sales';
describe('the utility bar', () => {
  const LIST = 'flexipage:filterListCard';
  const items = (): Item[] => screen.UTILITY_ITEMS.filter((u) => u.component in UTILITY_COMPONENTS).map((u, i) => ({
    ...u, identifier: `item_${i}`, startAutomatically: false, ...(u.component === LIST && { properties: { entityName: 'Lead', filterName: 'Lead.AllLeads' } }),
  }));
  const save = (name: string, body: JsonObject): Promise<Answer> => world.call('POST', '/builder/designs', { kind: 'page', name, label: 'Made up', body });

  it('is saved as the Builder writes it, activated, and given to the pages', async () => {
    const body = screen.writeUtilityBar('Made up', { centered: true, items: items() });
    const made = await save('Made_Up_Bar', body);
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body.problems).toEqual([]);
    expect((await world.call('POST', '/builder/designs/page/Made_Up_Bar/activate', { version: 1 })).status).toBe(200);
    const given = await world.call('GET', '/pages/app/Made_Up_Bar');
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    expect(given.body.page.body).toEqual(body);
  });

  it('changes in the seeded app too', async () => {
    const path = '/builder/designs/page/Sales_UtilityBar';
    const { body: bar } = await world.call('GET', path);
    const saved = await world.call('PUT', path, { label: bar.label, body: screen.writeUtilityBar(bar.label, { centered: false, items: items() }), baseVersion: bar.version });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.design.activeVersion).toBe(saved.body.design.version);
  });

  it('refuses an item it does not know, and one that is there twice', async () => {
    const first = items().find((i) => i.component === 'notes:notesUtilityItem');
    const strange = await save('Strange_Bar', screen.writeUtilityBar('Strange', { centered: false, items: [{ ...first!, component: 'flexipage:richText' }] }));
    expect(strange).toMatchObject({ status: 400, body: { message: expect.stringContaining("can't be a utility item") } });
    const twice = await save('Double_Bar', screen.writeUtilityBar('Double', { centered: false, items: [first!, { ...first!, identifier: 'other' }] }));
    expect(twice).toMatchObject({ status: 400, body: { message: expect.stringContaining('twice') } });
  });

  it('holds several list views, but none without its list, and gives one up when the list is taken out', async () => {
    const list = items().find((i) => i.component === LIST)!;
    const { properties: _, ...empty } = list;
    expect(await save('Empty_Bar', screen.writeUtilityBar('Empty', { centered: false, items: [empty] }))).toMatchObject({ status: 400, body: { message: expect.stringContaining('Choose an object and a list view') } });
    const spare = await world.call('POST', '/builder/designs', { kind: 'listView', name: 'Lead.Bar_List', label: 'Bar List', body: { label: 'Bar List', columns: ['Name'], filters: [], filterScope: 'Everything' } });
    expect(spare.status, JSON.stringify(spare.body)).toBe(200);
    const second = { ...list, identifier: 'second', properties: { entityName: 'Lead', filterName: 'Lead.Bar_List' } };
    const made = await save('Two_Lists_Bar', screen.writeUtilityBar('Two', { centered: false, items: [list, second] }));
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const taken = await world.call('POST', '/builder/uses/take-out', { target: { kind: 'listView', name: 'Lead.Bar_List' }, from: [{ kind: 'page', name: 'Two_Lists_Bar' }] });
    expect(taken.status, JSON.stringify(taken.body)).toBe(200);
    const { body: bar } = await world.call('GET', '/builder/designs/page/Two_Lists_Bar');
    expect(bar.body.flexiPageRegions[0].itemInstances.map((i: { componentInstance: { identifier: string } }) => i.componentInstance.identifier)).toEqual([list.identifier]);
  });
});

describe('what belongs to one app alone', () => {
  const good = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await world.call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
    return answer.body;
  };
  const there = async (kind: string, name: string): Promise<boolean> => (await world.call('GET', `/builder/designs/${kind}/${name}`)).status === 200;
  const assignment = (app: string) => ({ kind: 'pageAssignment', name: `${app}.Lead`, label: `${app}: Lead`, body: { app, role: null, actionName: 'View', pageOrSobjectType: 'Lead', formFactor: 'Large', page: 'Lead_Record_Page' } });
  const make = async (name: string, bar: string): Promise<void> => {
    await good('POST', '/builder/designs', { kind: 'page', name: bar, label: bar, body: screen.writeUtilityBar(bar, { centered: false, items: [] }) });
    await good('POST', `/builder/designs/page/${bar}/activate`, { version: 1 });
    const { body } = await good('GET', APP);
    await good('POST', '/builder/designs', { kind: 'app', name, label: name, body: { ...body, label: name, utilityBar: bar } });
    await good('POST', '/builder/designs', assignment(name));
  };

  it('goes into the bin with it and comes back with it', async () => {
    await make('Garden', 'Garden_Bar');
    await good('DELETE', '/builder/designs/app/Garden');
    expect([await there('app', 'Garden'), await there('pageAssignment', 'Garden.Lead'), await there('page', 'Garden_Bar')]).toEqual([false, false, false]);
    expect(await there('page', 'Sales_UtilityBar')).toBe(true);
    const bin = await good('GET', '/builder/bin');
    const { id } = (bin.designs ?? bin).find((d: { kind: string; name: string }) => d.kind === 'app' && d.name === 'Garden');
    await good('POST', `/builder/bin/${id}/restore`, {});
    expect([await there('app', 'Garden'), await there('pageAssignment', 'Garden.Lead'), await there('page', 'Garden_Bar')]).toEqual([true, true, true]);
  });

  it('is copied with a clone, which has a utility bar of its own', async () => {
    await make('Meadow', 'Meadow_Bar');
    const made = await good('POST', '/builder/designs/app/Meadow/clone', { name: 'Field', label: 'Field App' });
    expect(made.body).toMatchObject({ label: 'Field App', utilityBar: 'Field_UtilityBar' });
    const bar = await good('GET', '/builder/designs/page/Field_UtilityBar');
    expect(bar).toMatchObject({ activeVersion: bar.version, body: { type: 'UtilityBar', masterLabel: 'Field App Utility Bar' } });
    expect((await good('GET', '/builder/designs/pageAssignment/Field.Lead')).body).toMatchObject({ app: 'Field', page: 'Lead_Record_Page' });
    await good('DELETE', '/builder/designs/app/Field');
    expect([await there('page', 'Field_UtilityBar'), await there('page', 'Meadow_Bar'), await there('pageAssignment', 'Meadow.Lead')]).toEqual([false, true, true]);
    await good('DELETE', '/builder/designs/app/Meadow');
  });

  it('leaves a utility bar that another app shows', async () => {
    await make('Shed', 'Shed_Bar');
    const { body } = await good('GET', '/builder/designs/app/Shed');
    await good('POST', '/builder/designs', { kind: 'app', name: 'Shed_Copy', label: 'Shed Copy', body });
    await good('DELETE', '/builder/designs/app/Shed');
    expect(await there('page', 'Shed_Bar')).toBe(true);
    await good('DELETE', '/builder/designs/app/Shed_Copy');
    expect(await there('page', 'Shed_Bar')).toBe(false);
  });

  it('follows its new API name, also the tabs people put in its bar', async () => {
    await make('Orchard', 'Orchard_Bar');
    const tabs = [{ tab: 'standard-Lead' }];
    await good('PUT', '/settings', { key: 'nav:Orchard', value: tabs });
    const renamed = await good('POST', '/builder/designs/app/Orchard/rename', { name: 'Apple_Orchard' });
    expect(renamed.name).toBe('Apple_Orchard');
    expect(await there('pageAssignment', 'Orchard.Lead')).toBe(false);
    expect((await good('GET', '/builder/designs/pageAssignment/Apple_Orchard.Lead')).body).toMatchObject({ app: 'Apple_Orchard', page: 'Lead_Record_Page' });
    const { settings } = (await world.call('GET', '/session')).body;
    expect(settings['nav:Apple_Orchard']).toEqual(tabs);
    expect(settings).not.toHaveProperty('nav:Orchard');
    for (const app of ['Garden', 'Apple_Orchard']) await good('DELETE', `/builder/designs/app/${app}`);
  });
});

describe('the tab of an app page', () => {
  const page = '/builder/designs/page/Made_Up_Page';
  const tab = async (): Promise<number> => (await world.call('GET', '/builder/designs/tab/Made_Up_Page')).status;
  const good = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await world.call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
    return answer.body;
  };
  const activate = async (): Promise<void> => {
    await good('POST', `${page}/activate`, { version: 1 });
    await good('POST', '/builder/designs', { kind: 'tab', name: 'Made_Up_Page', label: 'Made Up', body: { label: 'Made Up', page: 'Made_Up_Page', icon: 'standard:app' } });
  };
  const inApp = async (tabs: readonly string[]): Promise<void> => {
    const { label, body, version } = await good('GET', '/builder/designs/app/Tab_App');
    await good('PUT', '/builder/designs/app/Tab_App', { label, body: { ...body, tabs }, baseVersion: version });
  };

  it('leaves every app with the page, and goes and comes back with it', async () => {
    const template = { name: 'flexipage:defaultAppHomeTemplate' };
    await good('POST', '/builder/designs', { kind: 'page', name: 'Made_Up_Page', label: 'Made Up', body: { masterLabel: 'Made Up', type: 'AppPage', template, flexiPageRegions: [] } });
    const { body: { utilityBar: _bar, ...app } } = await good('GET', APP);
    await good('POST', '/builder/designs', { kind: 'app', name: 'Tab_App', label: 'Tab App', body: { ...app, label: 'Tab App' } });
    await activate();
    await inApp(['standard-Lead', 'Made_Up_Page']);

    expect(await good('GET', '/builder/uses?kind=page&name=Made_Up_Page')).toMatchObject([{ kind: 'app', name: 'Tab_App' }]);
    const refused = await world.call('DELETE', page);
    expect(refused.status).not.toBe(200);
    expect(refused.body.message).toContain('"Tab App"');
    expect(await tab()).toBe(200);

    await good('POST', `${page}/activate`, { version: null });
    expect((await good('GET', '/builder/designs/app/Tab_App')).body.tabs).toEqual(['standard-Lead']);
    expect(await tab()).toBe(404);

    await activate();
    expect(await good('GET', '/builder/uses?kind=page&name=Made_Up_Page')).toEqual([]);
    const { id } = await good('DELETE', page);
    expect(await tab()).toBe(404);
    await good('POST', `/builder/bin/${id}/restore`, {});
    expect(await tab()).toBe(200);
    await good('DELETE', page);
    await good('DELETE', '/builder/designs/app/Tab_App');
  });
});

describe('the apps of the session', () => {
  interface Shown { readonly name: string; readonly label: string; readonly icon: string | null; readonly color: string | null; readonly own?: true }
  const apps = async (query = ''): Promise<readonly Shown[]> => (await world.call('GET', `/session${query}`)).body.apps;
  const good = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await world.call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
    return answer.body;
  };

  it('are Sales and every activated app of the person, with icon and color', async () => {
    expect(await apps()).toEqual([{ name: 'Sales', label: 'Sales', icon: 'utility:moneybag', color: '#0B827C' }]);
    const body = { label: 'Truck Parts', tabs: ['standard-Lead'], icon: 'utility:package', color: '#8A4B08' };
    await good('POST', '/builder/designs', { kind: 'app', name: 'Truck_Parts', label: 'Truck Parts', body });
    await good('POST', '/builder/designs', { kind: 'app', name: 'Bakery', label: 'Bakery', body: { label: 'Bakery', tabs: ['standard-Account'] } });
    const own = [{ name: 'Bakery', label: 'Bakery', icon: null, color: null, own: true }, { name: 'Truck_Parts', label: 'Truck Parts', icon: 'utility:package', color: '#8A4B08', own: true }];
    expect((await apps()).filter((x) => x.own).sort((x, y) => x.name.localeCompare(y.name))).toEqual(own);
    expect(await good('GET', '/apps/own')).toMatchObject(own.map(({ own: _, ...x }) => ({ ...x, id: expect.any(String), description: '' })));
    expect((await good('GET', '/session?app=Truck_Parts')).app).toMatchObject({ name: 'Truck_Parts' });
  });

  it('take a new icon and color from the App Builder, and nothing that is neither', async () => {
    const save = async (more: JsonObject): Promise<Answer> => {
      const { label, body, version } = await good('GET', '/builder/designs/app/Bakery');
      return world.call('PUT', '/builder/designs/app/Bakery', { label, body: { ...body, ...more }, baseVersion: version });
    };
    expect((await save({ icon: 'utility:bucket', color: '#AA3355' })).status).toBe(200);
    expect((await apps()).find((x) => x.name === 'Bakery')).toMatchObject({ icon: 'utility:bucket', color: '#AA3355' });
    for (const wrong of [{ icon: 'utility:no_such_picture' }, { icon: 'https://example.com/x.png' }, { color: 'red' }, { color: 'url(//example.com)' }] as JsonObject[]) expect((await save(wrong)).status, JSON.stringify(wrong)).toBe(400);
  });

  it('are without one that is switched off or deleted', async () => {
    await good('POST', '/builder/designs/app/Bakery/activate', { version: null });
    await good('DELETE', '/builder/designs/app/Truck_Parts');
    expect((await apps()).map((x) => x.name)).toEqual(['Sales']);
    expect((await world.call('GET', '/session?app=Bakery')).status).toBe(404);
  });
});
