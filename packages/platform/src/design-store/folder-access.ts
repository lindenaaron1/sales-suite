import type { Design, DesignKind, JsonObject, RunContext, UserContext } from '../contracts.js';
import type { FolderLevel } from '../folders-api.js';
import type { StoredDesign } from './snapshots.js';

/** What the design of a folder says: `Public` is open to everyone, `Shared` to its maker and the people in `folderShares`. */
export interface FolderBody {
  readonly label: string;
  readonly accessType: 'Public' | 'Shared';
  readonly folderShares?: readonly FolderShare[];
}
export interface FolderShare {
  readonly accessLevel: 'View' | 'EditAllContents' | 'Manage';
  /** The id of a User. */
  readonly sharedTo: string;
  readonly sharedToType: 'User';
}

/** The names of the levels here, and in the design. */
export const SHARE_LEVELS = { view: 'View', edit: 'EditAllContents', manage: 'Manage' } as const satisfies Record<FolderLevel, FolderShare['accessLevel']>;
export const shareLevel = ({ accessLevel }: Partial<FolderShare>): FolderLevel | null => LEVELS.find((level) => SHARE_LEVELS[level] === accessLevel) ?? null;

const LEVELS: readonly FolderLevel[] = ['view', 'edit', 'manage'];
/** Whether a level is enough for something that needs another one. */
export const reaches = (level: FolderLevel | null, need: FolderLevel): boolean => level !== null && LEVELS.indexOf(level) >= LEVELS.indexOf(need);
const higher = (a: FolderLevel | null, b: FolderLevel | null): FolderLevel | null => (b !== null && reaches(a, b) ? a : b ?? a);

const FOLDER_KINDS = { report: 'reportFolder', dashboard: 'dashboardFolder' } as const;
/** The kinds whose designs a folder can hide, and the folders themselves. */
export const IN_FOLDERS: readonly DesignKind[] = ['report', 'dashboard', 'reportFolder', 'dashboardFolder'];
export const isFolder = (kind: DesignKind): boolean => kind === 'reportFolder' || kind === 'dashboardFolder';
export const folderKind = (kind: DesignKind): DesignKind | null => FOLDER_KINDS[kind as keyof typeof FOLDER_KINDS] ?? null;

/** The API name of the folder a report or a dashboard is in. */
export function folderNameOf(body: JsonObject): string | null {
  const name = body['folder'] ?? body['folderName'];
  return typeof name === 'string' && name !== '' ? name : null;
}

/** A dashboard with a fixed person shows everybody the figures that person sees. */
export function runsAsAnother({ id, values }: UserContext, dashboard: JsonObject): boolean {
  const [type, who] = [dashboard['dashboardType'], dashboard['runningUser']];
  if (type === 'LoggedInUser' || type === 'MyTeamUser' || typeof who !== 'string' || who === '') return false;
  return who !== id && who.toLowerCase() !== String(values['Username'] ?? '').toLowerCase();
}

export interface Reachable extends Pick<Design, 'kind' | 'ownerId'> {
  readonly body: JsonObject;
  readonly createdBy: string;
}
/** A folder counts as it was saved last; a report by the folder it is in now, not by the one its active version names. */
export const reachable = ({ newest, createdBy }: StoredDesign): Reachable => ({ kind: newest.kind, ownerId: newest.ownerId, body: newest.body, createdBy });

export interface LevelDeps {
  /** Manages every folder, also one that nobody shared with them. */
  readonly managesReports: (user: UserContext) => boolean;
  readonly folder: (kind: DesignKind, name: string) => Promise<StoredDesign | null>;
}

function levelInFolder(user: UserContext, { body, createdBy }: Reachable): FolderLevel | null {
  if (createdBy === user.id) return 'manage';
  const shares = Array.isArray(body['folderShares']) ? body['folderShares'] as unknown as readonly Partial<FolderShare>[] : [];
  return shares.filter((s) => s.sharedToType === 'User' && s.sharedTo === user.id).map(shareLevel).reduce(higher, body['accessType'] === 'Public' ? 'edit' : null);
}

/** Null: for this person the design is not there. Everything but reports, dashboards and their folders is open to all. */
export async function levelOf(ctx: RunContext, design: Reachable, { managesReports, folder }: LevelDeps): Promise<FolderLevel | null> {
  if (ctx.source === 'job' || ctx.source === 'migration') return 'manage';
  if (design.ownerId !== null) return design.ownerId === ctx.user.id ? 'manage' : null;
  if (!IN_FOLDERS.includes(design.kind) || managesReports(ctx.user)) return 'manage';
  if (isFolder(design.kind)) return levelInFolder(ctx.user, design);
  const name = folderNameOf(design.body);
  if (name === null) return 'edit';
  const found = await folder(folderKind(design.kind)!, name);
  if (found) return levelInFolder(ctx.user, reachable(found));
  // Without its folder nobody else can tell who may open it.
  return design.createdBy === ctx.user.id ? 'manage' : null;
}
