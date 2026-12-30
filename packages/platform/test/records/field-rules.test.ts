import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject, RecordValues, RunContext, SaveHook } from '../../src/contracts.js';
import { SaveError } from '../../src/contracts.js';
import { DesignError } from '../../src/design-store/index.js';
import { referencesOf } from '../../src/design-store/references.js';
import { filterSources, keepOffered, offeredValues } from '../../src/field-rules.js';
import { MEMBER, CRM, field, lead, person, picklist, testPlatform, type TestPlatform } from '../support/platform.js';

/** Field Dependencies and lookup filters. */

const dependent = (controllingField: string, offered: Readonly<Record<string, readonly string[]>>, values: readonly string[], more: JsonObject = {}): JsonObject => ({
  ...picklist(values), controllingField, valueSettings: values.flatMap((v) => {
    const by = Object.keys(offered).filter((c) => offered[c]!.includes(v));
    return by.length > 0 ? [{ controllingFieldValue: by, valueName: v }] : [];
  }), ...more,
});
const filterOf = (items: JsonObject[], more: JsonObject = {}): JsonObject => ({ active: true, isOptional: false, filterItems: items, ...more });

const DESIGNS = [
  ...CRM,
  field('Lead.Country_Pick__c', 'Country Pick', { type: 'Picklist', valueSet: picklist(['USA', 'Canada', 'France']) }),
  field('Lead.Region__c', 'Region', { type: 'Picklist', required: true, valueSet: { ...dependent('Country_Pick__c', { USA: ['Illinois', 'Ohio'], Canada: ['Ontario'] }, ['Illinois', 'Ohio', 'Ontario']), valueSetDefinition: picklist(['Illinois', 'Ohio', 'Ontario'], { start: 'Ohio' })['valueSetDefinition']! } }),
  field('Lead.Quarter__c', 'Quarter', { type: 'Text', length: 40, defaultValue: '"North"' }),
  field('Lead.Vip__c', 'VIP', { type: 'Checkbox', defaultValue: 'false' }),
  field('Lead.Gifts__c', 'Gifts', { type: 'MultiselectPicklist', valueSet: dependent('Vip__c', { checked: ['Wine', 'Card'], unchecked: ['Card'] }, ['Wine', 'Card', 'Book']) }),
  field('Opportunity.Contact_Lead__c', 'Contact Lead', { type: 'Lookup', referenceTo: 'Lead', lookupFilter: filterOf(
    [{ field: 'Lead.City', operation: 'equals', value: 'Ashton' }, { field: 'Lead.Assigned_To__c', operation: 'equals', valueField: '$User.Id' }, { field: 'Lead.Zone__r.Allowed__c', operation: 'equals', value: 'True' }],
    { booleanFilter: '1 OR (2 AND 3)', errorMessage: 'Pick a lead of Ashton or one of yours.', infoMessage: 'Only leads near you.' }) }),
  field('Opportunity.Referrer__c', 'Referrer', { type: 'Lookup', referenceTo: 'Lead', lookupFilter: filterOf([{ field: 'Lead.City', operation: 'equals', valueField: '$Source.Description_City__c' }]) }),
  field('Opportunity.Description_City__c', 'Description City', { type: 'Text', length: 40 }),
  field('Opportunity.Hint__c', 'Hint', { type: 'Lookup', referenceTo: 'Lead', lookupFilter: filterOf([{ field: 'Lead.City', operation: 'equals', value: 'Ashton' }], { isOptional: true }) }),
  field('Opportunity.Sleeping__c', 'Sleeping', { type: 'Lookup', referenceTo: 'Lead', lookupFilter: filterOf([{ field: 'Lead.City', operation: 'equals', value: 'Ashton' }], { active: false }) }),
  field('Lead.District__c', 'District', { type: 'Picklist', valueSet: dependent('Region__c', { Ohio: ['Lucas'], Ontario: ['Peel'] }, ['Lucas', 'Peel']) }),
  field('Lead.Season__c', 'Season', { type: 'Picklist', required: true, valueSet: { ...dependent('Vip__c', { checked: ['Fall'] }, ['Fall']), valueSetDefinition: { value: [{ valueName: 'Fall', label: 'Fall', default: false, isActive: false }] } } }),
  field('Lead.Town__c', 'Town', { type: 'Text', formula: 'City' }),
  field('Opportunity.Place__c', 'Place', { type: 'Text', formula: 'Description_City__c' }),
  field('Opportunity.Flag__c', 'Flag', { type: 'Checkbox', defaultValue: 'false' }),
  field('Opportunity.Match__c', 'Match', { type: 'Lookup', referenceTo: 'Lead', lookupFilter: filterOf([{ field: 'Lead.Town__c', operation: 'equals', valueField: '$Source.Place__c' }]) }),
  { ...field('Opportunity.Own_Lead__c', 'Own Lead', { type: 'Lookup', referenceTo: 'Lead' }), lockedParts: [{ path: 'type', reason: 'The program uses it.' }] },
  { ...field('Lead.Own_Pick__c', 'Own Pick', { type: 'Picklist', valueSet: picklist(['A', 'B']) }), lockedParts: [{ path: 'type', reason: 'The program uses it.' }] },
];

const must: SaveHook = { name: 'Locked', mustSave: ({ given }) => given?.['DoNotCall'] === true || given?.['Description_City__c'] === 'Must be saved' };

let p: TestPlatform;
let ids: Record<'ashton' | 'elton' | 'mine', string>;
beforeAll(async () => {
  p = await testPlatform(DESIGNS, { hooks: [must] });
  const zone = (await p.records.create(p.ctx(), 'Zone__c', { Name: 'Central', Allowed__c: true })).id;
  const make = async (company: string, values: RecordValues): Promise<string> => (await p.records.create(p.ctx('automation'), 'Lead', lead(company, { ...values }))).id;
  ids = { ashton: await make('Ashton Co', { City: 'Ashton' }), elton: await make('Elton Co', { City: 'Elton' }), mine: await make('Mine Co', { City: 'Elton', Assigned_To__c: MEMBER, Zone__c: zone }) };
});
afterAll(() => p.db.close());

const errorsOf = async (work: Promise<unknown>): Promise<unknown> => work.then(() => 'saved', (e: unknown) => {
  if (!(e instanceof SaveError)) throw e;
  return e.errors.map((x) => [x.field, x.message]);
});
const newLead = (values: RecordValues, source: RunContext['source'] = 'page') => p.records.create(p.ctx(source), 'Lead', lead('Dependent Co', values));
const deal = (values: RecordValues, ctx = p.ctx()) => p.records.create(ctx, 'Opportunity', { Name: 'Deal', StageName: 'Contacted', CloseDate: '2027-01-20', ...values });

it('a field that was given as blank stays blank, though it has a default', async () => {
  const quarterOf = async (values: RecordValues): Promise<unknown> => (await p.records.get(p.ctx(), 'Lead', (await newLead({ Country_Pick__c: 'USA', Region__c: 'Ohio', ...values })).id))!.values['Quarter__c'];
  expect([await quarterOf({}), await quarterOf({ Quarter__c: null })]).toEqual(['North', null]);
});

describe('a dependent picklist', () => {
  it('offers what belongs to the controlling value, and nothing while that is blank', async () => {
    const { fields } = await p.records.describe('Lead');
    const [region, gifts] = ['Region__c', 'Gifts__c'].map((n) => fields.find((f) => f.name === n)!) as [never, never];
    const offered = (of: never, values: RecordValues): string[] => [...offeredValues(of, fields, (n) => values[n])!];
    expect([offered(region, { Country_Pick__c: 'USA' }), offered(region, { Country_Pick__c: 'France' }), offered(region, {})]).toEqual([['Illinois', 'Ohio'], [], []]);
    expect([offered(gifts, { Vip__c: true }), offered(gifts, {})]).toEqual([['Wine', 'Card'], ['Card']]);
    expect(keepOffered('Wine;Card', new Set(['Card']))).toBe('Card');
    expect(offeredValues(fields.find((f) => f.name === 'Status')!, fields, () => null)).toBeNull();
    expect(offeredValues(region, fields.filter((f) => f.name !== 'Country_Pick__c'), () => null), 'the person may not see the controlling field').toBeNull();
  });

  it('never offers or asks for an inactive value', async () => {
    const { fields } = await p.records.describe('Lead');
    expect([...offeredValues(fields.find((f) => f.name === 'Season__c')!, fields, () => true)!]).toEqual([]);
    expect((await newLead({ Country_Pick__c: 'France', Vip__c: true })).values['Season__c']).toBeNull();
  });

  it('gets no default, may be empty only when nothing is offered, and refuses what a person can not choose', async () => {
    const saved = await newLead({ Country_Pick__c: 'France' });
    expect(saved.values['Region__c']).toBeNull();
    expect(await errorsOf(newLead({ Country_Pick__c: 'USA' }))).toEqual([['Region__c', 'Complete this field.']]);
    expect(await errorsOf(newLead({ Country_Pick__c: 'USA', Region__c: 'Ontario' }))).toEqual([['Region__c', "Region: this value isn't available for the chosen Country Pick."]]);
    expect(await errorsOf(newLead({ Country_Pick__c: 'Canada', Region__c: 'Ontario', Gifts__c: 'Wine;Card' }))).toEqual([['Gifts__c', "Gifts: this value isn't available for the chosen VIP."]]);
    expect((await newLead({ Country_Pick__c: 'Canada', Region__c: 'Ontario', Vip__c: true, Gifts__c: 'Wine;Card' })).values['Gifts__c']).toBe('Wine;Card');
  });

  it('is not checked for an import or an automation, and a value nobody touched stays', async () => {
    for (const source of ['import', 'automation', 'migration'] as const) expect((await newLead({ Country_Pick__c: 'USA', Region__c: 'Ontario' }, source)).values['Region__c'], source).toBe('Ontario');
    const { id } = await newLead({ Country_Pick__c: 'USA', Region__c: 'Ohio' });
    for (const source of ['import', 'automation'] as const) expect((await p.records.update(p.ctx(source), 'Lead', id, { Country_Pick__c: 'Canada' })).values['Region__c'], source).toBe('Ohio');
    expect((await p.records.update(p.ctx(), 'Lead', id, { Region__c: 'Ohio', City: 'Luton' })).values['City']).toBe('Luton');
    expect(await errorsOf(p.records.update(p.ctx(), 'Lead', id, { Region__c: 'Illinois' }))).toHaveLength(1);
    expect((await p.records.update(p.ctx(), 'Lead', id, { Region__c: 'Illinois', DoNotCall: true })).values['DoNotCall'], 'nothing stops Do Not Call').toBe(true);
  });

  it('loses what no longer fits when a person changes the controlling field alone', async () => {
    const { id } = await newLead({ Country_Pick__c: 'USA', Region__c: 'Ohio', District__c: 'Lucas', Vip__c: true, Gifts__c: 'Wine;Card' });
    const change = (values: RecordValues) => p.records.update(p.ctx(), 'Lead', id, values);
    expect((await change({ Vip__c: false })).values['Gifts__c']).toBe('Card');
    expect(await errorsOf(change({ Country_Pick__c: 'Canada' })), 'a required one has to be chosen again').toEqual([['Region__c', 'Complete this field.']]);
    expect((await change({ Country_Pick__c: 'Canada', Region__c: 'Ontario' })).values).toMatchObject({ Region__c: 'Ontario', District__c: null });
    await change({ District__c: 'Peel' });
    expect((await change({ Country_Pick__c: 'France' })).values, 'and what depends on that in turn').toMatchObject({ Region__c: null, District__c: null });
  });

  it('refuses no Do Not Call mark, and takes nothing off in that save', async () => {
    const { id } = await newLead({ Country_Pick__c: 'USA', Region__c: 'Ohio' });
    expect((await p.records.update(p.ctx(), 'Lead', id, { Country_Pick__c: 'Canada', DoNotCall: true })).values).toMatchObject({ DoNotCall: true, Region__c: 'Ohio' });
  });

  const save = async (object: string, name: string, change: JsonObject): Promise<string> => {
    const design = (await p.designs.get(p.ctx(), { kind: 'field', name: `${object}.${name}` }))!;
    return p.schema.updateField(p.ctx('builder'), { object, name, label: design.label, body: { ...design.body, ...change }, baseVersion: design.version }).then(() => 'saved', (e: unknown) => {
      if (!(e instanceof DesignError)) throw e;
      return e.message;
    });
  };

  it('can not close a circle, or depend on a text or an object it is not in', async () => {
    const { valueSet } = (await p.designs.get(p.ctx(), { kind: 'field', name: 'Lead.Country_Pick__c' }))!.body as { valueSet: JsonObject };
    expect(await save('Lead', 'Country_Pick__c', { valueSet: { ...valueSet, controllingField: 'Region__c', valueSettings: [] } })).toContain('depends on "Country Pick" already');
    for (const other of ['City', 'StageName', 'Country_Pick__c']) expect(await save('Lead', 'Country_Pick__c', { valueSet: { ...valueSet, controllingField: other, valueSettings: [] } }), other).toContain('must be a picklist or a checkbox');
    expect(await save('Lead', 'Status', { valueSet: { ...picklist(['New']), controllingField: 'Vip__c', valueSettings: [] } })).toContain("A standard picklist can't depend");
    await expect(p.designs.remove(p.ctx('builder'), { kind: 'field', name: 'Lead.Country_Pick__c' })).rejects.toThrow('Region');
  });

  it('checks a lookup filter when it is saved', async () => {
    const wrong = (filter: JsonObject) => save('Opportunity', 'Sleeping__c', { lookupFilter: filter });
    expect(await wrong(filterOf([]))).toContain('at least one criterion');
    expect(await wrong(filterOf([{ field: 'Lead.Nothing__c', operation: 'equals', value: 'x' }]))).toContain('Choose a field of Lead');
    expect(await wrong(filterOf([{ field: 'Lead.City', operation: 'equals', valueField: '$Source.Amount' }]))).toContain('different kinds of fields');
    expect(await wrong(filterOf([{ field: 'Lead.City', operation: 'equals', valueField: '$Source.Nothing' }]))).toContain('choose the field that "City" is compared with');
    expect(await wrong(filterOf([{ field: 'Lead.City', operation: 'equals', value: 'x' }], { booleanFilter: '1 AND 2' }))).toContain('filter 2');
    expect(await wrong(filterOf([{ field: 'Lead.Attempts__c', operation: 'greaterThan', value: 'many' }]))).toContain('not a number');
    expect(await wrong(filterOf([{ field: 'Lead.City', operation: 'equals', value: 'x' }], { active: false, infoMessage: 'x'.repeat(256) }))).toContain('255 characters');
    expect(await wrong(filterOf([{ field: 'Lead.City', operation: 'equals', value: 'x' }], { active: 'true', booleanFilter: '1 AND 2' })), 'active as the XML writes it').toContain('filter 2');
    expect(await wrong(filterOf([{ field: 'Lead.Attempts__c', operation: 'equals', value: '1, many' }]))).toContain('"many" is not a number');
    expect(await wrong(filterOf([{ field: 'Lead.Vip__c', operation: 'greaterThan', valueField: '$Source.Flag__c' }]))).toContain("can't be filtered with this operator");
    expect(await wrong(filterOf([{ field: 'Lead.Attempts__c', operation: 'equals', value: '1, 2' }, { field: 'Lead.CreatedDate', operation: 'lessThan', valueField: '$Source.CloseDate' }], { active: true, isOptional: true }))).toBe('saved');
  });

  it('keeps what the program fills in free of required filters and dependencies', async () => {
    const own = [{ field: 'Lead.City', operation: 'equals', value: 'Ashton' }];
    expect(await save('Opportunity', 'Own_Lead__c', { lookupFilter: filterOf(own) })).toContain('can only be optional');
    expect(await save('Opportunity', 'Own_Lead__c', { lookupFilter: filterOf(own, { isOptional: true }) })).toBe('saved');
    expect(await save('Lead', 'Own_Pick__c', { valueSet: dependent('Vip__c', { checked: ['A'] }, ['A', 'B']) })).toContain("can't depend on another field");
    expect(await save('Lead', 'District__c', { valueSet: dependent('Own_Pick__c', { A: ['Lucas'] }, ['Lucas', 'Peel']) }), 'it may control one').toBe('saved');
  });

  it('refuses another type for a field that a lookup filter compares, on either side', async () => {
    for (const [object, name, source] of [['Lead', 'Town__c', 'City'], ['Opportunity', 'Place__c', 'Description_City__c']] as const) {
      expect(await save(object, name, { type: 'Number', precision: 18, scale: 0, formula: `LEN(${source})` }), name).toContain('"Match" of Opportunity would stop working');
    }
  });

  it('keeps a filter that starts from the record or the person, and filters nothing with it', async () => {
    const foreign = filterOf([{ field: '$Source.StageName', operation: 'equals', value: 'Closed Won' }, { field: 'Lead.City', operation: 'equals', value: 'Nowhere' }], { booleanFilter: '1 OR 2', description: 'From elsewhere' });
    expect(await save('Opportunity', 'Sleeping__c', { lookupFilter: foreign })).toBe('saved');
    expect((await p.designs.get(p.ctx(), { kind: 'field', name: 'Opportunity.Sleeping__c' }))!.body['lookupFilter']).toEqual(foreign);
    expect(await errorsOf(deal({ Sleeping__c: ids.elton }))).toBe('saved');
    expect(await p.records.lookupFilter(p.ctx(), 'Opportunity', 'Sleeping__c', {})).toBeNull();
  });
});

describe('a lookup filter', () => {
  const FIRST = 'Pick a lead of Ashton or one of yours.';
  const standard = 'Value does not exist or does not match filter criteria.';

  it('refuses a record that does not fit, with its own words or the standard ones, from every source', async () => {
    expect((await deal({ Contact_Lead__c: ids.ashton })).values['Contact_Lead__c']).toBe(ids.ashton);
    for (const source of ['page', 'import', 'automation'] as const) expect(await errorsOf(deal({ Contact_Lead__c: ids.elton }, p.ctx(source))), source).toEqual([['Contact_Lead__c', FIRST]]);
    expect(await errorsOf(deal({ Contact_Lead__c: ids.mine }))).toEqual([['Contact_Lead__c', FIRST]]);
    expect((await deal({ Contact_Lead__c: ids.mine }, p.ctx('page', person(MEMBER, 'member')))).values['Contact_Lead__c']).toBe(ids.mine);
    expect(await errorsOf(deal({ Referrer__c: ids.elton, Description_City__c: 'Ashton' }))).toEqual([['Referrer__c', standard]]);
    expect(await errorsOf(deal({ Referrer__c: ids.elton, Description_City__c: 'Elton' }))).toBe('saved');
  });

  it('judges each row of a batch by its own values', async () => {
    const rows = [{ Referrer__c: ids.elton, Description_City__c: 'Elton' }, { Referrer__c: ids.elton, Description_City__c: 'Ashton' }, { Referrer__c: ids.ashton, Description_City__c: 'Ashton' }];
    const saved = await p.records.saveMany(p.ctx('import'), 'Opportunity', rows.map((values) => ({ values: { Name: 'Deal', StageName: 'Contacted', CloseDate: '2027-01-20', ...values } })));
    expect(saved.map((s) => s.ok)).toEqual([true, false, true]);
  });

  it('is asked again at the next save of the record, also of another field', async () => {
    const { id } = await deal({ Referrer__c: ids.elton, Description_City__c: 'Elton' });
    expect(await errorsOf(p.records.update(p.ctx(), 'Opportunity', id, { Description_City__c: 'Ashton' }))).toEqual([['Referrer__c', standard]]);
    expect(await errorsOf(p.records.update(p.ctx(), 'Opportunity', id, { Description_City__c: 'Ashton', Referrer__c: null }))).toBe('saved');
  });

  it('stops an automation only when it changes the lookup or what the filter compares it with', async () => {
    const { id } = await deal({ Referrer__c: ids.elton, Description_City__c: 'Elton', Match__c: ids.elton });
    await p.records.update(p.ctx('job'), 'Lead', ids.elton, { City: 'Luton' });
    const change = (values: RecordValues, source: RunContext['source'] = 'automation') => errorsOf(p.records.update(p.ctx(source), 'Opportunity', id, values));
    try {
      expect(await change({ Amount: 5 })).toBe('saved');
      expect(await change({ Amount: 6 }, 'page')).toEqual([['Match__c', standard]]);
      expect(await change({ Description_City__c: 'Ashton' }), 'also through a formula').toEqual([['Match__c', standard]]);
      expect(await change({ Referrer__c: ids.mine })).toEqual('saved');
      expect(await change({ Referrer__c: ids.ashton })).toEqual([['Referrer__c', standard]]);
    } finally {
      await p.records.update(p.ctx('job'), 'Lead', ids.elton, { City: 'Elton' });
    }
  });

  it('stops neither the first load, nor a job, nor a change that must be saved', async () => {
    for (const source of ['migration', 'job'] as const) expect(await errorsOf(deal({ Contact_Lead__c: ids.elton }, p.ctx(source))), source).toBe('saved');
    expect(await errorsOf(deal({ Contact_Lead__c: ids.elton, Description_City__c: 'Must be saved' }))).toBe('saved');
  });

  it('that is optional or not active refuses nothing', async () => {
    expect(await errorsOf(deal({ Hint__c: ids.elton, Sleeping__c: ids.elton }))).toBe('saved');
    const { fields } = await p.records.describe('Opportunity');
    expect(fields.find((f) => f.name === 'Hint__c')!.lookupFilter).toMatchObject({ optional: true, infoMessage: null });
    expect(fields.find((f) => f.name === 'Sleeping__c')!.lookupFilter).toBeUndefined();
  });

  it('narrows a search to the records that fit the form as it is now', async () => {
    const found = async (name: string, values: RecordValues, ctx = p.ctx()): Promise<unknown[]> => {
      const lookupFilter = await p.records.lookupFilter(ctx, 'Opportunity', name, values);
      return (await p.records.query(ctx, { object: 'Lead', fields: ['Company'], sort: [{ field: 'Company', direction: 'asc' }], filters: [{ field: 'Id', operator: 'in', value: Object.values(ids) }], ...(lookupFilter && { lookupFilter }) })).records.map((r) => r.values['Company']);
    };
    expect(await found('Contact_Lead__c', {}, p.ctx('page', person(MEMBER, 'member')))).toEqual(['Ashton Co', 'Mine Co']);
    expect(await found('Referrer__c', { Description_City__c: 'Elton' })).toEqual(['Elton Co', 'Mine Co']);
    expect(await found('Referrer__c', {}), 'no lead without a city').toEqual([]);
    expect(await found('Sleeping__c', {})).toHaveLength(3);
    const { fields } = await p.records.describe('Opportunity');
    expect(filterSources(fields.find((f) => f.name === 'Referrer__c')!.lookupFilter!, fields)).toEqual(['Description_City__c']);
  });

  it('counts as a use of the fields it names', () => {
    const body = DESIGNS.find((d) => d.name === 'Opportunity.Contact_Lead__c')!.body;
    const uses = referencesOf('field', 'Opportunity.Contact_Lead__c', { ...body, lookupFilter: { ...body['lookupFilter'] as JsonObject, filterItems: [
      { field: 'Lead.City', operation: 'equals', valueField: '$Source.Description_City__c' }, { field: 'Lead.Assigned_To__c', operation: 'equals', valueField: '$User.Id' }] } });
    expect(uses.filter((u) => u.kind === 'field').map((u) => [u.object, u.path])).toEqual([['Lead', 'City'], ['Opportunity', 'Description_City__c'], ['Lead', 'Assigned_To__c'], ['User', 'Id']]);
  });
});
