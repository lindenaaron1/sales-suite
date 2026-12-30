import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SaveError, type SaveHook } from '../../src/contracts.js';
import { MEMBER, CRM, NOW, OWNER, field, lead, person, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
const erased: string[] = [];
const remembers: SaveHook = {
  name: 'remembers what is erased',
  beforeErase: async (ctx, object, ids) => {
    if (object !== 'Lead') return;
    const { rows } = await ctx.db.query<{ company: string }>('SELECT company FROM o_lead WHERE id = ANY($1::text[])', [ids]);
    if (rows.some((r) => r.company === 'Keep me')) throw new Error('Not this one.');
    erased.push(...rows.map((r) => r.company));
  },
};
const caller = () => p.ctx('page', person(MEMBER, 'member'));

beforeAll(async () => {
  p = await testPlatform([
    ...CRM,
    field('Lead.Sealed__c', 'Sealed', { type: 'EncryptedText', length: 40, maskType: 'lastFour', maskChar: 'X' }),
    field('Lead.Hidden__c', 'Hidden', { type: 'Text', length: 40, access: { member: 'hidden' } }),
    field('Lead.Fixed__c', 'Fixed', { type: 'Text', length: 40, access: { member: 'readOnly' } }),
    field('Lead.Hidden_Copy__c', 'Hidden Copy', { type: 'Text', formula: 'Hidden__c' }),
    field('Task.Hidden_Link__c', 'Hidden Link', { type: 'Lookup', referenceTo: 'Lead', deleteConstraint: 'SetNull', access: { member: 'hidden' } }),
  ], { maySeeEncrypted: (user) => user.role === 'owner', hooks: [remembers] });
});
afterAll(() => p.db.close());

describe('the recycle bin', () => {
  it('takes the children along, clears the other lookups, and brings all of it back', async () => {
    const account = await p.records.create(p.ctx(), 'Account', { Name: 'Bin Holdings' });
    const lost = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Bin deal', AccountId: account.id, Amount: 5 });
    const early = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Deleted before', AccountId: account.id });
    const task = await p.records.create(p.ctx(), 'Task', { Subject: 'About the deal', WhatId: lost.id });
    await p.records.remove(p.ctx(), 'Opportunity', early.id);
    await p.records.remove(p.ctx(), 'Account', account.id);

    expect(await p.records.get(p.ctx(), 'Opportunity', lost.id)).toBeNull();
    const { items: bin } = await p.records.recycleBin(p.ctx());
    expect(bin.map((b) => [b.object, b.name, b.deletedBy])).toEqual(expect.arrayContaining([['Account', 'Bin Holdings', OWNER], ['Opportunity', 'Deleted before', OWNER]]));
    expect(bin).toHaveLength(2);

    expect((await p.records.undelete(p.ctx(), 'Account', account.id)).values).toMatchObject({ Name: 'Bin Holdings', Opportunity_Count__c: 1, IsDeleted: false });
    expect((await p.records.get(p.ctx(), 'Task', task.id))?.values['WhatId']).toBe(lost.id);
    await p.records.undelete(p.ctx(), 'Opportunity', early.id);
    expect((await p.records.recycleBin(p.ctx())).items).toEqual([]);
  });

  it('brings back what was deleted before its parent only while the parent is there', async () => {
    const account = await p.records.create(p.ctx(), 'Account', { Name: 'Gone Holdings' });
    const task = await p.records.create(p.ctx(), 'Task', { Subject: 'About the account', WhatId: account.id });
    await p.records.remove(p.ctx(), 'Task', task.id);
    await p.records.remove(p.ctx(), 'Account', account.id);
    await expect(p.records.undelete(p.ctx(), 'Task', task.id)).rejects.toThrow('Undelete the account it belongs to first.');
    await p.records.undelete(p.ctx(), 'Account', account.id);
    expect((await p.records.undelete(p.ctx(), 'Task', task.id)).values['WhatId']).toBe(account.id);

    await p.records.remove(p.ctx(), 'Task', task.id);
    await p.db.query('DELETE FROM o_account WHERE id = $1', [account.id]);
    expect((await p.records.undelete(p.ctx(), 'Task', task.id)).values['WhatId']).toBeNull();
    await p.records.remove(p.ctx(), 'Task', task.id);
    await p.records.eraseDeleted(p.ctx(), 'Task', [task.id]);
  });

  it('clears an ordinary lookup and restores it only where it is still blank', async () => {
    const zone = await p.records.create(p.ctx(), 'Zone__c', { Name: '414' });
    const other = await p.records.create(p.ctx(), 'Zone__c', { Name: '332' });
    const [a, b] = await Promise.all(['One', 'Two'].map((c) => p.records.create(p.ctx(), 'Lead', lead(c, { Zone__c: zone.id }))));
    // A record that only clears lookups takes nothing along; an account does.
    expect(await Promise.all(['Zone__c', 'Account'].map((name) => p.records.takesAlong(p.ctx(), name)))).toEqual([false, true]);
    await p.records.remove(p.ctx(), 'Zone__c', zone.id);
    expect((await p.records.get(p.ctx(), 'Lead', a!.id))!.values['Zone__c']).toBeNull();
    await p.records.update(p.ctx(), 'Lead', b!.id, { Zone__c: other.id });
    await p.records.undelete(p.ctx(), 'Zone__c', zone.id);
    expect((await p.records.get(p.ctx(), 'Lead', a!.id))!.values['Zone__c']).toBe(zone.id);
    expect((await p.records.get(p.ctx(), 'Lead', b!.id))!.values['Zone__c']).toBe(other.id);
  });

  it('frees a unique value while deleted, and refuses to bring back a duplicate', async () => {
    const first = await p.records.create(p.ctx(), 'Lead', lead('First', { Ref__c: 'BIN-1' }));
    await p.records.remove(p.ctx(), 'Lead', first.id);
    await p.records.create(p.ctx(), 'Lead', lead('Second', { Ref__c: 'BIN-1' }));
    await expect(p.records.undelete(p.ctx(), 'Lead', first.id)).rejects.toBeInstanceOf(SaveError);
  });

  it('erases on request and after 15 days', async () => {
    const [a, b] = await Promise.all(['Erase 1', 'Erase 2'].map((c) => p.records.create(p.ctx(), 'Lead', lead(c))));
    await p.records.remove(p.ctx(), 'Lead', a!.id);
    await p.records.remove(p.ctx(), 'Lead', b!.id);
    expect(await p.records.eraseDeleted(p.ctx(), 'Lead', [a!.id])).toBe(1);
    p.clock.now = new Date(NOW.getTime() + 14.9 * 86_400_000);
    expect(await p.records.purgeRecycleBin(p.ctx('job'))).toBe(0);
    p.clock.now = new Date(NOW.getTime() + 15.1 * 86_400_000);
    expect(await p.records.purgeRecycleBin(p.ctx('job'))).toBeGreaterThan(0);
    p.clock.now = NOW;
    await expect(p.records.undelete(p.ctx(), 'Lead', b!.id)).rejects.toBeInstanceOf(SaveError);
  });

  it('shows a hook each record before it is erased, and keeps all of them when the hook fails', async () => {
    const [gone, kept] = await Promise.all(['Let me go', 'Keep me'].map((c) => p.records.create(p.ctx(), 'Lead', lead(c))));
    for (const { id } of [gone!, kept!]) await p.records.remove(p.ctx(), 'Lead', id);
    await expect(p.records.eraseDeleted(p.ctx(), 'Lead', [gone!.id, kept!.id])).rejects.toThrow('Not this one.');
    expect((await p.records.recycleBin(p.ctx(), { object: 'Lead' })).items.map((b) => b.id)).toEqual(expect.arrayContaining([gone!.id, kept!.id]));
    expect(await p.records.eraseDeleted(p.ctx(), 'Lead', [gone!.id])).toBe(1);
    expect(erased.filter((c) => c === 'Let me go')).toHaveLength(1);
    await p.records.undelete(p.ctx(), 'Lead', kept!.id);
  });
});

describe('field access of a role', () => {
  it('leaves out hidden fields, and refuses them in filters and on save', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Access Co', { Hidden__c: 'h', Fixed__c: 'f' }));
    const seen = (await p.records.get(caller(), 'Lead', id))!.values;
    expect(seen).not.toHaveProperty('Hidden__c');
    expect(seen).toMatchObject({ Fixed__c: 'f', Hidden_Copy__c: 'h' });
    await expect(p.records.query(caller(), { object: 'Lead', fields: ['Id'], filters: [{ field: 'Hidden__c', operator: 'equals', value: 'h' }] })).rejects.toThrow('There is no field "Hidden__c"');
    await expect(p.records.update(caller(), 'Lead', id, { Hidden__c: 'x' })).rejects.toBeInstanceOf(SaveError);
    await expect(p.records.update(caller(), 'Lead', id, { Fixed__c: 'x' })).rejects.toBeInstanceOf(SaveError);
    await p.records.update({ ...caller(), source: 'automation' }, 'Lead', id, { Fixed__c: 'x', Hidden__c: 'y' });
    await p.records.update(caller(), 'Lead', id, { City: 'Ashton' });
    expect((await p.records.get(p.ctx(), 'Lead', id))!.values).toMatchObject({ Fixed__c: 'x', Hidden__c: 'y', City: 'Ashton' });
  });

  it('reads nothing through a lookup that is hidden, by no path, filter or sort', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Behind Co'));
    const task = await p.records.create(p.ctx(), 'Task', { Subject: 'Linked', Hidden_Link__c: id });
    const paths = ['Hidden_Link__r.Company', 'Hidden_Link__r.Id', 'Hidden_Link__r.Owner.Name'];
    const whole = (await p.records.query(p.ctx(), { object: 'Task', fields: ['Subject', ...paths], filters: [{ field: 'Id', operator: 'equals', value: task.id }] })).records[0]!.values;
    expect(whole).toMatchObject({ 'Hidden_Link__r.Company': 'Behind Co', 'Hidden_Link__r.Id': id });
    const seen = (await p.records.query(caller(), { object: 'Task', fields: ['Subject', ...paths], filters: [{ field: 'Id', operator: 'equals', value: task.id }] })).records[0]!.values;
    expect(Object.keys(seen)).toEqual(['Subject']);
    for (const path of paths) {
      await expect(p.records.query(caller(), { object: 'Task', fields: ['Id'], filters: [{ field: path, operator: 'notEqual', value: 'x' }] })).rejects.toThrow(`There is no field "${path}"`);
      await expect(p.records.query(caller(), { object: 'Task', fields: ['Id'], sort: [{ field: path, direction: 'asc' }] })).rejects.toThrow(`There is no field "${path}"`);
    }
    // A lookup that is not hidden still leads on.
    expect((await p.records.query(caller(), { object: 'Task', fields: ['Owner.Name'], filters: [{ field: 'Id', operator: 'equals', value: task.id }] })).records[0]!.values).toHaveProperty('Owner.Name');
  });

  it('does not find a record by a hidden field', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Findable Co', { Hidden__c: 'zebra', City: 'Elton', Phone: '(555) 555-0142' }));
    const count = (search: string, ctx = caller()) => p.records.count(ctx, { object: 'Lead', fields: [], search });
    expect(await count('zebra', p.ctx())).toBe(1);
    expect(await count('zebra')).toBe(0);
    expect(await count('findable zebra')).toBe(0);
    expect(await count('findable elton')).toBe(1);
    expect(await count('555 555 0142')).toBe(1);
    expect(await p.records.search(caller(), 'zebra')).toEqual([]);
    expect((await p.records.search(p.ctx(), 'zebra')).flatMap((f) => f.records.map((r) => r.id))).toEqual([id]);
  });
});

describe('encrypted text', () => {
  it('is stored sealed, masked for people without the permission, and kept when the mask comes back', async () => {
    const { id, values } = await p.records.create(p.ctx(), 'Lead', lead('Sealed Co', { Sealed__c: 'one-two-4567' }));
    expect(values['Sealed__c']).toBe('one-two-4567');
    const { rows } = await p.db.query<{ sealed__c: string }>('SELECT sealed__c FROM o_lead WHERE id = $1', [id]);
    expect(rows[0]!.sealed__c).not.toContain('4567');
    const shown = (await p.records.get(caller(), 'Lead', id))!.values['Sealed__c'];
    expect(shown).toBe('XXX-XXX-4567');
    await p.records.update(caller(), 'Lead', id, { Sealed__c: shown!, City: 'Elton' });
    expect((await p.records.get(p.ctx(), 'Lead', id))!.values['Sealed__c']).toBe('one-two-4567');
    await expect(p.records.query(p.ctx(), { object: 'Lead', fields: ['Id'], filters: [{ field: 'Sealed__c', operator: 'equals', value: 'abc' }] })).rejects.toThrow("can't be filtered");
  });
});
