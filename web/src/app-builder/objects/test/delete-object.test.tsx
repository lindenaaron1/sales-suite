import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { program } from '../../../../test/program';
import type { ObjectDeleteCheck } from '../../../../../packages/platform/src/api';
import { createBuilderApi, type BinEntry, type BuilderApi, type CrmError } from '../../api/client';
import type { JsonObject } from '../../engine';
import { LeaveProvider } from '../../frame/leave';
import { objectDeleteCheck, WhatGoes, WhatStops } from '../object/DeleteObject';

const ROOM = { name: 'Room__c', label: 'Room' };
const text = (element: React.ReactElement): string =>
  renderToStaticMarkup(<MemoryRouter><LeaveProvider>{element}</LeaveProvider></MemoryRouter>).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
const NOTHING: ObjectDeleteCheck = { refused: null, uses: [], goes: [], apps: [], records: 0 };

describe('the window that asks before an object goes', () => {
  beforeAll(() => void vi.stubGlobal('window', { history: { state: null } }));
  afterAll(() => void vi.unstubAllGlobals());
  const goes = (more: Partial<ObjectDeleteCheck>): string => text(<WhatGoes object={ROOM} check={{ ...NOTHING, ...more }} />);

  it('counts the records, the parts and the apps that lose the tab', () => {
    const said = goes({ records: 1200, goes: [{ kind: 'field', count: 2, labels: ['Opens', 'Size'] }, { kind: 'layout', count: 1, labels: ['Room Layout'] }], apps: ['Sales'] });
    for (const words of ['1,200 records', 'Fields (2)', 'Opens, Size', 'Page Layout (1)', 'Its tab leaves the navigation of "Sales".', '15 days']) expect(said).toContain(words);
    expect(goes({ records: 1 })).toContain('1 record|');
    expect(goes({})).toContain('No records');
  });

  it('counts the private lists of other people without naming them, and keeps long lists short', () => {
    expect(goes({ goes: [{ kind: 'listView', count: 3, labels: ['All'] }] })).toContain('All, and 2 more');
    expect(goes({ goes: [{ kind: 'listView', count: 2, labels: [] }] })).toContain('2 of other people');
    const many = Array.from({ length: 12 }, (_, i) => `F${i}`);
    expect(goes({ goes: [{ kind: 'field', count: 12, labels: many }] })).toContain('F7, and 4 more');
  });

  it('says what stops it, with a link where there is one', () => {
    const stops = (check: Partial<ObjectDeleteCheck>): string => renderToStaticMarkup(<MemoryRouter><LeaveProvider><WhatStops object={ROOM} check={{ ...NOTHING, ...check }} onLeave={() => undefined} /></LeaveProvider></MemoryRouter>);
    const used = stops({ uses: [{ id: '1', kind: 'field', name: 'Lead.Room__c', label: 'Favorite Room', places: ['referenceTo'] }, { id: '2', kind: 'setting', name: '', label: 'Your calendar "Openings"', places: [] }] });
    expect(used).toContain('/objects/Lead/fields/Room__c');
    expect(used).toContain('Openings');
    expect(used.match(/<a /g)).toHaveLength(1);
    expect(stops({ refused: 'It came with the program.' })).toContain('It came with the program.');
  });
});

describe('an object that is deleted', () => {
  let api: BuilderApi;
  let close: () => Promise<void>;
  const bin = (): Promise<readonly BinEntry[]> => api.call('GET', '/builder/bin?kind=object');
  const objects = async (): Promise<readonly string[]> => (await api.designs('object')).map((d) => d.name);
  beforeEach(async () => {
    const running = await program();
    close = running.close;
    api = createBuilderApi(running.transport);
    await api.call('POST', '/builder/objects', { name: ROOM.name, label: ROOM.label, pluralLabel: 'Rooms', description: '', nameField: { type: 'Text', label: 'Room Name' }, allowActivities: false, trackHistory: false, searchable: true });
  }, 60_000);
  afterEach(() => close());

  it('goes with its parts and its tab, waits under Deleted Objects, and comes back', async () => {
    const app = (await api.designs('app'))[0]!;
    await api.save({ kind: 'app', name: app.name, label: app.label, body: { ...app.body, tabs: [...app.body['tabs'] as string[], ROOM.name] }, baseVersion: app.version, summary: '' });
    const check = await objectDeleteCheck(api, ROOM.name);
    expect(check).toMatchObject({ refused: null, uses: [], records: 0, apps: [app.label] });
    expect(check.goes.map((g) => g.kind)).toEqual(expect.arrayContaining(['layout', 'listView', 'page', 'tab']));

    await api.remove({ kind: 'object', name: ROOM.name });
    expect(await objects()).not.toContain(ROOM.name);
    expect(await api.designs('layout', ROOM.name)).toEqual([]);
    expect((await api.design(app)).body['tabs']).not.toContain(ROOM.name);
    const [deleted, ...others] = await bin();
    expect(deleted).toMatchObject({ name: ROOM.name, label: ROOM.label });
    expect(others).toEqual([]);

    await api.binRestore(deleted!.id);
    expect(await objects()).toContain(ROOM.name);
    expect(await api.designs('layout', ROOM.name)).toHaveLength(1);
    expect(await bin()).toEqual([]);
  });

  it('is stopped by a field of another object, and by coming with the program', async () => {
    const failure = (name: string): Promise<CrmError> => api.remove({ kind: 'object', name }).then(() => { throw new Error('It worked.'); }, (e: CrmError) => e);
    const body: JsonObject = { fullName: 'Room__c', custom: true, type: 'Lookup', label: 'Room', referenceTo: [ROOM.name], relationshipName: 'Rooms' };
    await api.create({ kind: 'field', name: 'Lead.Room__c', label: 'Room', body, baseVersion: null, summary: '' });
    await api.activate({ kind: 'field', name: 'Lead.Room__c' }, { version: 1 });
    expect((await objectDeleteCheck(api, ROOM.name)).uses).toMatchObject([{ kind: 'field', name: 'Lead.Room__c' }]);
    expect((await failure(ROOM.name)).status).toBe(409);
    const own = (await api.designs('object')).filter((d) => d.name !== ROOM.name);
    for (const { name } of own) expect((await objectDeleteCheck(api, name)).refused, name).toMatch(/standard object|came with the program/);
    expect((await failure(own[0]!.name)).status).toBe(400);
  });

  it('is gone for good after Erase', async () => {
    await api.remove({ kind: 'object', name: ROOM.name });
    await api.binErase((await bin())[0]!.id);
    expect(await bin()).toEqual([]);
    expect(await api.bin()).toEqual([]);
  });
});
