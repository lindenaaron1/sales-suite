import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject, RecordValues } from '@sales-suite/platform';
import type { LookupRequest, LookupView, SearchView } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

/** What a lookup box and its window offer, with a lookup filter and without. */

let world: ServerWorld;
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body;
};
const make = async (object: string, values: RecordValues): Promise<string> => (await good('POST', `/records/${object}`, { values, allowDuplicate: true })).id;
const newField = (object: string, name: string, body: JsonObject) => good('POST', `/builder/fields/${object}`, { name, label: name, body: { label: name, ...body }, addToLayouts: [] });
const box = (path: string, request: LookupRequest = {}): Promise<LookupView> => good('POST', `/lookup/${path}`, request);
const titles = async (path: string, request: LookupRequest = {}): Promise<string[]> => (await box(path, request)).results.map((r) => r.title).sort();
const table = async (path: string, request: LookupRequest = {}): Promise<SearchView['groups']> => ((await good('POST', `/lookup/${path}/all`, request)) as SearchView).groups;
const rows = async (path: string, request: LookupRequest = {}): Promise<unknown[]> => (await table(path, request))[0]!.records.map((r) => r.values['Name']);

const DECIDER = 'Opportunity/Decider__c';
const HINT = 'Opportunity/Hint__c';
let ids: Record<'elm' | 'oak' | 'ada' | 'olga' | 'deal', string>;

beforeAll(async () => {
  world = await serverWorld({ leads: 2 });
  const filter = (item: JsonObject, more: JsonObject = {}): JsonObject => ({ active: true, isOptional: false, filterItems: [item], ...more });
  await newField('Opportunity', 'Decider__c', { type: 'Lookup', referenceTo: ['Contact'], relationshipName: 'Deciders', deleteConstraint: 'SetNull', lookupFilter: filter({ field: 'Contact.AccountId', operation: 'equals', valueField: '$Source.AccountId' }, { errorMessage: 'Choose somebody who works there.' }) });
  await newField('Opportunity', 'Hint__c', { type: 'Lookup', referenceTo: ['Contact'], relationshipName: 'Hints', deleteConstraint: 'SetNull', lookupFilter: filter({ field: 'Contact.LastName', operation: 'startsWith', value: 'Elm' }, { isOptional: true, infoMessage: 'People of Elm first.' }) });
  const [elm, oak] = [await make('Account', { Name: 'Elm Bakery' }), await make('Account', { Name: 'Oak Garage' })];
  const [ada, olga] = [await make('Contact', { FirstName: 'Ada', LastName: 'Elmwood', AccountId: elm }), await make('Contact', { FirstName: 'Olga', LastName: 'Oakley', AccountId: oak })];
  ids = { elm, oak, ada, olga, deal: await make('Opportunity', { Name: 'Bread', StageName: 'Prospecting', CloseDate: '2027-01-20', AccountId: oak }) };
  // Opening them puts them among the recent items.
  for (const id of [ada, olga]) await good('GET', `/pages/record/Contact/${id}`);
}, 180_000);
afterAll(() => world.close());

describe('a lookup with a filter', () => {
  it('offers only what fits what stands in the form, among the recent items, in the search and in the window', async () => {
    const values = { AccountId: ids.elm };
    expect([await titles(DECIDER, { values }), await titles(DECIDER, { q: 'ada', values }), await titles(DECIDER, { q: 'olga', values })]).toEqual([['Ada Elmwood'], ['Ada Elmwood'], []]);
    expect([await rows(DECIDER, { values }), await rows(DECIDER, { q: 'olga', values })]).toEqual([['Ada Elmwood'], []]);
    expect(await titles(DECIDER, { values: { AccountId: null } }), 'nothing fits an empty account').toEqual([]);
  });

  it('takes from the record what the form does not say, and leaves such a filter out where there is neither', async () => {
    expect(await titles(DECIDER, { recordId: ids.deal, values: {} })).toEqual(['Olga Oakley']);
    expect(await titles(DECIDER, { recordId: ids.deal, values: { AccountId: ids.elm } })).toEqual(['Ada Elmwood']);
    expect(await titles(DECIDER)).toEqual(['Ada Elmwood', 'Olga Oakley']);
  });

  it('compares with what the record holds, also with a roll-up, and never tells the value', async () => {
    const lookup = (relationshipName: string, field: string, valueField: string): JsonObject => ({ type: 'Lookup', referenceTo: ['Contact'], relationshipName, deleteConstraint: 'SetNull', lookupFilter: { active: true, isOptional: false, filterItems: [{ field, operation: 'equals', valueField }] } });
    await newField('Lead', 'Quiet_Code__c', { type: 'Text', length: 40 });
    await newField('Lead', 'Coded__c', lookup('Coded', 'Contact.Title', '$Source.Quiet_Code__c'));
    const lead = await world.lead();
    await good('PATCH', `/records/Lead/${lead}`, { values: { Quiet_Code__c: 'Birch' } });
    const [birch, other] = [await make('Contact', { LastName: 'Birchwood', Title: 'Birch' }), await make('Contact', { LastName: 'Birchfield', Title: 'Other' })];
    const answer = await box('Lead/Coded__c', { recordId: lead, q: 'birch', values: {} });
    expect(answer.results.map((r) => r.id)).toEqual([birch]);
    expect(JSON.stringify(answer)).not.toContain('Quiet_Code__c');
    expect(other).not.toBe(birch);

    await newField('Account', 'People__c', { type: 'Summary', summaryForeignKey: 'Contact.AccountId', summaryOperation: 'count' });
    await newField('Contact', 'Rank__c', { type: 'Number', precision: 18, scale: 0 });
    await newField('Account', 'Counted__c', lookup('Counted', 'Contact.Rank__c', '$Source.People__c'));
    const [two, three] = [await make('Contact', { LastName: 'Ranktwo', Rank__c: 2 }), await make('Contact', { LastName: 'Rankthree', Rank__c: 3 })];
    const shop = await make('Account', { Name: 'Counting House' });
    for (const LastName of ['One', 'Two']) await make('Contact', { LastName, AccountId: shop });
    const counted = await box('Account/Counted__c', { recordId: shop, q: 'rank', values: {} });
    expect([counted.results.map((r) => r.id), three]).toEqual([[two], expect.any(String)]);
  });

  it('shows the others only when the filter is optional and the person asks', async () => {
    expect([await titles(HINT), await titles(HINT, { unfiltered: true })]).toEqual([['Ada Elmwood'], ['Ada Elmwood', 'Olga Oakley']]);
    expect([await rows(HINT, { q: 'ol' }), await rows(HINT, { q: 'ol', unfiltered: true })]).toEqual([[], ['Olga Oakley']]);
    expect(await titles(DECIDER, { values: { AccountId: ids.elm }, unfiltered: true })).toEqual(['Ada Elmwood']);
  });

  it('refuses the save of a record that does not fit under the field, also one that was made from the box', async () => {
    const fresh = await make('Contact', { FirstName: 'New', LastName: 'Person', AccountId: ids.elm });
    const { status, body } = await world.call('PATCH', `/records/Opportunity/${ids.deal}`, { values: { Decider__c: fresh } });
    expect([status, body.errors]).toEqual([400, [expect.objectContaining({ field: 'Decider__c', message: 'Choose somebody who works there.' })]]);
    expect((await good('PATCH', `/records/Opportunity/${ids.deal}`, { values: { Decider__c: ids.olga, Hint__c: ids.olga } })).values).toMatchObject({ Decider__c: ids.olga, Hint__c: ids.olga });
  });
});

describe('the box of a lookup', () => {
  it('says of which objects a new record may be made there', async () => {
    expect((await box('Contact/AccountId')).creatable).toEqual(['Account']);
    expect((await box('Lead/OwnerId')).creatable, 'the owner is the only user').toEqual([]);
    expect((await box('Task/WhoId')).creatable).toEqual(expect.arrayContaining(['Lead', 'Contact']));
    expect((await world.call('GET', '/lookup/Contact/AccountId?q=elm')).body).toEqual({ results: [expect.objectContaining({ title: 'Elm Bakery' })] });
    expect((await world.call('POST', '/lookup/Contact/LastName', {})).status).toBe(400);
  });

  it('has a window with the chosen columns, page by page, and never offers the record itself', async () => {
    const [group] = await table('Account/ParentId', { recordId: ids.elm });
    expect(group).toMatchObject({ object: 'Account', total: expect.any(Number) });
    expect(group!.columns[0]).toBe('Name');
    const names = group!.records.map((r) => r.values['Name']);
    expect(names).toContain('Oak Garage');
    expect(names).not.toContain('Elm Bakery');
    expect(await rows('Account/ParentId', { recordId: ids.elm, offset: names.indexOf('Oak Garage') })).toEqual(names.slice(names.indexOf('Oak Garage')));
    expect((await table('Task/WhoId', { q: 'ada', target: 'Contact' })).map((g) => g.object)).toEqual(['Contact']);
  });
});
