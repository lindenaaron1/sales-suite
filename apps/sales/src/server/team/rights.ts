import { createHash } from 'node:crypto';
import type { Db, UserContext } from '@sales-suite/platform';
import { PROGRAM_RIGHTS, RECORD_RIGHTS, type ProgramRight, type RecordRight, type Sharing } from '@sales-suite/platform/team-api';

/** What one person may do. Worked out anew for each request and for each piece of work done in their name. */
export interface Rights {
  /** Nothing is closed: the one person of a program without a team, an admin, the server itself. */
  readonly all: boolean;
  /** The id of the role. */
  readonly role: string;
  readonly program: Readonly<Record<ProgramRight, boolean>>;
  /** The names of the apps that are on for the person; null: every app. */
  readonly apps: readonly string[] | null;
  /** The ids of the people below them, all levels; not their own. */
  readonly team: readonly string[];
  /** What the role allows on an object. Which records of it are in reach is another question (`rows.ts`). */
  may(object: string, right: RecordRight): boolean;
  sharing(object: string): Sharing;
}

export type RecordRights = Readonly<Record<RecordRight, boolean>>;

/** A role as it is kept: what it may do with each object, with all others, and beyond records. */
export interface RoleRights {
  readonly objects: Readonly<Record<string, RecordRights>>;
  readonly others: RecordRights;
  readonly program: Readonly<Record<ProgramRight, boolean>>;
}

const every = <K extends string>(names: readonly K[], value: boolean): Record<K, boolean> => Object.fromEntries(names.map((name) => [name, value])) as Record<K, boolean>;

function whole(all: boolean, role: string): Rights {
  return { all, role, program: every(PROGRAM_RIGHTS, all), apps: all ? null : [], team: [], may: () => all, sharing: () => (all ? 'edit' : 'private') };
}

/** The one person of a program without a team: the role keeps its word, so that what designs say about it still holds. */
export const SOLO_RIGHTS: Rights = whole(true, 'owner');
/** The server's own work. */
export const SERVER_RIGHTS: Rights = whole(true, 'system');
/** Somebody who is switched off, or whom nobody knows. */
export const NO_RIGHTS: Rights = whole(false, '');

/** Account and Contact are read by everybody at the start; the migration writes the same two rows. */
export const sharingOf = (kept: Readonly<Record<string, string>>, object: string): Sharing => {
  const sharing = kept[object.toLowerCase()];
  return sharing === 'read' || sharing === 'edit' ? sharing : 'private';
};

const flag = (value: unknown): boolean => value === true;

/** Reads what is kept of a role, whatever is in it: a right that is not plainly given is not there. */
export function roleRights(kept: unknown): RoleRights {
  const from = (kept !== null && typeof kept === 'object' ? kept : {}) as { readonly objects?: unknown; readonly others?: unknown; readonly program?: unknown };
  const six = (value: unknown): RecordRights => {
    const given = (value !== null && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const rights = Object.fromEntries(RECORD_RIGHTS.map((right) => [right, flag(given[right])])) as Record<RecordRight, boolean>;
    // Nothing can be done with a record that can't be seen.
    return rights.see ? rights : every(RECORD_RIGHTS, false);
  };
  const objects = from.objects !== null && typeof from.objects === 'object' ? from.objects as Record<string, unknown> : {};
  const program = (from.program !== null && typeof from.program === 'object' ? from.program : {}) as Record<string, unknown>;
  return {
    objects: Object.fromEntries(Object.entries(objects).map(([name, rights]) => [name.toLowerCase(), six(rights)])), others: six(from.others),
    program: Object.fromEntries(PROGRAM_RIGHTS.map((right) => [right, flag(program[right])])) as Record<ProgramRight, boolean>,
  };
}

/** Every role, with whether it holds every right. */
export async function rolesOf(db: Db): Promise<readonly { readonly id: string; readonly admin: boolean }[]> {
  return (await db.query<{ id: string; admin: boolean }>('SELECT id, admin FROM team_roles ORDER BY place, id')).rows;
}

const stamps = new WeakMap<Rights, string>();
const roles = new WeakMap<Rights, RoleRights>();

/** Whether the role gives this right on any object at all: for a page that only makes sense with one. */
export function mayAnywhere(rights: Rights, right: RecordRight): boolean {
  const role = roles.get(rights);
  return rights.all || (role !== undefined && (role.others[right] || Object.values(role.objects).some((object) => object[right])));
}

/**
 * Changes whenever something changes that decides which records the person reaches: the role and what it allows, the
 * sharing, the people below them and their apps. Figures that were worked out and kept are kept under it.
 */
export const stampOf = (rights: Rights): string => stamps.get(rights) ?? (rights.all ? 'all' : '');

interface Kept {
  readonly me: { readonly role_id: string; readonly state: string; readonly apps: unknown } | null;
  readonly role: { readonly admin: boolean; readonly rights: unknown } | null;
  readonly team: readonly string[];
  readonly sharing: Readonly<Record<string, string>>;
}

/**
 * What the person with this User id may do, from the tables of the team. Somebody who is switched off, who is not in the
 * team or whose role is gone has no right at all.
 */
export async function rightsOf(db: Db, userId: string): Promise<Rights> {
  const { rows: [kept] } = await db.query<Kept>(
    `WITH RECURSIVE below AS (
       SELECT p.user_id FROM team_people p WHERE p.manager_id = $1
       UNION SELECT p.user_id FROM team_people p JOIN below b ON p.manager_id = b.user_id)
     SELECT (SELECT jsonb_build_object('role_id', p.role_id, 'state', p.state, 'apps', to_jsonb(p.apps)) FROM team_people p WHERE p.user_id = $1) AS me,
       (SELECT jsonb_build_object('admin', r.admin, 'rights', r.rights) FROM team_roles r JOIN team_people p ON p.role_id = r.id WHERE p.user_id = $1) AS role,
       (SELECT COALESCE(jsonb_agg(b.user_id ORDER BY b.user_id), '[]'::jsonb) FROM below b WHERE b.user_id <> $1) AS team,
       (SELECT COALESCE(jsonb_object_agg(s.object, s.sharing), '{}'::jsonb) FROM team_sharing s) AS sharing`, [userId]);
  if (!kept?.me || !kept.role || kept.me.state === 'off') return NO_RIGHTS;
  const role = roleRights(kept.role.rights);
  const all = kept.role.admin === true;
  const apps = Array.isArray(kept.me.apps) ? kept.me.apps.filter((name): name is string => typeof name === 'string') : null;
  const rights: Rights = {
    all, role: kept.me.role_id, team: kept.team, apps: all ? null : apps,
    program: all ? every(PROGRAM_RIGHTS, true) : role.program,
    may: (object, right) => all || (role.objects[object.toLowerCase()] ?? role.others)[right],
    sharing: (object) => sharingOf(kept.sharing, object),
  };
  roles.set(rights, role);
  stamps.set(rights, all ? 'all' : createHash('sha256').update(JSON.stringify([kept.me.role_id, role, kept.team, apps, kept.sharing])).digest('hex').slice(0, 24));
  return rights;
}

/** The rights of whoever a piece of work is done for. Without any on the person, only the two that have always had every right keep it. */
export function rightsOn(user: UserContext): Rights {
  const given = (user as { readonly rights?: Rights }).rights;
  if (given) return given;
  return user.role === 'owner' ? SOLO_RIGHTS : user.role === 'system' ? SERVER_RIGHTS : NO_RIGHTS;
}
