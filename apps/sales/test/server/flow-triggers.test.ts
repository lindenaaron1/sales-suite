import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Design, JsonObject } from '@sales-suite/platform';
import type { TriggersView } from '@sales-suite/platform/automation';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

const PATH = '/builder/flows/triggers';
const at = (name: string): string => `/builder/designs/flow/${name}`;
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const design = (name: string): Promise<Design<JsonObject>> => good('GET', at(name));
const view = (object = 'Lead'): Promise<TriggersView> => good('GET', `${PATH}?object=${object}`);
const names = ({ flows }: TriggersView, moment = 'before'): string[] => flows.filter((f) => f.moment === moment).map((f) => f.name);
const put = (changes: unknown, object = 'Lead') => world.call<TriggersView>('PUT', PATH, { object, changes });

/** Writes its letter behind what the ones before it wrote. */
const writer = (letter: string): JsonObject => ({
  processType: 'AutoLaunchedFlow', start: { object: 'Lead', triggerType: 'RecordBeforeSave', recordTriggerType: 'CreateAndUpdate', connector: { targetReference: 'Write' } },
  assignments: [{ name: 'Write', label: 'Write', assignmentItems: [{ assignToReference: '$Record.Title', operator: 'Add', value: { stringValue: letter } }] }],
});
async function add(letter: string, active = true): Promise<string> {
  const name = `Write_${letter}`;
  await good('POST', '/builder/designs', { kind: 'flow', name, label: `Write ${letter}`, body: writer(letter) });
  if (active) await good('POST', `${at(name)}/activate`, { version: 1 });
  return name;
}

it('lists the automations of an object as they run', async () => {
  world.clock.now = new Date(world.clock.now.getTime() + 60_000);
  await add('B');
  world.clock.now = new Date(world.clock.now.getTime() + 60_000);
  await add('A');
  const lead = await view('lead');
  expect(names(lead)).toEqual(['Write_B', 'Write_A']);
  expect(names(await view('Opportunity'), 'after')).toEqual(['Won_Opportunity_Follow_Up']);
  expect((await view('Account')).flows).toEqual([]);
});

it('runs them in the new order at once, and a draft beside the active version stays a draft', async () => {
  const title = async (): Promise<unknown> => {
    const { records } = world.core.platform;
    const ctx = world.core.systemContext();
    const lead = await records.create(ctx, 'Lead', { LastName: 'Order', Company: `Order Test ${Math.random()}`, Title: '-' });
    return (await records.get(ctx, 'Lead', lead.id))!.values['Title'];
  };
  expect(await title()).toBe('-BA');
  await good('PUT', at('Write_A'), { label: 'Write A', body: writer('Draft'), baseVersion: 1 });

  const after = await put([{ name: 'Write_A', version: 2, order: 10 }]);
  expect(after.status, JSON.stringify(after.body)).toBe(200);
  expect(names(after.body)[0]).toBe('Write_A');
  expect(await title()).toBe('-AB');
  const now = await design('Write_A');
  expect(now).toMatchObject({ version: 4, activeVersion: 3, body: { triggerOrder: 10 } });
  expect(JSON.stringify(now.body)).toContain('Draft');
  const { body: active } = await good('GET', `${at('Write_A')}?version=3`);
  expect(active).toEqual({ ...writer('A'), triggerOrder: 10 });

  expect((await put([{ name: 'Write_A', version: 4, order: null }])).status).toBe(200);
  expect(await title()).toBe('-BA');
  expect((await design('Write_A')).body).not.toHaveProperty('triggerOrder');
});

it('orders one that is not active without switching it on', async () => {
  await add('C', false);
  expect((await put([{ name: 'Write_C', version: 1, order: 1 }])).body.flows[0]).toMatchObject({ name: 'Write_C', active: false, order: 1 });
  expect(await design('Write_C')).toMatchObject({ version: 2, activeVersion: null });
});

it('takes no number that does not exist, and all or nothing', async () => {
  const mine = await design('Write_B');
  const good = { name: 'Write_B', version: mine.version, order: 50 };
  for (const [bad, status] of [
    [{ name: 'Won_Opportunity_Follow_Up', version: 1, order: 1 }, 404], [{ name: 'Nothing', version: 1, order: 1 }, 404],
    [{ ...good, order: 0 }, 400], [{ ...good, order: 2001 }, 400], [{ ...good, order: 1.5 }, 400], [{ name: 'Write_B', version: mine.version }, 400], [{ ...good, version: mine.version + 5 }, 409],
  ] as const) {
    const answer = await put([good, bad]);
    expect(answer.status, JSON.stringify([bad, answer.body])).toBe(status);
  }
  expect((await put('all')).status).toBe(400);
  expect((await put([good], 'Account')).status).toBe(404);
  expect((await design('Write_B')).version).toBe(mine.version);
});
