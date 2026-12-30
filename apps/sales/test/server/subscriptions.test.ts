import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotSentView } from '@sales-suite/platform/api';
import type { Subscription, SubscriptionAnswer } from '@sales-suite/platform/subscriptions-api';
import { runJob } from '../../src/jobs/jobs.js';
import { nextDue } from '../../src/server/subscriptions/due.js';
import { reportWords } from '../../src/server/subscriptions/mail.js';
import { MONDAY, PORT, serverWorld, type ServerWorld } from './world.js';

describe('when a subscription is due', () => {
  const CHICAGO = 'America/Chicago';
  const next = (when: Partial<Parameters<typeof nextDue>[0]>, after: string, zone = CHICAGO) => nextDue({ frequency: 'daily', weekdays: [], monthDay: 1, hour: 8, ...when }, new Date(after), zone).toISOString();

  it('goes by the clock of the person', () => {
    expect(next({}, '2026-12-21T13:59:00Z')).toBe('2026-12-21T14:00:00.000Z');
    expect(next({}, '2026-12-21T14:00:00Z')).toBe('2026-12-22T14:00:00.000Z');
    expect(next({ hour: 0 }, '2026-12-22T05:30:00Z')).toBe('2026-12-22T06:00:00.000Z');
  });

  it('takes the chosen weekdays, and the last day of a short month', () => {
    expect(next({ frequency: 'weekly', weekdays: [1, 4] }, '2026-12-21T15:00:00Z')).toBe('2026-12-24T14:00:00.000Z');
    expect(next({ frequency: 'monthly', monthDay: 31 }, '2027-01-31T15:00:00Z')).toBe('2027-02-28T14:00:00.000Z');
    expect(next({ frequency: 'monthly', monthDay: 31 }, '2027-03-01T15:00:00Z')).toBe('2027-03-31T13:00:00.000Z');
  });

  it('keeps the hour when the clocks change, and moves on past an hour that is skipped', () => {
    expect(next({}, '2027-03-13T15:00:00Z')).toBe('2027-03-14T13:00:00.000Z');
    expect(next({}, '2026-10-31T14:00:00Z')).toBe('2026-11-01T14:00:00.000Z');
    expect(next({ hour: 2 }, '2027-03-13T15:00:00Z')).toBe('2027-03-14T08:00:00.000Z');
    expect(next({ hour: 23 }, '2027-03-14T06:00:00Z')).toBe('2027-03-15T04:00:00.000Z');
  });

  it('goes by the half hours of a zone, also when the clocks change by half an hour', () => {
    expect(next({}, '2026-12-21T17:00:00Z', 'Asia/Tokyo')).toBe('2026-12-21T23:00:00.000Z');
    expect(next({}, '2026-12-21T17:00:00Z', 'Asia/Kolkata')).toBe('2026-12-22T02:30:00.000Z');
    expect(next({}, '2026-10-03T00:00:00Z', 'Australia/Lord_Howe')).toBe('2026-10-03T21:00:00.000Z');
    expect(next({}, '2027-04-03T00:00:00Z', 'Australia/Lord_Howe')).toBe('2027-04-03T21:30:00.000Z');
  });
});

const HOUR = 3_600_000;
const DASHBOARD = '/subscriptions/dashboard/Sales_Overview';
const REPORT = '/subscriptions/report/Open_Leads_by_Status';
const NOON = { frequency: 'daily', weekdays: [], monthDay: 1, hour: 12, email: true };

let world: ServerWorld;
beforeAll(async () => {
  world = await serverWorld({ leads: 60 });
  await world.core.platform.records.update(world.core.systemContext('migration'), 'User', world.me, { Email: 'owner@example.com' });
}, 180_000);
afterAll(() => world.close());
beforeEach(async () => {
  world.clock.now = MONDAY;
  await world.core.db.query('DELETE FROM crm_subscriptions');
  await world.call('DELETE', '/not-sent');
});

const save = (path: string, body: unknown = NOON) => world.call<SubscriptionAnswer & { message?: string }>('PUT', path, body);
const mine = async () => (await world.call<readonly Subscription[]>('GET', '/subscriptions')).body;
const written = async () => (await world.call<NotSentView>('GET', '/not-sent')).body.items;
const run = () => runJob(world.core, 'subscriptions');
const wait = (ms: number): void => { world.clock.now = new Date(world.clock.now.getTime() + ms); };

describe('Subscribe', () => {
  it('goes to the address of the person, whoever else the request names', async () => {
    const { status, body } = await save(DASHBOARD, { ...NOON, address: 'other@example.com', to: ['other@example.com'], userId: 'someone' });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body).toEqual({ address: 'owner@example.com', waits: expect.stringContaining('sends no e-mail'), subscription: { ...NOON, kind: 'dashboard', name: 'Sales_Overview', nextAt: '2026-12-21T18:00:00.000Z', lastAt: null, lastProblem: null } });
    expect((await mine()).map((s) => s.name)).toEqual(['Sales_Overview']);
    wait(HOUR);
    expect(await run()).toBe('done');
    expect(await written()).toMatchObject([{ origin: 'subscription', to: ['owner@example.com'], cc: [], bcc: [], record: null }]);
  });

  it('can be changed and ended', async () => {
    await save(REPORT);
    const { body } = await save(REPORT, { frequency: 'weekly', weekdays: [5, 2, 2], hour: 7, email: false });
    expect(body.subscription).toMatchObject({ frequency: 'weekly', weekdays: [2, 5], hour: 7, email: true, nextAt: '2026-12-22T13:00:00.000Z' });
    expect((await world.call('DELETE', REPORT)).body.subscription).toBeNull();
    expect(await mine()).toEqual([]);
  });

  it('refuses a schedule that is never due, and what is not there', async () => {
    for (const wrong of [{ ...NOON, frequency: 'weekly' }, { ...NOON, hour: 24 }, { ...NOON, monthDay: 0 }, { ...NOON, frequency: 'hourly' }, { ...NOON, frequency: 'weekly', weekdays: [7] }]) expect((await save(REPORT, wrong)).status).toBe(400);
    expect((await save('/subscriptions/report/No_Such_Report')).status).toBe(404);
  });
});

describe('the e-mail', () => {
  it('is written once for each due time, also when two servers look at the same moment', async () => {
    await save(DASHBOARD);
    await run();
    expect(await written()).toHaveLength(0);
    wait(HOUR);
    await Promise.all([run(), run()]);
    await run();
    expect(await written()).toHaveLength(1);
    expect((await mine())[0]).toMatchObject({ lastAt: '2026-12-21T18:00:00.000Z', lastProblem: null, nextAt: '2026-12-22T18:00:00.000Z' });
    wait(24 * HOUR);
    await run();
    expect(await written()).toHaveLength(2);
  });

  it('holds the numbers and a link, and no markup of a record', async () => {
    await world.core.platform.records.update(world.core.systemContext('migration'), 'Lead', await world.lead(59), { Company: 'Example <b>Bold</b> & Sons', Status: 'New' });
    await save(DASHBOARD);
    await save(REPORT);
    wait(HOUR);
    await run();
    const all = await written();
    expect(all).toHaveLength(2);
    const [dashboard, report] = ['Dashboard: Sales Overview', 'Report: Open leads by status'].map((subject) => all.find((m) => m.subject === subject)!);
    expect(dashboard!.text).toMatch(/New \| 61/);
    expect(dashboard!.text).toContain(`http://127.0.0.1:${PORT}/sales/r/Dashboard/Sales_Overview/view`);
    expect(report!.text).toContain('Total Records: 61');
    expect(report!.text).toContain('more rows are not in this e-mail');
    expect(report!.html).not.toContain('<b>Bold');
    for (const { text, html } of all) for (const words of [text, html]) {
      expect(words).toContain('This e-mail is written because you subscribed.');
      expect(words).not.toMatch(/you (?:get|got|receive)|\bsent\b/i);
    }
  });

  it('has the numbers as the report writes them, its total whatever the number of groups, and the formulas over blocks', async () => {
    const mail = async (body: object): Promise<string> => {
      const { status, body: result } = await world.call('POST', '/reports/run', { body: { reportType: 'Lead', showDetails: false, columns: [{ field: 'Company' }], ...body } });
      expect(status, JSON.stringify(result)).toBe(200);
      return reportWords('Made up', result, 'http://127.0.0.1/', 'America/Chicago').text;
    };
    const formula = (calculatedFormula: string, scale: number, more: object = {}) => ({ aggregates: [{ developerName: 'Part', masterLabel: 'Part', calculatedFormula, datatype: 'number', scale, ...more }] });
    const many = await mail({ format: 'Summary', groupingsDown: [{ field: 'Id' }], ...formula('RowCount / 8', 3) });
    expect(many).toMatch(/\| 0\.125 \| 1\n/);
    expect(many).toMatch(/\nTotal \| [\d.]+ \| \d+\n\d+ more rows are not in this e-mail/);
    const block = (id: string) => ({ blockInfo: { blockId: id }, name: id, reportType: 'Lead', columns: [{ field: 'Company' }] });
    expect(await mail({ format: 'MultiBlock', groupingsDown: [{ field: 'Status' }], block: [block('B1'), block('B2')], ...formula('B1#RowCount / B2#RowCount', 1, { isCrossBlock: true }) })).toMatch(/All Blocks\n[^\n]* \| Part\n[^\n]* \| 1\.0\n[^]*Total \| 1\.0\n/);
  });

  it('is given up after three failures, which the job reports', async () => {
    await save(REPORT);
    wait(HOUR);
    const broken = vi.spyOn(world.core.reports, 'run').mockRejectedValue(new Error('Made-up failure.'));
    const ends = [];
    try {
      for (let i = 0; i < 4; i++) {
        ends.push(await run());
        wait(8 * 60_000);
      }
    } finally {
      broken.mockRestore();
    }
    expect(ends).toEqual(['done', 'done', 'failed', 'done']);
    expect((await mine())[0]).toMatchObject({ lastProblem: 'It failed three times.', nextAt: '2026-12-22T18:00:00.000Z' });
  });

  it('is left out when only the refresh was asked for', async () => {
    wait(5 * 24 * HOUR);
    const before = (await world.call('POST', '/dashboards/Sales_Overview/refresh', {})).body.asOf;
    await save(DASHBOARD, { ...NOON, email: false });
    wait(2 * HOUR);
    await run();
    expect(await written()).toHaveLength(0);
    expect(Date.parse((await world.call('GET', '/dashboards/Sales_Overview')).body.asOf)).toBeGreaterThan(Date.parse(before));
  });

  it('is not written for a report that was deleted since', async () => {
    const { body: report } = await world.call('GET', '/reports/Open_Leads_by_Status/design');
    expect((await world.call('POST', '/builder/designs', { kind: 'report', name: 'Own_Report', label: 'Own', body: report.body })).status).toBe(200);
    expect((await save('/subscriptions/report/Own_Report')).status).toBe(200);
    expect((await world.call('DELETE', '/builder/designs/report/Own_Report')).status).toBe(200);
    wait(HOUR);
    expect(await run()).toBe('done');
    expect(await written()).toHaveLength(0);
    expect(await mine()).toEqual([]);
  });
});
