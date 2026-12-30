import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject, RecordValues } from '../../src/contracts.js';
import { DesignError, type DesignErrorCode, type DesignUse, type SeedDesign } from '../../src/design-store/index.js';
import { MEMBER, CRM, NOW, OWNER, field, lead, object, person, testPlatform, type TestPlatform } from '../support/platform.js';

const link = (parent: string | string[]): JsonObject => ({ type: 'Lookup', referenceTo: parent, deleteConstraint: 'Cascade' });
/** What hangs on any record, and the comments that hang on a post. */
const HANGING: readonly SeedDesign[] = [
  object('Note', 'Note', { keyPrefix: '069', nameField: { name: 'Title', label: 'Title', type: 'Text' } }), field('Note.ParentId', 'Parent', link(['Lead'])),
  object('FeedItem', 'Feed Item', { keyPrefix: '0D5', nameField: { label: 'Name', type: 'Text', required: false } }), field('FeedItem.ParentId', 'Parent', link(['Lead'])),
  object('FeedComment', 'Feed Comment', { keyPrefix: '0D7', nameField: { label: 'Name', type: 'Text', required: false } }), field('FeedComment.FeedItemId', 'Feed Item', link('FeedItem')),
  { kind: 'app', name: 'Main', label: 'Main App', body: { tabs: ['standard-Lead'] } },
];

const ROOM = 'Meeting_Room__c';
const DAY = 86_400_000;
let p: TestPlatform;
beforeAll(async () => { p = await testPlatform([...CRM, ...HANGING]); });
afterAll(() => p.db.close());

const builder = (user = person()) => p.ctx('builder', user);
const later = (days: number) => ({ ...builder(), source: 'job' as const, now: new Date(NOW.getTime() + days * DAY) });

async function refused(code: DesignErrorCode, work: Promise<unknown>): Promise<DesignError> {
  const error = await work.then(() => null, (e: unknown) => e);
  if (!(error instanceof DesignError)) throw error ?? new Error('It was not refused.');
  expect([error.code, error.message]).toEqual([code, error.message]);
  return error;
}
const save = (kind: DesignKind, name: string, body: JsonObject, label = name, more: { readonly ownerId?: string } = {}) =>
  p.designs.save(builder(), { kind, name, label, body, baseVersion: null, activate: true, ...more });
const newRoom = (name = ROOM, label = 'Meeting Room') =>
  p.schema.createObject(builder(), { name, label, pluralLabel: `${label}s`, nameField: { label: 'Room Name', type: 'Text' }, allowActivities: true, trackHistory: true });
const newField = (on: string, name: string, body: JsonObject) => p.schema.createField(builder(), { object: on, name, label: name.replace(/__c$/, '').replaceAll('_', ' '), body });
const remove = (name = ROOM) => p.designs.remove(builder(), { kind: 'object', name });
const binned = async (name = ROOM) => (await p.designs.bin(builder(), { kind: 'object' })).find((d) => d.name === name)!;
const create = (name: string, values: RecordValues) => p.records.create(p.ctx(), name, values).then((r) => r.id);

/** How many rows every table has, and which tables and sequences there are. The history of designs is never erased. */
async function everything(): Promise<{ readonly rows: Readonly<Record<string, number>>; readonly relations: readonly string[] }> {
  const { rows: found } = await p.db.query<{ name: string; kind: string }>("SELECT relname AS name, relkind::text AS kind FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'S', 'i') ORDER BY 1");
  const rows: Record<string, number> = {};
  for (const { name } of found.filter((r) => r.kind === 'r' && r.name !== 'crm_design_events' && r.name !== 'crm_design_state')) {
    rows[name] = (await p.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${name}"`)).rows[0]!.n;
  }
  return { rows, relations: found.map((r) => r.name) };
}
/** Everything stored about the object: its rows as they are, and its history. */
async function stored(name = ROOM) {
  const [records, history] = [await p.db.query(`SELECT to_jsonb(t) AS row FROM "o_${name.toLowerCase()}" t ORDER BY id`), await p.db.query('SELECT * FROM crm_field_history WHERE object = $1 ORDER BY id', [name])];
  const designs = await p.db.query("SELECT id, kind, name, label, version, active_version, owner_id FROM crm_designs WHERE deleted_at IS NULL AND (name LIKE $1 OR kind IN ('page', 'tab')) ORDER BY id", [`${name}%`]);
  return { records: records.rows, history: history.rows, designs: designs.rows };
}

describe('an object that was made in the Builder', () => {
  let company: string;
  let tasks: string[];
  let roomOfTask: string;
  let before: Awaited<ReturnType<typeof everything>>;
  let full: Awaited<ReturnType<typeof stored>>;

  beforeAll(async () => {
    company = await create('Lead', lead('Example Rooms Inc'));
    before = await everything();

    await newRoom();
    await newField(ROOM, 'Seats__c', { type: 'Number', precision: 4, scale: 0, trackHistory: true });
    await newField(ROOM, 'Code__c', { type: 'AutoNumber', displayFormat: 'R-{0000}', startingNumber: 1 });
    await newField(ROOM, 'Company__c', { type: 'Lookup', referenceTo: 'Lead' });
    await newField(ROOM, 'Old__c', { type: 'Text', length: 20 });
    await save('validationRule', `${ROOM}.Not_Empty`, { active: true, errorConditionFormula: 'Seats__c < 0', errorMessage: 'A room has seats.' });
    await save('listView', `${ROOM}.Big`, { label: 'Big', columns: ['Name', 'Seats__c'], filters: [] }, 'Big');
    await p.designs.save(builder(person(MEMBER)), { kind: 'listView', name: `${ROOM}.Mine`, label: 'Carl only', body: { columns: ['Name'], filters: [] }, baseVersion: null, ownerId: MEMBER });
    const app = (await p.designs.get(builder(), { kind: 'app', name: 'Main' }))!;
    await p.designs.save(builder(), { kind: 'app', name: 'Main', label: app.label, body: { tabs: ['standard-Lead', ROOM] }, baseVersion: app.version });

    const made = await p.records.saveMany(p.ctx(), ROOM, Array.from({ length: 200 }, (_, i) => ({ values: { Name: `Room ${i}`, Seats__c: i, Old__c: 'old', Company__c: i % 2 ? company : null } })));
    const ids = made.map((r) => (r as { id: string }).id);
    await p.records.saveMany(p.ctx(), ROOM, ids.slice(0, 50).map((id) => ({ id, values: { Seats__c: 500 } })));
    await p.records.remove(p.ctx(), ROOM, ids[199]!);
    await p.designs.remove(builder(), { kind: 'field', name: `${ROOM}.Old__c` });
    tasks = [await create('Task', { Subject: 'Clean it', Status: 'Not Started', WhatId: ids[0]! }), await create('Task', { Subject: 'Paint it', Status: 'Not Started', WhatId: ids[1]!, WhoId: company })];
    roomOfTask = ids[0]!;
    await create('Note', { Title: 'About the room', ParentId: ids[0]! });
    await create('FeedComment', { FeedItemId: await create('FeedItem', { Name: 'Nice room', ParentId: ids[0]! }) });
    full = await stored();
  });

  it('is shown first with all that goes along', async () => {
    const preview = await p.schema.previewDeleteObject(builder(), ROOM);
    expect(preview).toMatchObject({ refused: null, uses: [], records: 199, apps: ['Main App'] });
    expect(preview.goes).toEqual([
      { kind: 'field', count: 3, labels: ['Code', 'Company', 'Seats'] }, { kind: 'layout', count: 1, labels: ['Meeting Room Layout'] }, { kind: 'validationRule', count: 1, labels: [`${ROOM}.Not_Empty`] },
      { kind: 'listView', count: 4, labels: ['All', 'Big', 'Recently Viewed'] }, { kind: 'page', count: 1, labels: ['Meeting Room Record Page'] }, { kind: 'tab', count: 1, labels: ['Meeting Rooms'] },
      { kind: 'reportType', count: 1, labels: ['Meeting Rooms'] },
    ]);
  });

  it('goes to the bin as one, and is nowhere any more', async () => {
    const entries = (await p.designs.history(builder(), { limit: 1 }))[0]!.id;
    await remove();
    expect(await p.records.objects().then((all) => all.map((o) => o.name))).not.toContain(ROOM);
    for (const kind of ['field', 'layout', 'listView', 'validationRule'] as const) expect(await p.designs.list(builder(), { kind, object: ROOM })).toEqual([]);
    for (const kind of ['tab', 'reportType'] as const) expect(await p.designs.get(builder(), { kind, name: ROOM })).toBeNull();
    expect((await p.designs.get(builder(), { kind: 'app', name: 'Main' }))!.body['tabs']).toEqual(['standard-Lead']);
    expect((await p.records.describe('Task')).fields.find((f) => f.name === 'WhatId')!.referenceTo).not.toContain(ROOM);
    expect((await p.records.recycleBin(p.ctx())).items.map((b) => b.object)).not.toContain(ROOM);
    await expect(p.records.query(p.ctx(), { object: ROOM, fields: ['Id'] })).rejects.toThrow('There is no object named');

    const bin = await p.designs.bin(builder());
    expect(bin.map((d) => d.name).sort()).toEqual([ROOM, `${ROOM}.Old__c`]);
    const history = (await p.designs.history(builder(), { limit: 50 })).filter((e) => e.id > entries);
    expect(history.map((e) => `${e.kind} ${e.action}: ${e.summary}`)).toEqual(['object deleted: Deleted the object Meeting Room and everything that belongs to it', 'app saved: Removed the tab of the deleted object Meeting Room']);
    expect(history[0]!.changes).toContainEqual({ path: 'List view (4)', kind: 'removed', before: 'All, Big, Recently Viewed, 1 private', after: null });
  });

  it('leaves activities with an empty Related To, and what hung on its records looks deleted', async () => {
    for (const id of tasks) expect((await p.records.get(p.ctx(), 'Task', id))!.values).toMatchObject({ WhatId: null });
    expect((await p.records.get(p.ctx(), 'Task', tasks[1]!))!.values['WhoId']).toBe(company);
    for (const name of ['Note', 'FeedItem', 'FeedComment']) expect((await p.records.query(p.ctx(), { object: name, fields: ['Id'] })).records).toEqual([]);
    expect((await p.records.recycleBin(p.ctx())).items).toEqual([]);
  });

  it('keeps its name and its key prefix, and nothing new can be made for it', async () => {
    const prefix = roomOfTask.slice(0, 3);
    expect((await refused('DUPLICATE', newRoom())).message).toContain('Undelete it or erase it under Objects and Fields, Deleted Objects');
    await refused('INVALID', save('listView', `${ROOM}.New`, { columns: ['Name'] }));
    await refused('INVALID', save('page', 'Another_Page', { type: 'RecordPage', sobjectType: ROOM }));
    const other = await newRoom('Other_Room__c', 'Other Room');
    expect(other.body['keyPrefix']).not.toBe(prefix);
    await refused('INVALID', save('object', 'Third_Room__c', { label: 'Third', pluralLabel: 'Thirds', keyPrefix: prefix }));
    await remove('Other_Room__c');
    await p.designs.erase(builder(), (await binned('Other_Room__c')).id);
  });

  it('does not come back in parts', async () => {
    const { rows: [layout] } = await p.db.query<{ id: string }>("SELECT id FROM crm_designs WHERE kind = 'layout' AND name LIKE $1", [`${ROOM}.%`]);
    expect((await refused('INVALID', p.designs.undelete(builder(), layout!.id))).message).toContain('was deleted with the object "Meeting Room"');
    await refused('INVALID', p.designs.erase(builder(), layout!.id));
    expect(await p.designs.deletedObjectOf(builder(), layout!.id)).toBe('Meeting Room');
    const old = (await p.designs.bin(builder(), { kind: 'field' }))[0]!;
    expect((await refused('INVALID', p.designs.undelete(builder(), old.id))).message).toContain('Undelete it first');
  });

  it('comes back with every part, record and line of history as it was', async () => {
    await p.designs.undelete(builder(), (await binned()).id);
    expect(await stored()).toEqual(full);
    expect((await p.records.get(p.ctx(), 'Task', tasks[0]!))!.values['WhatId']).toBe(roomOfTask);
    for (const name of ['Note', 'FeedItem', 'FeedComment']) expect((await p.records.query(p.ctx(), { object: name, fields: ['Id'] })).records).toHaveLength(1);
    expect((await p.designs.bin(builder())).map((d) => d.name)).toEqual([`${ROOM}.Old__c`]);
    expect((await p.records.recycleBin(p.ctx())).items.map((b) => b.object)).toEqual([ROOM]);
    expect((await p.records.create(p.ctx(), ROOM, { Name: 'After' })).id).toBeTruthy();
    expect((await p.designs.history(builder(), { limit: 1 }))[0]!.summary).toBe('Undeleted the object Meeting Room and what was deleted with it');
  });

  it('is erased without a trace: no table, sequence, index or row is left', async () => {
    await remove();
    await p.designs.erase(builder(), (await binned()).id);
    for (const id of tasks) {
      expect((await p.records.get(p.ctx(), 'Task', id))!.values['WhatId']).toBeNull();
      await p.records.remove(p.ctx(), 'Task', id);
    }
    await p.records.eraseDeleted(p.ctx(), 'Task', tasks);
    const after = await everything();
    expect(after.relations).toEqual(before.relations);
    // The app got two versions more: with the tab, and without it.
    expect(after.rows).toEqual({ ...before.rows, crm_design_versions: before.rows['crm_design_versions']! + 2 });
    expect(await p.designs.bin(builder())).toEqual([]);
    await newRoom();
    await remove();
    await p.designs.erase(builder(), (await binned()).id);
  });
});

describe('it is refused', () => {
  const uses = (error: DesignError): string[] => (error.details.references as readonly DesignUse[]).map((u) => `${u.kind} ${u.label}`);

  it('for standard objects and those that came with the program', async () => {
    expect((await refused('INVALID', remove('Lead'))).message).toContain('is a standard object');
    expect((await refused('INVALID', remove('Zone__c'))).message).toBe('"Zone" came with the program, so it can\'t be deleted.');
    expect((await p.schema.previewDeleteObject(builder(), 'Zone__c')).refused).toContain('came with the program');
    await refused('NOT_FOUND', remove('Nothing__c'));
  });

  it('while anything outside uses it, with everything that does', async () => {
    await newRoom();
    await newField(ROOM, 'Seats__c', { type: 'Number', precision: 4, scale: 0 });
    await newField(ROOM, 'Company__c', { type: 'Lookup', referenceTo: 'Lead' });
    await newField('Lead', 'Room__c', { type: 'Lookup', referenceTo: ROOM });
    await newField('Lead', 'Room_Name__c', { type: 'Text', formula: 'Room__r.Name' });
    await newField('Lead', 'Rooms__c', { type: 'Summary', summaryForeignKey: `${ROOM}.Company__c`, summaryOperation: 'count' });
    await save('validationRule', 'Lead.Room_Fits', { active: true, errorConditionFormula: 'Room__r.Seats__c < 1', errorMessage: 'Too small.' }, 'Room Fits');
    await save('layout', 'Lead.Second', { layoutSections: [], relatedLists: [{ relatedList: `${ROOM}.Company__c`, fields: ['Name'] }] }, 'Second');
    await save('quickAction', 'Lead.New_Room', { type: 'Create', targetObject: ROOM }, 'New Room');
    await save('flow', 'Book_Room', { start: { object: ROOM, triggerType: 'RecordAfterSave' } }, 'Book Room');
    await save('reportType', 'Rooms', { baseObject: ROOM }, 'Rooms');
    await save('report', 'Rooms_Report', { reportType: 'Rooms', columns: [] }, 'Rooms Report');
    await save('report', 'Own_Type', { reportType: ROOM, columns: [] }, 'On its own type');
    await save('report', 'Leads_With_Rooms', { reportType: `Lead$${ROOM}.Company__c`, columns: [] }, 'Leads with Rooms');
    await save('dashboard', 'Office', { dashboardGridLayout: { dashboardGridComponents: [{ dashboardComponent: { report: 'Rooms_Report' } }] } }, 'Office');
    await save('page', 'Home', { type: 'HomePage', flexiPageRegions: [{ name: 'main', itemInstances: [{ componentInstance: { componentName: 'list', componentInstanceProperties: [{ name: 'entityName', value: ROOM }] } }] }] }, 'Home');
    await save('button', 'Lead.Go', { url: `/lightning/o/${ROOM}/list` }, 'Go');
    await save('validationRule', 'Lead.Unrelated', { active: true, errorConditionFormula: 'ISBLANK(LastName)', errorMessage: `No ${ROOM} here.` }, 'Unrelated');

    const error = await refused('IN_USE', remove());
    expect(uses(error).sort()).toEqual([
      'button Go', 'dashboard Office', 'field Room', 'field Room Name', 'field Rooms', 'flow Book Room', 'layout Second', 'page Home', 'quickAction New Room', 'report Leads with Rooms', 'report On its own type', 'report Rooms Report',
      'reportType Rooms', 'validationRule Room Fits',
    ]);
    expect((await p.schema.previewDeleteObject(builder(), ROOM)).uses).toEqual(error.details.references);
    expect(await p.designs.get(builder(), { kind: 'object', name: ROOM })).not.toBeNull();
  });
});

describe('two objects that belong together', () => {
  const [HOUSE, FLOOR] = ['House__c', 'Floor__c'];
  beforeAll(async () => {
    await newRoom(HOUSE, 'House');
    await newRoom(FLOOR, 'Floor');
    await newField(FLOOR, 'House__c', { type: 'Lookup', referenceTo: HOUSE });
    await newField(FLOOR, 'Company__c', { type: 'Lookup', referenceTo: 'Lead' });
  });

  it('go one after the other, and come back the other way round', async () => {
    await refused('IN_USE', remove(HOUSE));
    await remove(FLOOR);
    await remove(HOUSE);
    expect((await refused('INVALID', p.designs.undelete(builder(), (await binned(FLOOR)).id))).message).toContain('Bring that back first');
    expect((await refused('IN_USE', p.designs.erase(builder(), (await binned(HOUSE)).id))).message).toContain('Erase or undelete "Floor" first');
    await p.designs.undelete(builder(), (await binned(HOUSE)).id);
    await p.designs.undelete(builder(), (await binned(FLOOR)).id);
  });

  it('and its lookups follow what happened to other records in the meantime', async () => {
    const names = ['Stays', 'Deleted meanwhile', 'Back meanwhile', 'Erased meanwhile'];
    const leads = await Promise.all(names.map((n) => create('Lead', lead(n))));
    const floors: string[] = [];
    for (const id of leads) floors.push(await create(FLOOR, { Name: 'Floor', Company__c: id }));
    await p.records.remove(p.ctx(), 'Lead', leads[2]!);
    await remove(FLOOR);
    await p.records.remove(p.ctx(), 'Lead', leads[1]!);
    await p.records.undelete(p.ctx(), 'Lead', leads[2]!);
    await p.db.query('DELETE FROM o_lead WHERE id = $1', [leads[3]!]);
    await p.designs.undelete(builder(), (await binned(FLOOR)).id);
    const now = async () => Promise.all(floors.map(async (id) => (await p.records.get(p.ctx(), FLOOR, id))!.values['Company__c']));
    expect(await now()).toEqual([leads[0], null, leads[2], null]);
    await p.records.undelete(p.ctx(), 'Lead', leads[1]!);
    expect(await now()).toEqual([leads[0], leads[1], leads[2], null]);
  });

  it('go one by one after 15 days, and a field that was deleted before them goes on its own day', async () => {
    await newField(HOUSE, 'Colour__c', { type: 'Text', length: 20 });
    await p.designs.remove(builder(), { kind: 'field', name: `${HOUSE}.Colour__c` });
    await p.designs.remove({ ...later(3), source: 'builder' }, { kind: 'object', name: FLOOR });
    await p.designs.remove({ ...later(4), source: 'builder' }, { kind: 'object', name: HOUSE });
    expect(await p.designs.purge(later(14))).toEqual([]);
    expect((await p.designs.purge(later(16))).map((d) => d.name)).toEqual([`${HOUSE}.Colour__c`]);
    expect((await p.designs.purge(later(18.5))).map((d) => d.name)).toEqual([FLOOR]);
    expect((await p.designs.purge(later(20))).map((d) => d.name)).toEqual([HOUSE]);
    const left = await p.db.query("SELECT relname FROM pg_class WHERE relname LIKE '%house__c%' OR relname LIKE '%floor__c%'");
    expect(left.rows).toEqual([]);
    expect(await p.designs.purge(later(40))).toEqual([]);
  });
});

describe('when something goes wrong', () => {
  const NAME = 'Broken__c';

  it('nothing is left half done', async () => {
    const failing = await testPlatform([...CRM, ...HANGING], { objectHook: { uses: async () => [], erased: async () => { throw new Error('Made-up failure'); } } });
    try {
      const ctx = failing.ctx('builder');
      await failing.schema.createObject(ctx, { name: NAME, label: 'Broken', pluralLabel: 'Broken', nameField: { label: 'Name', type: 'Text' }, allowActivities: true });
      const room = await failing.records.create(failing.ctx(), NAME, { Name: 'One' });
      const task = await failing.records.create(failing.ctx(), 'Task', { Subject: 'Call', Status: 'Not Started', WhatId: room.id });
      const { id } = await failing.designs.remove(ctx, { kind: 'object', name: NAME });
      await expect(failing.designs.erase(ctx, id)).rejects.toThrow('Made-up failure');
      await expect(failing.designs.purge({ ...failing.ctx('job'), now: new Date(NOW.getTime() + 20 * DAY) })).rejects.toThrow('Made-up failure');
      await failing.designs.undelete(ctx, id);
      expect((await failing.records.get(failing.ctx(), 'Task', task.id))!.values['WhatId']).toBe(room.id);
      expect((await failing.records.get(failing.ctx(), NAME, room.id))!.values['Name']).toBe('One');

      await failing.db.query('ALTER TABLE crm_cleared_lookups RENAME TO away');
      await expect(failing.designs.remove(ctx, { kind: 'object', name: NAME })).rejects.toThrow();
      await failing.db.query('ALTER TABLE away RENAME TO crm_cleared_lookups');
      expect(await failing.designs.get(ctx, { kind: 'tab', name: NAME })).not.toBeNull();
      expect(await failing.designs.bin(ctx)).toEqual([]);
    } finally {
      await failing.db.close();
    }
  });

  it('two people who delete it at once: one does, the other hears that it is gone', async () => {
    await newRoom(NAME, 'Twice');
    const results = await Promise.allSettled([remove(NAME), p.designs.remove(builder(person(MEMBER)), { kind: 'object', name: NAME })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.flatMap((r) => (r.status === 'rejected' ? [(r.reason as DesignError).code] : []))).toEqual(['NOT_FOUND']);
    const { id, deletedBy } = await binned(NAME);
    expect([OWNER, MEMBER]).toContain(deletedBy);
    const back = await Promise.allSettled([p.designs.undelete(builder(), id), p.designs.erase(builder(person(MEMBER)), id)]);
    expect(back.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });
});
