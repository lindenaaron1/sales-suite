import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import { runJob } from '../../src/jobs/jobs.js';
import { signIn } from './door.js';
import { noFaults } from './hunt.js';
import { JOINED, WAITS } from './parts.js';
import { amountOf, wordOf, type Who } from './people.js';
import { design, teamWorld, type TeamWorld } from './world.js';

const HOUR = 3_600_000;
const text = (stringValue: string) => ({ stringValue });

/** Rights that change while something runs, waits or was worked out before. Each test puts back what it changed. */
describe.skipIf(!JOINED)(`rights that change in the middle${WAITS}`, { timeout: 300_000 }, () => {
  let world: TeamWorld;
  beforeAll(async () => { world = await teamWorld(); }, 600_000);
  afterAll(() => world?.close());

  const admin = () => world.as.admin;
  const system = () => world.server.core.systemContext('migration');
  const records = () => world.server.core.platform.records;
  const wait = (ms: number): void => { world.server.clock.now = new Date(world.server.clock.now.getTime() + ms); };
  const move = (who: Who, manager: Who) => admin().must('PATCH', `/team/people/${world.users[who]}`, { managerId: world.users[manager] });
  const switchOff = (who: Who) => admin().must('POST', `/team/people/${world.users[who]}/off`, { giveTo: null });
  const switchOn = async (who: Who): Promise<void> => {
    await admin().must('POST', `/team/people/${world.users[who]}/on`, {});
    await signIn(world.server, world.as[who], world.passes[who]);
  };
  /** After hours have passed everybody signs in again. */
  const backIn = async (...people: readonly Who[]): Promise<void> => { for (const who of people) await signIn(world.server, world.as[who], world.passes[who]); };
  const count = async (LastName: string): Promise<number> => records().count(system(), { object: 'Lead', fields: ['Id'], filters: [{ field: 'LastName', operator: 'equals', value: LastName }] });

  describe('an import', () => {
    const ready = async (who: Who, name: string, rows: number): Promise<string> => {
      const me = world.as[who];
      const { status, body } = await me.upload('/data/imports', 'many.csv', `Last Name,Company\r\n${Array.from({ length: rows }, (_, i) => `${name},Company ${i}`).join('\r\n')}`, { object: 'Lead' });
      expect(status, JSON.stringify(body)).toBe(200);
      await me.must('PUT', `/data/imports/${body.id}/plan`, { object: 'Lead', mode: 'insert', mapping: [{ column: 'Last Name', field: 'LastName' }, { column: 'Company', field: 'Company' }] });
      await me.must('POST', `/data/imports/${body.id}/preview`, {});
      await world.server.core.data.imports.finished(body.id);
      return body.id;
    };

    it('doesn\'t start once the right is gone', async () => {
      const id = await ready('ma', 'Prepared', 3);
      await world.setRole('Manager', { record: { import: false } });
      expect((await world.as.ma.ask('POST', `/data/imports/${id}/run`, { confirmed: [] })).status).toBe(403);
      await world.setRole('Manager', {});
      expect(await count('Prepared')).toBe(0);
    });

    it.each([
      ['the person is switched off', () => switchOff('ma'), () => switchOn('ma')],
      ['the role loses the right to import', () => world.setRole('Manager', { record: { import: false } }), () => world.setRole('Manager', {})],
    ])('stops in the middle when %s', async (what, take, giveBack) => {
      const [name, rows] = [`Half ${what}`, 4000];
      const id = await ready('ma', name, rows);
      await world.as.ma.must('POST', `/data/imports/${id}/run`, { confirmed: [] });
      for (let i = 0; i < 2000 && await count(name) === 0; i++) await new Promise((done) => { setTimeout(done, 5); });
      await take();
      const then = await count(name);
      await world.server.core.data.imports.finished(id);
      const end = await count(name);
      await giveBack();
      expect(then, 'The rights changed while the import was running.').toBeLessThan(rows);
      expect(end, 'It goes on with the rows of the batch it is at, no further.').toBeLessThanOrEqual(then + 200);
      expect(end).toBeLessThan(rows);
      await backIn('ma');
      const { status, message } = await world.as.ma.must('GET', `/data/imports/${id}`);
      expect(status).toBe('failed');
      expect(message).toMatch(/stopped because the person who started it/);
      const { records: left } = await records().query(system(), { object: 'Lead', fields: ['Id'], filters: [{ field: 'LastName', operator: 'equals', value: name }], limit: 5000 });
      await records().removeMany(system(), 'Lead', left.map((r) => r.id));
    }, 600_000);
  });

  describe('a report', () => {
    const figures = async (who: Who, how: 'GET' | 'POST'): Promise<string> =>
      JSON.stringify((await (how === 'GET' ? world.as[who].must('GET', '/dashboards/All_Figures') : world.as[who].must('POST', '/dashboards/All_Figures/refresh', {}))).components ?? null);
    const rowsOf = async (who: Who): Promise<number> => (await world.as[who].must('GET', '/reports/Every_Lead')).rowCount;

    it('is all of before or all of after, never something between', async () => {
      const whole = await rowsOf('ma');
      await move('a1', 'mb');
      const less = await rowsOf('ma');
      expect(less).toBeLessThan(whole);
      for (let i = 0; i < 4; i++) {
        await move('a1', i % 2 ? 'mb' : 'ma');
        const [rows] = await Promise.all([rowsOf('ma'), move('a1', i % 2 ? 'ma' : 'mb')]);
        expect([whole, less]).toContain(rows);
      }
      await move('a1', 'ma');
      expect(await rowsOf('ma')).toBe(whole);
    });

    it('that was worked out before shows nothing any more of whom the person lost', async () => {
      await figures('ma', 'POST');
      expect(JSON.stringify(await world.as.ma.must('GET', '/reports/Every_Lead'))).toContain(wordOf('secret', 'a1'));
      await move('a1', 'mb');
      const kept = await figures('ma', 'GET');
      const fresh = await figures('ma', 'POST');
      const after = JSON.stringify(await world.as.ma.must('GET', '/reports/Every_Lead'));
      await move('a1', 'ma');
      expect(after).not.toContain(wordOf('secret', 'a1'));
      expect(kept.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '')).toBe(fresh.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, ''));
    });

    it('on a dashboard is worked out for each person by themselves, whoever looked first', async () => {
      const seen = new Map<Who, string>();
      for (const who of ['admin', 'ma', 'mb', 'a1', 'b2'] as const) {
        await figures(who, 'POST');
        seen.set(who, await figures(who, 'GET'));
      }
      expect(seen.get('a1')).toContain(String(amountOf('a1')));
      expect(seen.get('b2')).toContain(String(amountOf('b2')));
      expect(new Set(seen.values()).size).toBe(seen.size);
      for (const [who, figure] of seen) expect(await figures(who, 'GET'), who).toBe(figure);
      noFaults(world.leaks());
    });
  });

  describe('a subscription', () => {
    const NOON = { frequency: 'daily', weekdays: [], monthDay: 1, hour: 12, email: true };
    const mails = async (who: Who): Promise<string> => JSON.stringify((await world.as[who].must('GET', '/not-sent')).items.filter((m: { origin: string }) => m.origin === 'subscription'));

    it('is worked out with the rights of that moment, and stops with the person', async () => {
      const people = ['admin', 'ma', 'a1', 'b2'] as const;
      await backIn(...people);
      for (const who of people) await world.as[who].must('PUT', '/subscriptions/report/Every_Lead', NOON);
      wait(26 * HOUR);
      expect(await runJob(world.server.core, 'subscriptions')).toBe('done');
      await backIn(...people);
      for (const who of people) expect(await mails(who), who).toContain(wordOf('secret', who));
      expect(await mails('ma')).toContain(wordOf('secret', 'a1'));
      expect(await mails('a1')).not.toContain(wordOf('secret', 'ma'));
      noFaults(world.leaks());

      await move('a1', 'mb');
      await switchOff('b2');
      const written = async (): Promise<number> => Number((await world.server.core.db.query<{ n: string }>('SELECT count(*) AS n FROM crm_not_sent WHERE user_id = $1', [world.users.b2])).rows[0]!.n);
      const [before, old] = [await written(), (await mails('ma')).length];
      wait(24 * HOUR);
      expect(await runJob(world.server.core, 'subscriptions')).toBe('done');
      await backIn('admin', 'ma', 'a1');
      const { items } = await world.as.ma.must('GET', '/not-sent');
      const newest = JSON.stringify(items.find((m: { origin: string }) => m.origin === 'subscription'));
      expect((await mails('ma')).length).toBeGreaterThan(old);
      expect(newest).toContain(wordOf('secret', 'a2'));
      expect(newest).not.toContain(wordOf('secret', 'a1'));
      expect(await written(), 'Nothing is written for somebody who is switched off.').toBe(before);
      await move('a1', 'ma');
      await switchOn('b2');
    });
  });

  describe('an automation', () => {
    it('that waits at its screen changes and shows nothing the person has lost in the meantime', async () => {
      await backIn('admin', 'ma', 'a1');
      const id = (await world.as.a1.must('POST', '/records/Lead', { values: { LastName: 'Waits here', Company: 'Any', Status: 'New' }, allowDuplicate: true })).id;
      const start = () => world.as.a1.must('POST', '/flows/Ask_Then_Change/start', { recordId: id });
      const next = (run: { runId: string; step: number }) => world.as.a1.ask('POST', `/flows/runs/${run.runId}/next`, { step: run.step, values: {} });
      const title = async () => (await records().get(system(), 'Lead', id))!.values['Title'];
      const lost = await start();
      await records().update(system(), 'Lead', id, { OwnerId: world.users.b1, LastName: `Lead ${wordOf('secret', 'b1')}` });
      const answer = await next(lost);
      expect(answer.status).toBeLessThan(500);
      expect(await title()).not.toBe('Changed by an automation');
      noFaults(world.leaks());

      await records().update(system(), 'Lead', id, { OwnerId: world.users.a1, LastName: 'Back again' });
      expect((await next(await start())).status).toBe(200);
      expect(await title(), 'With the record back it works.').toBe('Changed by an automation');
    });

    it('that waits for its time does nothing in the name of somebody who is switched off', async () => {
      await backIn('admin');
      const start: JsonObject = {
        object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', filters: [{ field: 'Company', operator: 'EqualTo', value: text('Follow up') }],
        scheduledPaths: [{ name: 'Next_day', timeSource: 'RecordTriggerEvent', offsetNumber: 1, offsetUnit: 'Days', connector: { targetReference: 'Remind' } }],
      };
      await design(admin(), 'flow', 'Later', { label: 'Later', processType: 'AutoLaunchedFlow', status: 'Active', start, recordCreates: [{ name: 'Remind', label: 'Remind', object: 'Task', inputAssignments: [{ field: 'Subject', value: text('Follow up {!$Record.LastName}') }] }] });
      await switchOn('b2');
      await backIn('b1');
      for (const who of ['b1', 'b2'] as const) await world.as[who].must('POST', '/records/Lead', { values: { LastName: `by ${who}`, Company: 'Follow up', Status: 'New' }, allowDuplicate: true });
      await switchOff('b2');
      wait(25 * HOUR);
      expect(await runJob(world.server.core, 'scheduled-automations')).toBe('done');
      const made = async (who: Who) => records().count(system(), { object: 'Task', fields: ['Id'], filters: [{ field: 'Subject', operator: 'equals', value: `Follow up by ${who}` }] });
      expect([await made('b1'), await made('b2')]).toEqual([1, 0]);
      await backIn('admin');
      await switchOn('b2');
    });
  });

  it('a change of role, manager, sharing or apps holds from the next request on', async () => {
    await backIn('admin', 'ma', 'a1', 'b1');
    const { lead, boat } = world.targets.b1.ids;
    const status = async (who: Who, path: string): Promise<number> => (await world.as[who].ask('GET', path)).status;
    expect(await status('a1', `/records/Lead/${lead}`)).toBe(404);
    await admin().must('PUT', '/team/sharing/Lead', { sharing: 'read' });
    expect(await status('a1', `/records/Lead/${lead}`)).toBe(200);
    expect((await world.as.a1.ask('PATCH', `/records/Lead/${lead}`, { values: { Title: 'x' } })).status).toBe(403);
    await admin().must('PUT', '/team/sharing/Lead', { sharing: 'edit' });
    expect((await world.as.a1.ask('PATCH', `/records/Lead/${lead}`, { values: { Title: 'x' } })).status).toBe(200);
    expect([403, 404]).toContain((await world.as.a1.ask('DELETE', `/records/Lead/${lead}`)).status);
    await admin().must('PUT', '/team/sharing/Lead', { sharing: 'private' });
    expect(await status('a1', `/records/Lead/${lead}`)).toBe(404);
    // What was open for a moment was meant to be.
    world.leaks();

    await admin().must('PATCH', `/team/people/${world.users.b1}`, { apps: ['Sales'] });
    expect(await status('b1', `/records/Boat__c/${boat}`)).toBe(404);
    await admin().must('PATCH', `/team/people/${world.users.b1}`, { apps: null });
    expect(await status('b1', `/records/Boat__c/${boat}`)).toBe(200);

    await world.setRole('Rep', { record: { see: false } });
    expect(await status('b1', `/records/Lead/${lead}`)).toBe(404);
    await world.setRole('Rep', {});
    expect(await status('b1', `/records/Lead/${lead}`)).toBe(200);
    await world.setRole('Rep', { program: { reports: false } });
    expect([403, 404]).toContain(await status('b1', '/reports/Every_Lead'));
    await world.setRole('Rep', {});
    noFaults(world.leaks());
  });
});
