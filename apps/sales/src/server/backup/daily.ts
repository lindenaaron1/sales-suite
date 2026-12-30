import { randomBytes } from 'node:crypto';
import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { BadInput } from '@sales-suite/app-builder';
import type { ClosableDatabase } from '@sales-suite/platform/db';
import { dayIn } from '@sales-suite/platform/records';
import type { BackupSettings } from '@sales-suite/platform/team-api';
import { codeOf, exists, remove, rename } from './disk.js';
import { BackupProblem } from './format.js';
import { inside, writeBackup } from './write.js';

/** Belongs to this one computer, with its drives, so it lies in the data folder and goes into no backup. */
const NOTE = 'daily-backup.json';
const [FIRST_HOUR, FIRST_KEEP, MOST_KEEP] = [18, 14, 3650];
const HOUR_MS = 3_600_000;

interface State {
  readonly folder: string | null;
  /** The folder lies on another drive than the system. Where that drive is not connected, a folder of the same name can still be there, empty. */
  readonly otherDrive: boolean;
  readonly hour: number;
  readonly keep: number;
  readonly last: BackupSettings['last'];
  readonly lastGood: string | null;
  /** The files of this installation in the folder, the newest last. Others may use the folder too. */
  readonly files: readonly string[];
  /** The one that was being written when this was saved. */
  readonly writing: string | null;
}

const FIRST: State = { folder: null, otherDrive: false, hour: FIRST_HOUR, keep: FIRST_KEEP, last: null, lastGood: null, files: [], writing: null };

export interface BackupsOptions {
  readonly db: ClosableDatabase;
  /** Null: this program has none, as in most tests, and makes no backups. */
  readonly dataFolder: string | null;
  /** Given from outside, on a server: then the pages can't choose another one. */
  readonly fixedFolder?: string | null;
  readonly now: () => Date;
  readonly timeZone: () => string;
}

const hourIn = (at: Date, timeZone: string): number => Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(at));
const minuteIn = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone, minute: '2-digit' }).format(at).padStart(2, '0');
/** Which day a time counts for, when a day begins at `hour`. Such days can be compared as text. */
const turnOf = (at: Date, hour: number, timeZone: string): string => (hourIn(at, timeZone) >= hour ? dayIn(at, timeZone) : dayIn(new Date(at.getTime() - 24 * HOUR_MS), timeZone));
const dayOfFile = (name: string): string => name.slice('sales-suite-'.length, 'sales-suite-YYYY-MM-DD'.length);

const NOT_THERE = (folder: string): string => `The folder "${folder}" is not there. If it is on a drive, a USB stick or in the network, connect it. It is tried again by itself.`;

/** The copy that is made once a day, and when somebody asks for one. The folder and the hour are chosen on the page of the team. */
export class Backups {
  #going: Promise<void> | null = null;
  readonly #stop = new AbortController();

  constructor(private readonly options: BackupsOptions) {}

  get isGoing(): boolean {
    return this.#going !== null;
  }

  async #read(): Promise<State> {
    const { dataFolder, fixedFolder } = this.options;
    const text = dataFolder === null ? null : await readFile(join(dataFolder, NOTE), 'utf8').catch((error: unknown) => { if (codeOf(error) === 'ENOENT') return null; throw error; });
    const state: State = text === null ? FIRST : { ...FIRST, ...JSON.parse(text) as Partial<State> };
    if (!fixedFolder || fixedFolder === state.folder) return state;
    return { ...state, folder: fixedFolder, otherDrive: false, files: [], writing: null };
  }

  async #save(state: State): Promise<void> {
    const path = join(this.options.dataFolder!, NOTE);
    const part = `${path}.${randomBytes(4).toString('hex')}.part`;
    await writeFile(part, JSON.stringify(state, null, 2), { mode: 0o600 });
    await rename(part, path);
  }

  async view(): Promise<BackupSettings> {
    const { folder, hour, keep, last } = await this.#read();
    return { folder, hour, keep, last };
  }

  async change({ folder: given, hour, keep }: Pick<BackupSettings, 'folder' | 'hour' | 'keep'>): Promise<void> {
    const { dataFolder, fixedFolder } = this.options;
    if (dataFolder === null) throw new BadInput('This program keeps no backups.');
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new BadInput('Choose an hour from 0 to 23.');
    if (!Number.isInteger(keep) || keep < 1 || keep > MOST_KEEP) throw new BadInput(`Choose how many days the backups stay, from 1 to ${MOST_KEEP}.`);
    const state = await this.#read();
    const folder = given === null || given.trim() === '' ? null : resolved(given.trim());
    if (fixedFolder && folder !== null && folder !== resolve(fixedFolder)) throw new BadInput('On this server the folder of the backups is part of its setup, and can\'t be changed here.');
    if (fixedFolder || folder === state.folder) return this.#save({ ...state, hour, keep });
    const otherDrive = folder !== null && await checkFolder(folder, dataFolder);
    // What lies in the folder of before stays there: this only counts what it wrote itself, in the folder of now.
    await this.#save({ ...state, folder, otherDrive, hour, keep, files: [], writing: null, last: null, lastGood: null });
  }

  /** Whether there is a folder at all, so that a day without a backup means something. */
  async isOn(): Promise<boolean> {
    return this.options.dataFolder !== null && (await this.#read()).folder !== null;
  }

  /**
   * Due from the chosen hour on, until there is a good one: a computer that is off at that hour makes up for it when it runs again. One
   * that failed for want of its folder is tried at every look, any other an hour later.
   */
  async isDue(): Promise<boolean> {
    if (!(await this.isOn()) || this.isGoing) return false;
    const { hour, last, lastGood, folder, otherDrive } = await this.#read();
    const [now, zone] = [this.options.now(), this.options.timeZone()];
    if (lastGood !== null && turnOf(new Date(lastGood), hour, zone) >= turnOf(now, hour, zone)) return false;
    if (!last?.problem) return true;
    return now.getTime() - Date.parse(last.at) >= HOUR_MS || (last.problem === NOT_THERE(folder!) && await isConnected(folder!, otherDrive));
  }

  /** Makes one now; when one is being made already, waits for that. A failure is written down and thrown. */
  make(): Promise<void> {
    this.#going ??= this.#make().finally(() => { this.#going = null; });
    return this.#going;
  }

  /** What is being written is given up: the next start makes it again. */
  async stop(): Promise<void> {
    this.#stop.abort(new Error('The program stops.'));
    await this.#going?.catch(() => undefined);
  }

  async #make(): Promise<void> {
    const { db, dataFolder } = this.options;
    const { folder, otherDrive, writing } = dataFolder === null ? FIRST : await this.#read();
    if (dataFolder === null || folder === null) throw new BackupProblem('Choose a folder for the backups first.');
    this.#stop.signal.throwIfAborted();
    const at = this.options.now();
    try {
      // A folder that is missing is never made: it would be on this computer's own disk, and the drive would stay empty.
      if (!(await isConnected(folder, otherDrive))) throw new BackupProblem(NOT_THERE(folder));
      // The rest of one that a power cut ended.
      if (writing !== null) await remove(join(folder, `${writing}.part`)).catch(() => undefined);
      const name = await this.#freeName(folder, at);
      await this.#save({ ...await this.#read(), writing: name });
      const { bytes } = await writeBackup({ db, dataFolder }, join(folder, name), { now: at, signal: this.#stop.signal });
      const state = await this.#read();
      const good: State = { ...state, writing: null, last: { at: at.toISOString(), file: join(folder, name), bytes, problem: null }, lastGood: at.toISOString(), files: [...state.files, name] };
      await this.#save(good);
      await this.#save({ ...good, files: await prune(folder, good.files, good.keep) });
    } catch (error) {
      if (!this.#stop.signal.aborted) {
        const problem = error instanceof BackupProblem ? error.message : 'It was stopped by an error inside the program. It is tried again by itself.';
        await this.#save({ ...await this.#read(), last: { at: at.toISOString(), file: null, bytes: null, problem } });
      }
      throw error;
    }
  }

  /** The day and the time in the name, in the time zone of the person. Another installation may write into the same folder. */
  async #freeName(folder: string, at: Date): Promise<string> {
    const zone = this.options.timeZone();
    const name = `sales-suite-${dayIn(at, zone)}-${String(hourIn(at, zone)).padStart(2, '0')}${minuteIn(at, zone)}`;
    for (let n = 1; ; n++) {
      const file = `${name}${n === 1 ? '' : `-${n}`}.zip`;
      if (!(await exists(join(folder, file))) && !(await exists(join(folder, `${file}.part`)))) return file;
    }
  }
}

function resolved(folder: string): string {
  // Names that Windows takes for a device or passes on unread.
  if (folder.includes('\0') || /^[\\/]{2}[.?][\\/]/.test(folder)) throw new BadInput('This folder can\'t be used. Choose another one.');
  if (!isAbsolute(folder) || (process.platform === 'win32' && !/^([a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(folder))) throw new BadInput('Write the whole name of the folder, such as D:\\Backups or /Volumes/Backups.');
  return resolve(folder);
}

const driveOf = async (path: string): Promise<number | null> => stat(path).then((s) => (s.isDirectory() ? s.dev : null), () => null);

async function isConnected(folder: string, otherDrive: boolean): Promise<boolean> {
  const drive = await driveOf(folder);
  return drive !== null && !(otherDrive && drive === await driveOf(parse(folder).root));
}

/** Tried with a small file, for the rights of a folder can't be read in a way that is always true. Gives whether it is on another drive. */
async function checkFolder(folder: string, dataFolder: string): Promise<boolean> {
  if (inside(dataFolder, folder)) throw new BadInput('This folder is inside the data of Sales Suite. A backup belongs somewhere else, best on another drive.');
  const drive = await driveOf(folder);
  if (drive === null) throw new BadInput(`The folder "${folder}" is not there. Make it first, or connect its drive.`);
  const trial = join(folder, `sales-suite-${randomBytes(4).toString('hex')}.part`);
  try {
    await writeFile(trial, 'x', { flag: 'wx' });
    await unlink(trial);
  } catch {
    throw new BadInput(`Nothing can be written into the folder "${folder}". Choose another one, or allow it.`);
  }
  return drive !== await driveOf(parse(folder).root);
}

/** Of the days that have a backup the newest `keep` stay, with all of theirs. Gives the names that are still there. */
async function prune(folder: string, files: readonly string[], keep: number): Promise<readonly string[]> {
  const days = [...new Set(files.map(dayOfFile))].sort().slice(-keep);
  const left: string[] = [];
  for (const file of files) {
    if (days.includes(dayOfFile(file))) {
      if (await exists(join(folder, file))) left.push(file);
    } else {
      // One that is open in another program goes the next time.
      await unlink(join(folder, file)).catch((error: unknown) => { if (codeOf(error) !== 'ENOENT') left.push(file); });
    }
  }
  return left;
}
