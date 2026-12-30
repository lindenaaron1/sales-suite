// aws/update.sh with real git, and stand-ins for Docker, the database and the network: what stays when an update goes wrong.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../aws/update.sh');
// Windows has a "sh" only with Git, and GitHub's check runs this on Linux.
const NO_SH = spawnSync('sh', ['-c', 'exit 0']).status !== 0;

// The state lies in files: images/<tag>, databases/<name>, container (the version it was made with), running (while it runs), well (it once
// answered), restarts. Version one can't work with data that a newer version changed. cut-<where>: there the script is killed.
const DOCKER = `#!/bin/sh
echo "$*" >> "$STATE/said"
cut() { if [ -e "$STATE/cut-$1" ]; then rm "$STATE/cut-$1"; kill -9 "$PPID"; exit 1; fi; }
run() {
  if [ -e "$STATE/running" ]; then return; fi
  cat "$STATE/container" > "$STATE/running"
  if ! grep -q one "$STATE/running" && ! grep -q changed "$STATE/databases/$DATABASE"; then echo "$(cat "$STATE/databases/$DATABASE"), changed" > "$STATE/databases/$DATABASE"; fi
  if grep -q broken "$STATE/running"; then echo damaged > "$STATE/databases/$DATABASE"; fi
}
case "$*" in
  inspect*Status*) if [ -e "$STATE/running" ]; then echo running; else echo exited; fi;;
  inspect*Health*) if [ -e "$STATE/well" ]; then echo "1 0"; else echo "1 1"; fi;;
  inspect*Image*|"inspect sales-suite") cat "$STATE/container";;
  "image inspect"*) cat "$STATE/images/before";;
  inspect*) n=$(($(cat "$STATE/restarts" 2> /dev/null || echo 0) + 1)); echo $n > "$STATE/restarts"; echo $n;;
  "tag "*) cp "$STATE/images/\${2#*:}" "$STATE/images/\${3#*:}";;
  "rmi "*) rm "$STATE/images/\${2#*:}"; cut rmi;;
  "ps -aq"*) if [ -e "$STATE/helper" ]; then echo left; fi;;
  "rm -f left") rm "$STATE/helper";;
  logs*) echo "the last words of $(cat "$STATE/images/latest")";;
  "compose build"*) cut build; if grep -q unbuildable version; then exit 1; fi; cat version > "$STATE/images/latest";;
  "compose pull"*) if [ -e "$STATE/no-pull" ]; then exit 1; fi; echo corrected > "$STATE/pulled";;
  "compose stop"*) rm -f "$STATE/running";;
  "start "*) run;;
  "compose up -d") if [ -e "$STATE/pulled" ]; then mv "$STATE/pulled" "$STATE/database-program"; fi
    cut start-before
    if ! cmp -s "$STATE/images/latest" "$STATE/container"; then cp "$STATE/images/latest" "$STATE/container"; rm -f "$STATE/running" "$STATE/well"; fi
    run; cut start
    if [ -e "$STATE/ctrl-c" ]; then rm "$STATE/ctrl-c"; kill -INT "$PPID"; exit 1; fi;;
  "compose exec"*)
    for sql; do :; done
    if [ -e "$STATE/no-database" ]; then exit 1; fi
    cd "$STATE/databases" || exit 1
    case "$sql" in
      *pg_database_size*) cat "$STATE/size";;
      *"count(*) FROM pg_database"*) if [ -e "\${DATABASE}_before" ]; then echo 1; else echo 0; fi;;
      "CREATE DATABASE "*) if [ -e "$STATE/no-room" ]; then exit 1; fi; if [ -e "$STATE/helper" ]; then echo "a restore wrote here" > "$DATABASE"; fi; cp "$DATABASE" "\${DATABASE}_before"; cut copy;;
      "DROP DATABASE IF EXISTS "*) set -- $sql; rm -f "$5"; case "$5" in *_failed) cut drop;; esac;;
      "SELECT datname"*) ls | grep _newer_ || true;;
      "ALTER DATABASE "*) set -- $sql; mv "$3" "\${6%;}" && mv "$9" "\${12}"; cut back;;
    esac;;
esac
`;
const CURL = `#!/bin/sh
[ -e "$STATE/running" ] && ! grep -q broken "$STATE/running" || exit 1
# Something that only the newer versions can't bear.
if [ -e "$STATE/sick" ] && ! grep -q one "$STATE/running"; then exit 1; fi
if grep -q one "$STATE/running" && grep -Eq 'changed|damaged' "$STATE/databases/$DATABASE"; then exit 1; fi
touch "$STATE/well"
if [ -e "$STATE/cut-well" ]; then rm "$STATE/cut-well"; kill -9 "$PPID"; fi
`;

// Many small programs are started, which takes Windows a while.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

describe.skipIf(NO_SH)('the update of a server', () => {
  let root: string, server: string, state: string;
  const git = (folder: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: folder, encoding: 'utf8' }).trim();
  const publish = (version: string): string => {
    const work = path.join(root, 'work');
    writeFileSync(path.join(work, 'version'), `${version}\n`);
    git(work, 'add', '-A'); git(work, 'commit', '-qm', version); git(work, 'push', '-q', 'origin', 'HEAD:main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const read = (file: string): string => readFileSync(path.join(state, file), 'utf8').trim();
  const update = () => {
    const stand = path.join(root, 'bin').replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    const done = spawnSync('sh', ['-c', `PATH="${stand}:$PATH" exec sh "$0"`, SCRIPT.replaceAll('\\', '/')], { encoding: 'utf8', env: { ...process.env, FOLDER: server.replaceAll('\\', '/'), LOG: `${state.replaceAll('\\', '/')}/log`, LOCK: `${state.replaceAll('\\', '/')}/lock`, STATE: state.replaceAll('\\', '/'), BACKUPS: state.replaceAll('\\', '/'), DATABASE: 'sales' } });
    return { code: done.status, said: done.stdout + done.stderr };
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'sales-update-'));
    [server, state] = [path.join(root, 'server'), path.join(root, 'state')];
    for (const folder of ['bin', 'work', 'state/images', 'state/databases']) mkdirSync(path.join(root, folder), { recursive: true });
    for (const [name, text] of Object.entries({ docker: DOCKER, curl: CURL, 'apt-get': '#!/bin/sh\n', sleep: '#!/bin/sh\n', flock: '#!/bin/sh\n[ ! -e "$STATE/locked" ]\n', id: '#!/bin/sh\necho 0\n' })) {
      writeFileSync(path.join(root, 'bin', name), text);
      chmodSync(path.join(root, 'bin', name), 0o755);
    }
    git(root, 'init', '-q', '--bare', '--initial-branch', 'main', 'origin.git');
    git(path.join(root, 'work'), 'init', '-q'); git(path.join(root, 'work'), 'remote', 'add', 'origin', path.join(root, 'origin.git'));
    publish('one');
    git(root, 'clone', '-q', 'origin.git', 'server');
    writeFileSync(path.join(server, '.env'), 'TZ=UTC\n');
    for (const [file, text] of Object.entries({ 'images/latest': 'one', container: 'one', running: 'one', 'databases/sales': 'my records', size: '100', said: '' })) writeFileSync(path.join(state, file), `${text}\n`);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** All is as if nobody had asked for an update. */
  const asBefore = (commit: string): void => {
    expect(git(server, 'rev-parse', 'HEAD')).toBe(commit);
    expect([read('running'), read('images/latest'), read('databases/sales')]).toEqual(['one', 'one', 'my records']);
    expect([readdirSync(path.join(state, 'databases')), readdirSync(path.join(state, 'images'))]).toEqual([['sales'], ['latest']]);
    expect(existsSync(path.join(server, '.env'))).toBe(true);
  };

  /** The databases with newer work that were put aside: what is in them. The script must have said how each is used, and they are taken away here. */
  const putAside = (said: string): string[] => readdirSync(path.join(state, 'databases')).filter((name) => name.includes('_newer_')).map((name) => {
    expect(said).toContain(`RENAME TO sales_older_${name.split('_')[2]}; ALTER DATABASE ${name} RENAME TO sales"`);
    const inside = read(`databases/${name}`);
    rmSync(path.join(state, 'databases', name));
    return inside;
  });
  const cutOff = (where: string): void => {
    writeFileSync(path.join(state, `cut-${where}`), '');
    expect(update().code).not.toBe(0);
    expect(existsSync(path.join(state, `cut-${where}`))).toBe(false);
  };
  const stopped = (): void => rmSync(path.join(state, 'running'), { force: true });
  const allDone = (version: string, commit: string, data: string): void => {
    expect([git(server, 'rev-parse', 'HEAD'), read('running'), read('images/latest'), read('databases/sales')]).toEqual([commit, version, version, data]);
    expect([readdirSync(path.join(state, 'databases')), readdirSync(path.join(state, 'images')), git(server, 'for-each-ref', 'refs/update')]).toEqual([['sales'], ['latest'], '']);
  };

  it('brings the newer version, keeps the data and leaves nothing behind', () => {
    const newer = publish('two');
    const { code, said } = update();
    expect(said).toContain('Updated and running.');
    expect(code).toBe(0);
    expect(git(server, 'rev-parse', 'HEAD')).toBe(newer);
    expect([read('running'), read('databases/sales')]).toEqual(['two', 'my records, changed']);
    expect([readdirSync(path.join(state, 'databases')), readdirSync(path.join(state, 'images'))]).toEqual([['sales'], ['latest']]);
    expect(readFileSync(path.join(server, '.env'), 'utf8')).toBe('TZ=UTC\n');
  });

  it('brings the version before and its data back when the new one damages the data and never starts', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two, broken');
    const { code, said } = update();
    expect(said).toContain('The version before runs again, with all its data.');
    expect(code).toBe(1);
    asBefore(before);
    expect(read('log')).toBe('the last words of two, broken');
  });

  it('starts the program again after a restore that was cut off, and says so', () => {
    writeFileSync(path.join(state, '.restoring.zip'), '');
    stopped();
    const { code, said } = update();
    expect(said).toMatch(/The last restore was cut off\. Your data is whole[^]*This is the newest version already, and it runs\./);
    expect([code, read('running'), existsSync(path.join(state, '.restoring.zip'))]).toEqual([0, 'one', false]);
    expect(read('said')).not.toMatch(/compose build/);
  });

  it('stops nothing and builds nothing when this is the newest version already', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    const { code, said } = update();
    expect(said).toContain('This is the newest version already, and it runs.');
    expect(code).toBe(0);
    asBefore(before);
    expect(read('said')).not.toMatch(/compose (stop|build)/);
    // The corrections of the database come all the same, and run.
    expect(read('database-program')).toBe('corrected');
  });

  it('says so and goes on when this is the newest version and the corrections of the database can\'t be fetched', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    writeFileSync(path.join(state, 'no-pull'), '');
    const { code, said } = update();
    expect(said).toMatch(/corrections of the database could not be fetched[^]*This is the newest version already, and it runs\./);
    expect(code).toBe(0);
    asBefore(before);
  });

  it('goes on the next time when it was cut off while it built the new version', () => {
    const newer = publish('two');
    writeFileSync(path.join(state, 'cut-build'), '');
    expect(update().code).not.toBe(0);
    expect(read('running')).toBe('one');
    const { code, said } = update();
    expect(said).toContain('Updated and running.');
    expect(code).toBe(0);
    expect(git(server, 'rev-parse', 'HEAD')).toBe(newer);
    expect([read('running'), read('databases/sales')]).toEqual(['two', 'my records, changed']);
    expect(git(server, 'for-each-ref', 'refs/update')).toBe('');
  });

  it('keeps the way back when it was cut off while a version that doesn\'t start took over', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two, broken');
    writeFileSync(path.join(state, 'cut-start'), '');
    expect(update().code).not.toBe(0);
    expect(read('databases/sales')).toBe('damaged');
    // The server was started again and the program isn't there.
    rmSync(path.join(state, 'running'));
    const { code, said } = update();
    expect(said).toMatch(/The last update was cut off\.[^]*The version before runs again, with the data from just before that update\./);
    expect(code).toBe(1);
    // Nobody can know here whether somebody worked with it.
    expect(putAside(said)).toEqual(['damaged']);
    asBefore(before);
    expect(git(server, 'for-each-ref', 'refs/update')).toBe('');
  });

  it('keeps the work of the days since when the last update was cut off after the new version had taken over', () => {
    const newer = publish('two');
    writeFileSync(path.join(state, 'cut-start'), '');
    expect(update().code).not.toBe(0);
    writeFileSync(path.join(state, 'databases/sales'), 'work of a week\n');
    publish('three, broken');
    const { code, said } = update();
    expect(said).toContain('The version before runs again, with all its data.');
    expect(code).toBe(1);
    expect(git(server, 'rev-parse', 'HEAD')).toBe(newer);
    // Its start adds a word to the data here each time.
    expect([read('running'), read('images/latest'), read('databases/sales')]).toEqual(['two', 'two', 'work of a week, changed']);
    expect(readdirSync(path.join(state, 'databases'))).toEqual(['sales']);
  });

  it.each([['copy', 'after the copy was made'], ['start-before', 'before the new version started']])('starts the old version and updates again when it was cut off %s', (where) => {
    const newer = publish('two');
    cutOff(where);
    expect(read('container')).toBe('one');
    expect(update()).toMatchObject({ code: 0, said: expect.stringContaining('Updated and running.') });
    allDone('two', newer, 'my records, changed');
  });

  it('only tidies up when it was cut off after the new version was well', () => {
    const newer = publish('two');
    cutOff('start');
    expect(update()).toMatchObject({ code: 0, said: expect.stringContaining('This is the newest version already, and it runs.') });
    allDone('two', newer, 'my records, changed');
  });

  it.each([['runs', false], ['is stopped', true]])('keeps the work of a week after an update that was cut off, when the program %s at the next one', (_, stop) => {
    publish('two');
    cutOff('start');
    writeFileSync(path.join(state, 'databases/sales'), 'work of a week, changed\n');
    if (stop) stopped();
    const newest = publish('three');
    expect(update()).toMatchObject({ code: 0, said: expect.stringContaining('Updated and running.') });
    allDone('three', newest, 'work of a week, changed');
  });

  it('keeps the work of a week also when the program was well after the update and doesn\'t start any more', () => {
    publish('two');
    cutOff('start');
    writeFileSync(path.join(state, 'well'), '');
    writeFileSync(path.join(state, 'databases/sales'), 'work of a week, changed\n');
    stopped();
    writeFileSync(path.join(state, 'sick'), '');
    publish('three');
    const { code, said } = update();
    expect(said).toContain('Its data stays as it is.');
    expect(code).toBe(1);
    expect(read('databases/sales')).toBe('work of a week, changed');
    // Later a version comes that starts again.
    rmSync(path.join(state, 'sick'));
    const newest = publish('four');
    expect(update().code).toBe(0);
    allDone('four', newest, 'work of a week, changed');
  });

  it('puts the newer data aside, says how to use it and ends with a fault when the new version doesn\'t start and nobody knows whether it ever did', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two');
    cutOff('start');
    writeFileSync(path.join(state, 'databases/sales'), 'work of a week, changed\n');
    stopped();
    writeFileSync(path.join(state, 'sick'), '');
    publish('three');
    const { code, said } = update();
    expect(said).not.toContain('Updated and running.');
    expect(code).toBe(1);
    expect([git(server, 'rev-parse', 'HEAD'), read('running'), read('databases/sales')]).toEqual([before, 'one', 'my records']);
    const aside = readdirSync(path.join(state, 'databases')).filter((name) => name.includes('_newer_'));
    expect(aside).toHaveLength(1);
    expect(said).toContain(aside[0]);
    expect(read(`databases/${aside[0]}`)).toBe('work of a week, changed');
    rmSync(path.join(state, 'sick'));
    // The next update goes on from there and leaves it alone.
    expect(update().code).toBe(0);
    expect(read('running')).toBe('three');
    expect(readdirSync(path.join(state, 'databases')).sort()).toEqual(['sales', aside[0]]);
  });

  it('comes to the same end when it is cut off twice in a row, the second time while it goes back', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two, broken');
    cutOff('start');
    cutOff('back');
    // The new version must not run on the old data now.
    expect([read('databases/sales'), existsSync(path.join(state, 'running'))]).toEqual(['my records', false]);
    const { code, said } = update();
    expect(code).toBe(1);
    expect(putAside(said)).toEqual(['damaged']);
    asBefore(before);
    expect(git(server, 'for-each-ref', 'refs/update')).toBe('');
  });

  it.each([
    ['when the version before had just started', 'start'], ['while it tidied up', 'rmi'], ['at the end of tidying up', 'drop'], ['while it waited for the version before', 'well'],
  ])('says at the next run where the newer data is when the way back was cut off %s, and until it is gone', (_, where) => {
    publish('two, broken');
    cutOff('start');
    cutOff(where);
    publish('three');
    const { said } = update();
    expect(said).toMatch(/RENAME TO sales_older_\d+; ALTER DATABASE sales_newer_\d+ RENAME TO sales"[^]*This is said each time until that database is gone\./);
    expect(update().said).toContain('_newer_');
    expect(putAside(said)).toEqual(['damaged']);
    expect(update()).toMatchObject({ code: 0, said: expect.not.stringContaining('_newer_') });
    expect([read('running'), read('databases/sales')]).toEqual(['three', 'my records, changed']);
  });

  it('ends as it did also when the database can\'t say what else is there', () => {
    writeFileSync(path.join(state, 'no-database'), '');
    expect(update()).toMatchObject({ code: 0, said: expect.stringContaining('This is the newest version already, and it runs.') });
  });

  it('comes to the same end when the way back of an update is cut off itself', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two, broken');
    cutOff('back');
    expect(read('databases/sales')).toBe('my records');
    expect(update()).toMatchObject({ code: 1, said: expect.stringContaining('The version before runs again') });
    asBefore(before);
    expect(git(server, 'for-each-ref', 'refs/update')).toBe('');
  });

  it('brings the version before back, with its data, when there is no room for the copy', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two');
    writeFileSync(path.join(state, 'no-room'), '');
    expect(update()).toMatchObject({ code: 1, said: expect.stringMatching(/The data could not be copied\.[^]*Nothing was changed\. The version before runs again/) });
    expect(existsSync(path.join(state, 'log'))).toBe(false);
    asBefore(before);
    expect(git(server, 'for-each-ref', 'refs/update')).toBe('');
  });

  it('goes back at once when somebody presses Ctrl+C while the new version takes over', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two, broken');
    writeFileSync(path.join(state, 'ctrl-c'), '');
    expect(update()).toMatchObject({ code: 1, said: expect.stringContaining('The version before runs again, with all its data.') });
    asBefore(before);
  });

  it('touches nothing while another update is at work, for example that of a window that was closed', () => {
    const before = git(server, 'rev-parse', 'HEAD');
    publish('two');
    writeFileSync(path.join(state, 'locked'), '');
    expect(update()).toMatchObject({ code: 1, said: expect.stringContaining('is at work already') });
    asBefore(before);
    expect(read('said')).toBe('');
  });

  it('ends a restore that was cut off and goes on by itself, before it touches the data', () => {
    publish('two');
    writeFileSync(path.join(state, 'helper'), '');
    expect(update().said).toContain('Updated and running.');
    expect(read('databases/sales')).toBe('my records, changed');
  });

  it('takes away a copy of the data that nobody needs any more before it looks for room', () => {
    publish('two');
    writeFileSync(path.join(state, 'databases/sales_before'), 'left by an update that was cut off\n');
    writeFileSync(path.join(state, 'size'), '99999999999\n');
    expect(update().said).toContain('The disk is too full');
    expect(readdirSync(path.join(state, 'databases'))).toEqual(['sales']);
  });

  it.each([
    ['can\'t be built', () => { publish('two, unbuildable'); }, 'could not be built. Nothing was changed.'],
    ['doesn\'t fit on the disk', () => { publish('two'); writeFileSync(path.join(state, 'size'), '99999999999\n'); }, 'The disk is too full'],
    ['can\'t be fetched', () => { rmSync(path.join(root, 'origin.git'), { recursive: true, force: true }); }, 'GitHub didn\'t answer. Nothing was changed.'],
  ])('changes nothing and stops nothing when the new version %s', (_, prepare, words) => {
    const before = git(server, 'rev-parse', 'HEAD');
    prepare();
    const { code, said } = update();
    expect(said).toContain(words);
    expect(code).toBe(1);
    asBefore(before);
    expect(read('said')).not.toContain('compose stop');
  });
});
