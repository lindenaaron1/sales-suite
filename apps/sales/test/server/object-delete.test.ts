import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import type { ObjectDeleteCheck } from '@sales-suite/platform/api';
import { runJob } from '../../src/jobs/jobs.js';
import { MONDAY, serverWorld, type ServerWorld } from './world.js';

const ROOM = 'Meeting_Room__c';
const DAY = 86_400_000;
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 12 }); }, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body;
};
const newRoom = () => good('POST', '/builder/objects', { name: ROOM, label: 'Meeting Room', pluralLabel: 'Meeting Rooms', nameField: { type: 'Text', label: 'Room Name' }, allowActivities: true, trackHistory: true });
const check = (name = ROOM): Promise<ObjectDeleteCheck> => good('POST', `/builder/objects/${name}/delete-check`, {});
const remove = (name = ROOM) => world.call('DELETE', `/builder/designs/object/${name}`);
const deleted = async (): Promise<{ readonly id: string; readonly name: string; readonly deletedBy: string }[]> => good('GET', '/builder/bin?kind=object');

/** The rows of every table but the logs that are kept: the history of designs and the job runs. */
async function rowsOfAll(): Promise<Record<string, number>> {
  const { rows } = await world.core.db.query<{ name: string }>("SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'S') ORDER BY 1");
  const counts: Record<string, number> = {};
  for (const { name } of rows) counts[name] = name.startsWith('seq_') || name.endsWith('_seq') ? 1 : Number((await world.core.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${name}"`)).rows[0]!.n);
  for (const log of ['crm_design_events', 'crm_job_runs']) delete counts[log];
  return counts;
}

describe('the deletion of an object in the running program', { timeout: 60_000 }, () => {
  let before: Record<string, number>;
  let [room, task, event, file] = ['', '', '', ''];
  const everyPage = async (): Promise<void> => {
    for (const path of [
      '/session', '/recent', '/recycle-bin', '/favorites', '/notices', '/notes', `/files?recordId=${task}`, '/calendars', '/calendars/items?from=2026-12-20&to=2026-12-27', '/search?q=Blue', '/search/suggest?q=Blue', '/lookup/Task/WhatId?q=Blue',
      '/lookup/Task/WhatId', '/data/imports', '/data/exports', '/reports', '/report-types/Task', '/builder/history', '/builder/bin', `/records/Task/${task}`, `/records/Event/${event}`, `/pages/record/Task/${task}`, `/records/Task/${task}/history`,
      `/builder/uses?kind=field&name=Task.WhatId`,
    ]) await good('GET', path);
    for (const object of ['Task', 'Event', 'Note', 'ContentDocument']) await good('POST', '/query', { object, fields: ['Id', ...(object === 'Task' ? ['What.Name', 'What.Type'] : [])] });
  };

  beforeAll(async () => {
    await good('GET', '/session');
    task = (await good('POST', '/records/Task', { values: { Subject: 'Clean it', Status: 'Not Started', Priority: 'Normal' } })).id;
    event = (await good('POST', '/records/Event', { values: { Subject: 'Visit', StartDateTime: '2026-12-22T15:00:00.000Z', EndDateTime: '2026-12-22T16:00:00.000Z' } })).id;
    file = (await world.upload('/files', 'plan.txt', Buffer.from('A made-up plan'))).body.id;
    before = await rowsOfAll();

    await newRoom();
    await good('POST', `/builder/fields/${ROOM}`, { name: 'Opens__c', label: 'Opens', body: { type: 'Date', label: 'Opens' }, addToLayouts: [`${ROOM}.Meeting Room Layout`] });
    room = (await good('POST', `/records/${ROOM}`, { values: { Name: 'Blue Room', Opens__c: '2026-12-22' } })).id;
    await good('PATCH', `/records/${ROOM}/${room}`, { values: { Name: 'Blue Room 2' } });
    for (const [object, id] of [['Task', task], ['Event', event]]) await good('PATCH', `/records/${object}/${id}`, { values: { WhatId: room } });
    await world.upload('/files', 'room.txt', Buffer.from('Made up'), { recordId: room });
    await good('POST', '/records/Note', { values: { Title: 'About it', ParentId: room } });
    const post = await good('POST', `/feed/${room}`, { html: 'Nice room', poll: { choices: ['Yes', 'No'] } });
    await good('POST', `/feed/posts/${post.id}/comments`, { html: 'It is' });
    await good('POST', `/feed/posts/${post.id}/like`, {});
    await good('PUT', '/labels', { recordIds: [room], labelIds: [], newLabels: ['Big'], replace: false });
    await good('GET', `/pages/record/${ROOM}/${room}`);
    await good('POST', `/lists/${ROOM}/All/pin`, { pinned: true });
    await good('PUT', '/favorites', { favorites: [{ id: room, label: 'Blue Room', kind: ROOM, href: `/sales/r/${ROOM}/${room}/view`, icon: '' }, { id: 'home', label: 'Home', kind: 'page', href: '/sales/page/home', icon: '' }] });
    await good('PUT', '/settings', { key: `list-widths:${ROOM}/All`, value: { Name: 200 } });
    await good('PUT', '/settings', { key: 'nav', value: [{ tab: 'standard-Lead' }, { tab: ROOM }] });
  });

  it('says what goes, and that calendars made from it stop it', async () => {
    const { own: [calendar] } = await good('POST', '/calendars', { name: 'Openings', object: ROOM, startField: 'Opens__c', nameField: 'Name' });
    expect(await check()).toMatchObject({ refused: null, records: 1, uses: [{ name: '', label: 'Your calendar "Openings"' }] });
    const stopped = await remove();
    expect(stopped.status).toBe(409);
    expect(stopped.body.message).toContain('Openings');
    await good('DELETE', `/calendars/${calendar.id}`);
    expect((await check()).uses).toEqual([]);
  });

  it('is never for what came with the program', async () => {
    const objects = (await good('GET', '/builder/designs?kind=object')).map((d: { name: string }) => d.name).filter((n: string) => n !== ROOM);
    for (const name of objects) {
      const { status, body } = await remove(name);
      expect([name, status >= 400]).toEqual([name, true]);
      expect(`${name}: ${body.message}`).toMatch(/standard object|came with the program|locked|The program itself uses/);
      expect((await check(name)).refused, name).not.toBeNull();
    }
  });

  it('leaves every page working while the object is in the bin', async () => {
    await good('DELETE', `/builder/designs/object/${ROOM}`);
    await everyPage();
    for (const path of [`/records/${ROOM}/${room}`, `/lists/${ROOM}`, `/objects/${ROOM}/describe`, `/pages/record/${ROOM}/${room}`]) expect((await world.call('GET', path)).status, path).toBe(404);
    const session = await good('GET', '/session');
    expect(JSON.stringify([session.objects, session.tabs, session.app])).not.toContain(ROOM);
    expect((await good('GET', '/reports')).types?.map((t: { object?: string }) => t.object) ?? []).not.toContain(ROOM);
    expect((await good('GET', '/recent')).map((r: { id: string }) => r.id)).not.toContain(room);
    expect((await good('GET', `/records/Task/${task}`)).values['WhatId']).toBeNull();
    expect((await world.call('POST', '/builder/objects', { name: ROOM, label: 'Again', pluralLabel: 'Again', nameField: { type: 'Text', label: 'Name' } })).body.message).toContain('Deleted Objects');
  });

  it('is one line in the history, and an older version of a part is refused clearly', async () => {
    const { entries } = await good('GET', '/builder/history');
    expect(entries[0]).toMatchObject({ ref: { kind: 'object', name: ROOM }, summary: 'Deleted the object Meeting Room and everything that belongs to it', canRestore: true });
    expect(entries.filter((e: { summary: string }) => e.summary.startsWith('Deleted'))).toHaveLength(1);
    const part = entries.find((e: { ref: { kind: string; name: string } }) => e.ref.kind === 'layout' && e.ref.name.startsWith(ROOM));
    const answer = await world.call('POST', `/builder/history/${part.id}/restore`, {});
    expect([answer.status, answer.body.message]).toEqual([400, expect.stringContaining('belongs to the deleted object "Meeting Room"')]);
  });

  it('comes back with everything on Undelete', async () => {
    const [object] = await deleted();
    expect(object).toMatchObject({ name: ROOM });
    expect(object!.deletedBy).not.toBe('');
    await good('POST', `/builder/bin/${object!.id}/restore`, {});
    expect((await good('GET', `/records/${ROOM}/${room}`)).values['Name']).toBe('Blue Room 2');
    expect((await good('GET', `/records/Task/${task}`)).values['WhatId']).toBe(room);
    expect((await good('GET', `/feed/${room}`)).posts).toHaveLength(1);
    expect((await good('GET', `/files?recordId=${room}`))).toHaveLength(1);
    expect((await good('GET', '/recent')).map((r: { id: string }) => r.id)).toContain(room);
    expect((await good('GET', `/records/${ROOM}/${room}/history`)).entries.length).toBeGreaterThan(0);
    await everyPage();
  });

  it('is erased by the nightly job after 15 days, with everything that hung on it', async () => {
    // The database and the store of the files go by the clock of this computer. So the program's own goes on from the later of the two:
    // otherwise the job would take every file for a young one as soon as that Monday is long ago, and this test would say nothing about them.
    const start = Math.max(MONDAY.getTime(), Date.now()) + 60_000;
    const nobodys = 'files/22222222-2222-4222-8222-222222222222';
    await world.core.storage.put(nobodys, Buffer.from('Its record is gone'));
    world.clock.now = new Date(start);
    await good('DELETE', `/builder/designs/object/${ROOM}`);
    world.clock.now = new Date(start + 14 * DAY);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    expect(await deleted()).toHaveLength(1);
    world.clock.now = new Date(start + 16 * DAY);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    expect(await deleted()).toEqual([]);
    await everyPage();
    expect((await good('GET', `/records/ContentVersion/${file}`)).id).toBe(file);
    expect([await world.core.storage.get(nobodys), (await world.core.storage.olderThan(world.clock.now)).length]).toEqual([null, 2]);
    expect(await good('GET', '/favorites')).toHaveLength(1);

    const after = await rowsOfAll();
    const changed = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].filter((t) => before[t] !== after[t]).map((t) => [t, [before[t], after[t]]]));
    // The file and the label that the room had are still there; the favorite and the tab bar were set up by the person, who also looked at the task. The two settings of the start are the seed and the version.
    expect((await world.core.db.query('SELECT object, record_id FROM crm_recent')).rows).toEqual([{ object: 'Task', record_id: task }]);
    expect(changed).toEqual({ crm_recent: [0, 1], o_contentdocument: [1, 2], o_contentversion: [1, 2], o_userdefinedlabel: [0, 1], crm_favorites: [0, 1], crm_own_settings: [2, 3] });
    expect((await world.core.db.query<{ value: JsonObject[] }>("SELECT value FROM crm_own_settings WHERE key = 'nav'")).rows[0]!.value).toEqual([{ tab: 'standard-Lead' }]);
  });
});

describe('the deletion of a field in the running program', () => {
  it('is stopped by a calendar that goes by it, which is named', async () => {
    await good('POST', '/builder/objects', { name: 'Fair__c', label: 'Fair', pluralLabel: 'Fairs', nameField: { type: 'Text', label: 'Fair Name' } });
    const field = (name: string, type: string) => good('POST', `/builder/fields/Fair__c`, { name, label: name.replace('__c', ''), body: { label: name.replace('__c', ''), type, ...(type === 'Text' && { length: 20 }) } });
    for (const name of ['From__c', 'Until__c']) await field(name, 'Date');
    await field('Shown__c', 'Text');
    const { own: [calendar] } = await good('POST', '/calendars', { name: 'Fairs', object: 'Fair__c', startField: 'From__c', endField: 'Until__c', nameField: 'Shown__c' });
    const at = (name: string) => `/builder/fields/Fair__c/${name}/delete-check`;
    for (const [name, place] of [['From__c', 'Start'], ['Until__c', 'End'], ['Shown__c', 'Name']] as const) {
      expect(await good('POST', at(name), {}), name).toMatchObject({ canDelete: false, uses: [{ name: '', label: 'Your calendar "Fairs"', places: [place] }] });
      const stopped = await world.call('DELETE', `/builder/designs/field/Fair__c.${name}`);
      expect([stopped.status, stopped.body.message], name).toEqual([409, expect.stringContaining('calendar "Fairs"')]);
    }
    await good('DELETE', `/calendars/${calendar.id}`);
    for (const name of ['From__c', 'Until__c', 'Shown__c']) {
      expect((await good('POST', at(name), {})).canDelete).toBe(true);
      const { id } = await good('DELETE', `/builder/designs/field/Fair__c.${name}`);
      await world.core.platform.schema.eraseField(world.core.systemContext(), id);
    }
  });
});
