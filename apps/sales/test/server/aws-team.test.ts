// aws/sales-suite.sh, the command on a server for a team, with real git and stand-ins for Docker, the database, the program and the
// network: what stays when an update or a restore goes wrong, and what it says. aws/test tries the same on a whole Ubuntu.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../../../../aws/sales-suite.sh');
// Windows has a "sh" only with Git, and GitHub's check runs this on Linux.
const NO_SH = spawnSync('sh', ['-c', 'exit 0']).status !== 0;

// The state lies in files: images/<name>, databases/<name>, container (its version), running (there while it runs), started (when), health
// (Docker's last looks at it), wont-start (a version that never gets ready), restarts. The program keeps its records in
// the database "sales" and one file in the data folder; a "broken" version damages both and never gets ready.
const DOCKER = `#!/bin/sh
echo "$*" >> "$STAND/said"
image() { echo "$STAND/images/$(echo "$1" | sed -e 's/:latest$//' -e 's,[:/],-,g')"; }
cut() { if [ -e "$STAND/cut-$1" ]; then rm "$STAND/cut-$1"; kill -9 "$PPID"; exit 1; fi; }
well() { ! grep -q broken "$STAND/container" && [ "$(tr -d '\\r' < "$STAND/container")" != "$(cat "$STAND/wont-start" 2> /dev/null)" ]; }
begin() { cp "$STAND/container" "$STAND/running"; date -u +%Y-%m-%dT%H:%M:%SZ > "$STAND/started"; if well; then echo 0 >> "$STAND/health"; else echo 1 >> "$STAND/health"; fi; }
program() {
  what=$1; file=$(echo "$2" | sed -e "s,^/backups,$BACKUPS," -e "s,^/exchange,$PLACE/exchange,")
  case "$what" in
    backup) if [ -e "$STAND/no-backup" ]; then echo "The backup could not be made."; exit 1; fi; cp "$STAND/databases/sales" "$file";;
    check) ! grep -q "something else" "$file" || { echo "This is not a backup."; exit 1; }; if grep -q "two admins" "$file"; then echo "Admins who can sign in: dana, mia"; fi;;
    restore) [ ! -e "$STAND/running" ] || exit 1; echo "$3" > "$STAND/first-admin"; cp "$file" "$STAND/databases/sales"; rm "$PLACE/data/file"; echo restored > "$PLACE/data/file"; echo running > "$STAND/helper"; cut restore; rm "$STAND/helper"; ! grep -q "wrong inside" "$file" && [ ! -e "$STAND/no-restore" ];;
    claim-code) if grep -q "no team" "$STAND/databases/sales"; then echo ABCDEF-GHJKLM; else echo "This server has an admin already."; exit 3; fi;;
    reset-admin) if grep -q "two admins" "$STAND/databases/sales" && [ -z "$2" ]; then echo "  dana  (Dana)" >&2; exit 1; fi; echo "https://crm.example.com/invitation#for-\${2:-dana}";;
  esac
}
case "$1" in
  build) for from; do :; done; if grep -q unbuildable "$from/version"; then exit 1; fi; cat "$from/version" > "$(image sales-suite:new)";;
  tag) cp "$(image "$2")" "$(image "$3")";;
  rmi) rm "$(image "$2")";;
  ps) if [ -e "$STAND/helper" ]; then echo left; fi;;
  rm) rm "$STAND/helper";;
  logs) echo "the last words of $(cat "$(image sales-suite)")";;
  image) if [ "$2" = inspect ]; then for of; do :; done; cat "$(image "$of")"; fi;;
  inspect) case "$3" in
    *RestartCount*) n=$(($(cat "$STAND/restarts" 2> /dev/null || echo 0) + 1)); echo $n > "$STAND/restarts"; echo $n;;
    "") [ -e "$STAND/container" ];;
    *Image*) cat "$STAND/container";;
    *StartedAt*) cat "$STAND/started";;
    *Health.Log*) cat "$STAND/health";;
    *) if [ ! -e "$STAND/running" ]; then echo "false unhealthy"; elif well; then echo "true healthy"; else echo "true starting"; fi;;
  esac;;
  start) if [ ! -e "$STAND/running" ]; then begin; fi;;
  exec) while [ "$1" != server/server.mjs ]; do shift; done; shift; program "$@";;
  compose) shift
    while case "$1" in --project-name|--env-file|-f) true;; *) false;; esac; do shift 2; done
    case "$1" in
      pull) echo corrected > "$STAND/pulled"; if [ -e "$STAND/bad-caddy" ]; then echo bad > "$STAND/images/caddy-2-alpine"; fi;;
      stop) rm -f "$STAND/running"; if [ -e "$STAND/works-on" ]; then mv "$STAND/works-on" "$STAND/databases/sales"; fi;;
      up) case "$*" in *database*) exit 0;; esac
        if ! cmp -s "$(image sales-suite)" "$STAND/container"; then
          cp "$(image sales-suite)" "$STAND/container"; rm -f "$STAND/running" "$STAND/health"
          if ! grep -q one "$STAND/container"; then echo "$(cat "$STAND/databases/sales"), changed" > "$STAND/databases/sales"; fi
          if grep -q broken "$STAND/container"; then echo damaged > "$STAND/databases/sales"; rm "$PLACE/data/file"; echo damaged > "$PLACE/data/file"; fi
        fi
        if [ ! -e "$STAND/running" ]; then begin; cut start; fi;;
      run) while [ "$1" != server/server.mjs ]; do shift; done; shift; program "$@";;
      exec)
        if [ -e "$STAND/no-database" ]; then exit 2; fi
        for sql; do :; done
        cd "$STAND/databases" || exit 1
        case "$sql" in
          *pg_database_size*) echo 100;;
          *"count(*) FROM pg_database"*) if [ -e sales_before ]; then echo 1; else echo 0; fi;;
          *"LIKE 'sales"*) ls | grep newer || true;;
          "SELECT datname"*) ls | grep _ | grep -v newer || true;;
          "CREATE DATABASE "*) if [ -e "$STAND/no-room" ]; then echo "No space left on device" >&2; exit 1; fi; cp sales sales_before; cut copy;;
          "DROP DATABASE IF EXISTS "*) if [ -e "$STAND/no-drop" ]; then exit 2; fi; set -- $sql; rm -f "$5";;
          "ALTER DATABASE sales_before RENAME TO sales") mv sales_before sales; cut back;;
          "ALTER DATABASE sales RENAME TO "*"; ALTER DATABASE sales_before RENAME TO sales") set -- $sql; mv sales "\${6%;}"; mv sales_before sales; if [ -e "$STAND/helper" ]; then echo "restored after all" > sales; fi; cut back;;
        esac;;
    esac;;
esac
`;
const CURL = `#!/bin/sh
for url; do :; done
case "$url" in
  */api/token) echo token; exit;;
  */public-ipv4) cat "$STAND/own-address" 2> /dev/null; exit;;
esac
[ -e "$STAND/running" ] && ! grep -q bad "$STAND/images/caddy-2-alpine" && [ ! -e "$STAND/no-answer" ] && ! grep -q broken "$STAND/running" || exit 1
case "$url" in
  */api/health) echo '{"ok":true,"app":"sales-suite"}';;
  */api/team/state) if grep -q "no team" "$STAND/databases/sales"; then echo '{"step":"claim"}'; else echo '{"step":"sign-in"}'; fi;;
  *) exit 1;;
esac
`;
const NOTHING = '#!/bin/sh\n';

// Many small programs are started, which takes Windows a while.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

describe.skipIf(NO_SH)('the command on a server for a team', () => {
  let root: string, server: string, state: string, place: string, backups: string;
  const slashes = (file: string): string => file.replaceAll('\\', '/');
  const git = (folder: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: folder, encoding: 'utf8' }).trim();
  const publish = (version: string): string => {
    const work = path.join(root, 'work');
    writeFileSync(path.join(work, 'version'), `${version}\n`);
    git(work, 'add', '-A'); git(work, 'commit', '-qm', version); git(work, 'push', '-q', 'origin', 'HEAD:main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const read = (file: string): string => readFileSync(path.join(state, file), 'utf8').trim();
  const write = (file: string, text = ''): void => writeFileSync(path.join(state, file), `${text}\n`);
  const file = (): string => readFileSync(path.join(place, 'data/file'), 'utf8').trim();
  /** The backups from before a restore, and what is in a backup. */
  const kept = (): string[] => readdirSync(backups).filter((name) => name.startsWith('sales-suite-before-restore-')).sort();
  const inside = (name: string): string => readFileSync(path.join(backups, name), 'utf8').trim();
  const run = (words: readonly string[], typed = '') => {
    const stand = slashes(path.join(root, 'bin')).replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`);
    const { status, stdout, stderr } = spawnSync('sh', ['-c', `PATH="${stand}:$PATH" exec sh "$0" "$@"`, slashes(SCRIPT), ...words], {
      encoding: 'utf8', input: typed,
      env: { ...process.env, SALES_SUITE_LOCKED: '1', FOLDER: slashes(server), STAND: slashes(state), PLACE: slashes(place), BACKUPS: slashes(backups), SETTINGS: `${slashes(state)}/settings`, LOG: `${slashes(state)}/log` },
    });
    return { code: status, said: stdout + stderr };
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'sales-team-'));
    [server, state, place, backups] = [path.join(root, 'server'), path.join(root, 'state'), path.join(root, 'place'), path.join(root, 'backups')];
    for (const folder of ['bin', 'work/aws', 'state/images', 'state/databases', 'place/data', 'place/exchange', 'backups']) mkdirSync(path.join(root, folder), { recursive: true });
    for (const [name, text] of Object.entries({ docker: DOCKER, curl: CURL, id: '#!/bin/sh\necho 0\n', 'apt-get': NOTHING, sleep: NOTHING, chown: NOTHING, sync: NOTHING })) {
      writeFileSync(path.join(root, 'bin', name), text);
      chmodSync(path.join(root, 'bin', name), 0o755);
    }
    git(root, 'init', '-q', '--bare', '--initial-branch', 'main', 'origin.git');
    git(path.join(root, 'work'), 'init', '-q'); git(path.join(root, 'work'), 'remote', 'add', 'origin', path.join(root, 'origin.git'));
    writeFileSync(path.join(root, 'work/aws/sales-suite.sh'), 'echo "$1" >> "$STAND/installed"\n');
    publish('one');
    git(root, 'clone', '-q', 'origin.git', 'server');
    for (const [name, text] of Object.entries({ settings: 'DATABASE_PASSWORD=made-up\nSITE=crm.example.com\nADDRESS_FROM=name', 'images/sales-suite': 'one', 'images/postgres-16': 'p', 'images/caddy-2-alpine': 'c', container: 'one', running: 'one', started: '2026-01-02T03:04:05Z', health: '0', 'databases/sales': 'my records', said: '' })) write(name, text);
    writeFileSync(path.join(place, 'data/file'), 'my file\n');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const nothingLeft = (): void => {
    expect(readdirSync(path.join(state, 'databases'))).toEqual(['sales']);
    expect(readdirSync(path.join(state, 'images')).sort()).toEqual(['caddy-2-alpine', 'postgres-16', 'sales-suite']);
    expect([readdirSync(place).sort(), readdirSync(path.join(place, 'exchange'))]).toEqual([['data', 'exchange'], []]);
    expect(readdirSync(root).filter((name) => name.startsWith('server'))).toEqual(['server']);
  };
  const stop = (): void => rmSync(path.join(state, 'running'));
  /** The records and the file that were put aside, and how the command says it. Takes them away, so that asBefore can look at the rest. */
  const putAside = (said: string): string[] => {
    const databases = readdirSync(path.join(state, 'databases')).filter((name) => name !== 'sales');
    expect(databases).toEqual([expect.stringMatching(/^sales_newer_\d{14}$/)]);
    const when = databases[0]!.slice('sales_newer_'.length);
    expect(said).toContain(`the database sales_newer_${when} and the folder ${slashes(place)}/data.newer_${when}`);
    expect(said).toContain(`ALTER DATABASE sales RENAME TO sales_older_${when}; ALTER DATABASE sales_newer_${when} RENAME TO sales`);
    const found = [read(`databases/${databases[0]!}`), readFileSync(path.join(place, `data.newer_${when}/file`), 'utf8').trim()];
    rmSync(path.join(state, 'databases', databases[0]!)); rmSync(path.join(place, `data.newer_${when}`), { recursive: true });
    return found;
  };
  /** The version, the records and the file of the time before. */
  const asBefore = (commit: string): void => {
    expect([git(server, 'rev-parse', 'HEAD'), read('running'), read('images/sales-suite')]).toEqual([commit, 'one', 'one']);
    expect([read('databases/sales'), file()]).toEqual(['my records', 'my file']);
    nothingLeft();
  };

  describe('update', () => {
    it('brings the newer version with a backup before it, keeps the data and leaves nothing behind', () => {
      const newer = publish('two');
      const { code, said } = run(['update']);
      expect(said).toContain('Updated and running');
      expect(code).toBe(0);
      expect([git(server, 'rev-parse', 'HEAD'), read('running'), read('databases/sales'), file(), read('installed')]).toEqual([newer, 'two', 'my records, changed', 'my file', 'install']);
      expect(readFileSync(path.join(backups, readdirSync(backups).find((name) => name.startsWith('sales-suite-before-update-'))!), 'utf8')).toBe('my records\n');
      nothingLeft();
    });

    it('brings the version before and all its data back when the new one damages the data and never starts', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      publish('two, broken');
      const { code, said } = run(['update']);
      expect(said).toContain('The version before runs again, with all its data.');
      expect([code, read('log')]).toEqual([1, 'the last words of two, broken']);
      asBefore(before);
    });

    it('keeps the data beside the old one when the new version was well and only didn\'t answer from here', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      publish('two');
      write('no-answer');
      const { code, said } = run(['update']);
      expect(code).toBe(1);
      expect(putAside(said)).toEqual(['my records, changed', 'my file']);
      asBefore(before);
    });

    it('changes nothing and says why when there is no room for the copy', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      publish('two');
      write('no-room');
      const { code, said } = run(['update']);
      expect(said).toMatch(/Perhaps the disk is full\.\n[^]*Everything is as it was before\./);
      expect(said).not.toContain('The new version didn\'t start');
      expect(code).toBe(1);
      asBefore(before);
    });

    it('stops nothing and builds nothing when this is the newest version already, but brings the corrections of the database', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      const { code, said } = run(['update']);
      expect(said).toContain('This is the newest version already, and it runs');
      expect([code, read('pulled')]).toEqual([0, 'corrected']);
      expect(read('said')).not.toMatch(/^build|compose .* stop/m);
      asBefore(before);
    });

    it('takes the database and Caddy of before again when HTTPS doesn\'t answer with the newest ones', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      write('bad-caddy');
      const { code, said } = run(['update']);
      expect(said).toMatch(/Taking those of before[^]*It runs again as before\./);
      expect([code, read('images/caddy-2-alpine')]).toEqual([1, 'c']);
      asBefore(before);
    });

    it('says so and changes nothing when an image of the version of now is missing', () => {
      publish('two');
      rmSync(path.join(state, 'images/caddy-2-alpine'));
      const { code, said } = run(['update']);
      expect(said).toContain('Nothing was changed: an image of the version of now is missing.');
      write('images/caddy-2-alpine', 'c');
      expect(code).toBe(1);
      asBefore(git(server, 'rev-parse', 'HEAD'));
    });

    it('tries again by itself to delete the copy when the database didn\'t do it', () => {
      publish('two');
      write('cut-start');
      run(['update']);
      write('no-drop');
      expect(run(['check']).said).toContain('This server tries it again by itself.');
      expect(existsSync(path.join(place, 'changing'))).toBe(true);
      rmSync(path.join(state, 'no-drop'));
      run(['check']);
      expect([read('running'), read('databases/sales')]).toEqual(['two', 'my records, changed']);
      nothingLeft();
    });

    it.skipIf(process.platform === 'win32')('keeps what the new version said for root alone', () => {
      publish('two, broken');
      write('log', 'an older one');
      run(['update']);
      expect(statSync(path.join(state, 'log')).mode & 0o777).toBe(0o600);
    });

    it.each([
      ['can\'t be built', () => { publish('two, unbuildable'); }, 'could not be built. Nothing was changed.'],
      ['can\'t be fetched', () => { rmSync(path.join(root, 'origin.git'), { recursive: true, force: true }); }, 'GitHub didn\'t answer. Nothing was changed.'],
    ])('changes nothing and stops nothing when the new version %s', (_, prepare, words) => {
      const before = git(server, 'rev-parse', 'HEAD');
      prepare();
      const { code, said } = run(['update']);
      expect(said).toContain(words);
      expect(code).toBe(1);
      asBefore(before);
      expect(read('said')).not.toMatch(/compose .* stop/);
    });
  });

  describe('an update that was cut off', () => {
    const cutOff = (version: string): string => {
      const commit = publish(version);
      write('cut-start');
      expect(run(['update']).code).not.toBe(0);
      return commit;
    };

    it('is taken back by itself when the new version doesn\'t start', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      cutOff('two, broken');
      expect([read('databases/sales'), file()]).toEqual(['damaged', 'damaged']);
      const { said } = run(['check']);
      expect(said).toContain('Everything is as it was before.');
      expect(putAside(said)).toEqual(['damaged', 'damaged']);
      asBefore(before);
    });

    it('is taken back when it was cut off before the new version came', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      publish('two');
      write('cut-copy');
      expect(run(['update']).code).not.toBe(0);
      expect(run(['check']).said).toContain('Everything is as it was before.');
      asBefore(before);
    });

    it.each([['running', () => {}], ['stopped', stop]])('is finished with the work of a week when the next one is typed and the program is %s', (_, prepare) => {
      cutOff('two');
      write('databases/sales', 'work of a week');
      writeFileSync(path.join(place, 'data/file'), 'file of a week\n');
      prepare();
      const { code, said } = run(['update']);
      expect(said).toContain('The new version works. The update is done.');
      expect([code, read('running'), read('databases/sales'), file()]).toEqual([0, 'two', 'work of a week', 'file of a week']);
      nothingLeft();
    });

    it('keeps the work of a week also when the new version was well and doesn\'t start any more', () => {
      const newer = cutOff('two');
      write('databases/sales', 'work of a week');
      write('wont-start', 'two');
      stop();
      expect(run(['check']).said).toContain('The new version had worked, but doesn\'t start now. The data stays as it is.');
      expect([git(server, 'rev-parse', 'HEAD'), read('container'), read('databases/sales')]).toEqual([newer, 'two', 'work of a week']);
      nothingLeft();
    });

    it('puts the work of a week aside, says so and does nothing more when nobody knows whether the new version was ever well', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      cutOff('two');
      write('databases/sales', 'work of a week');
      write('wont-start', 'two');
      write('health', '1');
      stop();
      const { code, said } = run(['update']);
      expect(said).toContain('Your line was not carried out: sudo sales-suite update.');
      expect(code).toBe(1);
      // It is said again until somebody has taken it away.
      expect(run(['status']).said).toContain('If people had already worked with it, their work is in there.');
      expect(run(['backup']).said).toContain('If people had already worked with it, their work is in there.');
      expect(putAside(said)).toEqual(['work of a week', 'my file']);
      asBefore(before);
    });

    it('is finished by itself when the new version runs, with the work of the days since', () => {
      const newer = cutOff('two');
      write('databases/sales', 'work of a week');
      expect(run(['check']).said).toContain('The new version works. The update is done.');
      expect([git(server, 'rev-parse', 'HEAD'), read('running'), read('databases/sales')]).toEqual([newer, 'two', 'work of a week']);
      nothingLeft();
    });

    it('keeps the work of the days since also when somebody started the version before again', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      cutOff('two');
      write('container', 'one'); write('running', 'one');
      write('databases/sales', 'work of a week');
      run(['check']);
      expect([git(server, 'rev-parse', 'HEAD'), read('running'), read('databases/sales')]).toEqual([before, 'one', 'work of a week']);
      nothingLeft();
    });

    it('waits for the database before it touches the copy, for the copy is all there is', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      cutOff('two, broken');
      write('no-database');
      expect(run(['check']).said).not.toContain('as it was before');
      expect([read('databases/sales_before'), read('databases/sales')]).toEqual(['my records', 'damaged']);
      expect(existsSync(path.join(place, 'data.before'))).toBe(true);
      rmSync(path.join(state, 'no-database'));
      expect(putAside(run(['check']).said)).toEqual(['damaged', 'damaged']);
      asBefore(before);
    });

    it('can be cut off again on its way back', () => {
      const before = git(server, 'rev-parse', 'HEAD');
      cutOff('two, broken');
      write('cut-back');
      run(['check']);
      expect(existsSync(path.join(place, 'changing'))).toBe(true);
      expect(putAside(run(['check']).said)).toEqual(['damaged', 'damaged']);
      asBefore(before);
    });
  });

  describe('restore', () => {
    const give = (text: string): string => {
      writeFileSync(path.join(root, 'move.zip'), `${text}\n`);
      return slashes(path.join(root, 'move.zip'));
    };

    it('puts a team back, keeps the state before, and says what to do with the file', () => {
      const { code, said } = run(['restore', give('the office')], 'YES\n');
      expect(said).toMatch(/Restored\. The state before is in \S+[^]*Everybody signs in again at https:\/\/crm\.example\.com, with the name[^]*delete it here: sudo rm "\S+move\.zip"/);
      expect([code, read('databases/sales'), read('running')]).toEqual([0, 'the office', 'one']);
      nothingLeft();
      const kept = readdirSync(backups).find((name) => name.startsWith('sales-suite-before-restore-'))!;
      const back = run(['restore', '--yes', kept]);
      expect([back.code, read('databases/sales')]).toEqual([0, 'my records']);
      expect(back.said).not.toContain('sudo rm');
    });

    it('says how to become the admin when nobody in the backup is one', () => {
      expect(run(['restore', '--yes', give('one person, no team')]).said).toContain('sudo sales-suite claim-code');
    });

    it.each([
      ['nobody says YES', 'the office', 'yes\n', 'Nothing was changed.'],
      ['the file is something else', 'something else', 'YES\n', 'This file can\'t be put back. Nothing was changed.'],
      ['it fails in the middle', 'wrong inside', 'YES\n', 'Everything is as it was before.'],
    ])('leaves everything as it is when %s', (_, inside, typed, words) => {
      const { code, said } = run(['restore', give(inside)], typed);
      expect(said).toContain(words);
      expect(code).toBe(1);
      asBefore(git(server, 'rev-parse', 'HEAD'));
    });

    it('still has the work up to now after four restores in a row', () => {
      for (const n of [4, 3, 2, 1]) expect(run(['restore', '--yes', give(`the office on day ${n}`)]).code).toBe(0);
      expect(read('databases/sales')).toBe('the office on day 1');
      expect(kept().map(inside)).toContain('my records');
    });

    it('keeps the state from before a restore also when putting it back fails, and deletes others only when they are old', () => {
      const old = new Date(Date.now() - 15 * 86_400_000);
      for (const n of [1, 2, 3, 4, 5]) {
        const name = path.join(backups, `sales-suite-before-restore-2026-01-0${n}-120000.zip`);
        writeFileSync(name, `state ${n}\n`);
        if (n <= 2) utimesSync(name, old, old);
      }
      write('no-restore');
      expect(run(['restore', '--yes', 'sales-suite-before-restore-2026-01-01-120000.zip']).code).toBe(1);
      expect(kept().map(inside)).toEqual(expect.arrayContaining(['state 1', 'state 2']));
      rmSync(path.join(state, 'no-restore'));
      expect(run(['restore', '--yes', 'sales-suite-before-restore-2026-01-01-120000.zip']).code).toBe(0);
      expect([...new Set(kept().map(inside))].sort()).toEqual(['my records', 'state 1', 'state 3', 'state 4', 'state 5']);
    });

    it('keeps the state of now also when the program doesn\'t run, and says where before it asks', () => {
      stop();
      const { code, said } = run(['restore', give('the office')], 'YES\n');
      expect(said).toMatch(/The state of now is kept in \S+sales-suite-before-restore-[\d-]+\.zip\. Type YES/);
      expect([code, read('databases/sales'), kept().map(inside)]).toEqual([0, 'the office', ['my records']]);
    });

    it('says before the question that the state of now will be gone when no backup of it can be made', () => {
      write('no-backup');
      expect(run(['restore', give('the office')], 'no\n').said).toMatch(/AFTER THIS IT IS GONE\. Type YES to go on: Nothing was changed\./);
      expect(run(['restore', '--yes', give('the office')])).toMatchObject({ code: 1, said: expect.stringContaining('so nothing was changed') });
      asBefore(git(server, 'rev-parse', 'HEAD'));
      expect(run(['restore', give('the office')], 'YES\n').code).toBe(0);
      expect(read('databases/sales')).toBe('the office');
    });

    it('keeps also what people did while the question stood there', () => {
      write('works-on', 'my records and a little more');
      expect(run(['restore', give('the office')], 'YES\n').code).toBe(0);
      expect(kept().map(inside)).toEqual(['my records and a little more']);
    });

    it('never calls the state that was just replaced the newest backup', () => {
      writeFileSync(path.join(backups, 'sales-suite-2026-12-01-1800.zip'), 'the first of December\n');
      expect(run(['restore', '--yes', give('the office')]).code).toBe(0);
      expect(inside('latest.zip')).toBe('the first of December');
      expect(run(['status']).said).not.toContain('before-restore');
      expect(run(['backup']).code).toBe(0);
      expect(inside('latest.zip')).toBe('the office');
    });

    it('asks which admin signs in first when the backup has more than one', () => {
      const { code, said } = run(['restore', give('two admins')], ' Mia \nYES\n');
      expect(said).toContain('This backup has more than one admin: dana, mia');
      expect(said).toContain('until mia has looked at the list of people');
      expect([code, read('first-admin'), read('databases/sales')]).toEqual([0, '--admin=mia', 'two admins']);
      expect(run(['restore', '--yes', '--admin=dana', give('two admins')]).code).toBe(0);
      expect(read('first-admin')).toBe('--admin=dana');
    });

    it.each([
      ['nobody is named', ['--yes'], '', 'Say who signs in first: --admin=<sign-in name>'],
      ['the line is left empty', [], '\n', 'This is not the sign-in name of an admin of this backup. They are: dana, mia'],
      ['somebody else is named', ['--yes', '--admin=robin'], '', 'This is not the sign-in name of an admin of this backup. They are: dana, mia'],
    ])('changes nothing and stops nothing when the backup has more than one admin and %s', (_, words, typed, answer) => {
      const { code, said } = run(['restore', ...words, give('two admins')], typed);
      expect(said).toContain(answer);
      expect(said).toContain('Nothing was changed.');
      expect(code).toBe(1);
      expect(read('said')).not.toMatch(/compose .* stop/);
      expect(kept()).toEqual([]);
      asBefore(git(server, 'rev-parse', 'HEAD'));
    });

    it('leaves no copy of the file when it was cut off at the question', () => {
      mkdirSync(path.join(place, 'restoring'));
      for (const name of ['restoring/restore.zip', 'exchange/restore.zip']) writeFileSync(path.join(place, name), 'the office\n');
      run(['check']);
      nothingLeft();
    });

    it('is taken back by itself when it was cut off, and no copy of the file stays', () => {
      write('cut-restore');
      run(['restore', '--yes', give('the office')]);
      expect(existsSync(path.join(place, 'restoring/restore.zip'))).toBe(true);
      expect(run(['check']).said).toContain('Everything is as it was before.');
      asBefore(git(server, 'rev-parse', 'HEAD'));
    });

    it('changes nothing and says why when there is no room for the copy', () => {
      write('no-room');
      const { code, said } = run(['restore', '--yes', give('the office')]);
      expect(said).toMatch(/Perhaps the disk is full\.\n[^]*Everything is as it was before\./);
      expect(code).toBe(1);
      asBefore(git(server, 'rev-parse', 'HEAD'));
    });

    describe('cut off when the program ran with the backup already', () => {
      beforeEach(() => {
        write('cut-start');
        expect(run(['restore', '--yes', give('the office')]).code).not.toBe(0);
        expect([read('databases/sales'), read('databases/sales_before')]).toEqual(['the office', 'my records']);
        write('databases/sales', 'work of a week');
      });

      it.each([['running', () => {}], ['stopped', stop]])('keeps the work of a week when the program is %s', (_, prepare) => {
        prepare();
        expect(run(['check']).said).toContain('the restore counts as done');
        expect([read('databases/sales'), file(), read('running')]).toEqual(['work of a week', 'restored', 'one']);
        nothingLeft();
      });

      it('puts it aside when the program doesn\'t start with it, also when that is cut off', () => {
        write('wont-start', 'one');
        stop();
        write('cut-back');
        expect(run(['restore', '--yes', give('another office')]).code).not.toBe(0);
        rmSync(path.join(state, 'wont-start'));
        const { code, said } = run(['restore', '--yes', give('another office')]);
        expect(said).toContain('Your line was not carried out: sudo sales-suite restore.');
        expect(code).toBe(1);
        expect(putAside(said)).toEqual(['work of a week', 'restored']);
        asBefore(git(server, 'rev-parse', 'HEAD'));
      });
    });
  });

  describe('a new address of the server', () => {
    beforeEach(() => write('own-address', '198.51.100.7'));
    const settings = (from: string): void => write('settings', `${from}SITE=203.0.113.10\nADDRESS_FROM=server`);

    it('is taken over, and the other settings stay', () => {
      settings('DATABASE_PASSWORD=made-up\n');
      expect(run(['check']).said).toContain('This server has a new address: 198.51.100.7');
      expect(read('settings').split('\n').sort()).toEqual(['ADDRESS_FROM=server', 'CERTIFICATE_PROFILE=shortlived', 'DATABASE_PASSWORD=made-up', 'SITE=198.51.100.7']);
    });

    it('never puts settings without the password of the database in the place of the whole ones', () => {
      // What a full disk leaves of the copy.
      settings('');
      run(['check']);
      expect(read('settings')).toBe('SITE=203.0.113.10\nADDRESS_FROM=server');
    });

    it('waits until a way back is at its end, for the program must not run before', () => {
      settings('DATABASE_PASSWORD=made-up\n');
      stop();
      write('no-database');
      writeFileSync(path.join(place, 'changing'), 'back update newer_20260101120000\n');
      expect(run(['check']).code).toBe(1);
      expect([existsSync(path.join(state, 'running')), read('settings')]).toEqual([false, 'DATABASE_PASSWORD=made-up\nSITE=203.0.113.10\nADDRESS_FROM=server']);
    });
  });

  it('gives the code for the first admin, and says plainly when there is one', () => {
    expect(run(['claim-code'])).toMatchObject({ code: 1, said: expect.stringMatching(/has an admin already[^]*https:\/\/crm\.example\.com[^]*sudo sales-suite reset-admin/) });
    write('databases/sales', 'no team');
    expect(run(['claim-code'])).toMatchObject({ code: 0, said: expect.stringMatching(/https:\/\/crm\.example\.com\n.*ABCDEF-GHJKLM/) });
    expect(run(['status']).said).toContain('NOBODY IS THE ADMIN YET.');
  });

  it('resets an admin, and asks for the name when there are several', () => {
    expect(run(['reset-admin'])).toMatchObject({ code: 0, said: expect.stringContaining('invitation#for-dana') });
    write('databases/sales', 'two admins');
    expect(run(['reset-admin'])).toMatchObject({ code: 1, said: expect.stringContaining('sudo sales-suite reset-admin <sign-in name>') });
    expect(run(['reset-admin', 'mia'])).toMatchObject({ code: 0, said: expect.stringContaining('invitation#for-mia') });
  });
});
