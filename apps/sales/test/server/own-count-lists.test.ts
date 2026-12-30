import { afterAll, beforeAll, expect, it } from 'vitest';
import { ACCOUNTS, dealWorld, pick, ROUNDS, STAGES, TAGS, zoneFor, type Deal, type DealWorld } from './own-count.js';

let w: DealWorld;
beforeAll(async () => { w = await dealWorld(zoneFor('Asia/Kolkata')); }, 300_000);
afterAll(() => w?.world.close());

interface Test { readonly field: string; readonly operator: string; readonly value: unknown; readonly fits: (d: Deal) => boolean }
const lower = (value: unknown): string => String(value ?? '').toLowerCase();
const COMPARE: Record<string, (a: number, b: number) => boolean> = { equals: (a, b) => a === b, notEqual: (a, b) => a !== b, lessThan: (a, b) => a < b, greaterThan: (a, b) => a > b, lessOrEqual: (a, b) => a <= b, greaterOrEqual: (a, b) => a >= b };
const EQUALS = ['equals', 'notEqual'];

function number(field: 'Amount' | 'Score__c'): Test {
  const [operator, v] = [pick(Object.keys(COMPARE)), pick([0, 0.1, 19.99, 1000, 1000.5, 99999.99, 1.5, -3])];
  const value = pick([v, String(v), v.toLocaleString('en-US'), `$${v}`.replace('$-', '-$')]);
  return { field, operator, value, fits: (d) => (d[field] === null ? operator === 'notEqual' : COMPARE[operator]!(d[field], v)) };
}

/** From the first day to the day after the last one, on Monday, December 21, 2026. */
const RANGES: Record<string, readonly [string, string]> = {
  TODAY: ['2026-12-21', '2026-12-22'], YESTERDAY: ['2026-12-20', '2026-12-21'], TOMORROW: ['2026-12-22', '2026-12-23'], THIS_WEEK: ['2026-12-20', '2026-12-27'], LAST_WEEK: ['2026-12-13', '2026-12-20'], NEXT_WEEK: ['2026-12-27', '2027-01-03'],
  THIS_MONTH: ['2026-12-01', '2027-01-01'], LAST_MONTH: ['2026-11-01', '2026-12-01'], NEXT_MONTH: ['2027-01-01', '2027-02-01'], THIS_QUARTER: ['2026-10-01', '2027-01-01'], LAST_QUARTER: ['2026-07-01', '2026-10-01'], NEXT_QUARTER: ['2027-01-01', '2027-04-01'],
  THIS_YEAR: ['2026-01-01', '2027-01-01'], LAST_YEAR: ['2025-01-01', '2026-01-01'], NEXT_YEAR: ['2027-01-01', '2028-01-01'], 'NEXT_N_DAYS:7': ['2026-12-22', '2026-12-29'], 'N_DAYS_AGO:8': ['2026-12-13', '2026-12-14'],
  '2026-11-01': ['2026-11-01', '2026-11-02'], '12/31/2026': ['2026-12-31', '2027-01-01'],
};
function date(field: 'CloseDate' | 'At__c'): Test {
  const [operator, [value, [from, to]]] = [pick(Object.keys(COMPARE)), pick(Object.entries(RANGES))];
  // Before the range is -1, in it 0, after it 1.
  const place = (day: string): number => (day < from ? -1 : day < to ? 0 : 1);
  return { field, operator, value, fits: (d) => {
    const at = d[field];
    return at === null ? operator === 'notEqual' : COMPARE[operator]!(place(field === 'At__c' ? w.dayOf(at) : at), 0);
  } };
}

function text(field: 'NextStep' | 'Note__c' | 'Name'): Test {
  const [operator, value] = [pick(['equals', 'notEqual', 'contains', 'notContain', 'startsWith']), pick(['call', 'a_b', '10%', 'al', 'under_', 'deal', "O'N"])];
  const hit = (d: Deal): boolean => d[field] !== null && (/qual/.test(operator) ? lower(d[field]) === lower(value) : /ontain/.test(operator) ? lower(d[field]).includes(lower(value)) : lower(d[field]).startsWith(lower(value)));
  return { field, operator, value, fits: (d) => hit(d) !== operator.startsWith('not') };
}

/** A test that a second operator turns round. */
function yesNo(field: string, value: unknown, fits: (d: Deal) => boolean, [yes, no] = EQUALS): Test {
  const operator = pick([yes!, no!]);
  return { field, operator, value, fits: (d) => fits(d) === (operator === yes) };
}
function stage(): Test {
  const values = [pick(STAGES), pick(STAGES)];
  return yesNo('StageName', pick<unknown>([values, values.join(',')]), (d) => values.includes(d.StageName));
}
function blank(): Test {
  const field = pick(['Amount', 'NextStep', 'Type', 'AccountId', 'At__c', 'Score__c', 'Tags__c'] as const);
  return yesNo(field, '', (d) => d[field] === null);
}
function tag(): Test {
  const value = pick(TAGS);
  return yesNo('Tags__c', value, (d) => (d.Tags__c ?? '').split(';').includes(value), ['includes', 'excludes']);
}
function account(): Test {
  const name = pick(ACCOUNTS.filter((n) => !n.includes(',')));
  return yesNo('Account.Name', name, (d) => lower(w.accountOf(d)) === lower(name));
}
const any = (): Test => pick([
  () => number('Amount'), () => number('Score__c'), () => date('CloseDate'), () => date('At__c'), () => text('NextStep'), () => text('Note__c'), () => text('Name'), stage, blank, tag, account,
  () => yesNo('Hot__c', pick<unknown>([true, 'True']), (d) => d.Hot__c), () => yesNo('IsWon', 'True', (d) => d.StageName === 'Closed Won'), () => yesNo('IsClosed', 'True', (d) => d.StageName.startsWith('Closed')),
])();
const LOGIC: readonly (readonly [string | null, (a: boolean, b: boolean, c: boolean) => boolean])[] = [
  [null, (a, b, c) => a && b && c], ['1 OR 2 OR 3', (a, b, c) => a || b || c], ['1 AND (2 OR NOT 3)', (a, b, c) => a && (b || !c)], ['NOT (1 AND 2) OR 3', (a, b, c) => !(a && b) || c], ['(1 OR 2) AND NOT 3', (a, b, c) => (a || b) && !c],
];
const query = (more: object) => w.world.call('POST', '/query', { object: 'Opportunity', fields: ['Name'], limit: 2000, withTotal: true, ...more });

it('filters find the records that an own count finds', async () => {
  const wrong: string[] = [];
  for (let i = 0; i < 150 * ROUNDS; i++) {
    const [a, b, c, [logic, joined]] = [any(), any(), any(), pick(LOGIC)];
    const want = w.deals.filter((d) => joined(a.fits(d), b.fits(d), c.fits(d))).map((d) => d.id).sort();
    const { body } = await query({ filters: [a, b, c].map(({ field, operator, value }) => ({ field, operator, value })), logic });
    const got = body.records?.map((r: { id: string }) => r.id).sort();
    if (JSON.stringify(got) !== JSON.stringify(want) || body.total !== want.length) wrong.push(`${logic} ${JSON.stringify([a, b, c])}: ${got ? `${got.length} of ${want.length}` : JSON.stringify(body)}`);
  }
  expect(wrong).toEqual([]);
}, 300_000);

it('pages hold every record once, in order', async () => {
  const wrong: string[] = [];
  const words = new Intl.Collator('und');
  const PICKED: Record<string, readonly string[]> = { StageName: STAGES, Type: ['New Business', 'Existing Business'] };
  for (const field of ['Name', 'Amount', 'CloseDate', 'StageName', 'Type', 'NextStep', 'Account.Name', 'At__c', 'Score__c', 'Hot__c']) for (const direction of ['asc', 'desc']) {
    const seen: { readonly id: string; readonly values: Record<string, unknown> }[] = [];
    for (let offset = 0; offset <= w.deals.length; offset += 37) seen.push(...(await query({ fields: ['Name', field], sort: [{ field, direction }], offset, limit: 37 })).body.records);
    if (seen.length !== w.deals.length || new Set(seen.map((r) => r.id)).size !== w.deals.length) wrong.push(`${field} ${direction}: ${seen.length} rows`);
    const compare = (a: unknown, b: unknown): number => {
      if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
      if (PICKED[field]) return PICKED[field].indexOf(String(a)) - PICKED[field].indexOf(String(b));
      if (typeof a === 'string' && !['CloseDate', 'At__c'].includes(field)) return words.compare(lower(a), lower(b));
      return a! < b! ? -1 : a! > b! ? 1 : 0;
    };
    const values = seen.map((r) => r.values[field] ?? null);
    const at = values.findIndex((v, i) => i > 0 && compare(values[i - 1], v) * (direction === 'desc' ? -1 : 1) > 0);
    if (at > 0) wrong.push(`${field} ${direction}: ${values[at - 1]} stands before ${values[at]}`);
  }
  expect(wrong).toEqual([]);
}, 300_000);
