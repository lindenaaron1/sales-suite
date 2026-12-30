import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject } from '../../src/contracts.js';
import { DesignError, type DesignErrorCode } from '../../src/design-store/index.js';
import { MEMBER, CRM, field, person, testPlatform, type TestPlatform } from '../support/platform.js';

const REASON = 'The program itself uses this field. Its label can be changed.';
let p: TestPlatform;
beforeAll(async () => {
  p = await testPlatform([
    ...CRM,
    field('Lead.Site__c', 'Site', { type: 'Text', length: 40 }),
    field('Lead.Floor__c', 'Floor', { type: 'Text', length: 40 }),
    { ...field('Lead.Key__c', 'Key', { type: 'Text', length: 40, unique: true, inlineHelpText: 'Before' }), lockedParts: [{ path: 'type', reason: REASON }, { path: 'unique', reason: REASON }] },
  ]);
});
afterAll(() => p.db.close());

async function refused(code: DesignErrorCode, work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => null, (e: unknown) => e);
  if (!(error instanceof DesignError)) throw error ?? new Error('It was not refused.');
  expect(error.code).toBe(code);
  return error.message;
}
const builder = () => p.ctx('builder');
const save = (kind: DesignKind, name: string, label: string, body: JsonObject, baseVersion: number | null) => p.designs.save(builder(), { kind, name, label, body, baseVersion });
const list = (label: string, columns: string[]): JsonObject => ({ label, columns, filters: [] });

describe('what comes back must still fit', () => {
  it('an old version that shows a deleted field is refused and names it, until the field is back', async () => {
    const ref = { kind: 'listView' as const, name: 'Lead.Old' };
    await save('listView', ref.name, 'Old', list('Old', ['Company', 'Site__c']), null);
    await save('listView', ref.name, 'Old', list('Old', ['Company']), 1);
    const deleted = await p.schema.deleteField(builder(), 'Lead', 'Site__c');
    const message = await refused('INVALID', p.designs.restore(builder(), ref, 1));
    expect(message).toContain('the field "Site"');
    expect((await p.designs.get(p.ctx(), ref))!.version).toBe(2);
    await p.schema.undeleteField(builder(), deleted.id);
    expect((await p.designs.restore(builder(), ref, 1)).version).toBe(3);
    await save('listView', ref.name, 'Old', list('Old', ['Company']), 3);
  });

  it('a design from the bin is held to the same, and stays there', async () => {
    await save('listView', 'Lead.Binned', 'Binned', list('Binned', ['Floor__c']), null);
    const view = await p.designs.remove(builder(), { kind: 'listView', name: 'Lead.Binned' });
    await p.schema.deleteField(builder(), 'Lead', 'Floor__c');
    expect(await refused('INVALID', p.designs.undelete(builder(), view.id))).toContain('the field "Floor"');
    expect((await p.designs.bin(p.ctx(), { kind: 'listView' })).map((d) => d.name)).toEqual(['Lead.Binned']);
  });

  it('a deleted flow and a renamed field count too', async () => {
    const ref = { kind: 'quickAction' as const, name: 'Lead.Go' };
    await save('flow', 'Going', 'Going', {}, null);
    await save('quickAction', ref.name, 'Go', { type: 'Flow', flowDefinition: 'Going' }, null);
    await save('quickAction', ref.name, 'Go', { type: 'Flow' }, 1);
    await p.designs.remove(builder(), { kind: 'flow', name: 'Going' });
    expect(await refused('INVALID', p.designs.restore(builder(), ref, 1))).toContain('the automation "Going"');

    await p.schema.createField(builder(), { object: 'Lead', name: 'First__c', label: 'First', body: { type: 'Text', length: 10 } });
    await save('listView', 'Lead.Renaming', 'Renaming', list('Renaming', ['First__c']), null);
    await save('listView', 'Lead.Renaming', 'Renaming', list('Renaming', ['Company']), 1);
    await p.designs.rename(builder(), { kind: 'field', name: 'Lead.First__c' }, { name: 'Lead.Second__c' });
    expect(await refused('INVALID', p.designs.restore(builder(), { kind: 'listView', name: 'Lead.Renaming' }, 1))).toContain('the field "First"');
  });

  it('a name that never existed stops nobody', async () => {
    await save('listView', 'Lead.Odd', 'Odd', list('Odd', ['Never_There__c']), null);
    await save('listView', 'Lead.Odd', 'Odd', list('Odd', ['Company']), 1);
    expect((await p.designs.restore(builder(), { kind: 'listView', name: 'Lead.Odd' }, 1)).version).toBe(3);
  });
});

describe('a field that is deleted while designs are open', () => {
  const make = (name: string) => p.schema.createField(builder(), { object: 'Lead', name, label: name.replace('__c', ''), body: { type: 'Text', length: 10 } });

  it('is not saved back by a page that was opened before', async () => {
    await make('Meanwhile__c');
    await save('listView', 'Lead.Tab', 'Tab', list('Tab', ['Company']), null);
    const { id } = await p.schema.deleteField(builder(), 'Lead', 'Meanwhile__c');
    expect(await refused('INVALID', save('listView', 'Lead.Tab', 'Tab', list('Tab', ['Company', 'Meanwhile__c']), 1))).toContain('"Meanwhile" (Columns)');
    expect((await p.designs.get(p.ctx(), { kind: 'listView', name: 'Lead.Tab' }))!.version).toBe(1);
    await p.schema.undeleteField(builder(), id);
    expect((await save('listView', 'Lead.Tab', 'Tab', list('Tab', ['Company', 'Meanwhile__c']), 1)).version).toBe(2);
  });

  it("leaves the columns of another person's private list view, but not its filters", async () => {
    await make('Own__c');
    const caller = p.ctx('page', person(MEMBER, 'member'));
    const own = (body: JsonObject, baseVersion: number | null) => p.designs.save(caller, { kind: 'listView', name: 'Lead.Mine', label: 'Mine', body, baseVersion, ownerId: MEMBER });
    const filters = [{ field: 'Own__c', operation: 'equals', value: 'x' }];
    await own({ ...list('Mine', ['Company', 'Own__c']), filters, sortField: 'Own__c', sortOrder: 'Asc' }, null);

    const [use] = await p.designs.whereUsed(builder(), { kind: 'field', name: 'Lead.Own__c' });
    expect(use).toMatchObject({ name: '', label: 'A private list view of another person', ownerId: MEMBER });
    expect(use!.letsGo).toBeUndefined();
    expect(await refused('IN_USE', p.schema.deleteField(builder(), 'Lead', 'Own__c'))).toContain('a private list view of another person (');

    await own({ ...list('Mine', ['Company', 'Own__c']), sortField: 'Own__c', sortOrder: 'Asc' }, 1);
    expect((await p.designs.whereUsed(builder(), { kind: 'field', name: 'Lead.Own__c' }))[0]).toMatchObject({ letsGo: true });
    // Their maker can still take the field off themselves, so for them it stays in the way.
    expect((await p.designs.whereUsed(caller, { kind: 'field', name: 'Lead.Own__c' }))[0]!.letsGo).toBeUndefined();
    await p.schema.deleteField(builder(), 'Lead', 'Own__c');
    expect((await p.designs.get(caller, { kind: 'listView', name: 'Lead.Mine' }))!.body).toEqual(list('Mine', ['Company']));
  });
});

describe('a layout that comes back', () => {
  const ref = { kind: 'layout' as const, name: 'Lead.Back' };
  const layout = (...fields: string[]): JsonObject => ({ layoutSections: [{ label: 'All', layoutColumns: [{ layoutItems: fields.map((field) => ({ field })) }] }] });
  const NOTE = 'The field "Passing" was deleted since, so it was left out.';
  beforeAll(async () => {
    await p.schema.createField(builder(), { object: 'Lead', name: 'Passing__c', label: 'Passing', body: { type: 'Text', length: 10 } });
    await save('layout', ref.name, 'Back', layout('Company', 'Passing__c'), null);
    await save('layout', ref.name, 'Back', layout('Company'), 1);
  });

  it('leaves out a field that was deleted since, and says so', async () => {
    const field = await p.schema.deleteField(builder(), 'Lead', 'Passing__c');
    expect(await p.designs.restore(builder(), ref, 1)).toMatchObject({ version: 3, body: layout('Company'), note: NOTE });
    expect((await p.designs.versions(p.ctx(), ref)).find((v) => v.version === 3)!.summary).toBe(`Restored version 1. ${NOTE}`);
    await p.schema.undeleteField(builder(), field.id);
    const whole = await p.designs.restore(builder(), ref, 1);
    expect(whole.body).toEqual(layout('Company', 'Passing__c'));
    expect(whole.note).toBeUndefined();
  });

  it('does the same from the bin', async () => {
    const binned = await p.designs.remove(builder(), ref);
    await p.schema.deleteField(builder(), 'Lead', 'Passing__c');
    expect(await p.designs.undelete(builder(), binned.id)).toMatchObject({ body: layout('Company'), note: NOTE });
    expect((await p.designs.get(p.ctx(), ref))!.body).toEqual(layout('Company'));
  });

  it('is still refused for a field that was only renamed', async () => {
    await p.schema.createField(builder(), { object: 'Lead', name: 'Early__c', label: 'Early', body: { type: 'Text', length: 10 } });
    const { version } = (await p.designs.get(p.ctx(), ref))!;
    await save('layout', ref.name, 'Back', layout('Early__c'), version);
    await save('layout', ref.name, 'Back', layout('Company'), version + 1);
    await p.designs.rename(builder(), { kind: 'field', name: 'Lead.Early__c' }, { name: 'Lead.Late__c' });
    expect(await refused('INVALID', p.designs.restore(builder(), ref, version + 1))).toContain('the field "Early"');
  });
});

describe('a field that the program uses', () => {
  const ref = { kind: 'field' as const, name: 'Lead.Key__c' };
  it("can't be deleted or get another name or type", async () => {
    const message = `"Key" can't be deleted. ${REASON}`;
    expect(await refused('LOCKED', p.schema.deleteField(builder(), 'Lead', 'Key__c'))).toBe(message);
    expect(await refused('LOCKED', p.designs.rename(builder(), ref, { name: 'Lead.Other__c' }))).toContain(REASON);
    const { body, version, label } = (await p.designs.get(p.ctx(), ref))!;
    for (const change of [{ type: 'TextArea' }, { unique: false }] as JsonObject[]) expect(await refused('LOCKED', save('field', ref.name, label, { ...body, ...change }, version))).toContain(REASON);
  });
  it('says so in its description and when another type is tried', async () => {
    const describe = await p.records.describe('Lead');
    expect(describe.fields.filter((f) => f.usedByProgram).map((f) => [f.name, f.usedByProgram])).toEqual([['Key__c', REASON]]);
    expect((await p.schema.previewFieldChange(p.ctx(), { object: 'Lead', name: 'Key__c', body: { type: 'TextArea' } })).refused).toBe(REASON);
  });
  it('gets another label and help text', async () => {
    await p.designs.rename(builder(), ref, { label: 'Key number' });
    const { body, version } = (await p.designs.get(p.ctx(), ref))!;
    expect(await save('field', ref.name, 'Key code', { ...body, inlineHelpText: 'After' }, version)).toMatchObject({ label: 'Key code', body: { inlineHelpText: 'After' } });
  });
});

describe('the layout an object names', () => {
  it("can't be deleted or renamed, not even with a yes", async () => {
    const ref = { kind: 'object' as const, name: 'Lead' };
    const { body, version, label } = (await p.designs.get(p.ctx(), ref))!;
    await save('object', 'Lead', label, { ...body, layoutAssignment: 'Lead Layout' }, version);
    const layout = { kind: 'layout' as const, name: 'Lead.Lead Layout' };
    expect((await p.designs.whereUsed(p.ctx(), layout)).map((u) => `${u.kind} ${u.name}`)).toEqual(['object Lead']);
    expect(await refused('IN_USE', p.designs.remove(builder(), layout, { evenIfUsed: true }))).toContain('object "Lead"');
    await refused('IN_USE', p.designs.rename(builder(), layout, { name: 'Lead.Other' }));
  });
});
