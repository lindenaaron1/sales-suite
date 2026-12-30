import { isBackupCommand, runBackupCommand } from './server/backup/commands.js';
import { errorForLog } from './server/http/errors.js';
import type { LogLine } from './server/http/app.js';
import { closeCore } from './server/core/core.js';
import { isOfficeCommand, runOfficeCommand } from './server/office/commands.js';
import { joinSettingsFrom, startJoin } from './server/office/join.js';
import { settingsFrom } from './server/settings.js';
import { openCore, startServer } from './server/start.js';
import { isTeamCommand, runTeamCommand } from './server/team/sign-in-commands.js';

const log = (line: LogLine): void => { process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...line })}\n`); };

/** Docker gives a program 10 seconds: requests that are being answered end first. */
const STOP_WITHIN_MS = 9_000;

/** `node server.mjs backup <file>` and the like: done once, for whoever sits at this computer. The server itself takes no words. */
async function command(word: string, rest: readonly string[]): Promise<number> {
  const line = (to: NodeJS.WriteStream) => (text: string): void => { to.write(`${text}\n`); };
  const stop = new AbortController();
  if (isBackupCommand(word)) {
    // A backup that is stopped leaves nothing behind. A restore that is stopped is undone at the next start.
    if (word === 'backup') for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop.abort(new Error('Stopped.')));
    return runBackupCommand(word, rest, { settings: () => settingsFrom(process.env), say: line(process.stdout), complain: line(process.stderr), signal: stop.signal });
  }
  if (isOfficeCommand(word)) return runOfficeCommand(word, rest, { say: line(process.stdout), complain: line(process.stderr), input: process.stdin });
  if (isTeamCommand(word)) {
    // What the program says while it opens goes nowhere: the output of these commands is one code or one invitation.
    const open = async (settings: ReturnType<typeof settingsFrom>) => { const core = await openCore(settings, () => undefined); return { core, close: () => closeCore(core) }; };
    return runTeamCommand(word, rest, { settings: () => settingsFrom(process.env), open, say: line(process.stdout), complain: line(process.stderr) });
  }
  line(process.stderr)(`There is no command "${word}". Without a command the server starts; the commands are backup, check, restore, claim-code, reset-admin, join and join-text.`);
  return 2;
}

async function main(): Promise<void> {
  const [word, ...rest] = process.argv.slice(2);
  // `join`: this computer has joined a team. It keeps no data of its own running and passes everything on to the main computer.
  const joined = word === 'join' && rest.length === 0;
  if (word !== undefined && !joined) process.exit(await command(word, rest));
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    log({ message: 'Stopping' });
    setTimeout(() => process.exit(1), STOP_WITHIN_MS).unref();
    server.then((running) => running.stop()).then(() => process.exit(0), (error: unknown) => {
      log({ level: 'error', message: 'Stopping failed', ...errorForLog(error) });
      process.exit(1);
    });
  };
  const server: Promise<{ stop(): Promise<void> }> = joined ? startJoin(joinSettingsFrom(process.env), log, stop) : startServer(settingsFrom(process.env), log, stop);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  await server;
}

/** Messages of our own, which name settings, files and designs only. */
const OURS = /^(These settings|This data was last used|The file "field-key"|The program can't|A backup is being restored|The file "restoring.json")/;

main().catch((error: unknown) => {
  log({ level: 'error', message: 'Could not start', why: error instanceof Error && OURS.test(error.message) ? error.message : undefined, ...errorForLog(error) });
  process.exit(1);
});
