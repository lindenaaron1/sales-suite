import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { JsonObject } from '../../src/contracts.js';
import { lead, testPlatform, type TestPlatform } from '../support/platform.js';

/** What belongs to a field in the bin stays its own: another field may get its name, and its records come and go meanwhile. */
let p: TestPlatform;
let id: string;
beforeAll(async () => { p = await testPlatform(); });
beforeEach(async () => { id = (await p.records.create(p.ctx(), 'Lead', lead('Sample Co'))).id; });
afterAll(() => p.db.close());

const builder = () => p.ctx('builder');
const LOOKUP: JsonObject = { type: 'Lookup', referenceTo: 'Zone__c' };
const add = (name: string, body: JsonObject, object = 'Lead') => p.schema.createField(builder(), { object, name, label: name.replace(/__c$/, ''), body });
const remove = (name: string) => p.schema.deleteField(builder(), 'Lead', name);
const back = (gone: { readonly id: string }) => p.schema.undeleteField(builder(), gone.id);
const rename = (from: string, to: string) => p.designs.rename(builder(), { kind: 'field', name: `Lead.${from}` }, { name: `Lead.${to}` });
const value = async (field: string) => (await p.records.get(p.ctx(), 'Lead', id))!.values[field];
const set = (values: JsonObject) => p.records.update(p.ctx(), 'Lead', id, values as never);
const zone = async (Name = 'North') => (await p.records.create(p.ctx(), 'Zone__c', { Name })).id;
const bin = (record: string) => p.records.remove(p.ctx(), 'Zone__c', record);
const unbin = (record: string) => p.records.undelete(p.ctx(), 'Zone__c', record);
const waiting = async () => (await p.db.query('SELECT field, old_value FROM crm_cleared_lookups WHERE record_id = $1', [id])).rows;
/** A lead whose zone is in the recycle bin, and whose lookup was deleted after that. */
const both = async (field: string) => {
  const north = await zone();
  await add(field, LOOKUP);
  await set({ [field]: north });
  await bin(north);
  return { north, gone: await remove(field) };
};

describe('a link that waits for a deleted record', () => {
  it.each([['PlaceA__c', { type: 'Text', length: 80 }], ['PlaceB__c', { type: 'Lookup', referenceTo: 'Account' }], ['PlaceC__c', { type: 'Number', precision: 10, scale: 0 }], ['PlaceD__c', LOOKUP]] as [string, JsonObject][])(
    'never gets into a new field that has the name of its lookup: %s', async (field, body) => {
      const { north, gone } = await both(field);
      await add(field, body);
      await unbin(north);
      expect(await value(field)).toBeNull();
      await rename(field, `New${field}`);
      await back(gone);
      expect([await value(field), await value(`New${field}`), await waiting()]).toEqual([north, null, []]);
    });

  it('does not go along when the new field gets another name', async () => {
    const { north, gone } = await both('Spot__c');
    await add('Spot__c', { type: 'Lookup', referenceTo: 'Account' });
    await rename('Spot__c', 'Firm__c');
    await back(gone);
    expect(await value('Spot__c')).toBeNull();
    await unbin(north);
    expect([await value('Spot__c'), await value('Firm__c'), await waiting()]).toEqual([north, null, []]);
  });

  it('is there again when both are back, in either order', async () => {
    const one = await both('Area__c');
    await unbin(one.north);
    await back(one.gone);
    expect(await value('Area__c')).toBe(one.north);
    const two = await both('Area2__c');
    await back(two.gone);
    await unbin(two.north);
    expect([await value('Area2__c'), await waiting()]).toEqual([two.north, []]);
  });

  it('waits on when its record came back and was deleted anew while the lookup was in the bin', async () => {
    const { north, gone } = await both('Area3__c');
    await unbin(north);
    await bin(north);
    await back(gone);
    expect(await value('Area3__c')).toBeNull();
    await unbin(north);
    expect([await value('Area3__c'), await waiting()]).toEqual([north, []]);
  });

  it('is gone when the lookup points to another object by then, and when the lookup is erased', async () => {
    const north = await zone();
    await add('Turn__c', LOOKUP);
    await set({ Turn__c: north });
    await bin(north);
    const { label, version } = (await p.designs.get(p.ctx(), { kind: 'field', name: 'Lead.Turn__c' }))!;
    await p.schema.updateField(builder(), { object: 'Lead', name: 'Turn__c', label, body: { type: 'Lookup', referenceTo: 'Account' }, baseVersion: version, confirmDataLoss: true });
    await unbin(north);
    expect([await value('Turn__c'), await waiting()]).toEqual([null, []]);
    const { gone } = await both('Turn2__c');
    await add('Turn2__c', { type: 'Text', length: 20 });
    await p.schema.eraseField(builder(), gone.id);
    expect(await waiting()).toEqual([]);
  });
});

describe('a lookup that comes back', () => {
  it('is empty while its record is in the recycle bin, filled when that is back, and empty for good when it was erased', async () => {
    const [north, south] = [await zone(), await zone('South')];
    await add('Yard__c', LOOKUP);
    await set({ Yard__c: north });
    let gone = await remove('Yard__c');
    await bin(north);
    await back(gone);
    expect(await value('Yard__c')).toBeNull();
    await unbin(north);
    expect(await value('Yard__c')).toBe(north);
    await set({ Yard__c: south });
    gone = await remove('Yard__c');
    await bin(south);
    await p.records.eraseDeleted(p.ctx(), 'Zone__c', [south]);
    await back(gone);
    expect([await value('Yard__c'), await waiting()]).toEqual([null, []]);
  });

  it('deletes no record, also where it means that the record belongs to the other one', async () => {
    const north = await zone();
    await add('Owner_Zone__c', { ...LOOKUP, deleteConstraint: 'Cascade' });
    await set({ Owner_Zone__c: north });
    const gone = await remove('Owner_Zone__c');
    await bin(north);
    await back(gone);
    expect(await value('Owner_Zone__c')).toBeNull();
    await unbin(north);
    expect(await value('Owner_Zone__c')).toBe(north);
  });

  it('needs its object: says where that is, and never points to records of an erased one', async () => {
    const make = () => p.schema.createObject(builder(), { name: 'Dock__c', label: 'Dock', pluralLabel: 'Docks', nameField: { type: 'Text', label: 'Name' }, trackHistory: true });
    const drop = () => p.designs.remove(builder(), { kind: 'object', name: 'Dock__c' });
    await make();
    await add('Dock__c', { type: 'Lookup', referenceTo: 'Dock__c' });
    await add('Note__c', { type: 'Text', length: 40, trackHistory: true }, 'Dock__c');
    const dock = (await p.records.create(p.ctx(), 'Dock__c', { Name: 'East' })).id;
    await p.records.update(p.ctx(), 'Dock__c', dock, { Note__c: 'wet' } as never);
    const noted = await p.schema.deleteField(builder(), 'Dock__c', 'Note__c');
    await set({ Dock__c: dock });
    const gone = await remove('Dock__c');
    await drop();
    await expect(back(gone)).rejects.toMatchObject({ code: 'INVALID', message: 'This field points to the object "Dock", which is deleted. Undelete it first: Objects and Fields, Deleted Objects.' });
    const history = async () => (await p.db.query("SELECT 1 FROM crm_field_history WHERE object = 'Dock__c'")).rows.length;
    expect(await history()).toBeGreaterThan(0);
    await p.designs.erase(builder(), (await p.designs.bin(builder(), { kind: 'object' })).find((d) => d.name === 'Dock__c')!.id);
    expect(await history()).toBe(0);
    await expect(back(gone)).rejects.toMatchObject({ code: 'INVALID', message: "The object Dock__c that this field points to was erased, so the field can't come back." });
    await expect(back(noted)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await make();
    await back(gone);
    expect(await value('Dock__c')).toBeNull();
  });

  it('says that it is on no page layout', async () => {
    await add('Shown__c', { type: 'Text', length: 20 });
    expect((await back(await remove('Shown__c'))).note).toBe('Add it to page layouts again where you want to see it.');
  });
});

it('the history of a deleted field is none of a new field with its name, and comes back with it', async () => {
  const lines = async () => (await p.records.history(p.ctx(), 'Lead', id)).filter((h) => h.field !== 'created').map((h) => [h.field, h.oldValue, h.newValue]);
  await add('Color__c', { type: 'Text', length: 40, trackHistory: true });
  await set({ Color__c: 'red' });
  const gone = await remove('Color__c');
  expect(await lines()).toEqual([]);
  await add('Color__c', { type: 'Number', precision: 10, scale: 0, trackHistory: true });
  await set({ Color__c: 7 });
  expect(await lines()).toEqual([['Color__c', null, '7']]);
  await rename('Color__c', 'Shade__c');
  await back(gone);
  expect((await lines()).sort()).toEqual([['Color__c', null, 'red'], ['Shade__c', null, '7']]);
  await p.schema.eraseField(builder(), (await remove('Color__c')).id);
  expect(await lines()).toEqual([['Shade__c', null, '7']]);
  expect((await p.db.query("SELECT 1 FROM crm_field_history WHERE field LIKE 'deleted%'")).rows).toEqual([]);
});

it('a refusal says on which object the field is that uses this one', async () => {
  await add('Tag__c', { type: 'Text', length: 40 }, 'Account');
  await add('AccTag__c', { type: 'Text', formula: 'Account.Tag__c & "!"', formulaTreatBlanksAs: 'BlankAsBlank' }, 'Opportunity');
  await expect(p.schema.deleteField(builder(), 'Account', 'Tag__c')).rejects.toThrow('field "AccTag" of Opportunity (Formula)');
  await expect(p.designs.rename(builder(), { kind: 'field', name: 'Account.Tag__c' }, { name: 'Account.Tagged__c' })).rejects.toThrow('field "AccTag" of Opportunity (Formula)');
  const plan = await p.schema.previewFieldChange(builder(), { object: 'Account', name: 'Tag__c', body: { type: 'Number', precision: 10, scale: 0 } });
  expect(plan.refused).toContain('"AccTag" of Opportunity');
});
