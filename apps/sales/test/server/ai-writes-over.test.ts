import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AiAsk } from '@sales-suite/platform/api';
import { MOST_CHANGED } from '../../src/server/core/ai-brake.js';
import { MONDAY, PORT, fromPage, serverWorld, type ServerWorld } from './world.js';

/** What an AI program writes over in a record: it can be brought back, and it is not done to a thousand records without a word. */
let world: ServerWorld;
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body, fromPage(method));
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const patch = (id: string, values: object, object = 'Boat__c') => world.ai('PATCH', `/records/${object}/${id}`, { values });
const history = async (id: string, object = 'Boat__c'): Promise<{ field: string; from: string | null; to: string | null; throughAi?: boolean }[]> => (await good('GET', `/records/${object}/${id}/history`)).entries;
const ALL = { Name: 'Heron', Code__c: 'H-1', Long__c: `${'A long text. '.repeat(40)}`.trim(), Rich__c: '<p>See <a href="https://example.com/contract">it</a></p>', Secret__c: '555-01-2345', Seats__c: 4, Built__c: '2020-05-06' };

beforeAll(async () => {
  world = await serverWorld({ leads: 0 });
  // An object without field history.
  await good('POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'Text', label: 'Boat Name' } });
  for (const [name, body] of [
    ['Code', { type: 'Text', length: 40 }], ['Long', { type: 'LongTextArea', length: 32000, visibleLines: 3 }], ['Rich', { type: 'Html', length: 32000 }],
    ['Secret', { type: 'EncryptedText', length: 40, maskType: 'all', maskChar: 'asterisk' }], ['Seats', { type: 'Number', precision: 4, scale: 0 }], ['Built', { type: 'Date' }],
  ] as const) await good('POST', '/builder/fields/Boat__c', { name: `${name}__c`, label: name, body: { label: name, ...body } });
  expect((await world.call('PUT', '/ai', { mode: 'records' }, { origin: `http://127.0.0.1:${PORT}` })).status).toBe(200);
}, 180_000);
afterAll(() => world.close());

it('keeps every value from before in the history of the record, tracked or not, and says that the AI made the change', async () => {
  const { id } = await good('POST', '/records/Boat__c', { values: ALL });
  await good('PATCH', `/records/Boat__c/${id}`, { values: { Code__c: 'H-2' } });
  expect(await history(id)).toEqual([]);
  const list = async (): Promise<string[]> => (await good('GET', `/pages/record/Boat__c/${id}`)).relatedLists.map((l: { name: string }) => l.name);
  expect(await list()).not.toContain('RelatedEntityHistoryList');

  // The page's own links get what keeps them safe when they are saved.
  const rich = (await good('GET', `/records/Boat__c/${id}`)).values.Rich__c;
  expect(rich).toContain('https://example.com/contract');
  expect((await patch(id, { Name: 'Wiped', Code__c: null, Long__c: 'Short', Rich__c: null, Secret__c: '000', Seats__c: null, Built__c: null })).status).toBe(200);
  const entries = await history(id);
  expect(entries.every((e) => e.throughAi)).toBe(true);
  expect(Object.fromEntries(entries.map((e) => [e.field, [e.from, e.to]]))).toEqual({
    Name: ['Heron', 'Wiped'], Code__c: ['H-2', null], Long__c: [ALL.Long__c, '…'], Rich__c: [rich, null], Secret__c: ['555-01-2345', '000'], Seats__c: ['4', null], Built__c: ['5/6/2020', null],
  });
  // The secret itself never stands in the table.
  const { rows } = await world.core.db.query<{ old_value: string }>("SELECT old_value FROM crm_field_history WHERE record_id = $1 AND field = 'Secret__c'", [id]);
  expect(rows[0]!.old_value).not.toContain('2345');
  // The person finds it on the page of the record, although no layout names the list.
  expect(await list()).toContain('RelatedEntityHistoryList');

  // What the person changes is kept as the fields say it.
  await good('PATCH', `/records/Boat__c/${id}`, { values: { Code__c: 'H-3' } });
  expect(await history(id)).toHaveLength(entries.length);
});

it('waits for one yes after a hundred different records in an hour, and the yes counts for an hour', async () => {
  world.clock.now = new Date(MONDAY.getTime() + 2 * 3_600_000);
  const minutes = (n: number): void => { world.clock.now = new Date(world.clock.now.getTime() + n * 60_000); };
  const ids: string[] = [];
  for (let i = 0; i < MOST_CHANGED + 3; i++) ids.push((await good('POST', '/records/Boat__c', { values: { Name: `Boat ${i}`, Code__c: 'x' } })).id);
  for (const id of ids.slice(0, MOST_CHANGED)) expect((await patch(id, { Code__c: 'y' })).status).toBe(200);

  // The same records again, and one that the AI program made itself, go on.
  expect((await patch(ids[0]!, { Code__c: 'z' })).status).toBe(200);
  const own = (await world.ai('POST', '/records/Boat__c', { values: { Name: 'Its own' } })).body.id;
  expect((await patch(own, { Code__c: 'mine' })).status).toBe(200);
  // Of what fails nothing is counted: one of the first hundred that goes wrong takes no place.
  expect((await patch(ids[1]!, { Nothing__c: 'x' })).status).toBe(400);

  const next = await patch(ids[MOST_CHANGED]!, { Code__c: 'y' });
  expect([next.status, next.body.message]).toEqual([403, expect.stringMatching(/^100 different records were changed .* say yes first/)]);
  expect((await good('GET', `/records/Boat__c/${ids[MOST_CHANGED]}`)).values.Code__c).toBe('x');

  const [ask, ...others]: AiAsk[] = await good('GET', '/ai/asks');
  expect([others, ask!.text]).toEqual([[], expect.stringContaining('A yes counts for one hour.')]);
  await good('POST', '/ai/asks', { id: ask!.id, yes: true });
  for (const id of ids.slice(MOST_CHANGED, MOST_CHANGED + 2)) expect((await patch(id, { Code__c: 'y' })).status).toBe(200);

  minutes(59);
  expect((await patch(ids[0]!, { Code__c: 'still' })).status).toBe(200);
  minutes(2);
  // The hour is over, and so are the changes from more than an hour ago.
  expect((await patch(ids[MOST_CHANGED + 2]!, { Code__c: 'y' })).status).toBe(200);
}, 300_000);

it('keeps as well what an automation of the program writes over in the same moment, because the AI made the change', async () => {
  const [first, other] = [(await good('POST', '/records/Boat__c', { values: { Name: 'Sets it off', Code__c: 'one' } })).id, (await good('POST', '/records/Boat__c', { values: { Name: 'Written along', Code__c: 'kept' } })).id];
  const body = {
    label: 'Writes along', processType: 'AutoLaunchedFlow', status: 'Active',
    start: { object: 'Boat__c', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', filterLogic: 'and', filters: [{ field: 'Code__c', operator: 'EqualTo', value: { stringValue: 'two' } }], connector: { targetReference: 'Step' } },
    recordUpdates: [{ name: 'Step', label: 'Write', object: 'Boat__c', filterLogic: 'and', filters: [{ field: 'Name', operator: 'EqualTo', value: { stringValue: 'Written along' } }], inputAssignments: [{ field: 'Code__c', value: { stringValue: 'lost?' } }] }],
  };
  await good('POST', '/builder/designs', { kind: 'flow', name: 'Writes_Along', label: 'Writes along', body });
  await good('POST', '/builder/designs/flow/Writes_Along/activate', { version: 1 });
  expect((await patch(first, { Code__c: 'two' })).status).toBe(200);
  expect(await history(other)).toMatchObject([{ field: 'Code__c', from: 'kept', to: 'lost?', throughAi: true }]);
}, 60_000);
