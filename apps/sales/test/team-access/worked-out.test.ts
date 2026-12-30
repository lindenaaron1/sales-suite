import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** Values that the program works out from other records: a sum over what hangs on a record, a formula through a lookup. */
let world: TeamWorld;
let account: string;
let campaign: string;
let deal: string;

beforeAll(async () => {
  world = await teamWorld();
  const field = (of: string, name: string, body: object) => world.as('ada').good('POST', `/builder/fields/${of}`, { name, label: name.replace('__c', '').replaceAll('_', ' '), body });
  await field('Account', 'Deal_Count__c', { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'count' });
  await field('Account', 'Deal_Money__c', { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'sum', summarizedField: 'Opportunity.Amount' });
  await field('Opportunity', 'From_Campaign__c', { type: 'Text', formula: 'Campaign.Name' });
  // Everybody reads the account; each deal on it is its owner's.
  account = await world.make('Account', { Name: 'Counted Co' }, 'b1');
  campaign = await world.make('Campaign', { Name: 'Wexcombe Fair' }, 'b1');
  const make = (name: string, amount: number, owner: Person) => world.make('Opportunity', { Name: name, StageName: 'Prospecting', CloseDate: '2027-02-01', Amount: amount, AccountId: account, CampaignId: campaign }, owner);
  deal = await make('Deal of a1', 100, 'a1');
  await make('Deal of b1', 7_000, 'b1');
  await make('Second deal of b1', 50_000, 'b1');
}, 240_000);
afterAll(() => world.close());

describe('a value that is worked out from other records', () => {
  it('counts and adds only the records that the person sees', async () => {
    const seen = async (who: Person) => (await world.as(who).good<{ values: Record<string, unknown> }>('GET', `/records/Account/${account}?fields=Name,Deal_Count__c,Deal_Money__c`)).values;
    expect(await seen('a1')).toMatchObject({ Deal_Count__c: 1, Deal_Money__c: 100 });
    expect(await seen('b1')).toMatchObject({ Deal_Count__c: 2, Deal_Money__c: 57_000 });
    expect(await seen('ma')).toMatchObject({ Deal_Count__c: 1, Deal_Money__c: 100 });
    expect(await seen('ada')).toMatchObject({ Deal_Count__c: 3, Deal_Money__c: 57_100 });
    // In a list and in a filter the same: nobody finds the account by a sum they don't see.
    const found = async (who: Person, money: number) => (await world.as(who).good<{ records: { values: Record<string, unknown> }[] }>('POST', '/query', { object: 'Account', fields: ['Name', 'Deal_Money__c'], filters: [{ field: 'Deal_Money__c', operator: 'equals', value: String(money) }] })).records.map((r) => r.values['Deal_Money__c']);
    expect([await found('a1', 57_100), await found('a1', 57_000), await found('a1', 100)]).toEqual([[], [], [100]]);
    expect([await found('ada', 57_100), await found('ada', 100)]).toEqual([[57_100], []]);
  });

  it('reads nothing through a lookup to a record that is closed to the person', async () => {
    const seen = async (who: Person) => (await world.as(who).good<{ values: Record<string, unknown> }>('GET', `/records/Opportunity/${deal}?fields=Name,From_Campaign__c`)).values['From_Campaign__c'];
    expect(await seen('ada')).toBe('Wexcombe Fair');
    expect(await seen('a1')).toBeNull();
    expect(await seen('ma')).toBeNull();
  });
});
