import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import type { OfficeView } from '@sales-suite/platform/team-api';
import { runJob } from '../../../src/jobs/jobs.js';
import { Backups } from '../../../src/server/backup/daily.js';
import { checkBackup } from '../../../src/server/backup/restore.js';
import { installation, onServer, program, type Installation, type Program } from './installation.js';

let root: string;
beforeAll(async () => { root = await mkdtemp(join(tmpdir(), 'sales-daily-')); });
afterAll(() => rm(root, { recursive: true, force: true }));
const zips = async (folder: string): Promise<string[]> => (await readdir(folder)).sort();

describe('the settings of the daily backup', () => {
  const zone = 'America/Chicago';
  let dataFolder: string, target: string;
  let now = new Date('2026-12-21T17:00:00Z');
  const backups = (fixedFolder: string | null = null): Backups => new Backups({ db: null as never, dataFolder, fixedFolder, now: () => now, timeZone: () => zone });
  beforeEach(async () => {
    dataFolder = await mkdtemp(join(root, 'data-'));
    target = await mkdtemp(join(root, 'target-'));
  });

  it('are none at first, and stay on this computer', async () => {
    expect(await backups().view()).toEqual({ folder: null, hour: 18, keep: 14, last: null });
    expect(await backups().isDue()).toBe(false);
    await backups().change({ folder: ` ${target} `, hour: 7, keep: 3 });
    expect(await backups().view()).toEqual({ folder: target, hour: 7, keep: 3, last: null });
    expect(await zips(target)).toEqual([]);
    await backups().change({ folder: null, hour: 7, keep: 3 });
    expect(await backups().isOn()).toBe(false);
  });

  it('refuse a folder that can\'t be used, in words', async () => {
    const change = (folder: string, more = {}) => backups().change({ folder, hour: 1, keep: 1, ...more });
    await expect(change('backups')).rejects.toThrow(/whole name of the folder/);
    await expect(change(join(target, 'nowhere'))).rejects.toThrow(/is not there/);
    await expect(change(dataFolder)).rejects.toThrow(/inside the data/);
    await mkdir(join(dataFolder, 'files'));
    await expect(change(join(dataFolder, 'files'))).rejects.toThrow(/inside the data/);
    await writeFile(join(target, 'file'), '');
    await expect(change(join(target, 'file'))).rejects.toThrow(/is not there/);
    for (const name of ['\\\\.\\C:', '\\\\?\\C:\\x', '//./x', 'a\0b']) await expect(change(name)).rejects.toThrow(/can't be used/);
    await expect(change(target, { hour: 24 })).rejects.toThrow(/hour/);
    await expect(change(target, { keep: 0 })).rejects.toThrow(/days/);
    await expect(backups(target).change({ folder: root, hour: 1, keep: 1 })).rejects.toThrow(/part of its setup/);
    await backups(target).change({ folder: null, hour: 1, keep: 5 });
    expect(await backups(target).view()).toMatchObject({ folder: target, hour: 1, keep: 5 });
  });

  it('say when one is due: from its hour on, in the time zone of the person, until there is a good one', async () => {
    const one = backups();
    await one.change({ folder: target, hour: 18, keep: 3 });
    const last = async (at: string, problem: string | null = null, good: string | null = at): Promise<boolean> => {
      const note = join(dataFolder, 'daily-backup.json');
      await writeFile(note, JSON.stringify({ ...JSON.parse(await readFile(note, 'utf8')), last: { at, file: null, bytes: null, problem }, lastGood: good }));
      return one.isDue();
    };
    expect(await one.isDue()).toBe(true);
    // 11:00 on Monday; 18:00 on Sunday was 00:00 UTC on Monday.
    expect(await last('2026-12-21T00:10:00Z')).toBe(false);
    expect(await last('2026-12-20T23:50:00Z')).toBe(true);
    now = new Date('2026-12-21T23:59:00Z');
    expect(await last('2026-12-21T00:10:00Z')).toBe(false);
    now = new Date('2026-12-22T00:01:00Z');
    expect(await last('2026-12-21T00:10:00Z')).toBe(true);
    // One that failed is tried an hour later, and at once when only its folder was missing and is back.
    expect(await last('2026-12-21T23:30:00Z', 'The disk is full.', null)).toBe(false);
    expect(await last('2026-12-21T22:30:00Z', 'The disk is full.', null)).toBe(true);
    const missing = `The folder "${target}" is not there. If it is on a drive, a USB stick or in the network, connect it. It is tried again by itself.`;
    expect(await last('2026-12-21T23:55:00Z', missing, null)).toBe(true);
    await rm(target, { recursive: true });
    expect(await last('2026-12-21T23:55:00Z', missing, null)).toBe(false);
  });
});

describe.skipIf(NO_TEST_POSTGRES)('the daily backup of a program that runs', () => {
  let at: Installation, one: Program, target: string;
  const clock = { now: new Date('2026-12-21T17:00:00Z') };
  beforeAll(async () => {
    at = await installation();
    one = await program(at, () => clock.now);
    await one.core.platform.records.update(one.core.systemContext(), 'User', (await one.core.users.owner(one.core.db)).id, { TimeZoneSidKey: 'America/Chicago' });
    await one.core.users.owner(one.core.db);
    target = await mkdtemp(join(root, 'stick-'));
  });
  afterAll(async () => {
    await one?.stop();
    await at?.close();
  });
  const later = (hours: number): void => { clock.now = new Date(clock.now.getTime() + hours * 3_600_000); };
  const bell = async (): Promise<readonly { title: string }[]> => (await one.good<{ title: string }[]>('GET', '/notices')).filter((n) => n.title === 'The daily backup could not be made');

  it('needs a folder first', async () => {
    await expect(one.good('POST', '/team/backup/now', {})).rejects.toThrow(/409.*Choose a folder/);
  });

  it('is made when somebody asks for it, and the answer says how it went', async () => {
    const set = await one.good<OfficeView>('PUT', '/team/backup', { folder: target, hour: 18, keep: 2 });
    expect(set).toMatchObject({ mode: 'solo', backup: { folder: target, hour: 18, keep: 2, last: null } });
    const { backup } = await one.good<OfficeView>('POST', '/team/backup/now', {});
    expect(backup.last).toEqual({ at: clock.now.toISOString(), file: join(target, 'sales-suite-2026-12-21-1100.zip'), bytes: expect.any(Number), problem: null });
    // Another one in the same minute gets a name of its own.
    await one.good('POST', '/team/backup/now', {});
    expect(await zips(target)).toEqual(['sales-suite-2026-12-21-1100-2.zip', 'sales-suite-2026-12-21-1100.zip']);
    expect((await checkBackup(join(target, 'sales-suite-2026-12-21-1100.zip'))).contents.parts.some((p) => /daily-backup/.test(p.name))).toBe(false);
  });

  it('keeps the newest days and touches no file of anybody else', async () => {
    await writeFile(join(target, 'sales-suite-2020-01-01-1800.zip'), 'of another computer');
    for (let day = 0; day < 2; day++) {
      later(24);
      expect(await runJob(one.core, 'daily-backup')).toBe('done');
    }
    expect(await zips(target)).toEqual(['sales-suite-2020-01-01-1800.zip', 'sales-suite-2026-12-22-1100.zip', 'sales-suite-2026-12-23-1100.zip']);
  });

  it('says plainly that the drive is not there, once a day in the bell, and goes on when it is back', async () => {
    const away = `${target}-away`;
    await rename(target, away);
    later(24);
    expect(await one.core.backups.isDue()).toBe(true);
    expect(await runJob(one.core, 'daily-backup')).toBe('failed');
    later(2);
    expect(await runJob(one.core, 'daily-backup')).toBe('failed');
    // It never makes the folder itself: that would be on the wrong disk.
    expect(existsSync(target)).toBe(false);
    expect((await one.good<OfficeView>('POST', '/team/backup/now', {})).backup.last).toEqual({ at: clock.now.toISOString(), file: null, bytes: null, problem: expect.stringMatching(/is not there\. If it is on a drive/) });
    expect(await bell()).toHaveLength(1);
    const health = await one.good('GET', '/builder/health');
    expect(health.jobs.find((j: { job: string }) => j.job === 'daily-backup')).toMatchObject({ ok: false, schedule: 'Once a day' });

    expect(await one.core.backups.isDue()).toBe(false);
    await rename(away, target);
    expect(await one.core.backups.isDue()).toBe(true);
    expect(await runJob(one.core, 'daily-backup')).toBe('done');
    expect(await one.core.backups.isDue()).toBe(false);
    expect(await zips(target)).toEqual(['sales-suite-2020-01-01-1800.zip', 'sales-suite-2026-12-23-1100.zip', 'sales-suite-2026-12-24-1300.zip']);
  });

  it('takes away what a power cut left half-written', async () => {
    const note = join(at.folder, 'daily-backup.json');
    await writeFile(note, JSON.stringify({ ...JSON.parse(await readFile(note, 'utf8')), writing: 'sales-suite-2026-12-24-1800.zip' }));
    await writeFile(join(target, 'sales-suite-2026-12-24-1800.zip.part'), 'half');
    await writeFile(join(target, 'sales-suite-2026-12-24-1801.zip.part'), 'of another computer, just being written');
    later(1);
    expect(await runJob(one.core, 'daily-backup')).toBe('done');
    expect((await zips(target)).filter((n) => n.endsWith('.part'))).toEqual(['sales-suite-2026-12-24-1801.zip.part']);
    await rm(join(target, 'sales-suite-2026-12-24-1801.zip.part'));
  });

  it('is given up when the program stops, and leaves nothing behind', async () => {
    const before = await zips(target);
    later(24);
    // Held up by a lock on a table, as by a change of a design.
    const hold = `BEGIN; LOCK TABLE o_account IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(4); COMMIT`;
    const url = new URL(at.url);
    const held = import('pg').then(async ({ default: pg }) => { const c = new pg.Client(url.href); await c.connect(); await c.query(hold); await c.end(); });
    await new Promise((done) => { setTimeout(done, 200); });
    const making = one.core.backups.make().then(() => 'made', (error: Error) => error.message);
    await new Promise((done) => { setTimeout(done, 200); });
    expect(one.core.backups.isGoing).toBe(true);
    const { busyText } = (await one.app.inject({ url: '/api/health', headers: { host: '127.0.0.1:4620' } })).json() as { busyText: string };
    expect(busyText).toBe('A backup is being made.');
    const from = performance.now();
    await one.core.backups.stop();
    expect(await making).toBe('The program stops.');
    expect(performance.now() - from).toBeLessThan(2000);
    await held;
    expect(await zips(target)).toEqual(before);
    expect((await one.core.backups.view()).last?.problem).toBeNull();
    expect((await onServer(`SELECT 1 FROM pg_stat_activity WHERE datname = '${url.pathname.slice(1)}' AND query LIKE 'COPY%' AND state = 'active'`)).rowCount).toBe(0);
  });
});
