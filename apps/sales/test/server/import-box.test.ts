import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import type { ImportPlan, ImportView } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

/** "Trigger workflow rules and processes for new and updated records": what an import sets off, and what it does not. */

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

const good = async (answer: ReturnType<ServerWorld['call']>): Promise<any> => {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body).slice(0, 500)).toBe(200);
  return body;
};

async function imported(object: string, rows: readonly RecordValues[], plan: Partial<ImportPlan>): Promise<ImportView> {
  const columns = Object.keys(rows[0]!);
  const file = Buffer.from([columns, ...rows.map((r) => columns.map((c) => `"${String(r[c] ?? '')}"`))].map((r) => r.join(',')).join('\r\n'));
  const { id } = await good(world.upload('/data/imports', 'made up.csv', file, { object })) as ImportView;
  await good(world.call('PUT', `/data/imports/${id}/plan`, { object, mode: 'insert', mapping: columns.map((c) => ({ column: c, field: c })), ...plan }));
  for (const step of ['preview', 'run']) {
    if (step === 'run') {
      const { needsConfirmation } = await good(world.call('GET', `/data/imports/${id}`)) as ImportView;
      await good(world.call('POST', `/data/imports/${id}/run`, { confirmed: (needsConfirmation ?? []).map((f) => f.name) }));
    } else await good(world.call('POST', `/data/imports/${id}/preview`, {}));
    await world.core.data.imports.finished(id);
  }
  world.clock.now = new Date(world.clock.now.getTime() + 60_000);
  const view = await good(world.call('GET', `/data/imports/${id}`)) as ImportView;
  expect([view.status, view.problems, view.plan!.runAutomations]).toEqual(['done', [], plan.runAutomations ?? true]);
  return view;
}

const records = () => world.core.platform.records;
const ctx = () => world.core.systemContext();
const make = async (object: string, values: RecordValues): Promise<string> => (await records().create(ctx(), object, values)).id;
const all = async (object: string, fields: readonly string[], field: string, value: string): Promise<RecordValues[]> =>
  (await records().query(ctx(), { object, fields, filters: [{ field, operator: 'equals', value }] })).records.map((r) => r.values);

describe('the box "Trigger workflow rules and processes for new and updated records"', () => {
  const won = (n: number): RecordValues => ({ Name: `Won deal ${n}`, StageName: 'Closed Won', CloseDate: '2026-12-18' });
  const followUps = async (name: string): Promise<number> => {
    const [deal] = await all('Opportunity', ['Id'], 'Name', name);
    return (await all('Task', ['Id'], 'WhatId', String(deal!['Id']))).length;
  };

  it('sets off the automations when it is ticked, and none when it is not', async () => {
    await imported('Opportunity', [won(1)], { runAutomations: true });
    await imported('Opportunity', [won(2)], { runAutomations: false });
    expect([await followUps('Won deal 1'), await followUps('Won deal 2')]).toEqual([1, 0]);
  });

  it('holds every row to the rules of the program all the same', async () => {
    const lead = await make('Lead', { LastName: 'Tester', Company: 'Quiet LLC', Email: 'quiet@example.com', HasOptedOutOfEmail: true });
    const { id } = await good(world.upload('/data/imports', 'made up.csv', Buffer.from('Email,HasOptedOutOfEmail\r\nquiet@example.com,false'), { object: 'Lead' })) as ImportView;
    await good(world.call('PUT', `/data/imports/${id}/plan`, { object: 'Lead', mode: 'update', matchField: 'Email', mapping: ['Email', 'HasOptedOutOfEmail'].map((c) => ({ column: c, field: c })), runAutomations: false }));
    await good(world.call('POST', `/data/imports/${id}/preview`, {}));
    await world.core.data.imports.finished(id);
    const view = await good(world.call('GET', `/data/imports/${id}`)) as ImportView;
    expect(view).toMatchObject({ counts: { update: 0, failed: 1 }, problems: [{ message: expect.stringContaining("can't be turned off by an import") }] });
    expect((await all('Lead', ['HasOptedOutOfEmail'], 'Id', lead))[0]).toEqual({ HasOptedOutOfEmail: true });
  });

  it('is asked again for the undo, which leaves an e-mail opt-out on', async () => {
    const lead = await make('Lead', { LastName: 'Tester', Company: 'Undone LLC', Title: 'Owner', Email: 'undone@example.com' });
    const { id } = await imported('Lead', [{ Email: 'undone@example.com', Title: 'Controller', HasOptedOutOfEmail: 'true' }], { mode: 'update', matchField: 'Email', runAutomations: false });
    await good(world.call('POST', `/data/imports/${id}/undo`, {}));
    await world.core.data.imports.finished(id);
    const view = await good(world.call('GET', `/data/imports/${id}`)) as ImportView;
    expect([view.status, view.undo]).toEqual(['undone', { restored: 1, removed: 0, leftAlone: 0 }]);
    expect((await all('Lead', ['Title', 'HasOptedOutOfEmail'], 'Id', lead))[0]).toEqual({ Title: 'Owner', HasOptedOutOfEmail: true });
  });
});
