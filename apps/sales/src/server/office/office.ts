import { open, readFile, rename } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { Refusal } from '@sales-suite/app-builder';
import type { Db } from '@sales-suite/platform';
import type { BackupSettings, OfficeView, TeamMode } from '@sales-suite/platform/team-api';
import type { FastifyInstance } from 'fastify';
import { VERSION } from '../version.js';
import { addressesChanged, isConnected, officeAddresses, plainAddress, rangeOf, type NetworkTable, type OwnAddress } from './addresses.js';
import { forgetCertificate, officeCertificate, presentCertificate, type OfficeCertificate } from './certificate.js';
import { COMPUTER_HEADER, OFFICE_PORT, OfficeDoor, throughOffice, throughProxy, type DoorOptions } from './door.js';
import { learnedMachine, readMachineMark, sameMachine, sameMark, tellsMachine, thisMachine, type MachineMark } from './machine.js';
import { markOf, routersByWindows, routersOf, sameNetwork, type NetworkMark, type Routers } from './network.js';
import { toText } from './text.js';
import { allowedByWindows, askWindows, firewallFor, firewallHint, kindOf, WINDOWS_WORDS, type Firewall, type WindowsAnswer, type WindowsQuestion } from './windows.js';

/** What the database says about the team. */
export interface TeamStateRow { readonly mode: TeamMode; readonly team: string | null; readonly teamId: string | null }

/** A database from before teams has no such table: then the program is for one person. */
export async function teamState(db: Db): Promise<TeamStateRow> {
  const { rows: [table] } = await db.query<{ there: boolean }>("SELECT to_regclass('team_state') IS NOT NULL AS there");
  if (!table?.there) return { mode: 'solo', team: null, teamId: null };
  const { rows: [row] } = await db.query<{ mode: TeamMode; team: string | null; team_id: string | null }>('SELECT mode, team, team_id FROM team_state LIMIT 1');
  return row ? { mode: row.mode, team: row.team, teamId: row.team_id } : { mode: 'solo', team: null, teamId: null };
}

/**
 * Can an admin sign in with both steps? Before that the door stays shut: until the first admin has set up the
 * authenticator app, a password alone would be all that stands between the network and the data.
 * Anything this can't find out counts as "no".
 */
export async function adminIsReady(db: Db): Promise<boolean> {
  try {
    const { rows: [table] } = await db.query<{ there: boolean }>("SELECT to_regclass('team_people') IS NOT NULL AS there");
    if (!table?.there) return false;
    const { rows: [so] } = await db.query<{ ready: boolean }>("SELECT EXISTS (SELECT 1 FROM team_people WHERE role_id = 'admin' AND state = 'active' AND password_hash IS NOT NULL AND otp_secret IS NOT NULL) AS ready");
    return so?.ready === true;
  } catch {
    return false;
  }
}

/** What this one computer remembers about its office. It is no part of a backup: another computer has other addresses, another port and a certificate of its own. */
interface Here {
  port?: number;
  keepAwake?: boolean;
  /** The addresses the door was open on last, for a text that is made while it is shut. */
  lastAddresses?: string[];
  computers?: { name: string; address: string; lastSeenAt: string }[];
  /** The fingerprint of the certificate that this computer made for its door. Without it this computer has never opened a door for the team. */
  cert?: string;
  /** The data came here in a backup from another main computer, and nobody of the team has signed in through this door yet. */
  fromBackup?: boolean;
  /** The networks an admin has called the office: the one the team was turned on in, and each one confirmed later. */
  networks?: NetworkMark[];
  /** The machine this note was written on. A note that names another machine came here in a copy of the data folder or of the disk. */
  machine?: MachineMark;
  /** An admin has given up the certificate at this computer, for a new main computer or a new connection, and the new one is not written down yet. */
  renews?: boolean;
}

/** The part of the door that the office needs: so a test can put a made-up one in its place and nothing listens. */
export interface Door {
  readonly port: number | null;
  readonly addresses: readonly OwnAddress[];
  open(addresses: readonly OwnAddress[], wanted?: number): Promise<number | null>;
  close(): Promise<void>;
}

/** One network as a question of the page names it: the network card, this computer's address there, and the range of addresses. */
export type ShownNetwork = NonNullable<OfficeView['otherNetworks']>[number];
/** What tells one such network from every other one this computer is in. */
const spot = (card: string, address: string, range: string): string => JSON.stringify([card, address, range]);

export interface OfficeOptions {
  readonly db: Db;
  /** Where the certificate is kept. Without it no door can be opened. */
  readonly dataFolder: string | null;
  /** True in an installed program, which is the only place where an office can be turned on. */
  readonly canTurnOn: boolean;
  readonly backup: () => Promise<BackupSettings>;
  readonly log?: (message: string) => void;
  readonly now?: () => Date;
  readonly computerName?: string;
  readonly interfaces?: () => NetworkTable;
  /** Asks Windows about its networks and, when wanted, its firewall. Null: this is no Windows, where nothing of the kind can be asked. */
  readonly windows?: ((question: WindowsQuestion) => Promise<WindowsAnswer | null>) | null;
  /** Asks a Mac or a Linux computer for the routers of its networks. Null as an answer: it can't tell. */
  readonly routers?: (own: readonly OwnAddress[]) => Promise<Routers | null>;
  /** Reads the mark of this machine, anew at every call. What it can't read it leaves out. */
  readonly machine?: () => Promise<MachineMark>;
  readonly ready?: (db: Db) => Promise<boolean>;
  readonly door?: (options: DoorOptions) => Door;
  readonly platform?: NodeJS.Platform;
  /** Milliseconds before a certificate file that could not be read is tried again. */
  readonly patience?: number;
}

const MOST_COMPUTERS = 50;
const MOST_NETWORKS = 8;
/** For the admin of a team whose data was restored on another computer than the one that made the backup, before and after they have said that it is the main computer now. */
export const FROM_BACKUP_ASK = 'The data of this team came to this computer in a backup, or from another computer. The door for the other computers stays shut until an admin says here that this is the main computer of the team now. Do that only when the old main computer stays off for good: two main computers would each keep a part of your work.';
export const FROM_BACKUP = "The data of this team came to this computer in a backup. The other computers don't know this computer yet: copy the text for joining and give it to everybody. Each of them chooses File, Leave the team, and then File, Join a team.";
/** For the admin at a main computer whose note is lost while its certificate is still there. */
export const SAME_COMPUTER_ASK = 'What this computer remembered about its office was lost: the file is empty or damaged, as after a power cut. The door for the other computers stays shut until an admin says here whether this is still the main computer it always was. Say yes only when the data of this team was not brought here from another computer.';
/** For the admin at a main computer that can't be told from a copy of itself at this start. */
export const SAME_COMPUTER_UNSURE = "Sales Suite can't make sure that this is the computer the data of this team was last used on: it could not read the id of this computer, and none of the network cards it knows is in use. The door for the other computers stays shut until an admin says here whether this is still the main computer it always was. Say yes only when the data of this team was not brought here from another computer.";
export const STILL_STARTING = 'Sales Suite is still starting. Try again in a moment.';
export const NO_ADMIN_YET = 'No admin has finished setting up the sign-in yet. Until then no other computer can reach this one.';
export const NOTE_HELD = "Sales Suite can't read what this computer remembers about its office (the file office-here.json): another program may hold it. The door for the other computers stays shut meanwhile, and nothing is changed. Sales Suite tries again by itself; you can also press Look Again.";
export const ROUTER_NOT_SEEN = 'Sales Suite can\'t see the router of this network at the moment, so it can\'t tell whether this is your office network, and the door for the other computers stays shut. Press Look Again. If it stays so and this is your office network, an admin says so here: "This is our office network".';
export const OTHER_NETWORK = 'This computer is in another network than the one of your office, so the door for the other computers stays shut. If this is your office network too, an admin says so here: "This is our office network".';
export const NOT_CONNECTED = "This computer isn't connected to a network.";
export const NO_OFFICE_ADDRESS = 'This computer is connected, but it has no address of a home or office network (only one from the internet, or one of the newer kind, IPv6). Other computers can join it in a home or office network only.';
export const AT_THE_MAIN_COMPUTER = 'This is done at the main computer of the team itself.';
const NOT_INSTALLED = 'The data says that a team works in one office, but this is not an installed Sales Suite, so no door is opened for other computers.';
const NOTE_NOT_WRITTEN = 'Sales Suite could not write this down on this computer. Look whether the disk is full and whether another program holds the files of Sales Suite, then try again.';
const CERTIFICATE_TROUBLE = 'The certificate of this computer could not be made, read or written down. Look whether the disk is full and whether another program holds the files of Sales Suite, then press Look Again.';
const NOBODY_YET_AFTER_MS = 24 * 3600_000;
/** A mark of the machine that could not be read at the start is read again after this time, then after twice as long, a few times. */
const READ_MACHINE_AGAIN_MS = 3 * 60_000;
const MOST_MACHINE_READS = 5;
/** Where the data of the team itself names its main computer, by the fingerprint of that computer's certificate. It travels with every backup. */
const MAIN_COMPUTER = 'office-main-computer';
const cleanName = (name: string): string => name.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 80);
/** What only an admin who sits at the main computer does: no other computer changes whom the door lets in, or where the backups go. */
/** The routes whose answer is the state of the office. */
const OFFICE_ANSWERS = /^\/api\/crm\/team\/(office|backup)(\/|$)/;
/** The route that tells how an AI program on the computer that asks connects. */
const NOT_WHOLLY_ON = 'Team mode is not completely turned on yet.';
const THIS_COMPUTER = '/api/this-computer';
const ONLY_HERE: ReadonlySet<string> = new Set(['POST /api/crm/team/office/here', 'POST /api/crm/team/office/network', 'POST /api/crm/team/office/new-connection', 'PUT /api/crm/team/backup']);

/**
 * The office of a main computer: whether the second door is open, on which addresses, and what to say when the
 * others can't get in. The parts that keep people and sessions call `opened()` and `closed()`.
 */
export class Office {
  readonly canTurnOn: boolean;
  readonly #options: OfficeOptions;
  readonly #computerName: string;
  readonly #platform: NodeJS.Platform;
  readonly #windows: ((question: WindowsQuestion) => Promise<WindowsAnswer | null>) | null;
  #handle: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;
  #door: Door | null = null;
  #wanted = false;
  /** The turns of opening and closing, one after the other, and how many of them wait or run. */
  #turn: Promise<void> = Promise.resolve();
  #looking = 0;
  #here: Here = {};
  /** What is known about the note of this computer. `held`: it is there and could not be read. `damaged`: it was read and is no note. */
  #note: 'unread' | 'none' | 'read' | 'held' | 'damaged' = 'unread';
  #reading: Promise<Here> | null = null;
  #machineNow: Promise<MachineMark> | null = null;
  #saveTimer: NodeJS.Timeout | null = null;
  #watch: NodeJS.Timeout | null = null;
  #beat: NodeJS.Timeout | null = null;
  #lastTick = 0;
  #lastBeat = 0;
  #team: TeamStateRow = { mode: 'solo', team: null, teamId: null };
  /** The addresses of this computer at the last look. */
  #own: OwnAddress[] = [];
  /** The addresses the door was last told to open on. One that could not be had then is tried again when the network changes, not at every look. */
  #askedFor: readonly OwnAddress[] = [];
  #inPublic: OwnAddress[] = [];
  #unnamed: OwnAddress[] = [];
  /** Addresses in a network that no admin has called the office, with the mark of that network. Without a mark: it can't be told now which network it is. */
  #elsewhere: { readonly own: OwnAddress; readonly range: string; readonly mark: NetworkMark | null }[] = [];
  /** Networks that an admin has just called the office at this computer, each by its card, address and range, while the router there could not be seen yet. The network is written down when it is. */
  #said = new Set<string>();
  #connected = true;
  #answer: WindowsAnswer | null = null;
  #askedAt = 0;
  #firewallAt = 0;
  /** Answers of Windows that were missing in a row, and looks in a row at which a router could not be seen. */
  #missed = 0;
  #doubts = 0;
  #asking: AbortController | null = null;
  /** Why the door could not be opened, when it was not the network. */
  #trouble: string | null = null;
  #openedAt: number | null = null;
  #cameThrough = false;
  /** The door was shut by turning the team off, and not because nobody has opened it yet. */
  #turnedOff = false;
  /** The data of the team did not begin on this computer, and no admin has said here that this is the main computer now. */
  #foreign = false;
  /** An admin has just turned the team on here, or said that this is the main computer: the network of this moment is the office. */
  #learn = false;
  /**
   * It is not decided yet whether the data of the team began on this computer. `start`: the program started with a team
   * that is on in the data. `now`: a team is turned on here, or its first admin got ready, while the program runs.
   */
  #toJudge: 'start' | 'now' | null = null;
  /** The start of the program has read what the data says about a team. */
  #begun = false;
  /**
   * An admin says whether this is the main computer it always was. `lost`: the note of this computer is lost and a
   * certificate is there. `unsure`: the note is there, but the machine can't be compared with the one it names.
   */
  #asksSame: 'lost' | 'unsure' | null = null;
  /** When the mark of the machine is read again, because the note knows a kind that could not be read. 0: it is not. */
  #machineAt = 0;
  #machineReads = 0;

  constructor(options: OfficeOptions) {
    this.#options = options;
    this.canTurnOn = options.canTurnOn;
    this.#computerName = cleanName(options.computerName ?? hostname()) || 'This computer';
    this.#platform = options.platform ?? process.platform;
    this.#windows = options.windows === undefined ? (this.#platform === 'win32' ? (question) => askWindows(question) : null) : options.windows;
  }

  #now(): number { return (this.#options.now?.() ?? new Date()).getTime(); }
  #log(message: string): void { this.#options.log?.(message); }
  get #hereFile(): string | null { return this.#options.dataFolder ? join(this.#options.dataFolder, 'office-here.json') : null; }

  /**
   * Reads what this computer remembers, once. Only a file that is not there means that nothing is remembered. A file that
   * can't be read, or that holds no note, is another matter: this may well be the main computer it always was. `again`:
   * a file that could not be read is tried once more.
   */
  #readHere(again = false): Promise<Here> {
    const file = this.#hereFile;
    if (!file || !(this.#note === 'unread' || (again && this.#note === 'held'))) return Promise.resolve(this.#here);
    this.#reading ??= this.#readNote(file).finally(() => { this.#reading = null; });
    return this.#reading;
  }

  async #readNote(file: string): Promise<Here> {
    let text: string;
    for (let attempt = 1; ; attempt++) {
      try {
        text = await readFile(file, 'utf8');
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
        if (code === 'ENOENT') { this.#note = 'none'; return this.#here; }
        if (attempt < 3) { await new Promise((done) => { setTimeout(done, (this.#options.patience ?? 300) * attempt); }); continue; }
        if (this.#note !== 'held') this.#log(`What this computer remembers about its office could not be read (${code}). The door stays shut, the file is left as it is, and it is tried again.`);
        this.#note = 'held';
        return this.#here;
      }
    }
    let read: Here | null = null;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) read = parsed as Here;
    } catch { /* no note */ }
    if (read === null) {
      this.#note = 'damaged';
      this.#log('What this computer remembers about its office is lost: the file is empty or damaged.');
      return this.#here;
    }
    this.#note = 'read';
    {
      const machine = readMachineMark(read.machine);
      const marks = Array.isArray(read.networks) ? read.networks.filter((one) => typeof one?.net === 'string' && (one.gateway === null || typeof one.gateway === 'string')).map(({ net, gateway }) => ({ net, gateway })).slice(0, MOST_NETWORKS) : null;
      this.#here = {
        ...(Number.isInteger(read.port) && read.port! >= OFFICE_PORT && read.port! < OFFICE_PORT + 100 && { port: read.port }),
        keepAwake: read.keepAwake === true,
        lastAddresses: Array.isArray(read.lastAddresses) ? read.lastAddresses.filter((one) => typeof one === 'string').slice(0, 16) : [],
        computers: Array.isArray(read.computers) ? read.computers.filter((one) => typeof one?.name === 'string' && typeof one?.address === 'string' && typeof one?.lastSeenAt === 'string').slice(0, MOST_COMPUTERS) : [],
        ...(typeof read.cert === 'string' && { cert: read.cert }),
        ...(read.fromBackup === true && { fromBackup: true }),
        ...(read.renews === true && { renews: true }),
        ...(marks !== null && { networks: marks }),
        ...(tellsMachine(machine) && { machine }),
      };
    }
    return this.#here;
  }

  /**
   * Writes down what this computer remembers: first beside the note and onto the disk, then in its place, so that a power
   * cut leaves the old note or the new one. A note that could not be read is never written over, because what it holds is
   * not known here. `over`: an admin has decided at this computer what it is, so a note that is lost may be replaced.
   * False: it was not written, and the log says so when the disk refused.
   */
  async #saveHere(over = false): Promise<boolean> {
    if (this.#saveTimer) { clearTimeout(this.#saveTimer); this.#saveTimer = null; }
    const file = this.#hereFile;
    if (!file) return false;
    if (this.#note !== 'none' && this.#note !== 'read' && !(over && this.#note === 'damaged')) return false;
    for (let attempt = 1; ; attempt++) {
      try {
        const part = await open(`${file}.part`, 'w', 0o600);
        try {
          await part.writeFile(`${JSON.stringify(this.#here, null, 1)}\n`);
          await part.sync();
        } finally {
          await part.close();
        }
        await rename(`${file}.part`, file);
        this.#note = 'read';
        return true;
      } catch (error) {
        if (attempt < 3) { await new Promise((done) => { setTimeout(done, (this.#options.patience ?? 300) * attempt); }); continue; }
        this.#log(`What this computer remembers about its office could not be written down (${(error as NodeJS.ErrnoException).code ?? 'unknown'}).`);
        return false;
      }
    }
  }

  /** Somebody of the team has signed in and works through the door, at this computer of theirs. Written down now and then, not at every request. */
  #worked(address: string, name: string): void {
    if (this.#here.fromBackup) delete this.#here.fromBackup;
    const computers = this.#here.computers ?? [];
    const at = new Date(this.#now()).toISOString(), shown = cleanName(name) || 'A computer';
    const known = computers.find((one) => one.name === shown && one.address === address);
    if (known) known.lastSeenAt = at;
    else computers.unshift({ name: shown, address, lastSeenAt: at });
    this.#here.computers = computers.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, MOST_COMPUTERS);
    this.#saveTimer ??= setTimeout(() => { this.#saveTimer = null; void this.#saveHere(); }, 60_000).unref();
  }

  /**
   * Joins the office to the program that answers on this computer. Called once, before the program listens.
   * At the office door nothing answers that belongs to the desktop program of this computer alone.
   */
  attach(app: FastifyInstance): void {
    this.#handle = (req, res) => app.routing(req, res);
    app.addHook('onRequest', async (request) => {
      // The route that was found decides, not the address as it was written.
      const route = request.routeOptions.url;
      if (throughOffice(request.raw)) {
        if (route === '/api/shutdown') throw new Refusal(404, 'There is nothing at this address.');
        if (ONLY_HERE.has(`${request.method} ${route}`)) throw new Refusal(403, AT_THE_MAIN_COMPUTER);
        return;
      }
      // While a team works here, nothing may stand between this computer's own pages and the program either: a program that
      // passes requests on from elsewhere, such as a tunnel, would open the team to wherever it listens.
      if ((this.#wanted || this.#team.mode === 'office') && throughProxy(request.headers)) throw new Refusal(403, 'While a team works in this program, it answers only to this computer itself and to the computers of the team that reach it directly.');
    });
    /** What an answer says differently at the main computer itself and through the door. Null: nothing. */
    const told = (route: string | undefined, through: boolean, payload: object): object | null => {
      // The paths of an AI connection are those of the main computer, with the name of its Windows account. Another computer has its own.
      if (route === '/api/crm/ai' && through && 'command' in payload) return { ...payload, command: null };
      if (route === THIS_COMPUTER && through && 'ai' in payload) return { ...payload, ai: null };
      // The page of the office reads here whether it is shown at the main computer itself: only there an admin changes whom the door lets in.
      if (OFFICE_ANSWERS.test(route ?? '') && 'computerName' in payload && 'reachable' in payload) return { ...payload, atMainComputer: !through };
      return null;
    };
    app.addHook('preSerialization', async (request, _reply, payload) => {
      if (typeof payload !== 'object' || payload === null) return payload;
      const route = request.routeOptions.url;
      // The desktop program reads here whether to keep the computer awake and to stay open for the others. Only the full answer, which it alone gets, carries it.
      if (route === '/api/health' && !throughOffice(request.raw) && 'busy' in payload) return { ...payload, office: this.forDesktop() };
      return told(route, throughOffice(request.raw), payload) ?? payload;
    });
    // The answers of the pages arrive here as text that is ready to be sent. Only the few that are told differently are read again.
    app.addHook('onSend', async (request, reply, payload) => {
      const route = request.routeOptions.url;
      if (reply.statusCode !== 200 || !(route === '/api/crm/ai' || route === THIS_COMPUTER || OFFICE_ANSWERS.test(route ?? ''))) return payload;
      const text = typeof payload === 'string' ? payload : Buffer.isBuffer(payload) ? payload.toString('utf8') : null;
      if (text === null) return payload;
      let said: unknown = null;
      try { said = JSON.parse(text); } catch { /* no answer of this program */ }
      const other = typeof said === 'object' && said !== null ? told(route, throughOffice(request.raw), said) : null;
      return other === null ? payload : JSON.stringify(other);
    });
    // The list of computers holds those somebody has signed in at: a name alone, sent with the id of the team, proves nothing.
    app.addHook('onResponse', async (request, reply) => {
      if (throughOffice(request.raw) && reply.statusCode < 400 && request.routeOptions.url?.startsWith('/api/crm/')) this.#worked(plainAddress(request.raw.socket.remoteAddress), String(request.headers[COMPUTER_HEADER] ?? ''));
    });
  }

  /**
   * The certificate of this computer's door. Its fingerprint is written down before the door opens with it, in the data of
   * the team and in the note: a certificate that this computer has not written down is not its own (see `#open`), and
   * data that names another certificate is not this computer's (see `#judge`).
   */
  async #certificate(dataFolder: string): Promise<OfficeCertificate> {
    await this.#readHere();
    const patience = this.#options.patience ?? 300;
    const there = await presentCertificate(dataFolder, patience);
    const own = await officeCertificate(dataFolder, (message) => this.#log(message), patience);
    if (own.fingerprint !== this.#here.cert) {
      if (this.#here.cert !== undefined) this.#log('The certificate of this main computer was gone or could not be used. A new one was made: the other computers need a new text for joining.');
      const machine = await this.#machine();
      const { renews: _over, ...before } = this.#here;
      const named = await this.#mainComputer();
      // The data first. If the note named a certificate that the data doesn't, the next start would take this computer for a stranger, and everybody would join once more.
      const inData = await this.#keepMainComputer(own.fingerprint);
      this.#here = { ...before, cert: own.fingerprint, ...(tellsMachine(machine) && { machine }), computers: [], lastAddresses: [] };
      // A note that is lost is replaced here only when a team is turned on at this computer anew: at a start with a team, an admin is asked first (`#judge`).
      if (!inData || !(await this.#saveHere(true))) {
        // Nobody has seen this certificate. Without the note it would count as a stranger's at the next start.
        if (inData && named !== null) await this.#keepMainComputer(named);
        if (there === null) await forgetCertificate(dataFolder).catch(() => undefined);
        this.#here = { ...before, ...(_over && { renews: true }) };
        throw Object.assign(new Error('The certificate could not be written down.'), { code: 'NOT_WRITTEN' });
      }
    }
    return own;
  }

  /** The mark of this machine, read once while the program runs. Empty: it could not be read. `again`: it is read anew. */
  #machine(again = false): Promise<MachineMark> {
    if (again) this.#machineNow = null;
    this.#machineNow ??= (this.#options.machine ? this.#options.machine() : thisMachine(again)).catch(() => ({}));
    return this.#machineNow;
  }

  /** The main computer of the team as the data names it, by the fingerprint of its certificate. Null: the data names none. */
  async #mainComputer(): Promise<string | null> {
    try {
      const { rows: [table] } = await this.#options.db.query<{ there: boolean }>("SELECT to_regclass('team_settings') IS NOT NULL AS there");
      if (!table?.there) return null;
      const { rows: [row] } = await this.#options.db.query<{ value: unknown }>('SELECT value FROM team_settings WHERE key = $1', [MAIN_COMPUTER]);
      return typeof row?.value === 'string' ? row.value : null;
    } catch {
      return null;
    }
  }

  /**
   * Writes into the data of the team which computer is its main computer now. Data that goes to another computer in a backup
   * still names this one. False: it could not be written. Data without a place for it names no main computer at all.
   */
  async #keepMainComputer(fingerprint: string): Promise<boolean> {
    try {
      const { rows: [table] } = await this.#options.db.query<{ there: boolean }>("SELECT to_regclass('team_settings') IS NOT NULL AS there");
      if (table?.there) await this.#options.db.query('INSERT INTO team_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [MAIN_COMPUTER, JSON.stringify(fingerprint)]);
      return true;
    } catch (error) {
      this.#log(`The main computer could not be written into the data of the team (${(error as Error).message}).`);
      return false;
    }
  }

  /**
   * Before a door opens for a team: did its data begin on this computer? If not, or if nobody can know, an admin is asked
   * first. A copy of the data folder brings the note and the certificate along, so the note also names its machine, and
   * the data names its main computer. `start`: the team is on in the data at the start of the program. `now`: it is
   * turned on while the program runs, which is also how a team begins. `again`: a mark of the machine that could not be
   * read before is read once more.
   */
  async #judge(dataFolder: string, how: 'start' | 'now' | 'again'): Promise<void> {
    // The moment a team is turned on at this computer for the first time: an admin sits here, in the office.
    const begins = (): void => { if (this.#here.networks === undefined) this.#learn = true; };
    if (this.#note === 'damaged') {
      if ((await presentCertificate(dataFolder, this.#options.patience ?? 300)) !== null) {
        this.#asksSame = 'lost';
        this.#log('What this computer remembered about its office is lost, and a certificate is there. The door for other computers stays shut until an admin says here whether this is still the main computer it always was.');
      } else if (how === 'now') begins();
      else {
        this.#foreign = true;
        this.#log('What this computer remembered about its office is lost, and its certificate is gone too. The door for other computers stays shut until an admin says here that this is the main computer now.');
      }
      return;
    }
    const { cert } = this.#here;
    if (cert === undefined) {
      if (how === 'now') { begins(); return; }
      // An admin gave up the certificate at this computer, and the new one could not be written down then: it is made now.
      if (this.#here.renews && sameMachine(this.#here.machine ?? {}, await this.#machine()) !== false) return;
      // The team is on in the data, but this computer has never opened a door for it: the data came from another computer.
      this.#foreign = true;
      this.#log('The data of this team did not begin on this computer. The door for other computers stays shut until an admin says here that this is the main computer now.');
      return;
    }
    const kept = this.#here.machine ?? {}, now = await this.#machine(how === 'again');
    // The note knows a kind of mark that could not be read now, as in the first minutes of a system that still sets itself up: it is read again.
    const missing = (kept.hardware !== undefined && now.hardware === undefined) || (kept.system !== undefined && now.system === undefined);
    this.#machineAt = missing && this.#machineReads < MOST_MACHINE_READS ? Date.now() + READ_MACHINE_AGAIN_MS * 2 ** this.#machineReads : 0;
    if (missing) this.#machineReads += 1;
    const same = sameMachine(kept, now);
    if (same === false) {
      this.#asksSame = null;
      this.#machineAt = 0;
      this.#foreign = true;
      this.#log('The data folder of this team was copied here from another computer. The door for other computers stays shut until an admin says here that this is the main computer now.');
      return;
    }
    // The note names a machine, and nothing tells whether this is the one: a person who sits here knows.
    if (same === null && tellsMachine(kept)) {
      if (this.#asksSame !== 'unsure') this.#log('The id of this computer could not be read, and none of the network cards it knows is in use. The door for other computers stays shut until an admin says here whether this is still the main computer it always was.');
      this.#asksSame = 'unsure';
      return;
    }
    if (this.#asksSame === 'unsure') {
      this.#asksSame = null;
      this.#log('The id of this computer could be read now: it is the main computer it always was.');
    }
    const main = await this.#mainComputer();
    if (main !== null && main !== cert) {
      this.#machineAt = 0;
      this.#foreign = true;
      this.#log('The data of this team names another computer as its main computer. The door for other computers stays shut until an admin says here that this is the main computer now.');
      return;
    }
    // What a mark could not tell before is learned from now on, and so is a network card that is new.
    const machine = learnedMachine(kept, now);
    if (!sameMark(machine, kept)) {
      this.#here = { ...this.#here, machine };
      await this.#saveHere();
    }
    if (main === null) await this.#keepMainComputer(cert);
  }

  /** At the start of the program: the door opens again when the team is on and an admin can sign in. Then the office watches its network. */
  async start(): Promise<void> {
    // From the first moment, before anything is read: no text for joining goes out until it is known whose data this is.
    this.#toJudge = 'start';
    let mode: TeamMode | null = null;
    try {
      await this.#readHere();
      this.#team = await teamState(this.#options.db);
      ({ mode } = this.#team);
      if (mode === 'office') {
        if (!this.canTurnOn) this.#log(NOT_INSTALLED);
        else if (!(await (this.#options.ready ?? adminIsReady)(this.#options.db))) this.#log('Team mode is on, but no admin has finished setting up the sign-in: the door for other computers stays shut.');
        else {
          this.#wanted = true;
          this.#turnedOff = false;
          await this.#again(true);
        }
      }
    } finally {
      // One person works here: there is no team whose data could be a stranger's. A team that is turned on later is judged
      // then (see `opened`). A team that is on in the data stays to be judged, also while no admin can sign in yet.
      if (mode === 'solo') this.#toJudge = null;
      this.#begun = true;
    }
    this.#lastTick = this.#lastBeat = Date.now();
    this.#watch = setInterval(() => { void this.watch().catch(() => undefined); }, 10_000);
    this.#watch.unref();
    // A computer that wakes is looked at within two seconds, not at the next turn of the watch: its door shuts before it has said a word in a strange network.
    this.#beat = setInterval(() => {
      const before = this.#lastBeat;
      this.#lastBeat = Date.now();
      if (this.#lastBeat - before > 40_000) void this.watch().catch(() => undefined);
    }, 2000);
    this.#beat.unref();
  }

  /**
   * Every few seconds: new addresses, a computer that slept, a team that was turned off elsewhere, and what the system says
   * about its networks. That is asked at once when an address changes or the computer wakes, every minute while the door
   * is open, and every half minute while something is still being found out. Windows is asked by a program that takes some
   * seconds of the processor: while its door is shut for a reason that only a person can change, it is asked every five
   * minutes, and at once when the page of the office is opened or "Look Again" is pressed.
   */
  async watch(): Promise<void> {
    const before = this.#lastTick, now = Date.now();
    this.#lastTick = now;
    if (!this.#wanted) return;
    const slept = now - before > 40_000;
    // A computer that slept may have woken anywhere, with the same address as in the office: the door shuts first, before anything is asked, until its network is known again.
    if (slept) { this.#learn = false; this.#said.clear(); await this.#door?.close(); }
    this.#team = await teamState(this.#options.db);
    if (this.#team.mode !== 'office') { await this.closed(); return; }
    const readAgain = this.#machineAt !== 0 && now >= this.#machineAt;
    if (this.#foreign || this.#asksSame) {
      // Only a person can answer. A mark of the machine that could not be read is still read again: it may answer by itself.
      if (this.#asksSame === 'unsure' && readAgain) await this.#again(false);
      return;
    }
    const moved = addressesChanged(this.#own, officeAddresses(this.#options.interfaces?.()));
    const findingOut = this.#missed > 0 || this.#doubts > 0 || this.#unnamed.length > 0 || this.#learn || this.#said.size > 0 || this.#toJudge !== null || this.#note === 'held';
    const every = findingOut ? 30_000 : this.#door?.port != null ? 60_000 : this.#windows !== null ? 300_000 : 30_000;
    if (slept || moved || readAgain || now - this.#askedAt >= every) await this.#again(slept || moved);
  }

  /** The team is on, and an admin can sign in with both steps: the door opens. A door that is open stays as it is, with every request that is under way. */
  async opened(): Promise<void> {
    if (!this.canTurnOn) return;
    this.#turnedOff = false;
    if (this.#wanted && this.#door?.port) return;
    await this.#readHere();
    // Whoever turns a team on gets the same judgement as a start with a team: the data folder may have come from another
    // computer while the team was off, with its note and its certificate. A team that begins here has neither.
    if (!this.#wanted && !this.#foreign && !this.#asksSame && this.#toJudge === null) this.#toJudge = 'now';
    this.#wanted = true;
    await this.#again(true);
  }

  /** Closes the door at once and ends every connection through it. Nothing is waited for: a question to the system that is under way is given up. */
  async closed(): Promise<void> {
    this.#turnedOff = this.#wanted || this.#turnedOff;
    this.#wanted = false;
    this.#openedAt = null;
    this.#asking?.abort();
    await this.#door?.close();
  }

  /** Until every look that was begun has come to its end. */
  async settled(): Promise<void> {
    while (this.#looking > 0) await this.#turn.catch(() => undefined);
  }

  #again(anew: boolean): Promise<void> {
    this.#looking += 1;
    this.#turn = this.#turn.catch(() => undefined).then(() => this.#open(anew)).finally(() => { this.#looking -= 1; });
    return this.#turn;
  }

  /** What the firewall of Windows did, at its last answer, to keep the others out of the networks the door is open on. Undefined: nothing, or nothing is known. */
  #wall(): Exclude<Firewall, 'lets-in' | 'unknown'> | undefined {
    if (this.#windows === null || !this.#answer) return undefined;
    const at = this.#door?.port != null && this.#door.addresses.length > 0 ? this.#door.addresses : this.#own;
    const walls = at.map((own) => kindOf(this.#answer!, own.name)).filter((kind) => kind === 'private' || kind === 'domain').map((kind) => firewallFor(this.#answer!, kind));
    // A firewall that could not be asked says nothing either way.
    for (const wall of walls.includes('lets-in') ? [] : walls) if (wall !== 'lets-in' && wall !== 'unknown') return wall;
    return undefined;
  }

  /**
   * Asks Windows, the firewall only now and then: it is the slow part. What it said last about the firewall is kept meanwhile.
   * While the firewall keeps the others out, it is asked at every look: the person is putting it right, and the page says so at once.
   */
  async #askWindows(): Promise<WindowsAnswer | null> {
    const firewall = this.#answer === null || Date.now() - this.#firewallAt > 600_000 || (this.#wall() !== undefined && !this.#cameThrough);
    this.#asking = new AbortController();
    const answer = await this.#windows!({ firewall, signal: this.#asking.signal }).catch(() => null);
    this.#asking = null;
    if (answer === null) return null;
    if (firewall) { this.#firewallAt = Date.now(); return answer; }
    return { ...answer, rules: this.#answer!.rules, profiles: this.#answer!.profiles, firewallRead: this.#answer!.firewallRead ?? true };
  }

  /** Looks at the network and opens the door on what is allowed. `anew`: also when the addresses are the same, as after sleeping. */
  async #open(anew: boolean): Promise<void> {
    this.#trouble = null;
    if (!this.#wanted) { await this.#door?.close(); return; }
    const { db, dataFolder } = this.#options;
    await this.#readHere(true);
    this.#team = await teamState(db);
    const { teamId, mode } = this.#team;
    if (mode !== 'office' || !teamId || !dataFolder) {
      await this.#door?.close();
      this.#trouble = NOT_WHOLLY_ON;
      return;
    }
    // A note that can't be read says nothing: not that this is the main computer, and not that it is another one.
    if (this.#note === 'held') {
      await this.#door?.close();
      this.#trouble = NOTE_HELD;
      this.#askedAt = Date.now();
      return;
    }
    // A certificate that this computer has not written down came with the data from another computer, in a backup. It is
    // never used here: two computers with the same certificate would both be the main computer for everybody who joined,
    // and their work would go to whichever of the two answers.
    try {
      const again = this.#machineAt !== 0 && Date.now() >= this.#machineAt && !this.#foreign && this.#asksSame !== 'lost' && this.#note === 'read' && this.#here.cert !== undefined;
      const how = this.#toJudge ?? (again ? 'again' : null);
      if (how !== null) {
        await this.#judge(dataFolder, how);
        this.#toJudge = null;
      }
      const there = this.#asksSame === 'lost' ? null : await presentCertificate(dataFolder, this.#options.patience ?? 300);
      if (there !== null && there.fingerprint !== this.#here.cert) { this.#foreign = true; this.#asksSame = null; }
    } catch (error) {
      await this.#door?.close();
      this.#trouble = CERTIFICATE_TROUBLE;
      this.#log(`The certificate could not be read (${(error as NodeJS.ErrnoException).code ?? 'unknown'}). The door stays shut, and the file is left as it is.`);
      return;
    }
    // A program whose pages are not joined to the office has no door to open. Whose data it holds is judged all the same: its text for joining depends on it.
    if (!this.#handle) {
      await this.#door?.close();
      this.#trouble = NOT_WHOLLY_ON;
      return;
    }
    // While an admin is asked what this computer is, the door stays shut. The network is still looked at: the question names it.
    const asks = this.#foreign || this.#asksSame !== null;
    if (asks) await this.#door?.close();

    const table = this.#options.interfaces?.();
    const seen = officeAddresses(table);
    let own = seen, allowed = seen, routers: Routers | null;
    if (this.#windows !== null) {
      // Until Windows has answered, the door stays shut on addresses it was not asked about.
      if (this.#door && addressesChanged(this.#own, seen)) await this.#door.close();
      const answer = await this.#askWindows();
      this.#askedAt = Date.now();
      if (!this.#wanted) { await this.#door?.close(); return; }
      if (answer === null) {
        this.#missed += 1;
        // One missing answer is a busy moment: a door whose addresses are the same stays as it is, and Windows is asked again soon. The second in a row shuts it.
        if (this.#missed < 2 && this.#door?.port && !addressesChanged(this.#own, seen)) return;
        this.#answer = null;
      } else {
        this.#missed = 0;
        this.#answer = answer;
      }
      own = officeAddresses(table, this.#answer?.cards);
      ({ allowed, inPublic: this.#inPublic, unnamed: this.#unnamed } = allowedByWindows(own, this.#answer));
      routers = this.#answer ? routersByWindows(this.#answer) : null;
    } else {
      this.#inPublic = [];
      this.#unnamed = [];
      routers = await (this.#options.routers ?? ((mine) => routersOf(mine, { platform: this.#platform })))(own).catch(() => null);
      this.#askedAt = Date.now();
      if (!this.#wanted) { await this.#door?.close(); return; }
    }
    this.#connected = seen.length > 0 || isConnected(table, this.#answer?.cards);
    const unchanged = !addressesChanged(this.#own, seen);
    this.#own = seen;

    // Only in a network that an admin has called the office. The first one is the one the team is turned on in.
    const marked = allowed.map((one) => ({ own: one, range: rangeOf(one), mark: markOf(one, routers) }));
    if (asks) {
      // What the answer can take as the office: with a note that stays, each network it does not know yet; else each one.
      const stays = this.#foreign ? [] : this.#here.networks ?? [];
      this.#elsewhere = marked.filter(({ mark }) => mark === null || !stays.some((k) => sameNetwork(k, mark)));
      return;
    }
    // While Windows calls every network here public, or has not named it yet, the admin is still putting that right: the office is what comes then.
    if (this.#learn && (this.#windows === null || this.#answer !== null) && !(marked.length === 0 && (this.#inPublic.length > 0 || this.#unnamed.length > 0))) {
      this.#learn = false;
      for (const { own: one, range } of marked) this.#said.add(spot(one.name, one.address, range));
      if (this.#here.networks === undefined) {
        this.#here = { ...this.#here, networks: [] };
        if (!marked.some(({ mark }) => mark !== null)) await this.#saveHere();
      }
    }
    // What an admin has just called the office is written down as soon as its router is seen: a network is never remembered
    // by a moment in which its router could not be seen. It is forgotten when that card no longer has that address.
    for (const one of this.#said) if (!seen.some((own) => spot(own.name, own.address, rangeOf(own)) === one)) this.#said.delete(one);
    const named = marked.filter(({ own: one, range, mark }) => mark !== null && this.#said.has(spot(one.name, one.address, range)));
    if (named.length > 0) {
      for (const { own: one, range } of named) this.#said.delete(spot(one.name, one.address, range));
      this.#here = { ...this.#here, networks: this.#marks([...named.map(({ mark }) => mark!), ...(this.#here.networks ?? [])]) };
      await this.#saveHere();
      this.#log('This network is remembered as the network of the office. In another one the door stays shut until an admin opens it there.');
    }
    // A computer that was never told its office network has none: an admin says where it is.
    const known = this.#here.networks ?? [];
    this.#elsewhere = [];
    {
      const openOn = (one: OwnAddress): boolean => this.#door?.port != null && this.#door.addresses.some((open) => open.name === one.name && open.address === one.address);
      // In the office: a network that is written down, one an admin has just called so, and, while the system can't be asked
      // for its routers at all, an address the door is open on. Such a moment keeps an open door open; it never opens a shut one.
      const inOffice = marked.filter(({ own: one, range, mark }) => (mark !== null ? known.some((k) => sameNetwork(k, mark)) : this.#said.has(spot(one.name, one.address, range)) || (routers === null && openOn(one))));
      let others = marked.filter((one) => !inOffice.includes(one));
      // A router that can't be seen for a moment, in the range of the office: as with Windows, the first time changes nothing.
      const unseen = routers === null ? [] : others.filter(({ own: one, range, mark }) => (mark === null || mark.gateway === null) && known.some((k) => k.net === range) && openOn(one));
      if (unseen.length > 0 && unchanged && !anew && this.#doubts < 1) {
        this.#doubts += 1;
        others = others.filter((one) => !unseen.includes(one));
        inOffice.push(...unseen);
      } else if (unseen.length === 0) this.#doubts = 0;
      allowed = marked.filter((one) => inOffice.includes(one)).map((one) => one.own);
      this.#elsewhere = others;
    }

    if (!anew && this.#door?.port && !addressesChanged([...this.#askedFor], allowed)) return;
    let pem: string;
    try {
      ({ pem } = await this.#certificate(dataFolder));
    } catch (error) {
      await this.#door?.close();
      this.#trouble = CERTIFICATE_TROUBLE;
      this.#log(`The certificate could not be made, read or written down (${(error as NodeJS.ErrnoException).code ?? 'unknown'}).`);
      return;
    }
    await this.#door?.close();
    this.#door = (this.#options.door ?? ((options) => new OfficeDoor(options)))({
      pem, teamId, handle: this.#handle, seen: () => { this.#cameThrough = true; },
      hello: () => ({ ok: true, app: 'sales-suite', version: VERSION, name: this.#computerName, at: this.#door?.addresses.map((one) => one.address) ?? [], port: this.#door?.port ?? OFFICE_PORT }),
    });
    if (!this.#wanted) return;
    this.#askedFor = allowed;
    const port = await this.#door.open(allowed, this.#here.port ?? OFFICE_PORT);
    if (!this.#wanted) { await this.#door.close(); return; }
    this.#cameThrough = false;
    this.#openedAt = port === null ? null : this.#now();
    if (port === null) {
      if (allowed.length > 0) this.#trouble = `Sales Suite could not open its door for the other computers: other programs use the ports ${OFFICE_PORT} to ${OFFICE_PORT + 10}. Close them, then press Look Again.`;
      return;
    }
    this.#log(`The door for other computers is open on ${this.#door.addresses.length} address${this.#door.addresses.length === 1 ? '' : 'es'}, port ${port}`);
    const at = this.#door.addresses.map((one) => one.address);
    if (this.#here.port !== port || this.#here.lastAddresses?.join() !== at.join()) {
      this.#here = { ...this.#here, port, lastAddresses: at };
      await this.#saveHere();
    }
  }

  /** Marks of networks without doubles, the newest first, and not more than a computer ever needs. */
  #marks(marks: readonly NetworkMark[]): NetworkMark[] {
    return marks.filter((one, at) => marks.findIndex((other) => sameNetwork(one, other)) === at).slice(0, MOST_NETWORKS);
  }

  /** The question whether this is the main computer it always was, with its reason. */
  #sameAsk(): string { return this.#asksSame === 'unsure' ? SAME_COMPUTER_UNSURE : SAME_COMPUTER_ASK; }

  /** Can the others get in, and if not, what is missing: one plain sentence. */
  #reach(): { readonly reachable: boolean; readonly problem: string | null } {
    const open = this.#door?.port != null && this.#door.addresses.length > 0;
    if (this.#team.mode === 'office' && !this.canTurnOn) return { reachable: false, problem: NOT_INSTALLED };
    if (this.#foreign) return { reachable: false, problem: FROM_BACKUP_ASK };
    if (this.#asksSame) return { reachable: false, problem: this.#sameAsk() };
    if (!this.#wanted) return { reachable: false, problem: this.#turnedOff ? 'The door for other computers was shut when team mode was being turned off. Turn team mode off once more, or start Sales Suite again.' : NO_ADMIN_YET };
    if (this.#trouble) return { reachable: false, problem: this.#trouble };
    // The only real proof: somebody came through since the door was opened here.
    if (open && this.#cameThrough) return { reachable: true, problem: null };
    if (!open) {
      // Until the first look has come to its end, none of the reasons below is known.
      if (this.#toJudge !== null || this.#askedAt === 0) return { reachable: false, problem: STILL_STARTING };
      if (this.#windows !== null && !this.#answer) return { reachable: false, problem: WINDOWS_WORDS['no-answer'] };
      if (this.#inPublic.length > 0) return { reachable: false, problem: WINDOWS_WORDS.public };
      if (this.#elsewhere.length > 0) return { reachable: false, problem: this.#elsewhere.every(({ mark }) => mark === null) ? ROUTER_NOT_SEEN : OTHER_NETWORK };
      if (this.#unnamed.length > 0) return { reachable: false, problem: WINDOWS_WORDS.unnamed };
      return { reachable: false, problem: this.#connected ? NO_OFFICE_ADDRESS : NOT_CONNECTED };
    }
    const wall = this.#wall();
    if (wall !== undefined) return { reachable: false, problem: WINDOWS_WORDS[wall] };
    if (this.#here.fromBackup) return { reachable: true, problem: FROM_BACKUP };
    const quiet = this.#openedAt !== null && this.#now() - this.#openedAt > NOBODY_YET_AFTER_MS && (this.#here.computers ?? []).length === 0;
    return { reachable: true, problem: quiet ? 'Nobody has reached this computer yet. If another security program is installed here, allow Sales Suite there.' : null };
  }

  /**
   * For the page of the team. It answers at once with what is known. When that is more than a moment old, the network is
   * looked at again meanwhile, and `looking` says so: the page asks once more.
   */
  async view(): Promise<OfficeView> {
    await this.#readHere();
    this.#team = await teamState(this.#options.db);
    const { mode } = this.#team;
    const backup = await this.#options.backup();
    const nothing = { waits: null, otherNetwork: false, otherNetworks: [], looking: false, firewallHint: null } as const;
    if (mode === 'server') return { mode, canTurnOn: false, computerName: this.#computerName, reachable: true, problem: null, keepAwake: false, backup, computers: [], ...nothing };
    if (mode === 'solo') return { mode, canTurnOn: this.canTurnOn, computerName: this.#computerName, reachable: false, problem: null, keepAwake: this.#here.keepAwake === true, backup, computers: [], ...nothing, firewallHint: this.canTurnOn ? firewallHint(this.#platform) : null };
    // Also while an admin is asked what this computer is: the question names the networks it is in at this moment.
    if (this.#wanted && this.#looking === 0 && Date.now() - this.#askedAt > 5000) void this.#again(false).catch(() => undefined);
    const computers = [...(this.#here.computers ?? [])];
    const open = this.#door?.port != null && this.#door.addresses.length > 0;
    const elsewhere = this.#wanted ? this.#elsewhere : [];
    return {
      mode, canTurnOn: this.canTurnOn, computerName: this.#computerName, ...this.#reach(), keepAwake: this.#here.keepAwake === true, backup, computers,
      waits: this.#foreign ? 'main-computer' : this.#asksSame ? 'same-computer' : !open && elsewhere.length > 0 ? 'network' : null,
      otherNetwork: elsewhere.length > 0,
      otherNetworks: elsewhere.map(({ own, range }) => ({ card: own.name, range, address: own.address })),
      looking: this.#looking > 0,
      firewallHint: this.canTurnOn && !this.#cameThrough && computers.length === 0 ? firewallHint(this.#platform) : null,
    };
  }

  /** Whether this computer stays awake for the others. It is said only when it is written down: a note that can't be read is not written over. */
  async setKeepAwake(on: boolean): Promise<void> {
    await this.#readHere(true);
    const before = this.#here;
    this.#here = { ...this.#here, keepAwake: on };
    // A note that is lost holds nothing to keep for one person without a team. With a team, an admin is asked first what this computer is.
    const { mode } = await teamState(this.#options.db);
    if ((await this.#saveHere(mode !== 'office')) || !this.#hereFile) return;
    this.#here = before;
    throw new Refusal(503, this.#note === 'held' ? NOTE_HELD : this.#asksSame ? this.#sameAsk() : this.#foreign ? FROM_BACKUP_ASK : NOTE_NOT_WRITTEN);
  }

  /** What the desktop program of this computer needs to know: whether others depend on it, and whether to keep the computer awake. */
  forDesktop(): { readonly on: boolean; readonly keepAwake: boolean; readonly others: number } {
    const lately = this.#now() - 120_000;
    return {
      on: this.#wanted && this.#team.mode === 'office', keepAwake: this.#wanted && this.#team.mode === 'office' && this.#here.keepAwake === true,
      others: this.#door?.port != null ? (this.#here.computers ?? []).filter((one) => Date.parse(one.lastSeenAt) >= lately).length : 0,
    };
  }

  /**
   * The text for "Join a team". With the token of an invitation it is for a new person; without, for one more
   * computer of somebody who can sign in already.
   */
  async joinText(token: string | null): Promise<string> {
    const { dataFolder, db } = this.#options;
    await this.#readHere();
    const { mode, teamId } = await teamState(db);
    if (mode !== 'office' || !teamId || !dataFolder) throw new Refusal(409, 'This text is only for a team in an office, on its main computer.');
    if (this.#foreign || this.#asksSame || !this.canTurnOn) throw new Refusal(409, !this.canTurnOn ? NOT_INSTALLED : this.#asksSame ? this.#sameAsk() : FROM_BACKUP_ASK);
    // Before it is known whose data this is, no text is given out: it would carry a certificate that may be another computer's.
    if (this.#note === 'held') throw new Refusal(503, NOTE_HELD);
    // It is judged when the door opens: in the first moments of a start, or as soon as an admin can sign in with both steps.
    if (this.#toJudge !== null) throw this.#wanted || !this.#begun ? new Refusal(503, STILL_STARTING) : new Refusal(409, NO_ADMIN_YET);
    let cert: string;
    try {
      const there = await presentCertificate(dataFolder, this.#options.patience ?? 300);
      if (there !== null && there.fingerprint !== this.#here.cert) { this.#foreign = true; throw new Refusal(409, FROM_BACKUP_ASK); }
      ({ cert } = await this.#certificate(dataFolder));
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw new Refusal(503, CERTIFICATE_TROUBLE);
    }
    const open = this.#door?.addresses.map((one) => one.address) ?? [];
    const at = (open.length > 0 ? open : this.#here.lastAddresses ?? []).slice(0, 16);
    return toText({ v: 1, id: teamId, cert, at, name: this.#computerName, port: this.#door?.port ?? this.#here.port ?? OFFICE_PORT, program: VERSION, ...(token !== null && { once: token }) });
  }

  /**
   * The networks that an answer about this computer takes as the office with it: those the question named, as far as
   * this computer was seen in them at its last look. Whatever else it is in waits for a question of its own.
   */
  #takes(shown: readonly ShownNetwork[]): Set<string> {
    const waiting = new Set(this.#elsewhere.map(({ own, range }) => spot(own.name, own.address, range)));
    return new Set(shown.map(({ card, address, range }) => spot(card, address, range)).filter((one) => waiting.has(one)));
  }

  /**
   * An admin at this computer says: this is the main computer of the team now. For data that came from another computer,
   * in a backup. This computer makes a certificate of its own, so nobody who joined the old one comes here by itself:
   * everybody joins again with a new text. `shown`: the networks the question named, which are the office from now on;
   * no other network is taken. False: there was nothing to say.
   */
  async confirmHere(shown: readonly ShownNetwork[] = []): Promise<boolean> {
    const { dataFolder } = this.#options;
    await this.#readHere();
    if ((!this.#foreign && !this.#asksSame) || !dataFolder || !this.canTurnOn) return false;
    await this.#door?.close();
    await this.#turn.catch(() => undefined);
    const takes = this.#takes(shown);
    await forgetCertificate(dataFolder);
    const machine = await this.#machine();
    // No network of the computer the data came from is kept, and none is learned by itself.
    this.#here = { ...(this.#here.keepAwake && { keepAwake: true }), computers: [], lastAddresses: [], networks: [], fromBackup: true, renews: true, ...(tellsMachine(machine) && { machine }) };
    if (!(await this.#saveHere(true))) throw new Refusal(503, CERTIFICATE_TROUBLE);
    this.#foreign = false;
    this.#asksSame = null;
    this.#machineAt = 0;
    this.#learn = false;
    this.#said = takes;
    this.#wanted = true;
    this.#turnedOff = false;
    await this.#again(true);
    return true;
  }

  /**
   * An admin at this computer says: this is the main computer it always was, though its note is lost or its machine can't
   * be compared. The certificate stays, so everybody who joined still gets in. `shown`: the networks the question
   * named, which are the office from now on; no other network is taken. False: there was nothing to say.
   */
  async confirmSame(shown: readonly ShownNetwork[] = []): Promise<boolean> {
    const { dataFolder } = this.#options;
    await this.#readHere();
    if (!this.#asksSame || !dataFolder || !this.canTurnOn) return false;
    await this.#turn.catch(() => undefined);
    if (!this.#asksSame) return false;
    const lost = this.#asksSame === 'lost';
    let fingerprint: string | null;
    try {
      fingerprint = (await presentCertificate(dataFolder, this.#options.patience ?? 300))?.fingerprint ?? null;
    } catch {
      throw new Refusal(503, CERTIFICATE_TROUBLE);
    }
    // The data itself names its main computer. A certificate that is not that computer's is never kept, whatever is said.
    const main = await this.#mainComputer();
    if (fingerprint === null || (main !== null && main !== fingerprint) || (!lost && fingerprint !== this.#here.cert)) {
      this.#asksSame = null;
      this.#machineAt = 0;
      this.#foreign = true;
      throw new Refusal(409, FROM_BACKUP_ASK);
    }
    const takes = this.#takes(shown);
    const before = this.#here, now = await this.#machine();
    // A note that is there stays as it is, with its networks: only the machine is written anew, as far as it can be read.
    const machine = lost ? now : learnedMachine(before.machine ?? {}, now);
    this.#here = lost ? { cert: fingerprint, ...(tellsMachine(machine) && { machine }), computers: [], lastAddresses: [], networks: [] } : { ...before, machine };
    if (!(await this.#saveHere(true))) { this.#here = before; throw new Refusal(503, NOTE_NOT_WRITTEN); }
    if (main === null) await this.#keepMainComputer(fingerprint);
    this.#log('An admin said that this is still the main computer it always was. Its certificate stays as it is.');
    this.#asksSame = null;
    this.#learn = false;
    this.#said = takes;
    this.#wanted = true;
    this.#turnedOff = false;
    await this.#again(true);
    return true;
  }

  /**
   * An admin at this computer says: this network is a network of our office too. One network at a time, as the page
   * shows it: by its card, this computer's address there and the range of addresses. A yes never counts for a second
   * network: when what was said fits more than one, nothing is taken. False: there was nothing to say.
   */
  async confirmNetwork(which: Partial<ShownNetwork> = {}): Promise<boolean> {
    await this.#readHere();
    await this.settled();
    if (this.#elsewhere.length === 0 || this.#foreign || this.#asksSame) return false;
    const meant = this.#elsewhere.filter(({ own, range }) => (which.range === undefined || range === which.range) && (which.card === undefined || own.name === which.card) && (which.address === undefined || own.address === which.address));
    if (meant.length === 0) return false;
    if (meant.length > 1) throw new Refusal(409, 'This computer is in more than one network that waits for your word. Say which one is a network of your office.');
    const { own, range, mark } = meant[0]!;
    // Where the router can't be seen now, the admin's word opens the door for the moment, and the network is written down when it is seen.
    if (mark === null) this.#said.add(spot(own.name, own.address, range));
    else {
      this.#here = { ...this.#here, networks: this.#marks([mark, ...(this.#here.networks ?? [])]) };
      if (!(await this.#saveHere())) throw new Refusal(503, NOTE_NOT_WRITTEN);
    }
    await this.#again(true);
    return true;
  }

  /**
   * A new connection: a new certificate and a new id of the team. No computer that joined before gets in, or even finds
   * the sign-in, until it has left and joined again with a new text. For when the old ones may be in wrong hands: a backup
   * was lost, which holds the key, or a computer that had joined was stolen.
   */
  async newConnection(teamId: string): Promise<void> {
    const { dataFolder, db } = this.#options;
    await this.#readHere();
    const { mode } = await teamState(db);
    if (mode !== 'office' || !dataFolder || !this.canTurnOn) throw new Refusal(409, 'A new connection is made for a team in an office, on its main computer.');
    if (this.#note === 'held') throw new Refusal(503, NOTE_HELD);
    // Shut at once, for everybody.
    await this.#door?.close();
    this.#looking += 1;
    this.#turn = this.#turn.catch(() => undefined).then(async () => {
      await this.#door?.close();
      await forgetCertificate(dataFolder);
      await db.query('UPDATE team_state SET team_id = $1', [teamId]);
      const { cert: _old, fromBackup: _was, ...kept } = this.#here;
      this.#here = { ...kept, computers: [], lastAddresses: [], renews: true };
      await this.#saveHere(true);
      this.#foreign = false;
      this.#asksSame = null;
      this.#toJudge = null;
    }).finally(() => { this.#looking -= 1; });
    await this.#turn;
    if (this.#wanted) await this.#again(true);
  }

  /**
   * At the end of the program: the door closes first, and nothing is waited for. What this computer still has to write down about
   * its office is written now. A program that remembers nothing new writes nothing: the data folder of one person without a team
   * gets no file about an office.
   */
  async stop(): Promise<void> {
    if (this.#watch) clearInterval(this.#watch);
    if (this.#beat) clearInterval(this.#beat);
    this.#watch = this.#beat = null;
    await this.closed();
    if (this.#saveTimer) await this.#saveHere();
  }
}
