import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lead, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(); });
afterAll(() => p.db.close());

const code = (name: string, startingNumber: number) => p.schema.createField(p.ctx("builder"), { object: "Lead", name, label: name.replace("__c", ""), body: { type: "AutoNumber", displayFormat: "C-{0000}", startingNumber } });
const numberOf = async (name: string): Promise<unknown> => {
  const { id } = await p.records.create(p.ctx(), 'Lead', lead(`Numbered ${name}`));
  return (await p.records.get(p.ctx(), 'Lead', id, [name]))!.values[name];
};

describe('an auto number', () => {
  it('that takes the name of an erased one starts at its own starting number', async () => {
    await code('Code__c', 100);
    expect(await numberOf('Code__c')).toBe('C-0100');
    const gone = await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Code__c');
    await p.schema.eraseField(p.ctx('builder'), gone.id);
    await code('Code__c', 5000);
    // The lead that was there got the first one.
    expect(await numberOf('Code__c')).toBe('C-5001');
  });

  it('gets a name that an erased one had', async () => {
    await code('First__c', 1);
    const gone = await p.schema.deleteField(p.ctx('builder'), 'Lead', 'First__c');
    await p.schema.eraseField(p.ctx('builder'), gone.id);
    await code('Second__c', 700);
    await p.designs.rename(p.ctx('builder'), { kind: 'field', name: 'Lead.Second__c' }, { name: 'Lead.First__c', label: 'First' });
    expect(await numberOf('First__c')).toMatch(/^C-070\d$/);
  });

  it('goes on where it was when it comes back from the bin, though another one had its name meanwhile, and numbers what was made in between', async () => {
    await code('Third__c', 300);
    const before = Number(String(await numberOf('Third__c')).slice(2));
    const gone = await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Third__c');
    await code('Third__c', 9000);
    expect(await numberOf('Third__c')).toMatch(/^C-900\d$/);
    const other = await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Third__c');
    await p.schema.eraseField(p.ctx('builder'), other.id);
    await p.schema.undeleteField(p.ctx('builder'), gone.id);
    const numbers = async () => (await p.records.query(p.ctx(), { object: 'Lead', fields: ['Name', 'Third__c'] })).records.map((r) => Number(String(r.values['Third__c']).slice(2))).sort((a, b) => a - b);
    // The lead that was made while the field was in the bin has the next number, and no number is missing or there twice.
    const upTo = (last: number) => Array.from({ length: last - 299 }, (_, i) => 300 + i);
    expect(await numbers()).toEqual(upTo(before + 1));
    expect(Number(String(await numberOf('Third__c')).slice(2))).toBe(before + 2);
    expect(await numbers()).toEqual(upTo(before + 2));
  });
});

it('an auto number with a date in it has the day of the person, not the one in London', async () => {
  const before = p.clock.now;
  p.clock.now = new Date('2027-01-01T03:30:00.000Z');
  try {
    await p.schema.createField(p.ctx('builder'), { object: 'Lead', name: 'Dated__c', label: 'Dated', body: { type: 'AutoNumber', displayFormat: '{YYYY}{MM}{DD}-{0}', startingNumber: 1 } });
    expect(await numberOf('Dated__c')).toMatch(/^20261231-\d+$/);
    const { records } = await p.records.query(p.ctx(), { object: 'Lead', fields: ['Dated__c'] });
    expect(new Set(records.map((r) => String(r.values['Dated__c']).slice(0, 8)))).toEqual(new Set(['20261231']));
  } finally {
    p.clock.now = before;
  }
});

describe('the time of the last change', () => {
  it('never goes back when work that began earlier saves later', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Clock Co'));
    p.clock.now = new Date('2026-12-21T17:00:00.000Z');
    const early = p.ctx('job');
    p.clock.now = new Date('2026-12-21T17:00:30.000Z');
    await p.records.update(p.ctx(), 'Lead', id, { City: 'Ashton' });
    const at = async () => (await p.records.get(p.ctx(), 'Lead', id, ['LastModifiedDate']))!.values['LastModifiedDate'];
    expect(await at()).toBe('2026-12-21T17:00:30.000Z');
    await p.records.update(early, 'Lead', id, { State: 'Illinois' });
    expect(String(await at()) > '2026-12-21T17:00:30.000Z').toBe(true);
  });
});
