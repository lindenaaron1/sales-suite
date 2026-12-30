import { afterAll, beforeAll, expect, it } from 'vitest';
import { dealWorld, median, near, pick, plus, present, ROUNDS, sum, TAGS, zoneFor, type Deal, type DealWorld } from './own-count.js';

let w: DealWorld;
beforeAll(async () => { w = await dealWorld(zoneFor('Asia/Tokyo')); }, 300_000);
afterAll(() => w?.world.close());

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const parts = (day: string): readonly [year: number, month: number, day: number] => [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
const us = (day: string): string => { const [y, m, d] = parts(day); return `${m}/${d}/${y}`; };
const quarter = (day: string): string => `Q${Math.ceil(parts(day)[1] / 3)}`;
const BY_DATE: Record<string, (day: string) => string> = {
  Day: us, Week: (day) => { const sunday = plus(day, -new Date(day).getUTCDay()); return `${us(sunday)} - ${us(plus(sunday, 6))}`; }, Month: (day) => `${MONTHS[parts(day)[1] - 1]} ${parts(day)[0]}`,
  Quarter: (day) => `${quarter(day)} CY${parts(day)[0]}`, Year: (day) => `CY${parts(day)[0]}`, FiscalQuarter: (day) => `${quarter(day)} FY${parts(day)[0]}`, FiscalYear: (day) => `FY${parts(day)[0]}`,
  MonthInYear: (day) => MONTHS[parts(day)[1] - 1]!, DayInMonth: (day) => String(parts(day)[2]),
};
const money = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Group { readonly field: string; readonly dateGranularity?: string; readonly label: (d: Deal) => string }
/** "Call" and "call" are one group, in either spelling. */
const same = ({ field }: Group, label: string): string => (field === 'NextStep' ? label.toLowerCase() : label);
const GROUPS: readonly Group[] = [
  { field: 'StageName', label: (d) => d.StageName }, { field: 'Type', label: (d) => d.Type ?? '-' }, { field: 'NextStep', label: (d) => (d.NextStep ?? '-').toLowerCase() }, { field: 'Hot__c', label: (d) => String(d.Hot__c) },
  { field: 'AccountId', label: (d) => w.accountOf(d) || '-' }, { field: 'Amount', label: (d) => (d.Amount === null ? '-' : money(d.Amount)) }, { field: 'Score__c', label: (d) => d.Score__c?.toFixed(2) ?? '-' },
  { field: 'Tags__c', label: (d) => TAGS.filter((t) => d.Tags__c?.split(';').includes(t)).join('; ') || '-' },
  ...Object.entries(BY_DATE).flatMap(([dateGranularity, words]): Group[] => [{ field: 'CloseDate', dateGranularity, label: (d) => words(d.CloseDate) }, { field: 'At__c', dateGranularity, label: (d) => (d.At__c === null ? '-' : words(w.dayOf(d.At__c))) }]),
];
const SUMMARIES: Record<string, (values: readonly (number | null)[]) => number | null> = {
  Sum: sum, Average: (v) => (present(v).length > 0 ? sum(v)! / present(v).length : null), Maximum: (v) => (present(v).length > 0 ? Math.max(...present(v)) : null), Minimum: (v) => (present(v).length > 0 ? Math.min(...present(v)) : null), Median: median, Unique: (v) => new Set(present(v)).size,
};
const COLUMNS: readonly (readonly [string, (d: Deal) => number | null])[] = [['Amount', (d) => d.Amount], ['Score__c', (d) => d.Score__c], ['Hot__c', (d) => Number(d.Hot__c)]];

async function differences(down: readonly Group[], across: readonly Group[]): Promise<string[]> {
  const [name, valueOf] = pick(COLUMNS);
  const by = (groups: readonly Group[]) => groups.map(({ field, dateGranularity }) => ({ field, sortOrder: pick(['Asc', 'Desc']), ...(dateGranularity && { dateGranularity }) }));
  const what = `${[...down, 'x' as const, ...across].map((g) => (g === 'x' ? g : g.field + (g.dateGranularity ?? ''))).join(' ')}, ${name}`;
  const { status, body } = await w.world.call('POST', '/reports/run', { body: { reportType: 'Opportunity', format: 'Summary', showDetails: true, columns: [{ field: 'Name' }, { field: name, aggregateTypes: Object.keys(SUMMARIES) }], groupingsDown: by(down), groupingsAcross: by(across) } });
  if (status !== 200) return [`${what}: ${JSON.stringify(body).slice(0, 300)}`];
  interface Place { readonly key: string; readonly path: readonly string[] }
  const places = (groups: readonly any[], path: readonly string[] = []): Place[] => groups.flatMap((g) => [{ key: g.key, path: [...path, g.label] }, ...places(g.groups, [...path, g.label])]);
  const wrong: string[] = [];
  let covered = 0;
  for (const d of [{ key: 'T', path: [] }, ...places(body.groupsDown)]) for (const a of [{ key: 'T', path: [] }, ...places(body.groupsAcross)]) {
    const rows = w.deals.filter((deal) => d.path.every((l, i) => down[i]!.label(deal) === same(down[i]!, l)) && a.path.every((l, i) => across[i]!.label(deal) === same(across[i]!, l)));
    const key = `${d.key}!${a.key}`;
    const got = body.totals[key]?.map((t: { value: number | null }) => t.value) ?? [];
    const want = rows.length > 0 ? [...Object.values(SUMMARIES).map((f) => f(rows.map(valueOf))), rows.length] : [];
    if (got.length !== want.length || !want.every((v, i) => near(got[i], v))) wrong.push(`${what} ${d.path}|${a.path}: ${got} instead of ${want}`);
    if (d.path.length < down.length || a.path.length < across.length) continue;
    covered += rows.length;
    const shown = body.rows.filter((r: { group: string }) => r.group === key).length;
    if (shown !== rows.length) wrong.push(`${what} ${d.path}|${a.path}: ${shown} rows instead of ${rows.length}`);
  }
  return covered === w.deals.length ? wrong : [...wrong, `${what}: the groups hold ${covered} of ${w.deals.length}`];
}

it('every kind of group has the numbers of an own count', async () => {
  const wrong: string[] = [];
  for (const group of GROUPS) wrong.push(...await differences([group], []));
  expect(wrong).toEqual([]);
}, 300_000);

it('groups in groups and matrices have the numbers of an own count', async () => {
  const wrong: string[] = [];
  for (let i = 0; i < 8 * ROUNDS; i++) {
    const [a, b, c] = [pick(GROUPS), pick(GROUPS), pick(GROUPS)];
    if (new Set([a.field, b.field, c.field]).size < 3) continue;
    wrong.push(...await differences([a, b, c], []), ...await differences([a], [b]), ...await differences([a, c], [b]));
  }
  expect(wrong).toEqual([]);
}, 600_000);
