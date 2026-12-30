import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FilterItem, FilterOperator, QuerySpec, RecordValues, RowRule } from '../../src/contracts.js';
import { MEMBER, lead, person, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
let zone: string;

const LEADS: RecordValues[] = [
  lead('alpha Example', { City: 'Ashton', Deal_Size__c: 300, Status: 'New', Reasons__c: 'Lower Price;Faster Service', Visit_At__c: '2026-12-21T06:00:00Z', Retry_After__c: '2026-12-21', Phone: '(555) 555-0101' }),
  lead('Bravo Example, Inc.', { City: 'Northfield', Deal_Size__c: 100, Status: 'Won', Reasons__c: 'Lower Price', Visit_At__c: '2026-12-22T05:59:59Z', Retry_After__c: '2026-12-14', DoNotCall: true }),
  lead('Charlie 100%_Example', { City: null, Deal_Size__c: null, Status: 'Contacted', Last_Result__c: 'Spoken to, wants no calls (end)', Visit_At__c: '2026-12-22T06:00:00Z', Retry_After__c: '2027-01-01' }),
  lead('delta Example', { City: 'ashton', Deal_Size__c: 200, Status: 'New', Last_Result__c: 'Spoken to', FirstName: 'Dee', OwnerId: MEMBER }),
];

beforeAll(async () => {
  p = await testPlatform();
  zone = (await p.records.create(p.ctx(), 'Zone__c', { Name: 'North', Allowed__c: true, Offset__c: -6 })).id;
  await p.records.saveMany(p.ctx('import'), 'Lead', LEADS.map((values, i) => ({ values: i === 0 ? { ...values, Zone__c: zone } : values })));
});
afterAll(() => p.db.close());

const letters = async (spec: Partial<QuerySpec>, ctx = p.ctx()) =>
  (await p.records.query(ctx, { object: 'Lead', fields: ['Company'], sort: [{ field: 'Company', direction: 'asc' }], ...spec })).records.map((r) => String(r.values['Company'])[0]!.toLowerCase()).join('');
const where = (field: string, operator: FilterOperator, value: FilterItem['value'], more: Partial<FilterItem> = {}) => letters({ filters: [{ field, operator, value, ...more }] });

describe('filters mean what they mean in a list view', () => {
  it.each<[string, FilterOperator, FilterItem['value'], string]>([
    ['Company', 'equals', 'ALPHA EXAMPLE', 'a'],
    ['Company', 'equals', 'Alpha Example, delta example', 'ad'],
    ['Company', 'equals', '"Bravo Example, Inc."', 'b'],
    ['Company', 'equals', 'Bravo Example, Inc.', 'b'],
    ['Company', 'contains', 'EXAMPLE', 'abcd'],
    ['Company', 'contains', '100%_', 'c'],
    ['Company', 'startsWith', 'a,b', 'ab'],
    ['Company', 'endsWith', 'inc.', 'b'],
    ['Company', 'notContain', 'alpha, bravo', 'cd'],
    ['City', 'equals', 'Ashton', 'ad'],
    ['City', 'notEqual', 'Ashton', 'bc'],
    ['City', 'equals', '', 'c'],
    ['City', 'notEqual', null, 'abd'],
    ['City', 'isNull', true, 'c'],
    ['City', 'isNull', 'false', 'abd'],
    ['City', 'in', ['ashton', 'NORTHFIELD'], 'abd'],
    ['City', 'notIn', ['Ashton'], 'bc'],
    ['Deal_Size__c', 'greaterThan', '100', 'ad'],
    ['Deal_Size__c', 'greaterOrEqual', '$100', 'abd'],
    ['Deal_Size__c', 'lessThan', 200, 'b'],
    ['Deal_Size__c', 'equals', '100, 300', 'ab'],
    ['Deal_Size__c', 'equals', '1,300', ''],
    ['DoNotCall', 'equals', 'True', 'b'],
    ['DoNotCall', 'notEqual', true, 'acd'],
    ['Status', 'equals', 'New,Won', 'abd'],
    ['Status', 'notEqual', 'New,Won', 'c'],
    ['Last_Result__c', 'equals', 'Spoken to, Spoken to, wants no calls (end)', 'cd'],
    ['Reasons__c', 'includes', 'Faster Service;Lower Price', 'a'],
    ['Reasons__c', 'includes', 'Faster Service,Lower Price', 'ab'],
    ['Reasons__c', 'excludes', 'Faster Service', 'bcd'],
    ['Reasons__c', 'equals', 'Lower Price;Faster Service', 'a'],
    ['Visit_At__c', 'equals', 'TODAY', 'ab'],
    ['Visit_At__c', 'greaterThan', 'TODAY', 'c'],
    ['Visit_At__c', 'equals', '12/22/2026', 'c'],
    ['Visit_At__c', 'lessOrEqual', '2026-12-21T06:00:00Z', 'a'],
    ['Retry_After__c', 'equals', 'LAST_N_DAYS:7', 'ab'],
    ['Retry_After__c', 'equals', 'last 7 days', 'ab'],
    ['Retry_After__c', 'equals', 'NEXT_YEAR', 'c'],
    ['Retry_After__c', 'lessThan', 'THIS_WEEK', 'b'],
    ['Reason_Count__c', 'greaterThan', 1, 'a'],
    ['Allowed_Area__c', 'equals', true, 'a'],
    ['Zone__r.Name', 'equals', 'North', 'a'],
    ['Zone__r.Next_Offset__c', 'equals', -5, 'a'],
    ['Owner.Name', 'contains', 'member', 'd'],
    ['Name', 'equals', 'dee tester', 'd'],
  ])('%s %s %j gives %s', async (field, operator, value, expected) => {
    expect(await where(field, operator, value)).toBe(expected);
  });

  it('takes a value with a comma whole when it is literal', async () => {
    expect(await where('Company', 'equals', 'alpha Example, delta Example', { literal: true })).toBe('');
    expect(await where('Company', 'equals', 'bravo example, inc.', { literal: true })).toBe('b');
  });

  it('refuses a comma for decimals, instead of dropping it or looking for two numbers', async () => {
    for (const typed of ['1,5', '1234,50', '12,34', '0,99', '100,300']) {
      if (typed === '100,300') expect(await where('Deal_Size__c', 'equals', typed)).toBe('');
      else await expect(where('Deal_Size__c', 'greaterThan', typed), typed).rejects.toThrow(`"${typed}" is not a number. Use a point for decimals, for example ${typed.replace(',', '.')}. Check the filter on Deal Size.`);
    }
    expect(await where('Deal_Size__c', 'lessThan', '1,234.50')).toBe('abd');
    expect(await where('Deal_Size__c', 'equals', '100, 300')).toBe('ab');
  });

  it('says what is wrong with a value, an operator, a field or the logic', async () => {
    await expect(where('Deal_Size__c', 'equals', 'many')).rejects.toThrow('"many" is not a number. Check the filter on Deal Size.');
    await expect(where('Retry_After__c', 'equals', 'someday')).rejects.toThrow('"someday" is not a date');
    for (const endless of ['LAST_N_DAYS:99999999999999999999', 'NEXT 40000 DAYS', 'LAST_N_YEARS:30000', 'N_MONTHS_AGO:999999']) await expect(where('Retry_After__c', 'equals', endless), endless).rejects.toThrow('is not a date');
    expect(await where('Retry_After__c', 'equals', 'LAST_N_YEARS:100')).toBeTypeOf('string');
    await expect(where('DoNotCall', 'contains', 'x')).rejects.toThrow("can't be filtered with this operator");
    await expect(where('Nope__c', 'equals', 1)).rejects.toThrow('There is no field "Nope__c" on Lead.');
  });
});

it('a filter with thousands of commas is answered at once, and one with too many values is refused', async () => {
  for (const [field, piece] of [['Status', '000'], ['Status', 'Won'], ['City', 'x'], ['Deal_Size__c', '1']] as const) {
    for (const count of [250, 500, 900, 1000, 1001, 10_000]) {
      const began = performance.now();
      const answer = await where(field, 'equals', Array.from({ length: count }, () => piece).join(', ')).catch((e: Error) => e.message);
      expect(performance.now() - began, `${field}, ${count} values`).toBeLessThan(2000);
      if (count > 1000) expect(answer).toContain('has too many values: at most 1,000');
      else expect(answer).not.toContain('too many');
    }
  }
}, 60_000);

describe('filter logic', () => {
  const filters: FilterItem[] = [{ field: 'City', operator: 'equals', value: 'Ashton' }, { field: 'Status', operator: 'equals', value: 'Won' }, { field: 'Deal_Size__c', operator: 'greaterThan', value: 250 }];
  it.each([[null, ''], ['1 OR 2', 'x'], ['(1 OR 2) AND NOT 3', 'bd'], ['1 AND (2 OR 3)', 'a'], ['NOT 1 AND (2 or not 3)', 'bc']])('%s', async (logic, expected) => {
    if (expected === 'x') await expect(letters({ filters, logic })).rejects.toThrow('Filter 3 is not used');
    else expect(await letters({ filters, logic })).toBe(expected);
  });
  it('refuses a mix without parentheses, a filter that is not there, and nonsense', async () => {
    await expect(letters({ filters, logic: '1 AND 2 OR 3' })).rejects.toThrow('Add parentheses');
    await expect(letters({ filters, logic: '1 AND 2 AND 3 AND 4' })).rejects.toThrow('uses filter 4');
    await expect(letters({ filters, logic: '(1 AND 2 AND 3' })).rejects.toThrow('Check the filter logic');
    await expect(letters({ filters, logic: '1 AND 2 AND 3; DROP TABLE x' })).rejects.toThrow('Check the filter logic');
  });
});

describe('sorting and paging', () => {
  const sorted = (field: string, direction: 'asc' | 'desc', nulls?: 'first' | 'last') => letters({ sort: [{ field, direction, nulls }, { field: 'Company', direction: 'asc' }] });
  it('puts blanks first going up and last going down, or where the caller says', async () => {
    expect(await sorted('Deal_Size__c', 'asc')).toBe('cbda');
    expect(await sorted('Deal_Size__c', 'desc')).toBe('adbc');
    expect(await sorted('Deal_Size__c', 'asc', 'last')).toBe('bdac');
  });
  it('sorts text without regard to case, picklists by their order, and formulas and lookups', async () => {
    expect(await sorted('City', 'asc')).toBe('cadb');
    expect(await sorted('Status', 'asc')).toBe('adcb');
    expect(await sorted('Priority__c', 'desc')).toBe('abcd');
    expect(await sorted('Owner.Name', 'asc')).toBe('dabc');
  });
  it('pages, and counts all when asked', async () => {
    const page = await p.records.query(p.ctx(), { object: 'Lead', fields: ['Company', 'Priority__c', 'Zone__r.Allowed__c'], sort: [{ field: 'Company', direction: 'desc' }], limit: 2, offset: 2, withTotal: true });
    expect(page.records.map((r) => r.values)).toEqual([
      { Company: 'Bravo Example, Inc.', Priority__c: 1000, 'Zone__r.Allowed__c': false }, { Company: 'alpha Example', Priority__c: 2000, 'Zone__r.Allowed__c': true },
    ]);
    expect(page.total).toBe(4);
    expect(await p.records.count(p.ctx(), { object: 'Lead', fields: [], filters: [{ field: 'City', operator: 'equals', value: 'Ashton' }] })).toBe(2);
  });
});

describe('who asks', () => {
  it('filters by owner and works formulas out for the person', async () => {
    expect(await letters({ scope: 'mine' }, p.ctx('page', person(MEMBER, 'member')))).toBe('d');
    await expect(p.records.query(p.ctx(), { object: 'User', fields: ['Name'], scope: 'mine' })).rejects.toThrow("Users have no owner, so they can't be filtered");
    const picky = p.ctx('page', person(undefined, 'owner', { Home_Cities__c: 'Northfield, Elton' }));
    expect(await letters({ filters: [{ field: 'Near_Home__c', operator: 'equals', value: true }] }, picky)).toBe('b');
  });
});

describe('a formula with a filtered roll-up', () => {
  it('works when AND or OR leaves the roll-up out, and when it does not', async () => {
    const formula = { type: 'Checkbox', formulaTreatBlanksAs: 'BlankAsBlank' };
    const add = (name: string, source: string) => p.designs.save(p.ctx('builder'), { kind: 'field', name: `Account.${name}`, label: name, body: { ...formula, label: name, formula: source }, baseVersion: null });
    await add('Won_Here__c', 'AND(NOT(ISBLANK($User.Home_Cities__c)), Total_Won__c > 100)');
    await add('Won_Or_Free__c', 'OR(ISBLANK($User.Home_Cities__c), Total_Won__c > 100)');
    const big = await p.records.create(p.ctx(), 'Account', { Name: 'Big Roll-up' });
    await p.records.create(p.ctx(), 'Account', { Name: 'Small Roll-up' });
    await p.records.create(p.ctx(), 'Opportunity', { Name: 'One', AccountId: big.id, Amount: 500, StageName: 'Closed Won' });
    const ask = async (ctx = p.ctx()) => (await p.records.query(ctx, {
      object: 'Account', fields: ['Name', 'Won_Here__c', 'Won_Or_Free__c'], sort: [{ field: 'Name', direction: 'asc' }],
      filters: [{ field: 'Name', operator: 'contains', value: 'Roll-up' }, { field: 'Won_Or_Free__c', operator: 'equals', value: true }],
    })).records.map((r) => Object.values(r.values));
    expect(await ask()).toEqual([['Big Roll-up', false, true], ['Small Roll-up', false, true]]);
    expect(await ask(p.ctx('page', person(undefined, 'owner', { Home_Cities__c: 'Elton' })))).toEqual([['Big Roll-up', true, true]]);
  });
});

describe('$Record in a formula', () => {
  it.each(['formulaField', 'validationRule', 'defaultValue'] as const)('is refused by Check Syntax: %s', async (kind) => {
    const [error] = await p.schema.checkFormula(p.ctx(), { object: 'Lead', kind, resultType: 'boolean', formula: 'ISBLANK($Record.City)' });
    expect(error!.message).toContain('$Record works only in an automation: here, write City instead.');
  });
});

describe('search', () => {
  it('finds every word anywhere, and a phone however it is typed', async () => {
    expect(await letters({ search: 'EXAMPLE northf' })).toBe('b');
    expect(await letters({ search: '555-555-0101' })).toBe('a');
    expect(await letters({ search: '+1 (555) 555 0101' })).toBe('a');
    expect(await letters({ search: '100%' })).toBe('c');
  });
  it('in a list also finds the picklist values and the names of other records that its columns show', async () => {
    const searchColumns = ['Name', 'Status', 'Reasons__c', 'Zone__r.Name', 'OwnerId'];
    expect(await letters({ search: 'contacted' })).toBe('');
    expect(await letters({ search: 'Contact', searchColumns })).toBe('c');
    expect(await letters({ search: 'lower price', searchColumns })).toBe('ab');
    expect(await letters({ search: 'carl', searchColumns })).toBe('d');
    expect(await letters({ search: 'carl member new', searchColumns })).toBe('d');
    expect(await letters({ search: 'ashton new', searchColumns })).toBe('ad');
    expect(await letters({ search: 'carl', searchColumns: ['Name'] })).toBe('');
    expect(await letters({ search: 'nobody', searchColumns })).toBe('');
    expect(await p.records.count(p.ctx(), { object: 'Lead', fields: [], search: 'lower', searchColumns })).toBe(2);
  });
  it('keeps the rule about whose records a person sees for the names, whatever the rule calls its own tables', async () => {
    const found = async (own: number): Promise<number> => {
      const rows: RowRule = (object, r) => (object === 'Lead' ? null : `EXISTS (SELECT 1 FROM (SELECT ${own} AS own) n WHERE n.own = 1 AND ${r}.id IS NOT NULL)`);
      return p.records.count({ ...p.ctx(), rows }, { object: 'Lead', fields: [], search: 'carl', searchColumns: ['Name', 'OwnerId'] });
    };
    expect(await found(1)).toBe(1);
    expect(await found(2)).toBe(0);
  });
  it('says which columns of a list are searched', async () => {
    const columns = ['Name', 'Company', 'Status', 'Reasons__c', 'OwnerId', 'Owner.Name', 'Zone__r.Name', 'Address', 'Owner.Email', 'Deal_Size__c', 'DoNotCall', 'Visit_At__c', 'CreatedDate', 'Nothing'];
    expect([...await p.records.searchedColumns(p.ctx(), 'Lead', columns)]).toEqual(columns.slice(0, 8));
  });
  it('looks through every object, names that start with the words first', async () => {
    await p.records.create(p.ctx(), 'Account', { Name: 'Delta Example Holdings' });
    const found = await p.records.search(p.ctx(), 'dee');
    expect(found.map((f) => [f.object, f.records.map((r) => r.values['Name'])])).toEqual([['Lead', ['Dee Tester']]]);
    expect((await p.records.search(p.ctx(), 'delta')).map((f) => f.object)).toEqual(['Account', 'Lead']);
  });
  it('the search page looks in the fields of the search layout, a list in every text', async () => {
    const save = (searchFields: string[], baseVersion: number | null) => p.designs.save(p.ctx('builder'), { kind: 'searchLayout', name: 'Lead.Search', label: 'Lead Search', body: { object: 'Lead', searchFields }, baseVersion });
    const found = async (text: string) => (await p.records.search(p.ctx(), text)).map((f) => f.object);
    expect(await found('northf')).toEqual(['Lead']);
    await save(['Name'], null);
    expect(await found('northf')).toEqual([]);
    expect(await found('tester')).toEqual(['Lead']);
    expect(await letters({ search: 'northf', searchLayoutOnly: true })).toBe('');
    expect(await letters({ search: 'EXAMPLE northf' })).toBe('b');
    await save([], 1);
    expect(await found('northf')).toEqual(['Lead']);
  });
});
