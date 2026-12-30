import { createHash } from 'node:crypto';
import { createPlatform, type Db, type DesignRef, type Platform, type RunContext, type UserContext } from '@sales-suite/platform';
import { createAutomationEngine, type AutomationEngine } from '@sales-suite/platform/automation';
import { migrate, migratePlatform, NewerData, type ClosableDatabase } from '@sales-suite/platform/db';
import { createImportExport, type FileStore, type ImportExport } from '@sales-suite/platform/import-export';
import { createReportEngine, type ReportEngine } from '@sales-suite/platform/reports';
import { BUILD_USER, labelTexts, loadSeed, readSeed, type SeedFile, type SeedResult } from '../../seed/index.js';
import { campaignMembers } from '../campaigns/member-hook.js';
import { EXPORT_SETTING } from '../data/export-schedule.js';
import { FULL_TABLES } from '../data/full-tables.js';
import { objectTraces } from '../data/object-traces.js';
import { exportSources } from '../data/sources.js';
import { Backups } from '../backup/daily.js';
import type { Storage } from '../files/storage.js';
import { flowActions } from '../flows/actions.js';
import { withNotesOnSeveral } from '../notes/on-several.js';
import { noteRules } from '../notes/save-hook.js';
import { Office, type OfficeOptions } from '../office/office.js';
import { TeamTools } from '../team/sign-in.js';
import type { PasswordOptions } from '../team/sign-in-password.js';
import { AiAsks } from './ai-asks.js';
import { AiBrake } from './ai-brake.js';
import { Background } from './background.js';
import { Changes } from './changes.js';
import { cleanRichText } from './clean-html.js';
import { ownerGuard } from './guards.js';
import { salesMigrations } from './migrations.js';
import { noticeOfWork } from './notices.js';
import { keepSetting, ownSettings } from './own-settings.js';
import { askFirst } from './run-question.js';
import { makeSample } from './sample.js';
import { Gate } from '../team/gate.js';
import { mayAnywhere, rightsOn, stampOf } from '../team/rights.js';
import { SYSTEM_USER, Users } from './users.js';
import { VERSION } from '../version.js';

/** The running program: the engines, joined with the program's own rules. Routes and jobs both work on it. */
export interface Core {
  readonly db: ClosableDatabase;
  /** The same database for the pages somebody waits for: a query that takes too long is stopped. */
  readonly pageDb: ClosableDatabase;
  readonly platform: Platform;
  /** Holds what each person reads and writes to their reach. `platform.records` goes through it. */
  readonly gate: Gate;
  readonly automation: AutomationEngine;
  readonly reports: ReportEngine;
  readonly data: ImportExport;
  readonly users: Users;
  readonly changes: Changes;
  /** The files people add. */
  readonly storage: Storage;
  /** The files of imports and exports. */
  readonly dataFiles: FileStore;
  readonly background: Background;
  /** What the AI programs of the people wait for a yes for. */
  readonly asks: AiAsks;
  readonly brake: AiBrake;
  readonly backups: Backups;
  /** The door for the other computers of an office. */
  readonly office: Office;
  /** What signing in needs: the hashes of passwords, the counts of wrong tries, the key that seals secrets. */
  readonly team: TeamTools;
  /** Where the person opens the program, without a slash at the end: for links in written e-mails. */
  readonly address: string;
  readonly startedAt: Date;
  /** What `$Label` gives in formulas, automations and buttons. */
  readonly labels: Readonly<Record<string, string>>;
  /** For work that no person asked for. */
  systemContext(source?: RunContext['source'], db?: Db): RunContext;
  /** The number of the last design change; reads `$Label` texts again when it moved. */
  generation(): Promise<number>;
  /** The time by the clock that every part of the program goes by. */
  now(): Date;
}

export interface CoreOptions {
  readonly db: ClosableDatabase;
  readonly pageDb?: ClosableDatabase;
  readonly storage: Storage;
  readonly dataFiles: FileStore;
  readonly encryptionKey?: Buffer;
  /** Where the key and the files are, for backups. Without it there are none. */
  readonly dataFolder?: string;
  /** The folder for the daily backups, when the setup of a server says it. */
  readonly backupFolder?: string | null;
  readonly address?: string;
  /** `canTurnOn`: an installed program, where a team in an office can be turned on. The rest is for tests, which open no door on a network. */
  readonly office?: Partial<Pick<OfficeOptions, 'canTurnOn' | 'computerName' | 'interfaces' | 'windows' | 'machine' | 'ready' | 'door'>>;
  /** How much work one hash of a password is. Tests take less. */
  readonly passwords?: PasswordOptions;
  readonly clock?: () => Date;
  readonly designCheckMs?: number;
  /** Told when work after an answer fails: which work, never whose. */
  readonly failed?: (what: string, error: unknown) => void;
  /** Lines of the import and export engine, without personal data. */
  readonly log?: (line: string) => void;
}

/** Nothing is closed to them: the one person of a program without a team, and an admin of a team. Not the server's own work. */
const hasEveryRight = (user: UserContext): boolean => user.role !== SYSTEM_USER.role && rightsOn(user).all;
/** The weekly export of everything stands among the designs. It is switched on and off on its own page, and only by an admin. */
const mayChangeDesign = (user: UserContext, { kind, name }: DesignRef): string | null =>
  (kind === 'setting' && name.toLowerCase() === EXPORT_SETTING.toLowerCase() && (user.through === 'AI' || (user.role !== SYSTEM_USER.role && !rightsOn(user).all))
    ? 'Only an admin switches the weekly export of all data on or off, on the page Export of the App Builder.' : null);
/** One of several people who work with this program. */
const inTeam = (user: UserContext): boolean => user.role !== 'owner' && user.role !== SYSTEM_USER.role;

export async function createCore(options: CoreOptions): Promise<Core> {
  const { db, storage, dataFiles } = options;
  const from = performance.now();
  const first = await migratePlatform(db);
  const more = await migrate(db, await salesMigrations());
  options.log?.(`Tables ready: ${first.length + more.length} new migrations in ${Math.round(performance.now() - from)} ms`);

  const labels: Record<string, string> = {};
  const automation = createAutomationEngine({ logDb: db, labels, orgTimeZone: () => users.timeZone, actions: flowActions(() => core), permission: askFirst(() => core.platform, async (ctx, object) => (await gate.held(ctx))?.may(object, 'see') ?? true) });
  const shared = { labels, encryptionKey: options.encryptionKey, designCheckMs: options.designCheckMs, maySeeEncrypted: hasEveryRight };
  const gate: Gate = new Gate(() => engine, (on) => systemContext('job', on));
  const engine = createPlatform({
    db, ...shared, clock: options.clock, objectHook: objectTraces, managesReports: (user) => rightsOn(user).all, mayChange: mayChangeDesign, setsAccess: (user) => rightsOn(user).all,
    // What a person may not do is refused before any automation hears of it.
    hooks: [gate.hook, automation.hook, ownerGuard, campaignMembers(() => platform.designs), cleanRichText(() => platform.designs), noteRules],
  });
  const platform: Platform = { ...engine, records: gate.records(withNotesOnSeveral(engine.records)) };
  automation.connect(platform);

  const users = new Users(platform);
  const systemContext = (source: RunContext['source'] = 'job', on?: Db): RunContext => platform.context({ ...SYSTEM_USER, timeZone: users.timeZone }, source, on);
  const userFor = (id: string): Promise<UserContext | null> => (id === SYSTEM_USER.id ? Promise.resolve(systemContext().user) : users.byId(db, id));
  // With one person, every dashboard shows what the owner sees, whoever its design names. In a team, everybody sees their own figures.
  const reports = createReportEngine({
    ...shared, mayViewAs: (viewer) => viewer.role === 'owner', userFor: () => users.owner(db), alwaysViewer: inTeam,
    rowsFor: (user) => gate.reportRows(user), sees: (user, object) => gate.reportSees(user, object), reachOf: (user) => (rightsOn(user).all ? '' : stampOf(rightsOn(user))),
  });
  reports.connect(platform);

  const asks = new AiAsks();
  let seen = -1;
  const generation = async (): Promise<number> => {
    const ctx = systemContext();
    const now = await platform.designs.generation(ctx);
    if (now !== seen) {
      const texts = await labelTexts(platform.designs, ctx);
      for (const gone of Object.keys(labels)) if (!(gone in texts)) delete labels[gone];
      Object.assign(labels, texts);
      seen = now;
    }
    return now;
  };

  const data = createImportExport({
    platform, files: dataFiles, sources: exportSources(() => core), fullTables: FULL_TABLES, log: options.log, userFor,
    mayTakeAll: hasEveryRight, maySeeOthers: hasEveryRight, held: (user) => !rightsOn(user).all,
    // For the objects the work is about, where they are known: a role may keep the right for others.
    stillMay: (user, work, objects) => (work === 'full' ? hasEveryRight(user)
      : objects?.length ? rightsOn(user).all || objects.every((object) => rightsOn(user).may(object, work)) : mayAnywhere(rightsOn(user), work)),
    onFinished: (event) => noticeOfWork(db, options.clock?.() ?? new Date(), event),
  });

  await generation();
  const now = options.clock ?? (() => new Date());
  const core: Core = {
    db, pageDb: options.pageDb ?? db, platform, gate, automation, reports, data, users, storage, dataFiles, labels, systemContext, generation, now, team: new TeamTools(options.encryptionKey, options.passwords),
    address: options.address ?? 'http://127.0.0.1:4620', startedAt: options.clock?.() ?? new Date(), changes: new Changes(options.pageDb ?? db), background: new Background(options.failed ?? (() => undefined)), asks, brake: new AiBrake(asks),
    backups: new Backups({ db, dataFolder: options.dataFolder ?? null, fixedFolder: options.backupFolder ?? null, now: options.clock ?? (() => new Date()), timeZone: () => users.timeZone }),
    office: new Office({ db: options.pageDb ?? db, dataFolder: options.dataFolder ?? null, canTurnOn: false, backup: () => core.backups.view(), log: options.log, now: options.clock, ...options.office }),
  };
  return core;
}

/** Lets the work that is going on finish first. */
export async function closeCore({ data, background, backups, automation, changes, office, db, pageDb }: Core): Promise<void> {
  await office.stop();
  changes.stop();
  await backups.stop();
  await data.idle();
  await background.idle();
  await automation.idle();
  if (pageDb !== db) await pageDb.close();
  await db.close();
}

/** Kept with the settings: the designs that went in last, so that a start with the same ones has nothing to do. */
const SEED_KEY = 'seed';
/** Beside them, the version of the program that brought them. */
const VERSION_KEY = 'version';

/** Whether `1.10.0` is older than `1.9.0`: it isn't. */
export function isOlder(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split('-')[0]!.split('.').map(Number));
  const at = a!.findIndex((n, i) => n !== (b![i] ?? 0));
  return at >= 0 && a![at]! < (b![at] ?? 0);
}

/** At every start: new designs of this version go in, designs nobody has changed are brought up to date, and the owner is there. */
export async function fillIn(core: Core, seed: readonly SeedFile[] = readSeed(), version = VERSION): Promise<SeedResult> {
  const { platform } = core;
  const print = createHash('sha256').update(JSON.stringify(seed)).digest('hex');
  const result = await core.db.transaction(async (tx) => {
    // Two servers starting together take turns.
    await tx.query('SELECT pg_advisory_xact_lock(4015511)');
    const ctx = platform.context(BUILD_USER, 'migration', tx);
    const kept = await ownSettings(ctx);
    if (typeof kept[VERSION_KEY] === 'string' && isOlder(version, kept[VERSION_KEY])) throw new NewerData();
    await keepSetting(ctx, VERSION_KEY, version);
    if (kept[SEED_KEY] === print) return { written: 0, unchanged: seed.length, keptByPeople: [], deletedByPeople: [] };
    const loaded = await loadSeed({ designs: platform.designs, context: (user, source) => platform.context(user, source, tx) }, seed);
    await keepSetting(ctx, SEED_KEY, print);
    return loaded;
  }).finally(() => core.generation());
  const owner = await core.users.ensureOwner(core.db);
  await core.users.readCurrency(core.db, owner);
  await makeSample(core, owner);
  return result;
}
