import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import { runJob } from '../../src/jobs/jobs.js';
import { MONDAY, serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
const later = (seconds: number): Date => new Date(MONDAY.getTime() + seconds * 1000);
const EVENING = 8 * 3600;
const flow = (name: string, body: JsonObject) => ({ kind: 'flow' as const, name, label: name, active: true, body });
beforeAll(async () => {
  world = await serverWorld({ leads: 4 });
  await world.core.platform.designs.seed(world.core.systemContext('migration'), [
    flow('Ask_Only', { processType: 'Flow', status: 'Active', start: { connector: { targetReference: 'Ask' } }, variables: [{ name: 'recordId', dataType: 'String', isInput: true }],
      screens: [{ name: 'Ask', label: 'Ask', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: 'Hello' }] }] } as JsonObject),
  ], { existing: 'replace' });
}, 180_000);
afterAll(() => world.close());

describe('a change by an automation while a person edits', () => {
  it('is not overwritten when the automation began before the last save', async () => {
    const id = await world.lead(0);
    const { core } = world;
    await core.platform.designs.seed(core.systemContext('migration'), [flow('Nightly_City', {
      processType: 'AutoLaunchedFlow', status: 'Active',
      start: { object: 'Lead', triggerType: 'Scheduled', schedule: { frequency: 'Once', startDate: '2026-12-21', startTime: '12:00:00.000Z' }, connector: { targetReference: 'Up' }, filters: [{ field: 'Id', operator: 'EqualTo', value: { stringValue: id } }] },
      recordUpdates: [{ name: 'Up', object: 'Lead', filters: [{ field: 'Id', operator: 'EqualTo', value: { elementReference: '$Record.Id' } }], inputAssignments: [{ field: 'City', value: { stringValue: 'From the automation' } }] }],
    } as JsonObject)], { existing: 'replace' });
    await core.generation();
    // The job begins now and comes to this record only later.
    world.clock.now = later(EVENING);
    const jobs = core.systemContext();
    world.clock.now = later(EVENING + 30);
    const first = await world.call('PATCH', `/records/Lead/${id}`, { values: { Title: 'Owner' } });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const opened = first.body.values.LastModifiedDate;
    world.clock.now = later(EVENING + 60);
    expect(await core.automation.runDue(jobs, { user: (ctx, who) => core.users.byId(ctx.db, who) })).toBe(1);
    expect((await world.call('GET', `/records/Lead/${id}`)).body.values.City).toBe('From the automation');
    world.clock.now = later(EVENING + 90);
    const second = await world.call('PATCH', `/records/Lead/${id}`, { values: { City: 'From the person' }, lastModified: opened });
    expect(second.status, JSON.stringify(second.body).slice(0, 300)).toBe(409);
  });
});

it('an edit that PostgreSQL gave up for another transaction is made again', async () => {
  const id = await world.lead(1);
  const { db } = world.core;
  await db.query('CREATE SEQUENCE first_time');
  await db.query("CREATE FUNCTION once_deadlock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF nextval('first_time') = 1 THEN RAISE EXCEPTION 'deadlock detected' USING ERRCODE = '40P01'; END IF; RETURN NEW; END $$");
  await db.query('CREATE TRIGGER once_deadlock BEFORE UPDATE ON o_lead FOR EACH ROW EXECUTE FUNCTION once_deadlock()');
  const answer = await world.call('PATCH', `/records/Lead/${id}`, { values: { City: 'Elton' } });
  await db.query('DROP TRIGGER once_deadlock ON o_lead');
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
});

it('screens that nobody finished do not stay for good', async () => {
  const id = await world.lead(2);
  for (let i = 0; i < 3; i++) expect((await world.call('POST', '/flows/Ask_Only/start', { recordId: id })).status).toBe(200);
  const count = async () => Number((await world.core.db.query<{ n: string }>('SELECT count(*) AS n FROM crm_flow_sessions')).rows[0]!.n);
  expect(await count()).toBe(3);
  world.clock.now = new Date(MONDAY.getTime() + 400 * 86_400_000);
  expect(await runJob(world.core, 'purge-bins')).toBe('done');
  expect(await count()).toBe(0);
});

it('a change of a field that waits too long for its table is refused with the reason, and changes nothing', async () => {
  const { db } = world.core;
  const at = '/builder/designs/field/Lead.City';
  const design = (await world.call('GET', at)).body;
  await db.query("CREATE FUNCTION waits_too_long() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'canceling statement due to lock timeout' USING ERRCODE = '55P03'; END $$");
  await db.query('CREATE TRIGGER waits_too_long BEFORE INSERT ON crm_design_versions FOR EACH ROW EXECUTE FUNCTION waits_too_long()');
  const answer = await world.call('PUT', at, { kind: 'field', name: design.name, label: 'Town', body: design.body, baseVersion: design.version, summary: '' });
  await db.query('DROP TRIGGER waits_too_long ON crm_design_versions');
  expect(answer).toMatchObject({ status: 409, body: { message: 'This is in use just now, perhaps by a backup that is being made. Nothing was changed. Try again in a minute.' } });
  expect((await world.call('GET', at)).body).toMatchObject({ label: design.label, version: design.version });
});
