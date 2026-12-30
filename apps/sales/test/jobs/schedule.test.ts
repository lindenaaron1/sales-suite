import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isDue, runJob } from '../../src/jobs/jobs.js';
import { jobHealth } from '../../src/jobs/run-log.js';
import { exportSchedule, whyNotNow as why, type KnownSchedule } from '../../src/server/data/export-schedule.js';
import { MONDAY, serverWorld, type ServerWorld } from '../server/world.js';

const DAY = 24 * 3_600_000;
const later = (days: number): Date => new Date(MONDAY.getTime() + days * DAY);

const whyNotNow = (schedule: KnownSchedule, runs: readonly string[], now: Date) => why(schedule, runs, now, 'America/Chicago');

describe('the day of the weekly export', () => {
  const sundays = { on: true, weekday: 0, changedAt: null, lastGood: null };
  const at = (day: string, hour = '12') => new Date(`2026-12-${day}T${hour}:00:00Z`);
  const [SUNDAY, MONDAY_AFTER, WEDNESDAY] = [at('20'), at('21'), at('23')];
  const notToday = 'Not today: it runs on Sunday';
  const made = 'This week has a good export already';

  it('is a day where the person is', () => {
    const lateOnSunday = at('21', '05');
    expect(whyNotNow(sundays, [], lateOnSunday)).toBeNull();
    expect(whyNotNow({ ...sundays, weekday: 1 }, [], lateOnSunday)).toBe('Not today: it runs on Monday');
    expect(whyNotNow({ ...sundays, on: false }, [], lateOnSunday)).toBe('It is switched off');
  });

  it('is made up on the days after it until one works', () => {
    const before = at('13').toISOString();
    expect(whyNotNow({ ...sundays, lastGood: before }, [SUNDAY.toISOString(), before], MONDAY_AFTER)).toBeNull();
    expect(whyNotNow({ ...sundays, lastGood: before }, [before], WEDNESDAY)).toBeNull();
    expect(whyNotNow({ ...sundays, lastGood: MONDAY_AFTER.toISOString() }, [MONDAY_AFTER.toISOString(), SUNDAY.toISOString()], WEDNESDAY)).toBe(made);
  });

  it('gives one good export a week, whoever made it', () => {
    expect(whyNotNow({ ...sundays, lastGood: at('20', '08').toISOString() }, [], SUNDAY)).toBe(made);
    expect(whyNotNow({ ...sundays, lastGood: at('19').toISOString() }, [], SUNDAY)).toBeNull();
  });

  it('starts nothing before the first due day, nor right after the day was changed', () => {
    expect(whyNotNow(sundays, [], WEDNESDAY)).toBe(notToday);
    const before = at('13').toISOString();
    expect(whyNotNow({ ...sundays, changedAt: MONDAY_AFTER.toISOString(), lastGood: before }, [before], WEDNESDAY)).toBe(notToday);
  });
});

describe('the weekly export and jobs that are overdue', () => {
  let world: ServerWorld;
  beforeAll(async () => { world = await serverWorld(); }, 180_000);
  afterAll(() => world.close());

  const save = (body: unknown) => world.call('PUT', '/data/export-schedule', body);
  const ran = (job: string, at: Date) => world.core.db.query('INSERT INTO crm_job_runs (job, started_at, finished_at, ok) VALUES ($1, $2, $2, true)', [job, at.toISOString()]);
  const health = async (job: string, runningSince = MONDAY) => {
    const ctx = world.core.systemContext();
    return (await jobHealth(ctx.db, ctx.now, await exportSchedule(world.core.platform, ctx), runningSince)).find((j) => j.job === job)!;
  };

  it('is off until somebody switches it on, with each change in History', async () => {
    expect((await world.call('GET', '/data/export-schedule')).body).toEqual({ on: false, weekday: 0 });
    expect(await isDue(world.core, 'weekly-export')).toBe(false);
    expect(await save({ on: true, weekday: 1 })).toMatchObject({ status: 200, body: { on: true, weekday: 1 } });
    expect(await isDue(world.core, 'weekly-export')).toBe(true);
    expect(await save({ on: true, weekday: 3 })).toMatchObject({ status: 200 });
    expect(await isDue(world.core, 'weekly-export')).toBe(false);
    expect(await save({ on: false, weekday: 1 })).toMatchObject({ status: 200, body: { on: false, weekday: 1 } });
    expect(await isDue(world.core, 'weekly-export')).toBe(false);
    expect((await world.call('GET', '/data/export-schedule')).body).toEqual({ on: false, weekday: 1 });
    expect((await world.core.platform.designs.versions(world.core.systemContext(), { kind: 'setting', name: 'Weekly_Export' })).length).toBe(3);
  });

  it('refuses a day that does not exist', async () => {
    for (const body of [{ on: true, weekday: 7 }, { on: true }, { on: 'yes', weekday: 1 }]) expect((await save(body)).status).toBe(400);
  });

  it('is never overdue when it is off, and gets a new week when it is switched on', async () => {
    await ran('weekly-export', MONDAY);
    world.clock.now = later(20);
    expect(await health('weekly-export')).toMatchObject({ ok: true, schedule: 'Switched off' });
    await save({ on: true, weekday: 3 });
    expect(await health('weekly-export')).toMatchObject({ ok: true, schedule: 'Every Wednesday' });
    world.clock.now = later(29);
    expect(await health('weekly-export')).toMatchObject({ ok: false });
  });

  it('counts only the time the program was running', async () => {
    await ran('purge-bins', later(20));
    expect(await health('purge-bins')).toMatchObject({ ok: false });
    expect(await health('purge-bins', later(28))).toMatchObject({ ok: true });
    expect(await isDue(world.core, 'purge-bins')).toBe(true);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    expect(await isDue(world.core, 'purge-bins')).toBe(false);
    expect(await health('purge-bins')).toMatchObject({ ok: true });
  });

  it('makes one zip with everything, which the person can download', async () => {
    expect(await runJob(world.core, 'weekly-export')).toBe('done');
    const { body } = await world.call('GET', '/data/exports');
    const made = body.find((e: { kind: string }) => e.kind === 'full');
    expect(made).toMatchObject({ status: 'done' });
    const file = await world.call('GET', `/data/exports/${made.id}/file`);
    expect([file.status, file.bytes.subarray(0, 2).toString()]).toEqual([200, 'PK']);
  });
});
