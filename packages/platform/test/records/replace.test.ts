import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SaveError, type RecordValues, type SaveHook } from '../../src/contracts.js';
import { MEMBER, lead, OWNER, person, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
let saves = 0;
const rules: SaveHook = { name: 'rules', beforeSave: async () => { saves += 1; }, guardedFields: { Lead: ['Last_Result__c'] } };
beforeAll(async () => { p = await testPlatform(undefined, { hooks: [rules] }); });
afterAll(() => p.db.close());

const replace = (field: string, from: string, to: string | null, more = {}) => p.records.replaceValue(p.ctx('builder', person(MEMBER)), { object: 'Lead', field, from, to }, more);
const make = async (values: RecordValues): Promise<string> => (await p.records.create(p.ctx(), 'Lead', lead('Replace Co', values))).id;
const read = async (id: string, fields: string[]) => (await p.records.get(p.ctx(), 'Lead', id, fields))!.values;

describe('replacing a picklist value', () => {
  it('changes every record that has it, without automations, and says who did it and when', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => make({ Status: 'Contacted' })));
    const other = await make({ Status: 'New' });
    saves = 0;
    const progress: number[] = [];
    p.clock.now = new Date('2026-12-22T15:00:00.000Z');
    expect(await replace('Status', 'Contacted', 'Won', { batchSize: 2, onProgress: (done: number) => { progress.push(done); } })).toEqual({ count: 5 });
    expect(progress).toEqual([2, 4, 5]);
    expect(saves).toBe(0);
    for (const id of ids) expect(await read(id, ['Status', 'LastModifiedById', 'LastModifiedDate'])).toMatchObject({ Status: 'Won', LastModifiedById: MEMBER, LastModifiedDate: '2026-12-22T15:00:00.000Z' });
    expect(await read(other, ['Status', 'LastModifiedById'])).toMatchObject({ Status: 'New', LastModifiedById: OWNER });
    expect((await p.records.history(p.ctx(), 'Lead', ids[0]!))[0]).toMatchObject({ field: 'Status', oldValue: 'Contacted', newValue: 'Won', by: MEMBER, source: 'builder' });
    expect(await replace('Status', 'Contacted', 'Won')).toEqual({ count: 0 });
  });

  it('takes a value that the picklist does not have, and records in the recycle bin', async () => {
    const id = await make({ Status: 'Long gone' });
    await p.records.remove(p.ctx(), 'Lead', id);
    expect(await replace('Status', 'Long gone', 'New')).toEqual({ count: 1 });
    await p.records.undelete(p.ctx(), 'Lead', id);
    expect(await read(id, ['Status'])).toMatchObject({ Status: 'New' });
  });

  it('changes one value of several, in the list\'s order and never twice, or takes it out', async () => {
    const [both, one, near] = [await make({ Reasons__c: 'Lower Price;Late Delivery' }), await make({ Reasons__c: 'Late Delivery' }), await make({ Reasons__c: 'Other;Late' })];
    expect(await replace('Reasons__c', 'Late Delivery', 'Faster Service')).toEqual({ count: 2 });
    expect([await read(both, ['Reasons__c']), await read(one, ['Reasons__c']), await read(near, ['Reasons__c'])].map((v) => v['Reasons__c'])).toEqual(['Faster Service;Lower Price', 'Faster Service', 'Other;Late']);
    await replace('Reasons__c', 'Lower Price', 'Faster Service');
    expect(await read(both, ['Reasons__c'])).toMatchObject({ Reasons__c: 'Faster Service' });
    await replace('Reasons__c', 'Faster Service', null);
    expect(await read(both, ['Reasons__c'])).toMatchObject({ Reasons__c: null });
  });

  it.each([
    ['a field that follows a locked rule', 'Last_Result__c', 'Spoken to', null, 'follows a locked rule'],
    ['blank in a required field', 'Status', 'New', null, 'is required'],
    ['a value the picklist does not have', 'Status', 'New', 'Nope', 'Add it to the picklist first'],
    ['the same value', 'Status', 'New', 'New', 'another value'],
    ['another kind of field', 'City', 'Elton', 'Ashton', 'is not a picklist'],
  ])('refuses %s', async (_, field, from, to, message) => {
    const work = replace(field, from, to);
    await expect(work).rejects.toBeInstanceOf(SaveError);
    await expect(work).rejects.toThrow(message);
  });
});
