import { BadInput, Refusal } from '@sales-suite/app-builder';
import type { Db } from '@sales-suite/platform';
import { PROGRAM_RIGHTS, RECORD_RIGHTS, type ProgramRight, type RecordRight, type RolesView, type RoleView, type Sharing } from '@sales-suite/platform/team-api';
import { roleRights, sharingOf, type RecordRights } from './rights.js';
import type { Facts } from './rows.js';

interface RoleRow {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly admin: boolean;
  readonly rights: unknown;
}

const every = <K extends string>(names: readonly K[], value: boolean): Record<K, boolean> => Object.fromEntries(names.map((name) => [name, value])) as Record<K, boolean>;

function viewOf(row: RoleRow): RoleView {
  const { id, label, description, admin } = row;
  if (admin) return { id, label, description, admin, objects: {}, others: every(RECORD_RIGHTS, true), program: every(PROGRAM_RIGHTS, true) };
  return { id, label, description, admin, ...roleRights(row.rights) };
}

export async function readRoles(db: Db): Promise<RoleView[]> {
  const { rows } = await db.query<RoleRow>('SELECT id, label, description, admin, rights FROM team_roles ORDER BY place, id');
  return rows.map(viewOf);
}

/** The roles, and every object with who sees whose records of it. */
export async function rolesView(db: Db, facts: Facts): Promise<RolesView> {
  const { rows } = await db.query<{ object: string; sharing: string }>('SELECT object, sharing FROM team_sharing');
  const kept = Object.fromEntries(rows.map((r) => [r.object, r.sharing]));
  const objects = [...facts.objects.values()].sort((a, b) => a.label.localeCompare(b.label, 'en') || a.name.localeCompare(b.name, 'en')).map((object) => ({
    name: object.name, label: object.label, icon: object.icon,
    sharing: hasSharing(facts, object.name) ? sharingOf(kept, object.name) : null,
    follows: object.kind === 'follows' ? [...new Set(object.on.flatMap((link) => link.targets))].flatMap((target) => facts.objects.get(target)?.name ?? []) : [],
  }));
  return { roles: await readRoles(db), objects };
}

/** Only records with an owner whom others can stand beside have a setting. */
export function hasSharing(facts: Facts, object: string): boolean {
  const kind = facts.objects.get(object.toLowerCase())?.kind;
  return kind === 'owned' || kind === 'about';
}

function six(given: unknown, what: string): RecordRights {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new BadInput(`${what}: the rights are missing.`);
  const from = given as Record<string, unknown>;
  for (const name of Object.keys(from)) if (!RECORD_RIGHTS.includes(name as RecordRight)) throw new BadInput(`${what}: there is no right "${name}".`);
  const rights = Object.fromEntries(RECORD_RIGHTS.map((right) => [right, from[right] === true])) as Record<RecordRight, boolean>;
  if (!rights.see && RECORD_RIGHTS.some((right) => rights[right])) throw new BadInput(`${what}: nothing can be done with records that can't be seen. Allow "see" too, or take the other rights away.`);
  return rights;
}

/**
 * Changes what a role may do. `objects`: by the name of an object; one that is left out follows `others`. The role of
 * the admins holds every right and can't be changed. Gives the role as it was and as it is, for the log.
 */
export async function saveRole(db: Db, facts: Facts, id: string, given: { readonly objects: unknown; readonly others?: unknown; readonly program: unknown }): Promise<{ readonly before: RoleView; readonly after: RoleView }> {
  const { rows: [row] } = await db.query<RoleRow>('SELECT id, label, description, admin, rights FROM team_roles WHERE id = $1 FOR UPDATE', [id]);
  if (!row) throw new Refusal(404, "This role is not there any more, or you can't open it.");
  if (row.admin) throw new Refusal(409, "An admin may do everything. This role can't be changed.");
  const before = viewOf(row);
  if (given.objects === null || typeof given.objects !== 'object' || Array.isArray(given.objects)) throw new BadInput('The rights by object are missing.');
  const objects: Record<string, RecordRights> = {};
  for (const [name, rights] of Object.entries(given.objects as Record<string, unknown>)) {
    const object = facts.objects.get(name.toLowerCase());
    if (!object) throw new BadInput(`There is no object "${name}".`);
    objects[object.name.toLowerCase()] = six(rights, object.label);
  }
  const others = given.others === undefined ? before.others : six(given.others, 'All other objects');
  const from = (given.program !== null && typeof given.program === 'object' ? given.program : {}) as Record<string, unknown>;
  for (const name of Object.keys(from)) if (!PROGRAM_RIGHTS.includes(name as ProgramRight)) throw new BadInput(`There is no right "${name}".`);
  const program = Object.fromEntries(PROGRAM_RIGHTS.map((right) => [right, from[right] === true])) as Record<ProgramRight, boolean>;
  await db.query('UPDATE team_roles SET rights = $2::jsonb WHERE id = $1', [id, JSON.stringify({ objects, others, program })]);
  return { before, after: { ...before, objects, others, program } };
}

/** What changed in a role, in words for the log: rights only, never a record. */
export function roleChange(before: RoleView, after: RoleView, labelOf: (object: string) => string): string {
  const parts: string[] = [];
  const differs = (a: Readonly<Record<string, boolean>>, b: Readonly<Record<string, boolean>>): string[] => Object.keys(b).filter((right) => a[right] !== b[right]).map((right) => `${b[right] ? '+' : '-'}${right}`);
  for (const name of new Set([...Object.keys(before.objects), ...Object.keys(after.objects)])) {
    const changed = differs(before.objects[name] ?? before.others, after.objects[name] ?? after.others);
    if (changed.length > 0) parts.push(`${labelOf(name)}: ${changed.join(' ')}`);
  }
  const others = differs(before.others, after.others);
  if (others.length > 0) parts.push(`all other objects: ${others.join(' ')}`);
  const program = differs(before.program, after.program);
  if (program.length > 0) parts.push(program.join(' '));
  return `Role ${after.label}: ${parts.length > 0 ? parts.join('; ') : 'nothing changed'}`;
}

export const SHARINGS: readonly Sharing[] = ['private', 'read', 'edit'];

/** Gives the setting as it was. */
export async function saveSharing(db: Db, facts: Facts, object: string, sharing: Sharing): Promise<Sharing> {
  const found = facts.objects.get(object.toLowerCase());
  if (!found) throw new Refusal(404, "This object is not there any more, or you can't open it.");
  if (!hasSharing(facts, object)) throw new Refusal(409, `${found.label}: these records have no owner of their own. They go by the records they belong to.`);
  const { rows: [old] } = await db.query<{ sharing: string }>('SELECT sharing FROM team_sharing WHERE object = $1 FOR UPDATE', [found.name.toLowerCase()]);
  await db.query('INSERT INTO team_sharing (object, sharing) VALUES ($1, $2) ON CONFLICT (object) DO UPDATE SET sharing = EXCLUDED.sharing', [found.name.toLowerCase(), sharing]);
  return sharingOf({ x: old?.sharing ?? 'private' }, 'x');
}
