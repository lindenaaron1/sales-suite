import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chooseCurrency, moneyPlaces, moneySign } from '@sales-suite/platform/money';
import { runJob } from '../../src/jobs/jobs.js';
import { fillIn } from '../../src/server/core/core.js';
import { PORT, serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
let deal: string;
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const choose = (value: string | null) => good('PUT', '/settings', { key: 'currency', value });

beforeAll(async () => {
  world = await serverWorld();
  await world.core.platform.records.update(world.core.systemContext('migration'), 'User', world.me, { Email: 'owner@example.com' });
  deal = (await good('POST', '/records/Opportunity', { values: { Name: 'Made up deal', StageName: 'Proposal', CloseDate: '2026-12-30', Amount: 1250 } })).id;
}, 180_000);
afterAll(async () => { chooseCurrency(null); await world.close(); });

const shown = async (): Promise<string> => (await good('GET', `/records/Opportunity/${deal}`)).display.Amount;
/** The formats of the Excel file of all deals. */
async function formats(): Promise<string> {
  const { id } = await good('POST', '/data/exports', { source: { list: { object: 'Opportunity', name: 'AllOpportunities' } }, columns: 'visible', format: 'xlsx' });
  await world.core.data.idle();
  const file = await world.call('GET', `/data/exports/${id}/file`);
  expect(file.status).toBe(200);
  return strFromU8(unzipSync(file.bytes)['xl/styles.xml']!);
}

/** The format of the first sum in that file. */
async function amountFormat(): Promise<string> {
  const { id } = await good('POST', '/data/exports', { source: { list: { object: 'Opportunity', name: 'AllOpportunities' } }, columns: ['Amount'], format: 'xlsx' });
  await world.core.data.idle();
  const parts = unzipSync((await world.call('GET', `/data/exports/${id}/file`)).bytes);
  const [sheet, styles] = ['xl/worksheets/sheet1.xml', 'xl/styles.xml'].map((name) => strFromU8(parts[name]!));
  const look = Number(/<c r="A2" s="(\d+)"/.exec(sheet!)![1]);
  const format = [...styles!.split('<cellXfs')[1]!.matchAll(/<xf numFmtId="(\d+)"/g)][look]![1];
  return new RegExp(`numFmtId="${format}" formatCode="([^"]*)"`).exec(styles!)![1]!;
}

it('writes every sum with the currency chosen in Settings', async () => {
  expect(await shown()).toBe('$1,250.00');
  expect(await formats()).toContain('formatCode="$#,##0.00"');

  await choose('EUR');
  expect(await shown()).toBe('€1,250.00');
  expect(JSON.stringify(await good('POST', '/reports/run', { name: 'Pipeline_by_Stage' }))).toContain('€1,250');
  expect(await formats()).toContain('formatCode="&quot;€&quot;#,##0.00"');

  await good('PUT', '/subscriptions/dashboard/Sales_Overview', { frequency: 'daily', weekdays: [], monthDay: 1, hour: 12, email: true });
  await good('PUT', '/subscriptions/report/Pipeline_by_Stage', { frequency: 'daily', weekdays: [], monthDay: 1, hour: 12, email: true });
  world.clock.now = new Date(world.clock.now.getTime() + 3_600_000);
  await runJob(world.core, 'subscriptions');
  const { items } = await good('GET', '/not-sent');
  expect(items).toHaveLength(2);
  for (const { text, html } of items) {
    expect(text).toContain('€1');
    expect(text + html).not.toContain('$');
  }
});

it('reads an amount with its sign from a page and from an AI program, and tells both what to type for one that is in doubt', async () => {
  // What the browser sends from the page Settings.
  const PAGE = { origin: `http://127.0.0.1:${PORT}` };
  expect((await world.call('PUT', '/ai', { mode: 'records' }, PAGE)).status).toBe(200);
  for (const send of [world.call, world.ai]) {
    const save = (Amount: string) => send('PATCH', `/records/Opportunity/${deal}`, { values: { Amount } });
    expect((await save('€1,250')).status).toBe(200);
    expect(await shown()).toBe('€1,250.00');
    const said = async (Amount: string) => { const { status, body } = await save(Amount); return [status, body.errors[0].message]; };
    expect(await said('€1.250')).toEqual([400, 'Amount: This can mean 1250 or 1.25. Write only the number you mean']);
    expect(await said('£1,250')).toEqual([400, 'Amount: Write only the number: 1250']);
  }
  expect((await world.call('PUT', '/ai', { mode: 'build' }, PAGE)).status).toBe(200);
});

it('keeps it over a start, and goes back to the dollar', async () => {
  chooseCurrency(null);
  await fillIn(world.core);
  expect(moneySign()).toBe('€');
  await choose('CAD');
  expect(await shown()).toBe('CA$1,250.00');
  // Letters stand apart from the number, and a currency without cents gets none.
  await choose('CHF');
  expect(await shown()).toBe('CHF\u00a01,250.00');
  await choose('JPY');
  expect(await shown()).toBe('¥1,250');
  expect(await amountFormat()).toBe('&quot;¥&quot;#,##0');
  // A sum that has a part of a yen all the same keeps it.
  const amount = (Amount: number) => good('PATCH', `/records/Opportunity/${deal}`, { values: { Amount } });
  await amount(12.5);
  expect([moneyPlaces(12.5, 2), moneyPlaces(1250, 2)]).toEqual([2, 0]);
  expect(await shown()).toBe('¥12.50');
  expect(await amountFormat()).toBe('&quot;¥&quot;#,##0.00');
  await amount(1250);
  await choose('no such');
  expect(await shown()).toBe('$1,250.00');
  await choose('GBP');
  await choose(null);
  expect(await shown()).toBe('$1,250.00');
});
