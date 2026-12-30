import { afterAll, beforeAll, expect, it } from 'vitest';
import { ACCOUNTS, dealWorld, median, near, pick, present, random, ROUNDS, some, STAGES, sum, TODAY, zoneFor, type Deal, type DealWorld } from './own-count.js';

let w: DealWorld;
beforeAll(async () => { w = await dealWorld(zoneFor('America/Chicago')); }, 300_000);
afterAll(() => w?.world.close());

const run = (body: object) => w.world.call('POST', '/reports/run', { body: { reportType: 'Opportunity', format: 'Summary', showDetails: false, columns: [{ field: 'Name' }], ...body } });
/** A formula's number has the decimals it asks for: two. */
const round = (n: number): number => Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7) / 100;

interface Test { readonly criterion: { readonly column: string; readonly operator: string; readonly value: string }; readonly fits: (d: Deal) => boolean }
const test = (column: string, operator: string, value: string, fits: Test['fits']): Test => ({ criterion: { column, operator, value }, fits });
const TESTS: readonly Test[] = [
  test('StageName', 'equals', 'Closed Won', (d) => d.StageName === 'Closed Won'), test('StageName', 'notEqual', 'Closed Won', (d) => d.StageName !== 'Closed Won'), test('Type', 'notEqual', 'New Business', (d) => d.Type !== 'New Business'),
  test('Amount', 'greaterThan', '1,000', (d) => d.Amount !== null && d.Amount > 1000), test('Amount', 'equals', '', (d) => d.Amount === null), test('Amount', 'between', '0, 19.99', (d) => d.Amount !== null && d.Amount >= 0 && d.Amount <= 19.99),
  test('Name', 'contains', 'zoo', (d) => /zoo/i.test(d.Name)), test('Name', 'notContain', 'deal', (d) => !/deal/i.test(d.Name)), test('Hot__c', 'equals', 'True', (d) => d.Hot__c), test('Tags__c', 'includes', 'Red', (d) => (d.Tags__c ?? '').split(';').includes('Red')),
  test('At__c', 'equals', 'TODAY', (d) => d.At__c !== null && w.dayOf(d.At__c) === TODAY), test('At__c', 'lessThan', '2026-12-13', (d) => d.At__c !== null && w.dayOf(d.At__c) < '2026-12-13'), test('CloseDate', 'equals', 'LAST_MONTH', (d) => d.CloseDate.startsWith('2026-11')),
  test('Account.Name', 'startsWith', 'acme', (d) => /^acme/i.test(w.accountOf(d))), test('AccountId', 'equals', 'zeta', (d) => /^zeta$/i.test(w.accountOf(d))),
];

it('cross filters find the records that an own count finds', async () => {
  const wrong: string[] = [];
  for (let i = 0; i < 40 * ROUNDS; i++) {
    const filters = some(1 + random(3), () => ({ without: random(2) === 1, tests: some(random(4), () => pick(TESTS)) }));
    const fits = (account: string | null): boolean => filters.every((f) => w.deals.some((d) => account !== null && d.AccountId === account && f.tests.every((t) => t.fits(d))) !== f.without);
    const crossFilters = (primaryTableColumn: string) => filters.map((f) => ({ operation: f.without ? 'without' : 'with', primaryTableColumn, relatedTable: 'Opportunity', relatedTableJoinColumn: 'AccountId', criteriaItems: f.tests.map((t) => t.criterion) }));
    const accounts = await run({ reportType: 'Account', format: 'Tabular', showDetails: true, crossFilters: crossFilters('Id') });
    const [got, want] = [accounts.body.rows?.map((r: any) => r.cells[0].label).sort() ?? accounts.body, ACCOUNTS.filter((_, k) => fits(w.accounts[k]!)).sort()];
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${JSON.stringify(crossFilters('Id'))}: ${JSON.stringify(got)} instead of ${want}`);
    const { body } = await run({ crossFilters: crossFilters('AccountId') });
    if (body.rowCount !== w.deals.filter((d) => fits(d.AccountId)).length) wrong.push(`${JSON.stringify(crossFilters('AccountId'))}: ${body.rowCount ?? JSON.stringify(body)}`);
  }
  expect(wrong).toEqual([]);
}, 300_000);

const formulas = (items: Record<string, readonly [formula: string, datatype: string]>) => ({ aggregates: Object.entries(items).map(([name, [calculatedFormula, datatype]]) => ({ developerName: name, masterLabel: name, calculatedFormula, datatype, scale: 2 })) });
const amounts = (deals: readonly Deal[]): (number | null)[] => deals.map((d) => d.Amount);
const scores = (deals: readonly Deal[]): (number | null)[] => deals.map((d) => d.Score__c);
/** What each formula gives for a group, its stage, and the one and two months before it in the same stage. A group that isn't there counts as 0. */
const OWN: Record<string, readonly [formula: string, datatype: string, own: (group: readonly Deal[], stage: readonly Deal[], before: readonly (readonly Deal[] | undefined)[]) => number]> = {
  Each: ['Amount:SUM / RowCount', 'currency', (g) => (sum(amounts(g)) ?? 0) / g.length],
  Share: ['Amount:SUM / PARENTGROUPVAL(Amount:SUM, GRAND_SUMMARY)', 'percent', (g) => ((sum(amounts(g)) ?? 0) / sum(amounts(w.deals))!) * 100],
  OfStage: ['RowCount / PARENTGROUPVAL(RowCount, StageName)', 'percent', (g, stage) => (g.length / stage.length) * 100],
  Change: ['RowCount - PREVGROUPVAL(RowCount, CloseDate)', 'number', (g, _, [last]) => g.length - (last?.length ?? 0)],
  Change2: ['RowCount - PREVGROUPVAL(RowCount, CloseDate, 2)', 'number', (g, _, [, last]) => g.length - (last?.length ?? 0)],
  Chosen: ['IF(Amount:MAX > 50000, Amount:MIN, Score__c:AVG)', 'number', (g) => (Math.max(0, ...present(amounts(g))) > 50_000 ? Math.min(...present(amounts(g))) : (sum(scores(g)) ?? 0) / (present(scores(g)).length || 1))],
  Kinds: ['NextStep:UNIQUE + Score__c:MEDIAN', 'number', (g) => new Set(g.flatMap((d) => d.NextStep?.toLowerCase() ?? [])).size + (median(scores(g)) ?? 0)],
};
it('summary formulas give what an own count gives', async () => {
  const wrong: string[] = [];
  // A report can have at most five.
  for (const names of [['Each', 'Share', 'OfStage'], ['Change', 'Change2', 'Chosen', 'Kinds']]) {
    const { status, body } = await run({ ...formulas(Object.fromEntries(names.map((n) => [n, [OWN[n]![0], OWN[n]![1]]]))), groupingsDown: [{ field: 'StageName' }, { field: 'CloseDate', dateGranularity: 'Month' }] });
    expect(status, JSON.stringify(body)).toBe(200);
    const check = (key: string, what: string, ...own: Parameters<(typeof OWN)[string][2]>): void => names.forEach((name) => {
      const got = body.totals[`${key}!T`][body.summaries.findIndex((s: { label: string }) => s.label === name)];
      const want = OWN[name]![2](...own);
      if (!near(got.value, round(want))) wrong.push(`${what} ${name}: ${JSON.stringify(got)} instead of ${want}`);
    });
    const stages = STAGES.map((s) => w.deals.filter((d) => d.StageName === s)).filter((s) => s.length > 0);
    body.groupsDown.forEach((g: any, i: number) => {
      const months = [...new Set(stages[i]!.map((d) => d.CloseDate.slice(0, 7)))].sort().map((m) => stages[i]!.filter((d) => d.CloseDate.startsWith(m)));
      expect(g.groups.length).toBe(months.length);
      if (!names.includes('Change')) check(g.key, g.label, stages[i]!, stages[i]!, []);
      g.groups.forEach((m: any, k: number) => check(m.key, `${g.label}, ${m.label}`, months[k]!, stages[i]!, [months[k - 1], months[k - 2]]));
    });
  }
  expect(wrong).toEqual([]);
}, 300_000);

it('shares in a matrix are those of the column, of the row and of all', async () => {
  const { status, body } = await run({
    ...formulas({ Column: ['RowCount / PARENTGROUPVAL(RowCount, ROW_GRAND_SUMMARY, Type)', 'percent'], Row: ['RowCount / PARENTGROUPVAL(RowCount, StageName, COLUMN_GRAND_SUMMARY)', 'percent'], All: ['RowCount / PARENTGROUPVAL(RowCount, ROW_GRAND_SUMMARY, COLUMN_GRAND_SUMMARY)', 'percent'] }),
    groupingsDown: [{ field: 'StageName' }], groupingsAcross: [{ field: 'Type' }],
  });
  expect(status, JSON.stringify(body)).toBe(200);
  for (const row of body.groupsDown) for (const column of body.groupsAcross) {
    const [inRow, inColumn] = [w.deals.filter((d) => d.StageName === row.value), w.deals.filter((d) => d.Type === column.value)];
    const both = inRow.filter((d) => inColumn.includes(d)).length;
    if (both > 0) expect(body.totals[`${row.key}!${column.key}`].slice(0, 3).map((t: any) => t.value), `${row.label}, ${column.label}`).toEqual([inColumn, inRow, w.deals].map((of) => round((both / of.length) * 100)));
  }
});

interface Group { readonly by: object; readonly value: (d: Deal) => string }
const GROUPS: readonly Group[] = [
  { by: { field: 'StageName' }, value: (d) => d.StageName }, { by: { field: 'NextStep' }, value: (d) => d.NextStep ?? '' }, { by: { field: 'Type', sortOrder: 'Desc' }, value: (d) => d.Type ?? '' }, { by: { field: 'AccountId' }, value: (d) => d.AccountId ?? '' },
  { by: { field: 'CloseDate', dateGranularity: 'Month' }, value: (d) => `${d.CloseDate.slice(0, 7)}-01` }, { by: { field: 'At__c', dateGranularity: 'Month' }, value: (d) => (d.At__c === null ? '' : `${w.dayOf(d.At__c).slice(0, 7)}-01`) }, { by: { field: 'At__c', dateGranularity: 'Day' }, value: (d) => (d.At__c === null ? '' : w.dayOf(d.At__c)) },
];
it('joined reports have the numbers of an own count, in each block and in formulas over two', async () => {
  const wrong: string[] = [];
  for (let i = 0; i < 25 * ROUNDS; i++) {
    const blocks = some(2 + random(3), () => { const tests = some(random(3), () => pick(TESTS)); return { tests, deals: w.deals.filter((d) => tests.every((t) => t.fits(d))) }; });
    const [a, b] = [pick(GROUPS), pick(GROUPS)];
    const down = a === b || random(2) ? [a] : [a, b];
    const across = !down.includes(b) && random(2) ? [b] : [];
    const { status, body } = await run({
      format: 'MultiBlock', groupingsDown: down.map((g) => g.by), groupingsAcross: across.map((g) => g.by), ...formulas({ Less: ['B1#Amount:SUM - B2#Amount:SUM', 'number'], Ratio: ['IF(B2#RowCount = 0, -1, B1#RowCount / B2#RowCount)', 'number'] }),
      block: blocks.map(({ tests }, k) => ({ blockInfo: { blockId: `B${k + 1}` }, name: `Block ${k + 1}`, reportType: 'Opportunity', columns: [{ field: 'Name' }, { field: 'Amount', aggregateTypes: ['Sum'] }], filter: { criteriaItems: tests.map((t) => t.criterion) } })),
    });
    const what = JSON.stringify([down.map((g) => g.by), across.map((g) => g.by), blocks.map((x) => x.tests.map((t) => t.criterion))]);
    if (status !== 200) { wrong.push(`${what}: ${JSON.stringify(body)}`); continue; }

    interface Place { readonly key: string; readonly path: readonly string[] }
    const places = (groups: readonly any[], path: readonly string[] = []): Place[] => groups.flatMap((g) => { const own = [...path, String(g.value ?? '').toLowerCase()]; return [{ key: g.key, path: own }, ...places(g.groups, own)]; });
    const isIn = (d: Deal, groups: readonly Group[], path: readonly string[]): boolean => path.every((v, k) => groups[k]!.value(d).toLowerCase() === v);
    const [downs, acrosses] = [body.groupsDown, body.groupsAcross].map((groups): Place[] => [{ key: 'T', path: [] }, ...places(groups)]) as [Place[], Place[]];
    const leaves = downs.filter((p) => p.path.length === down.length);
    const lost = blocks.flatMap((x) => x.deals).filter((d) => leaves.filter((p) => isIn(d, down, p.path)).length !== 1).length;
    if (lost > 0) wrong.push(`${what}: ${lost} records are in no group, or in two`);
    for (const d of downs) for (const c of acrosses) {
      const here = blocks.map((x) => x.deals.filter((deal) => isIn(deal, down, d.path) && isIn(deal, across, c.path)));
      const key = `${d.key}!${c.key}`;
      here.forEach((deals, k) => {
        const totals = body.blocks[k].result.totals[key];
        const got = totals ? [totals.at(-1).value, totals[0].value] : [0, null];
        if (got[0] !== deals.length || !near(got[1], sum(amounts(deals)))) wrong.push(`${what} block ${k + 1}, ${d.path}|${c.path}: ${got} instead of ${deals.length},${sum(amounts(deals))}`);
      });
      if (here.every((deals) => deals.length === 0)) continue;
      const [one, two] = here as [Deal[], Deal[]];
      const want = [(sum(amounts(one)) ?? 0) - (sum(amounts(two)) ?? 0), two.length > 0 ? one.length / two.length : -1];
      if (!want.every((v, k) => near(body.totals[key]?.[k]?.value, round(v)))) wrong.push(`${what} formulas, ${d.path}|${c.path}: ${JSON.stringify(body.totals[key])} instead of ${want}`);
    }
  }
  expect(wrong).toEqual([]);
}, 300_000);
