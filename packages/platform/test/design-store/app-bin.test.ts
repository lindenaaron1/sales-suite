import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject } from '../../src/contracts.js';
import { DesignError, type AppRemoval, type DesignErrorCode } from '../../src/design-store/index.js';
import { CRM, NOW, person, testPlatform, type TestPlatform } from '../support/platform.js';

const DAY = 86_400_000;
let p: TestPlatform;
beforeEach(async () => {
  p = await testPlatform([...CRM, { kind: 'app', name: 'Main', label: 'Main App', body: { tabs: ['standard-Lead'] } }, { kind: 'tab', name: 'standard-Lead', label: 'Leads', body: { object: 'Lead' } }]);
});
afterEach(() => p.db.close());

const builder = () => p.ctx('builder', person());
const later = (days: number) => ({ ...builder(), source: 'job' as const, now: new Date(NOW.getTime() + days * DAY) });
const save = (kind: DesignKind, name: string, label: string, body: JsonObject, activate = true) => p.designs.save(builder(), { kind, name, label, body, baseVersion: null, activate });
const newObject = (name: string, label: string) => p.schema.createObject(builder(), { name, label, pluralLabel: `${label}s`, nameField: { label: `${label} Name`, type: 'Text' } });
const lookup = (on: string, name: string, to: string) => p.schema.createField(builder(), { object: on, name, label: name.replace('__c', ''), body: { type: 'Lookup', referenceTo: to } });
const labels = (list: AppRemoval['parts'] | AppRemoval['kept']) => list.map((x) => `${x.kind} ${x.label}`).sort();
const idsOf = ({ parts }: AppRemoval) => parts.map((x) => x.id);
const live = async () => (await p.db.query<{ kind: string; name: string }>('SELECT kind, name FROM crm_designs WHERE deleted_at IS NULL ORDER BY kind, name')).rows.map((r) => `${r.kind} ${r.name}`);

async function refused(code: DesignErrorCode, work: Promise<unknown>): Promise<DesignError> {
  const error = await work.then(() => null, (e: unknown) => e);
  if (!(error instanceof DesignError)) throw error ?? new Error('It was not refused.');
  expect([error.code, error.message]).toEqual([code, error.message]);
  return error;
}

/** Orders with their lines, a home page, an automation, a report in a folder on a dashboard, and an object that another app shows too. */
async function shop(): Promise<void> {
  await newObject('Order__c', 'Order');
  await newObject('Line__c', 'Line');
  await newObject('Shared__c', 'Shared');
  await lookup('Line__c', 'Order__c', 'Order__c');
  await save('globalValueSet', 'Sizes', 'Sizes', { customValue: [{ valueName: 'S', label: 'S' }] });
  await p.schema.createField(builder(), { object: 'Order__c', name: 'Size__c', label: 'Size', body: { type: 'Picklist', valueSet: { valueSetName: 'Sizes' } } });
  await save('flow', 'Order_Rule', 'Order Rule', { start: { object: 'Order__c', triggerType: 'RecordAfterSave' } });
  await save('reportFolder', 'Shop_Reports', 'Shop Reports', {});
  await save('report', 'All_Orders', 'All Orders', { reportType: 'Order__c', folder: 'Shop_Reports', columns: [{ field: 'Order__c.Name' }] });
  await save('page', 'Shop_Home', 'Shop Home', { type: 'HomePage', masterLabel: 'Shop Home', flexiPageRegions: [] });
  await save('page', 'Shop_UtilityBar', 'Shop Utility Bar', { type: 'UtilityBar', masterLabel: 'Shop Utility Bar', flexiPageRegions: [] });
  await save('app', 'Shop', 'Shop', { tabs: ['standard-Lead', 'Order__c', 'Shared__c'], utilityBar: 'Shop_UtilityBar' });
  await save('app', 'Other', 'Other', { tabs: ['Shared__c'] });
  await save('pageAssignment', 'Shop.Home', 'Shop: Home', { app: 'Shop', role: null, actionName: 'Tab', pageOrSobjectType: 'standard-home', formFactor: 'Large', page: 'Shop_Home' });
  await p.records.create(p.ctx(), 'Line__c', { Name: 'One', Order__c: (await p.records.create(p.ctx(), 'Order__c', { Name: 'First' })).id });
}

describe('a whole app', () => {
  it('is shown with what was made only for it, and what stays and why', async () => {
    await shop();
    const check = await p.schema.previewDeleteApp(builder(), 'Shop');
    expect(check.refused).toBeNull();
    expect(labels(check.parts)).toEqual([
      'flow Order Rule', 'globalValueSet Sizes', 'object Line', 'object Order', 'page Shop Home', 'page Shop Utility Bar', 'pageAssignment Shop: Home', 'report All Orders', 'reportFolder Shop Reports',
    ]);
    expect(labels(check.kept)).toEqual(['object Shared']);
    expect(check.kept[0]!.uses).toMatchObject([{ kind: 'app', label: 'Other' }]);
    expect(check.fixed).toEqual(['Leads']);
    const part = (label: string) => check.parts.find((x) => x.label === label)!;
    expect(check.records).toEqual({ [part('Order').id]: 1, [part('Line').id]: 1 });
    expect(part('Order Rule').active).toBe(true);
    expect(part('Order').usedBy).toEqual(expect.arrayContaining([part('Line').id, part('Order Rule').id, part('All Orders').id]));
    expect(part('Shop Utility Bar').always).toBe(true);
  });

  it('goes as one, comes back as one with its records, and its automations come back switched off', async () => {
    await shop();
    const before = await live();
    const check = await p.designs.appRemoval(builder(), 'Shop');
    expect((await refused('IN_USE', p.designs.removeApp(builder(), 'Shop', { parts: idsOf(check) }))).message).toContain('"Order Rule"');
    expect(await live()).toEqual(before);

    const gone = await p.designs.removeApp(builder(), 'Shop', { parts: idsOf(check), switchOff: true });
    expect((await live()).filter((d) => /Order|Line|Shop|Sizes/.test(d))).toEqual([]);
    expect((await p.records.objects()).map((o) => o.name)).not.toContain('Order__c');
    expect((await p.designs.bin(builder())).map((d) => [d.name, (d.withIt ?? 0) > 9])).toEqual([['Shop', true]]);
    expect((await p.designs.history(builder(), { limit: 1 }))[0]).toMatchObject({ action: 'deleted', summary: 'Deleted the app Shop and what was made only for it' });

    const { rows: [order] } = await p.db.query<{ id: string }>("SELECT id FROM crm_designs WHERE kind = 'object' AND name = 'Order__c'");
    expect((await refused('INVALID', p.designs.undelete(builder(), order!.id))).message).toContain('deleted with the app "Shop"');
    expect(await p.designs.deletedAppOf(builder(), order!.id)).toBe('Shop');
    expect((await refused('DUPLICATE', newObject('Order__c', 'Order'))).message).toContain('restore or erase that app');

    const back = await p.designs.undelete(builder(), gone.id);
    expect(back).toMatchObject({ name: 'Shop', body: { tabs: ['standard-Lead', 'Order__c', 'Shared__c'] }, note: 'Its automation came back switched off: "Order Rule".' });
    expect(await live()).toEqual(before);
    expect((await p.designs.get(builder(), { kind: 'flow', name: 'Order_Rule' }))!.activeVersion).toBeNull();
    const { records } = await p.records.query(p.ctx(), { object: 'Line__c', fields: ['Name', 'Order__r.Name'] });
    expect(records.map((r) => r.values)).toMatchObject([{ Name: 'One', 'Order__r.Name': 'First' }]);
    expect(await p.designs.bin(builder())).toEqual([]);
  });

  it('keeps what is not chosen, and refuses to take what that still uses', async () => {
    await shop();
    const check = await p.designs.appRemoval(builder(), 'Shop');
    const without = (...names: string[]) => check.parts.filter((x) => !names.includes(x.label)).map((x) => x.id);
    expect((await refused('IN_USE', p.designs.removeApp(builder(), 'Shop', { parts: without('Line'), switchOff: true }))).message).toContain('the object "Line" stays');
    await p.designs.removeApp(builder(), 'Shop', { parts: without('Line', 'Order', 'Sizes'), switchOff: true });
    expect(await live()).toEqual(expect.arrayContaining(['object Line__c', 'object Order__c', 'tab Order__c', 'globalValueSet Sizes']));
    expect(await live()).not.toContain('report All_Orders');
  });

  it('refuses what is not only its own, whoever asks', async () => {
    await shop();
    const shared = (await p.designs.get(builder(), { kind: 'object', name: 'Shared__c' }))!;
    const lead = (await p.designs.get(builder(), { kind: 'object', name: 'Lead' }))!;
    for (const id of [shared.id, lead.id]) await refused('INVALID', p.designs.removeApp(builder(), 'Shop', { parts: [id], switchOff: true }));
    expect(await live()).toContain('app Shop');
  });

  it('keeps an object that a page or a field outside it uses, with everything only that object needs', async () => {
    await shop();
    await lookup('Lead', 'Order__c', 'Order__c');
    const check = await p.designs.appRemoval(builder(), 'Shop');
    expect(labels(check.kept)).toEqual(['object Order', 'object Shared']);
    expect(check.kept[0]!.uses).toMatchObject([{ kind: 'field', name: 'Lead.Order__c' }]);
    expect(labels(check.parts)).toEqual(['page Shop Home', 'page Shop Utility Bar', 'pageAssignment Shop: Home']);
  });

  it('leaves no mention behind that only the active version of its automation had', async () => {
    await shop();
    const step = (object: string) => ({ start: { object: 'Order__c', triggerType: 'RecordAfterSave' }, recordLookups: [{ name: 'Find', object, getFirstRecordOnly: true }] });
    const { version } = (await p.designs.get(builder(), { kind: 'flow', name: 'Order_Rule' }))!;
    const first = await p.designs.save(builder(), { kind: 'flow', name: 'Order_Rule', label: 'Order Rule', body: step('Shared__c'), baseVersion: version, activate: true });
    await p.designs.save(builder(), { kind: 'flow', name: 'Order_Rule', label: 'Order Rule', body: step('Line__c'), baseVersion: first.version, activate: false });
    const mentions = async () => (await p.db.query<{ path: string }>("SELECT DISTINCT path FROM crm_design_refs WHERE design_id = $1 AND target_kind = 'object' ORDER BY path", [first.id])).rows.map((r) => r.path);
    expect(await mentions()).toEqual(['Line__c', 'Order__c', 'Shared__c']);
    await p.designs.removeApp(builder(), 'Shop', { parts: idsOf(await p.designs.appRemoval(builder(), 'Shop')), switchOff: true });
    expect(await mentions()).toEqual(['Line__c', 'Order__c']);
  });

  it('is erased as one, by hand and by the job, also with objects that look up to each other', async () => {
    await shop();
    const check = await p.designs.appRemoval(builder(), 'Shop');
    await p.designs.removeApp(builder(), 'Shop', { parts: idsOf(check), switchOff: true });
    expect(await p.designs.purge(later(14))).toEqual([]);
    expect((await p.designs.purge(later(16))).map((d) => d.name)).toEqual(['Shop']);
    const { rows } = await p.db.query<{ n: number }>('SELECT count(*)::int AS n FROM crm_designs WHERE deleted_at IS NOT NULL');
    expect(rows[0]!.n).toBe(0);
    const { rows: tables } = await p.db.query("SELECT 1 FROM pg_class WHERE relname IN ('o_order__c', 'o_line__c')");
    expect(tables).toEqual([]);
    await newObject('Order__c', 'Order');
  });
});

describe('whose an object is', () => {
  const owners = async (): Promise<Record<string, readonly string[]>> => {
    const { apps, owners: of } = await p.designs.appOwners(builder());
    return Object.fromEntries([...of].map(([object, ids]) => [object, ids.map((id) => apps.find((a) => a.id === id)!.name).sort()]));
  };
  const app = async (name: string, change: (tabs: readonly string[]) => readonly string[]): Promise<void> => {
    const { label, body, version, activeVersion } = (await p.designs.get(builder(), { kind: 'app', name }))!;
    await p.designs.save(builder(), { kind: 'app', name, label, body: { ...body, tabs: [...change(body['tabs'] as string[])] }, baseVersion: version, activate: activeVersion !== null });
  };

  it('is that of the apps with its tab, and an object without one goes with those it looks up to', async () => {
    await shop();
    expect(await owners()).toEqual({ order__c: ['Shop'], line__c: ['Shop'], shared__c: ['Other', 'Shop'] });
    await p.designs.deactivate(builder(), { kind: 'app', name: 'Shop' });
    expect(await owners()).toEqual({ order__c: ['Shop'], line__c: ['Shop'], shared__c: ['Other', 'Shop'] });
  });

  it('is open once an open object looks up to it, with what it looks up to in turn', async () => {
    await shop();
    await lookup('Line__c', 'Lead__c', 'Lead');
    expect(Object.keys(await owners()).sort()).toEqual(['line__c', 'order__c', 'shared__c']);
    await lookup('Lead', 'Line__c', 'Line__c');
    expect(Object.keys(await owners())).toEqual(['shared__c']);
  });

  it('is open with a tab in an app of the program', async () => {
    await shop();
    await app('Main', (tabs) => [...tabs, 'Shared__c']);
    expect(Object.keys(await owners()).sort()).toEqual(['line__c', 'order__c']);
  });

  it('is open when a page of an open object lists its records, and closed when only its own app\'s page does', async () => {
    await shop();
    const listOf = (object: string) => ({
      masterLabel: 'List', flexiPageRegions: [{ name: 'main', type: 'Region', itemInstances: [{ componentInstance: { componentName: 'flexipage:filterListCard', identifier: 'list', componentInstanceProperties: [{ name: 'entityName', value: object }] } }] }],
    });
    await save('page', 'Shop_Board', 'Shop Board', { ...listOf('Order__c'), type: 'AppPage' });
    await save('tab', 'Shop_Board', 'Shop Board', { page: 'Shop_Board' });
    await app('Shop', (tabs) => [...tabs, 'Shop_Board']);
    expect(await owners()).toHaveProperty('order__c');
    await save('page', 'Lead_Page', 'Lead Page', { ...listOf('Shared__c'), type: 'RecordPage', sobjectType: 'Lead' });
    expect(Object.keys(await owners()).sort()).toEqual(['line__c', 'order__c']);
  });

  it('stays closed after its app was deleted, also when that is erased, until an app has its tab', async () => {
    await newObject('Order__c', 'Order');
    const { id } = await save('app', 'Shop', 'Shop', { tabs: ['Order__c'] });
    await p.designs.removeApp(builder(), 'Shop', { parts: [] });
    expect(await owners()).toEqual({ order__c: [] });
    await p.designs.undelete(builder(), id);
    expect(await owners()).toEqual({ order__c: ['Shop'] });
    await app('Shop', () => []);
    expect(await owners()).toEqual({});
    await app('Shop', () => ['Order__c']);
    await p.designs.removeApp(builder(), 'Shop', { parts: [] });
    await p.designs.erase(builder(), id);
    expect(await owners()).toEqual({ order__c: [] });
    await save('app', 'Second', 'Second', { tabs: ['Order__c'] });
    expect(await owners()).toEqual({ order__c: ['Second'] });
  });
});
