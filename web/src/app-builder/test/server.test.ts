import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { program } from '../../../test/program';
import { referencesOf } from '../../../../packages/platform/src/design-store/references';
import { createCrm } from '../../sales/api/client';
import { bodyOfTab } from '../../sales/nav/tabs';
import type { Transport } from '../../sales/api/client';
import { createBuilderApi, CrmError, lossFrom, type BuilderApi } from '../api/client';
import { newApp } from '../apps/body';
import { loadApp, saveApp, startDraft } from '../apps/draft';
import { partName } from '../designs/names';
import type { Guard } from '../designs/needs';
import { newPage, readPage, templatesFor, type Design, type JsonObject, type PageBody } from '../engine';
import { ensureTab } from '../pages/editor/appTab';
import { defaultRecord } from '../pages/editor/preview';

let transport: Transport;
let api: BuilderApi;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ transport, close } = await program());
  api = createBuilderApi(transport);
}, 60_000);
afterAll(() => close());

const LEAD = { kind: 'page', name: 'Lead_Record_Page' } as const;
const open = async (): Promise<Design<PageBody>> => {
  const found = await api.design<PageBody>(LEAD);
  return { ...found, body: readPage(found.body) };
};
const failure = (work: Promise<unknown>): Promise<CrmError> => work.then(() => { throw new Error('It worked.'); }, (e: CrmError) => e);
const unasked: Guard = (work) => work({});

describe('what a person has to confirm', () => {
  it('is told apart from other refusals', async () => {
    const asked = (code: string): CrmError => new CrmError(400, 'Two values are cut.', [{ field: null, message: 'Two values are cut.', code }], null);
    expect(lossFrom(asked('NEEDS_CONFIRMATION'))).toBe('Two values are cut.');
    expect(lossFrom(asked('INVALID'))).toBeNull();
    expect(lossFrom(await failure(api.remove(LEAD)))).toBeNull();
    expect(lossFrom(new Error('No.'))).toBeNull();
  });
});

describe('the record on the canvas', () => {
  it('is the one the person opened last, else the newest', async () => {
    const crm = createCrm(transport);
    const make = async (Name: string): Promise<string> => (await crm.create('Account', { values: { Name } })).id;
    const [first, second] = [await make('One'), await make('Two')];
    expect([second, first]).toContain(await defaultRecord(crm, 'Account'));
    await crm.page({ type: 'record', object: 'Account', id: first });
    expect(await defaultRecord(crm, 'Account')).toBe(first);
    expect(await defaultRecord(crm, 'Campaign')).toBeNull();
  });
});

describe('the page layout of an object', () => {
  it('is the one the object names, and that one is not deleted', async () => {
    const own = (await api.designs('layout', 'Lead'))[0]!;
    await api.create({ kind: 'layout', name: 'Lead.A Second Layout', label: 'A Second Layout', body: own.body, baseVersion: null, summary: '' });
    await api.activate({ kind: 'layout', name: 'Lead.A Second Layout' }, { version: 1 });
    const shown = async () => (await api.call<{ readonly layout: Design }>('GET', '/objects/Lead/layout')).layout.name;
    const assign = async (layoutAssignment: string) => {
      const object = await api.design({ kind: 'object', name: 'Lead' });
      const { design } = await api.save({ kind: 'object', name: 'Lead', label: object.label, body: { ...object.body, layoutAssignment }, baseVersion: object.version, summary: '' });
      if (design.activeVersion !== design.version) await api.activate(object, { version: design.version });
    };
    await assign('A Second Layout');
    expect(await shown()).toBe('Lead.A Second Layout');
    await assign(partName(own.name));
    expect(await shown()).toBe(own.name);
    expect(await api.uses(own)).toContainEqual(expect.objectContaining({ kind: 'object', name: 'Lead' }));
    expect(await failure(api.remove(own))).toMatchObject({ status: 409 });
  });
});

describe('pages', () => {
  it('keeps the old version and restores it as a new one', async () => {
    const page = await open();
    const { design } = await api.save({ ...LEAD, label: page.label, body: { ...page.body, description: 'Changed' } as unknown as JsonObject, baseVersion: page.version, summary: '' });
    expect(design.version).toBe(page.version + 1);
    const back = await api.restore(LEAD, page.version);
    expect(back.version).toBe(page.version + 2);
    expect(readPage(back.body).description).toBe(page.body.description);
    expect(await api.versions(LEAD)).toHaveLength(page.version + 2);
  });

  it('tells the number of a newer version', async () => {
    const page = await open();
    const save = (description: string) => api.save({ ...LEAD, label: page.label, body: { ...page.body, description } as unknown as JsonObject, baseVersion: page.version, summary: '' });
    await save('Mine');
    expect(await failure(save('Theirs'))).toMatchObject({ status: 409, current: page.version + 1 });
  });

  it('refuses to delete what is in use and says where', async () => {
    const e = await failure(api.remove(LEAD));
    expect(e.status).toBe(409);
    expect(Array.isArray(e.current)).toBe(true);
  });

  it('makes one tab for an app page', async () => {
    const body = newPage({ type: 'AppPage', object: null, label: 'Board', template: templatesFor('AppPage')[0]!.name });
    const { design } = await api.create({ kind: 'page', name: 'Board', label: 'Board', body: body as unknown as JsonObject, baseVersion: null, summary: '' });
    const page = { ...design, body };
    await ensureTab(api, page);
    await ensureTab(api, page);
    const made = (await api.designs('tab')).filter((t) => t.name.startsWith('Board'));
    expect(made).toHaveLength(1);
    expect(bodyOfTab(made[0]!).page).toBe('Board');
    expect(referencesOf('tab', made[0]!.name, made[0]!.body)).toContainEqual(expect.objectContaining({ kind: 'page', path: 'Board' }));
  });

  it('gives the Feed page no second tab', async () => {
    const found = await api.design<PageBody>({ kind: 'page', name: 'Feed' });
    const before = await api.designs('tab');
    expect(before.map((t) => bodyOfTab(t).page)).toContain('Feed');
    await ensureTab(api, { ...found, body: readPage(found.body) });
    expect(await api.designs('tab')).toHaveLength(before.length);
  });
});

describe('the settings of an app', () => {
  it('saves the app, its icon and color, its utility bar and its pages', async () => {
    await api.create({ kind: 'app', name: 'Second', label: 'Second', body: newApp('Second', '') as unknown as JsonObject, baseVersion: null, summary: '' });
    const sources = await loadApp(api, 'Second');
    const before = startDraft(sources);
    const next = {
      ...before, name: 'Second_App', label: 'Second App', body: { ...before.body, tabs: ['standard-home', 'standard-Lead'], icon: 'utility:company', color: '#112233' },
      utility: { centered: true, items: [{ identifier: 'a', component: 'flexipage:recentItems', label: 'Recent Items', icon: 'recent', width: 400, height: 480, startAutomatically: false }] },
      pages: { Lead: LEAD.name },
    };
    expect(await saveApp(api, sources, before, next, unasked)).toBe('Second_App');
    const saved = await loadApp(api, 'Second_App');
    expect(saved.utility?.activeVersion).toBe(saved.utility?.version);
    expect(startDraft(saved)).toMatchObject({ label: 'Second App', utility: next.utility, pages: next.pages, body: { tabs: next.body.tabs, icon: 'utility:company', color: '#112233' } });
  });

  it('gives a kind of record back to the usual page', async () => {
    const sources = await loadApp(api, 'Sales');
    const before = startDraft(sources);
    const [target] = Object.keys(before.pages);
    if (!target) throw new Error('Sales has no pages of its own.');
    const { [target]: _, ...pages } = before.pages;
    await saveApp(api, sources, before, { ...before, pages }, unasked);
    expect(startDraft(await loadApp(api, 'Sales')).pages).toEqual(pages);
  });
});
