import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chooseCurrency } from '../../src/money.js';
import { SaveError, type RecordValues } from '../../src/contracts.js';
import type { FieldModel } from '../../src/records/index.js';
import { coerce } from '../../src/records/save/coerce.js';
import { MEMBER, NOW, OWNER, lead, person, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(); });
afterAll(() => p.db.close());

async function refusal(work: Promise<unknown>): Promise<{ field: string | null; code: string; message: string }[]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof SaveError) return [...error.errors];
    throw error;
  }
  throw new Error('It was not refused.');
}

const create = (values: RecordValues, object = 'Lead') => p.records.create(p.ctx(), object, values);

describe('a new record', () => {
  it('gets the system fields, the defaults, its compounds and its formulas', async () => {
    const { id, values } = await create(lead('Defaults Co', { FirstName: ' Dana ', Street: 'Sample Street', City: 'Ashton', State: 'Illinois', PostalCode: '60505', Reasons__c: 'lower price; Faster Service;Lower Price', Fee__c: '$1,234.57' }));
    expect(id).toMatch(/^00Q[A-Za-z0-9]{15}$/);
    expect(values).toMatchObject({
      Id: id, OwnerId: OWNER, CreatedById: OWNER, LastModifiedById: OWNER, CreatedDate: NOW.toISOString(), SystemModstamp: NOW.toISOString(), IsDeleted: false,
      Name: 'Dana Tester', Address: 'Sample Street\nAshton, Illinois 60505', Status: 'New', DoNotCall: false, Attempts__c: 0, Phone: null,
      Reasons__c: 'Faster Service;Lower Price', Fee__c: 1234.57, Reason_Count__c: 2, Priority__c: 3234.57, Allowed_Area__c: false, Near_Home__c: true,
    });
  });

  it('keeps a value given as blank instead of its default', async () => {
    expect((await create(lead('Blank Co', { Attempts__c: null }))).values['Attempts__c']).toBeNull();
  });

  it('takes values as people type them, in their own time zone', async () => {
    const { values } = await create(lead('Typed Co', { Visit_At__c: '12/22/2026 2:30 PM', Retry_After__c: '12/24/26', DoNotCall: 'Yes', Fee__c: '1,000' }));
    expect(values).toMatchObject({ Visit_At__c: '2026-12-22T20:30:00.000Z', Retry_After__c: '2026-12-24', DoNotCall: true, Fee__c: 1000 });
  });

  it('may keep its own dates and id in a migration only', async () => {
    const own = { ...lead('Old Co'), Id: '00Q000000000000OLD', CreatedDate: '2026-11-26T04:26:29.000+0000', LastModifiedById: MEMBER };
    const [saved] = await p.records.saveMany(p.ctx('migration'), 'Lead', [{ values: own }], { allowAuditFields: true });
    expect(saved).toMatchObject({ ok: true, id: '00Q000000000000OLD', values: { CreatedDate: '2026-11-26T04:26:29.000Z', LastModifiedById: MEMBER } });
    expect((await refusal(create(own)))[0]!.code).toBe('INVALID_FIELD_FOR_INSERT_UPDATE');
  });
});

describe('checks', () => {
  it('reports every wrong value with a message', async () => {
    const errors = await refusal(create(lead('Wrong Co', {
      City: 'x'.repeat(41), Fee__c: 'abc', Attempts__c: 12345, Email: 'not an address', Retry_After__c: '2026-02-31', Last_Result__c: 'Something else', Zone__c: 'short', Nope__c: 1,
    })));
    expect(errors.map((e) => [e.field, e.code])).toEqual([
      ['City', 'STRING_TOO_LONG'], ['Fee__c', 'INVALID_TYPE_ON_FIELD_IN_RECORD'], ['Attempts__c', 'NUMBER_OUTSIDE_VALID_RANGE'], ['Email', 'INVALID_EMAIL_ADDRESS'],
      ['Retry_After__c', 'INVALID_TYPE_ON_FIELD_IN_RECORD'], ['Last_Result__c', 'INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST'], ['Zone__c', 'MALFORMED_ID'], [null, 'INVALID_FIELD'],
    ]);
    expect(errors[3]!.message).toBe('Email: "not an address" is not an e-mail address');
  });

  it('refuses a typed number with more decimal places than the field holds, and rounds what the program worked out', async () => {
    const wrong = async (values: RecordValues) => (await refusal(create(lead('Cents Co', values)))).map((e) => [e.field, e.code, e.message]);
    expect(await wrong({ Fee__c: '1.234' })).toEqual([['Fee__c', 'NUMBER_TOO_MANY_DECIMALS', "Fee: This field holds 2 decimal places, so 1.234 can't be saved"]]);
    expect(await wrong({ Attempts__c: 1.5 })).toEqual([['Attempts__c', 'NUMBER_TOO_MANY_DECIMALS', "Attempts: This field holds whole numbers only, so 1.5 can't be saved"]]);
    expect((await create(lead('Cents Co', { Fee__c: 0.1 + 0.2, Attempts__c: '2.0' }))).values).toMatchObject({ Fee__c: 0.3, Attempts__c: 2 });
    const worked = await p.records.create(p.ctx('automation'), 'Lead', lead('Cents Co', { Fee__c: 1234.565, Attempts__c: 1.5 }));
    expect(worked.values).toMatchObject({ Fee__c: 1234.57, Attempts__c: 2 });
  });

  it('refuses a comma for decimals and a percent sign in an amount, instead of dropping them', async () => {
    const wrong = async (Fee__c: string) => (await refusal(create(lead('Comma Co', { Fee__c })))).map((e) => [e.field, e.code, e.message]);
    for (const [typed, number] of [['1,5', '1.5'], ['1234,50', '1234.50'], ['12,34', '12.34'], ['0,99', '0.99'], ['1,2,3', '1.5'], ['0,500', '0.500'], ['1.234,56', '1234.56']]) {
      expect(await wrong(typed!), typed).toEqual([['Fee__c', 'NUMBER_WRITTEN_WRONG', `Fee: Use a point for decimals, for example ${number}`]]);
    }
    expect(await wrong('5%')).toEqual([['Fee__c', 'NUMBER_WRITTEN_WRONG', 'Fee: Write the number without a percent sign']]);
    expect((await create(lead('Comma Co', { Fee__c: '1,234.50' }))).values['Fee__c']).toBe(1234.5);
  });

  it('takes an amount with the sign of the chosen currency, and says what to type for any other', async () => {
    const wrong = async (Fee__c: string) => (await refusal(create(lead('Sign Co', { Fee__c })))).map((e) => e.message);
    expect(await wrong('€1,200')).toEqual(['Fee: Write only the number: 1200']);
    try {
      chooseCurrency('EUR');
      expect((await create(lead('Sign Co', { Fee__c: '€1,234.50' }))).values['Fee__c']).toBe(1234.5);
      expect(await wrong('€1.200')).toEqual(['Fee: This can mean 1200 or 1.2. Write only the number you mean']);
      expect(await wrong('£1,200')).toEqual(['Fee: Write only the number: 1200']);
      expect((await wrong('€1234567890.123')).join()).toContain('This field holds 2 decimal places');
      const precise = await refusal(p.records.create(p.ctx(), 'Opportunity', { Name: 'Sign deal', StageName: 'Contacted', Amount: '€9007199254740993' }));
      expect(precise[0]!.message).toContain('more digits than can be kept exactly');
    } finally {
      chooseCurrency(null);
    }
  });

  it('repeats a number that is too large as it was typed', async () => {
    const said = async (Fee__c: string | number) => (await refusal(create(lead('Rich Co', { Fee__c })))).map((e) => e.message);
    expect(await said('1234567890123456789')).toEqual(['Fee: 1234567890123456789 is too large for this field']);
    expect(await said('$9,999,999,999,999,999,999')).toEqual(['Fee: $9,999,999,999,999,999,999 is too large for this field']);
    // A program that sends it as a number has lost the last digits already.
    expect(await said(1234567890123456789)).toEqual(['Fee: this number is too large for this field']);
  });

  it('refuses a typed number that would come back as another one', () => {
    const kept = (value: string, scale = 2) => {
      const result = coerce({ name: 'Fee__c', label: 'Fee', type: 'currency', precision: 18, scale } as unknown as FieldModel, value, 'UTC', { exact: true });
      return result.error ? result.error.message : result.value;
    };
    expect(kept('999999999999999.99')).toContain('999999999999999.99 has more digits than can be kept exactly');
    expect(kept('9007199254740993', 0)).toContain('more digits than can be kept exactly');
    expect(kept('$9,999,999,999,999.99')).toBe(9999999999999.99);
    expect(kept('1234567890123456', 0)).toBe(1234567890123456);
    expect(kept('-100000000000000000', 0)).toBe(-100000000000000000);
    // So large that rounding hides that there is a third decimal place.
    expect(kept('1234567890123.456')).toContain("This field holds 2 decimal places, so 1234567890123.456 can't be saved");
    expect(kept('1234567890123.450')).toBe(1234567890123.45);
    // The digits a spreadsheet adds behind the ones that count.
    expect([kept('0.30000000000000004'), kept('0000000000000000012.50')]).toEqual([0.3, 12.5]);
  });

  it('asks for required fields, on a new record and when one is cleared', async () => {
    expect(await refusal(create({ City: 'Ashton' }))).toEqual([
      { field: 'Company', code: 'REQUIRED_FIELD_MISSING', message: 'Complete this field.' }, { field: 'LastName', code: 'REQUIRED_FIELD_MISSING', message: 'Complete this field.' },
    ]);
    const { id } = await create(lead('Clear Co'));
    expect((await refusal(p.records.update(p.ctx(), 'Lead', id, { Company: '  ' })))[0]!.field).toBe('Company');
  });

  it('lets a restricted picklist take only its values and an open one anything', async () => {
    const { values } = await create(lead('Pick Co', { Status: 'Something new', Last_Result__c: 'spoken to, wants no calls (END)' }));
    expect(values).toMatchObject({ Status: 'Something new', Last_Result__c: 'Spoken to, wants no calls (end)' });
  });

  it('refuses a formula field and a field only the server sets, unless the server says so', async () => {
    expect((await refusal(create(lead('Formula Co', { Priority__c: 1 }))))[0]!.message).toBe("This field can't be filled in: Priority__c.");
    const { id } = await create(lead('Converted Co'));
    await refusal(p.records.update(p.ctx(), 'Lead', id, { IsConverted: true }));
    await p.records.update(p.ctx(), 'Lead', id, { IsConverted: true }, { allowSystemFields: true });
    expect((await refusal(p.records.update(p.ctx(), 'Lead', id, { City: 'Ashton' })))[0]).toMatchObject({ code: 'CANNOT_UPDATE_CONVERTED_LEAD', message: 'This lead was converted, so it can no longer be changed.' });
  });

  it('keeps a unique field unique without regard to case, and names the other record', async () => {
    const first = await create(lead('First Co', { Ref__c: 'ab-1' }));
    expect(await refusal(create(lead('Second Co', { Ref__c: 'AB-1' })))).toEqual([{ field: 'Ref__c', code: 'DUPLICATE_VALUE', message: 'Ref: another record already has this value, and it must be unique.' }]);
    await p.records.update(p.ctx(), 'Lead', first.id, { Ref__c: 'AB-1' });
  });

  it('checks that a lookup points at a record of the right object', async () => {
    const zone = await create({ Name: 'North', Allowed__c: true, Offset__c: -6 }, 'Zone__c');
    const made = await create(lead('Zone Co', { Zone__c: zone.id }));
    expect(made.values).toMatchObject({ Allowed_Area__c: true, Zone_Next__c: -5 });
    expect((await refusal(create(lead('Zone Co', { Zone__c: `a01${'0'.repeat(15)}` }))))[0]!.code).toBe('INVALID_CROSS_REFERENCE_KEY');
    expect((await refusal(create(lead('Zone Co', { Zone__c: made.id }))))[0]!.code).toBe('FIELD_INTEGRITY_EXCEPTION');
  });

  it('takes an id in its 15-character form', async () => {
    await p.records.create(p.ctx('migration'), 'Zone__c', { Id: 'a01A0000006Vm9uIAC', Name: '503' }, { allowAuditFields: true });
    expect((await create(lead('Short id Co', { Zone__c: 'a01A0000006Vm9u' }))).values['Zone__c']).toBe('a01A0000006Vm9uIAC');
    expect((await refusal(create(lead('Short id Co', { Zone__c: 'a01A0000006Vm9' }))))[0]!.code).toBe('MALFORMED_ID');
  });

  it('runs the validation rules on every save, with the values before it', async () => {
    const { id } = await create(lead('Rule Co', { DoNotCall: true }));
    expect(await refusal(p.records.update(p.ctx('import'), 'Lead', id, { DoNotCall: false, Status: 'Visit planned' }))).toEqual([
      { field: 'Visit_At__c', code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Pick a date and time for the visit.' },
      { field: 'DoNotCall', code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Do Not Call stays on.' },
    ]);
    expect((await p.records.get(p.ctx(), 'Lead', id))!.values).toMatchObject({ DoNotCall: true, Status: 'New' });
  });
});

describe('an update', () => {
  it('changes only what is given, and stamps who and when', async () => {
    const { id } = await create(lead('Update Co', { City: 'Ashton', Phone: '(555) 555-0100' }));
    p.clock.now = new Date('2026-12-21T18:00:00.000Z');
    const after = await p.records.update(p.ctx('page', person(MEMBER)), 'Lead', id, { City: 'Elton' });
    p.clock.now = NOW;
    expect(after.values).toMatchObject({ City: 'Elton', Phone: '(555) 555-0100', CreatedById: OWNER, LastModifiedById: MEMBER, LastModifiedDate: '2026-12-21T18:00:00.000Z' });
  });

  it('says when the record is gone', async () => {
    expect((await refusal(p.records.update(p.ctx(), 'Lead', `00Q${'x'.repeat(15)}`, { City: 'Elton' })))[0]!.code).toBe('ENTITY_IS_DELETED');
  });

  it('changes nothing in a dry run, but shows the result', async () => {
    const { id } = await create(lead('Dry Co', { City: 'Ashton' }));
    expect((await p.records.update(p.ctx(), 'Lead', id, { City: 'Elton' }, { dryRun: true })).values['City']).toBe('Elton');
    expect((await p.records.get(p.ctx(), 'Lead', id))!.values['City']).toBe('Ashton');
    const tried = await p.records.create(p.ctx(), 'Lead', lead('Never Co'), { dryRun: true });
    expect(await p.records.get(p.ctx(), 'Lead', tried.id)).toBeNull();
  });

  it('keeps the history of tracked fields', async () => {
    const { id } = await create(lead('History Co'));
    await p.records.update(p.ctx(), 'Lead', id, { Status: 'Contacted', City: 'Elton', Notes__c: 'long text' });
    const history = await p.records.history(p.ctx(), 'Lead', id);
    expect(history.map((h) => [h.field, h.oldValue, h.newValue])).toEqual(expect.arrayContaining([['Status', 'New', 'Contacted'], ['Notes__c', null, null]]));
    expect(history).toHaveLength(3);
    expect(history.at(-1)).toMatchObject({ field: 'created', label: 'Created.', by: OWNER });
  });
});

describe('roll-ups and standard behaviour', () => {
  it('sums and counts the children, always up to date', async () => {
    const account = await create({ Name: 'Example Holdings' }, 'Account');
    expect(account.values).toMatchObject({ Total_Won__c: 0, Opportunity_Count__c: 0 });
    const one = await create({ Name: 'One', AccountId: account.id, Amount: 100, StageName: 'Closed Won' }, 'Opportunity');
    await create({ Name: 'Two', AccountId: account.id, Amount: 50 }, 'Opportunity');
    expect(one.values).toMatchObject({ IsWon: true, IsClosed: true, Probability: 100 });
    expect((await p.records.get(p.ctx(), 'Account', account.id))!.values).toMatchObject({ Total_Won__c: 100, Opportunity_Count__c: 2 });
    await p.records.remove(p.ctx(), 'Opportunity', one.id);
    expect((await p.records.get(p.ctx(), 'Account', account.id))!.values).toMatchObject({ Total_Won__c: 0, Opportunity_Count__c: 1 });
  });

  it('fills in when a task was completed, and empties it when it is opened again', async () => {
    const task = await create({ Subject: 'Call' }, 'Task');
    expect(task.values).toMatchObject({ Status: 'Not Started', IsClosed: false, CompletedDateTime: null });
    expect((await p.records.update(p.ctx(), 'Task', task.id, { Status: 'Completed' })).values).toMatchObject({ IsClosed: true, CompletedDateTime: NOW.toISOString() });
    expect((await p.records.update(p.ctx(), 'Task', task.id, { Status: 'Not Started' })).values).toMatchObject({ IsClosed: false, CompletedDateTime: null });
  });
});

describe('values of a record that is not saved', () => {
  it('reads stored fields, formulas and paths through lookups', async () => {
    const zone = await create({ Name: '212', Allowed__c: true, Offset__c: -6 }, 'Zone__c');
    const values = { ...lead('Draft Co'), Zone__c: zone.id, Reasons__c: 'Lower Price', Fee__c: 5, OwnerId: OWNER };
    expect(await p.records.readPaths(p.ctx(), { object: 'Lead', values }, ['Company', 'Priority__c', 'Zone__r.Name', 'Zone__r.Next_Offset__c', '$Record.Allowed_Area__c', 'Owner.Name'])).toEqual({
      Company: 'Draft Co', Priority__c: 1005, 'Zone__r.Name': '212', 'Zone__r.Next_Offset__c': -5, '$Record.Allowed_Area__c': true, 'Owner.Name': 'Olive Owner',
    });
  });
});
