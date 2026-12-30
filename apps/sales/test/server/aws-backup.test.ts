// aws/backup.sh with stand-ins for Docker and the program: what it says and what stays, also when something goes wrong.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../aws/backup.sh');
// Windows has a "sh" only with Git, and GitHub's check runs this on Linux.
const NO_SH = spawnSync('sh', ['-c', 'exit 0']).status !== 0;

// The program's data is the file "data"; it runs while the file "running" is there. "helper": a restore that goes on by itself.
const DOCKER = `#!/bin/sh
file() { echo "$BACKUPS/$(basename "$1")"; }
case "$*" in
  inspect*) [ -e "$STATE/running" ] && echo true;;
  "compose stop"*) rm "$STATE/running";;
  "compose up"*database) touch "$STATE/database"; if [ -e "$STATE/works-on" ] && [ ! -e "$STATE/running" ]; then mv "$STATE/works-on" "$STATE/data"; fi;;
  "compose up"*) touch "$STATE/running";;
  *"server.mjs backup"*) if [ -e "$STATE/no-backup" ]; then exit 1; fi; case "$1" in exec) [ -e "$STATE/running" ] || exit 1;; *) [ -e "$STATE/database" ] || exit 1;; esac; for word; do case "$word" in /backups/*) cp "$STATE/data" "$(file "$word")";; esac; done;;
  *"server.mjs check"*) for word; do :; done; ! grep -q "no backup" "$(file "$word")";;
  "ps -aq"*) if [ -e "$STATE/helper" ]; then echo left; fi;;
  "rm -f left") rm "$STATE/helper";;
  *"server.mjs restore"*) [ ! -e "$STATE/running" ] && [ ! -e "$STATE/helper" ] || exit 1
    if [ -e "$STATE/cut" ]; then rm "$STATE/cut"; touch "$STATE/helper"; kill -9 "$PPID"; exit 1; fi
    if [ -e "$STATE/closed" ]; then kill -HUP "$PPID"; fi
    if [ -e "$STATE/fails" ]; then exit 1; fi; for word; do :; done; ! grep -q wrong "$(file "$word")" && cp "$(file "$word")" "$STATE/data";;
esac
`;

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

describe.skipIf(NO_SH)('the backup of a server for one person', () => {
  let root: string, backups: string, state: string;
  const slashes = (file: string): string => file.replaceAll('\\', '/');
  const run = (words: readonly string[], typed = '') => {
    const stand = slashes(path.join(root, 'bin')).replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    const { status, stdout, stderr } = spawnSync('sh', ['-c', `PATH="${stand}:$PATH" exec sh "$0" "$@"`, slashes(SCRIPT), ...words], { encoding: 'utf8', input: typed, env: { ...process.env, FOLDER: slashes(root), BACKUPS: slashes(backups), LOCK: `${slashes(state)}/lock`, STATE: slashes(state) } });
    return { code: status, said: stdout + stderr };
  };
  const data = (): string => readFileSync(path.join(state, 'data'), 'utf8').trim();
  /** The backups from before a restore, and what is in one. */
  const kept = (): string[] => readdirSync(backups).filter((name) => name.startsWith('sales-suite-before-restore')).sort();
  const inside = (name: string): string => readFileSync(path.join(backups, name), 'utf8').trim();
  const isRunning = (): boolean => existsSync(path.join(state, 'running'));

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'sales-backup-'));
    [backups, state] = [path.join(root, 'backups'), path.join(root, 'state')];
    for (const folder of ['bin', 'backups', 'state']) mkdirSync(path.join(root, folder));
    for (const [name, text] of Object.entries({ docker: DOCKER, curl: '#!/bin/sh\n[ -e "$STATE/running" ]\n', chown: '#!/bin/sh\n', sleep: '#!/bin/sh\n', flock: '#!/bin/sh\n[ ! -e "$STATE/locked" ]\n', id: '#!/bin/sh\necho 0\n' })) {
      writeFileSync(path.join(root, 'bin', name), text);
      chmodSync(path.join(root, 'bin', name), 0o755);
    }
    writeFileSync(path.join(state, 'data'), 'today\n');
    writeFileSync(path.join(state, 'running'), '');
    writeFileSync(path.join(backups, 'sales-suite-2026-12-01-1800.zip'), 'the first of December\n');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('writes one now, again over its own last one, and says where it is', () => {
    expect(run([])).toMatchObject({ code: 0, said: expect.stringMatching(/scp -i "<key file>" ubuntu@<static IP>:\S+sales-suite-by-hand\.zip \./) });
    writeFileSync(path.join(state, 'data'), 'later\n');
    expect(run([]).code).toBe(0);
    expect(readFileSync(path.join(backups, 'sales-suite-by-hand.zip'), 'utf8')).toBe('later\n');
    expect(run(['restore']).said).toContain('sales-suite-2026-12-01-1800.zip');
  });

  it('puts one back, and that can be taken back too', () => {
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).toBe(0);
    expect([data(), isRunning()]).toEqual(['the first of December', true]);
    const [before] = kept();
    expect(run(['restore', before!], 'YES\n').code).toBe(0);
    expect([data(), isRunning()]).toEqual(['today', true]);
    expect(kept().map(inside).sort()).toEqual(['the first of December', 'today']);
    expect(readdirSync(backups)).not.toContain('.restoring.zip');
  });

  it('still has the work up to now after two restores in a row', () => {
    writeFileSync(path.join(backups, 'sales-suite-2026-11-30-1800.zip'), 'the last of November\n');
    for (const day of ['12-01', '11-30']) expect(run(['restore', `sales-suite-2026-${day}-1800.zip`], 'YES\n').code).toBe(0);
    expect(data()).toBe('the last of November');
    expect(kept().map(inside).sort()).toEqual(['the first of December', 'today']);
  });

  it.each([['doesn\'t work', 'fails'], ['is cut off, and typed again', 'cut']])('loses nothing when the way back to the state before a restore %s', (_, how) => {
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).toBe(0);
    const [before] = kept();
    writeFileSync(path.join(state, how), '');
    expect(run(['restore', before!], 'YES\n').code).not.toBe(0);
    expect(inside(before!)).toBe('today');
    rmSync(path.join(state, how), { force: true });
    expect(run(['restore', before!], 'YES\n').code).toBe(0);
    expect([data(), isRunning()]).toEqual(['today', true]);
  });

  it('keeps the state of now also when the program doesn\'t run, and says where before it asks', () => {
    rmSync(path.join(state, 'running'));
    const { code, said } = run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n');
    expect(said).toMatch(/The state of now is kept in \S+sales-suite-before-restore-[\d-]+\.zip\. Type YES/);
    expect([code, data(), kept().map(inside)]).toEqual([0, 'the first of December', ['today']]);
  });

  it('says before the question that the state of now will be gone when no backup of it can be made', () => {
    writeFileSync(path.join(state, 'no-backup'), '');
    const no = run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'no\n');
    expect(no).toMatchObject({ code: 1, said: expect.stringMatching(/No backup of the state of now can be made: AFTER THIS IT IS GONE\. Type YES to go on: Nothing was changed\./) });
    expect([data(), isRunning(), kept()]).toEqual(['today', true, []]);
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).toBe(0);
    expect(data()).toBe('the first of December');
  });

  it('keeps also what was done while the question stood there', () => {
    // It is written when the program has just been stopped.
    writeFileSync(path.join(state, 'works-on'), 'today and a little more\n');
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).toBe(0);
    expect(kept().map(inside)).toEqual(['today and a little more']);
  });

  it('deletes the states from before a restore by their age, only when a restore worked, and never the one that was put back', () => {
    const old = new Date(Date.now() - 15 * 86_400_000);
    for (const n of [1, 2, 3, 4, 5]) {
      const file = path.join(backups, `sales-suite-before-restore-2026-01-0${n}-120000.zip`);
      writeFileSync(file, `state ${n}\n`);
      if (n <= 2) utimesSync(file, old, old);
    }
    writeFileSync(path.join(state, 'fails'), '');
    expect(run(['restore', 'sales-suite-before-restore-2026-01-01-120000.zip'], 'YES\n').code).toBe(1);
    expect(kept().map(inside)).toEqual(expect.arrayContaining(['state 1', 'state 2']));
    rmSync(path.join(state, 'fails'));
    expect(run(['restore', 'sales-suite-before-restore-2026-01-01-120000.zip'], 'YES\n').code).toBe(0);
    expect([...new Set(kept().map(inside))].sort()).toEqual(['state 1', 'state 3', 'state 4', 'state 5', 'today']);
  });

  it('starts the program again after a restore that was cut off, also when only a backup is asked for', () => {
    writeFileSync(path.join(state, 'cut'), '');
    run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n');
    expect(isRunning()).toBe(false);
    expect(run([])).toMatchObject({ code: 0, said: expect.stringContaining('The last restore was cut off. Your data is whole') });
    expect([data(), isRunning(), readdirSync(backups).includes('.restoring.zip')]).toEqual(['today', true, false]);
  });

  it('goes on when the window closes', () => {
    writeFileSync(path.join(state, 'closed'), '');
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).toBe(0);
    expect([data(), isRunning()]).toEqual(['the first of December', true]);
  });

  it('ends one that was cut off and goes on by itself, before it begins', () => {
    writeFileSync(path.join(state, 'cut'), '');
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).not.toBe(0);
    expect([existsSync(path.join(state, 'helper')), isRunning()]).toEqual([true, false]);
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n').code).toBe(0);
    expect([data(), isRunning()]).toEqual(['the first of December', true]);
    expect(readdirSync(backups)).not.toContain('.restoring.zip');
  });

  it('touches nothing while another restore or an update is at work', () => {
    writeFileSync(path.join(state, 'locked'), '');
    expect(run(['restore', 'sales-suite-2026-12-01-1800.zip'], 'YES\n')).toMatchObject({ code: 1, said: expect.stringContaining('is at work already') });
    expect([data(), isRunning()]).toEqual(['today', true]);
  });

  it.each([
    ['nobody says YES', 'the first of December', 'yes\n', 'Nothing was changed.'],
    ['the file is something else', 'no backup', 'YES\n', 'This file can\'t be put back. Nothing was changed.'],
    ['the program can\'t restore it', 'something wrong', 'YES\n', 'Sales Suite runs again, with the data it had.'],
  ])('leaves the data as it is when %s', (_, text, typed, words) => {
    writeFileSync(path.join(backups, 'other.zip'), `${text}\n`);
    const { code, said } = run(['restore', 'other.zip'], typed);
    expect(said).toContain(words);
    expect(code).toBe(1);
    expect([data(), isRunning()]).toEqual(['today', true]);
    expect(readdirSync(backups)).not.toContain('.restoring.zip');
  });
});
