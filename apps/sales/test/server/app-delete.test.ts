import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppDeleteCheck } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
  return answer.body;
};
const status = async (path: string): Promise<number> => (await world.call('GET', path)).status;
const check = (app: string): Promise<AppDeleteCheck> => good('POST', `/builder/apps/${app}/delete-check`, {});

describe('an app that is deleted with what was made only for it', () => {
  it('goes, waits in the bin as one line, and comes back with its object, records and tabs', async () => {
    await good('POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'Text', label: 'Boat Name' }, allowActivities: true });
    await good('POST', '/builder/designs', { kind: 'app', name: 'Harbor', label: 'Harbor', body: { label: 'Harbor', tabs: ['standard-Lead', 'Boat__c'] } });
    await good('POST', '/records/Boat__c', { values: { Name: 'Made-up boat' } });

    const found = await check('Harbor');
    const boat = found.parts.find((p) => p.name === 'Boat__c')!;
    expect(found).toMatchObject({ refused: null, records: { [boat.id]: 1 } });
    expect(found.fixed.length).toBeGreaterThan(0);

    await good('POST', '/builder/apps/Harbor/delete', { parts: [boat.id] });
    expect([await status('/builder/designs/app/Harbor'), await status('/builder/designs/object/Boat__c')]).toEqual([404, 404]);
    const bin: { id: string; name: string; withIt?: number }[] = await good('GET', '/builder/bin');
    expect(bin.map((d) => d.name)).toEqual(['Harbor']);
    expect((await world.call('POST', `/builder/bin/${boat.id}/restore`, {})).body.message).toContain('deleted with the app "Harbor"');

    await good('POST', `/builder/bin/${bin[0]!.id}/restore`, {});
    expect((await good('GET', '/builder/designs/app/Harbor')).body.tabs).toEqual(['standard-Lead', 'Boat__c']);
    expect((await check('Harbor')).records[boat.id]).toBe(1);
  });

  it('is refused for the app Sales and for things of other apps', async () => {
    expect((await check('Sales')).refused).toContain('not deleted');
    expect((await world.call('POST', '/builder/apps/Sales/delete', { parts: [] })).status).toBe(403);
    const lead = await good('GET', '/builder/designs/object/Lead');
    expect((await world.call('POST', '/builder/apps/Harbor/delete', { parts: [lead.id] })).status).toBe(400);
    expect(await status('/builder/designs/app/Harbor')).toBe(200);
  });

  it('never offers what came with the program', async () => {
    const { body } = await good('GET', '/builder/designs/app/Sales');
    await good('POST', '/builder/designs', { kind: 'app', name: 'Copy', label: 'Copy', body });
    expect((await check('Copy')).parts).toEqual([]);
    await good('POST', '/builder/apps/Copy/delete', { parts: [] });
    expect(await status('/builder/designs/page/Sales_UtilityBar')).toBe(200);
  });
});
