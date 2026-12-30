import type { DesignKind, JsonObject } from '../contracts.js';
import { objectOf, referencesOf } from './references.js';
import { ReportPaths } from './report-objects.js';
import { DROPS_DELETED_FIELDS, withoutFields } from './take-off.js';
import { DesignError, type FieldResolver } from './types.js';
import { kindLabel, type TxContext, type WriteDeps } from './write.js';

interface Checked {
  readonly kind: DesignKind;
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
}

/** Names that something once had and nothing has now, in lower case, with the last label. */
type GoneNames = ReadonlyMap<string, string>;

/** With `deletedOnly`, not the old names of what was only renamed. */
async function goneNames(ctx: TxContext, deletedOnly = false): Promise<ReadonlyMap<string, GoneNames>> {
  const { rows } = await ctx.db.query<{ kind: string; name: string; label: string; renamed: boolean }>(
    `SELECT DISTINCT ON (e.kind, lower(e.name)) e.kind, lower(e.name) AS name, e.label,
       EXISTS (SELECT 1 FROM crm_designs d WHERE d.id = e.design_id AND d.deleted_at IS NULL) AS renamed
     FROM crm_design_events e
     WHERE NOT EXISTS (SELECT 1 FROM crm_designs d WHERE d.kind = e.kind AND lower(d.name) = lower(e.name) AND d.deleted_at IS NULL)
     ORDER BY e.kind, lower(e.name), e.id DESC`);
  const gone = new Map<string, Map<string, string>>();
  for (const { kind, name, label } of rows.filter((r) => !deletedOnly || !r.renamed)) gone.set(kind, (gone.get(kind) ?? new Map<string, string>()).set(name, label));
  return gone;
}

interface Missing {
  readonly kind: DesignKind;
  readonly label: string;
  readonly place: string;
}

async function missingIn(ctx: TxContext, deps: WriteDeps, design: Checked, gone: ReadonlyMap<string, GoneNames>): Promise<Missing[]> {
  if (gone.size === 0) return [];
  const reports = new ReportPaths(ctx);
  const missing: Missing[] = [];
  for (const { kind, object, path, place } of referencesOf(design.kind, design.name, design.body)) {
    const names = gone.get(kind);
    if (!names) continue;
    const label = kind === 'field'
      ? await goneField(ctx, deps.resolveField, names, await startsOf(reports, object, path))
      : await goneDesign(ctx, deps, kind, names, path.toLowerCase());
    if (label !== null) missing.push({ kind, label, place });
  }
  return missing;
}

/** A design in the bin can't be changed there, so this is the only way for one that uses something that is gone. */
export const BACK_FIRST = 'Bring that back first. If it was erased, make a new one with the same API name, bring this back, and then take it out.';

/**
 * For a body that was not written just now: an old version, or a design from the bin. Something it names may have been
 * deleted or renamed since, because where-used follows only the newest and the active version of designs in use.
 * Only names that did exist count, so a text that merely looks like a name never stops anybody.
 */
export async function refuseGone(ctx: TxContext, deps: WriteDeps, design: Checked, fromBin = false): Promise<void> {
  const [found] = await usingGone(ctx, deps, [design]);
  if (found) throw new DesignError('INVALID', `"${design.label}" uses something that was deleted or renamed since: ${found.gone}. ${fromBin ? BACK_FIRST : 'Bring that back first, or make the change by hand in the newest version.'}`);
}

/** Those of the designs that name something deleted or renamed, with what that is. */
export async function usingGone<T extends Checked>(ctx: TxContext, deps: WriteDeps, designs: readonly T[]): Promise<{ readonly design: T; readonly gone: string }[]> {
  const names = await goneNames(ctx);
  const found: { design: T; gone: string }[] = [];
  for (const design of designs) {
    const missing = await missingIn(ctx, deps, design, names);
    if (missing.length > 0) found.push({ design, gone: [...new Set(missing.map(({ kind, label, place }) => `the ${kindLabel(kind)} "${label}" (${place})`))].join(', ') });
  }
  return found;
}

/** For a save from a page that was opened before a field was deleted: `after` may not name such a field where `before` did not. */
export async function refuseNewlyGone(ctx: TxContext, deps: WriteDeps, before: Checked, after: Checked): Promise<void> {
  const field = (await goneNames(ctx)).get('field');
  if (!field) return;
  const gone = new Map([['field', field]]);
  const missing = await missingIn(ctx, deps, after, gone);
  if (missing.length === 0) return;
  const had = new Set((await missingIn(ctx, deps, before, gone)).map((m) => m.label));
  const list = new Set(missing.filter((m) => !had.has(m.label)).map((m) => `"${m.label}" (${m.place})`));
  if (list.size > 0) throw new DesignError('INVALID', `A field in "${after.label}" was deleted or renamed in the meantime: ${[...list].join(', ')}. Take it out, or bring it back first, and save again.`);
}

/** A layout or search layout that comes back leaves out the fields that were deleted since, and the note says which. */
export async function withoutDeleted(ctx: TxContext, deps: WriteDeps, design: Checked): Promise<{ readonly body: JsonObject; readonly note?: string }> {
  const { kind, name, body } = design;
  const gone = DROPS_DELETED_FIELDS.includes(kind) ? (await goneNames(ctx, true)).get('field') : undefined;
  if (!gone) return { body };
  const fields = new Map([['field', gone]]);
  const missing = await missingIn(ctx, deps, design, fields);
  if (missing.length === 0) return { body };
  const kept = await withoutFields(objectOf(kind, name, body), body, async (object, path) => {
    if (await goneField(ctx, deps.resolveField, gone, [[object, path]]) !== null) return 'the field';
    return deps.resolveField && await deps.resolveField(ctx, object, path) ? 'another' : null;
  }, (field) => gone.has(field));
  const still = new Set((await missingIn(ctx, deps, { ...design, body: kept }, fields)).map((m) => m.label));
  const left = [...new Set(missing.map((m) => m.label))].filter((label) => !still.has(label)).map((label) => `"${label}"`);
  if (left.length === 0) return { body: kept };
  return { body: kept, note: left.length === 1 ? `The field ${left[0]} was deleted since, so it was left out.` : `The fields ${left.join(', ')} were deleted since, so they were left out.` };
}

type Start = readonly [object: string, path: string];

/** Every reading of a path, as in where-used: from its own object, or with the object written in front. */
async function startsOf(reports: ReportPaths, object: string | null, path: string): Promise<readonly Start[]> {
  const dot = path.indexOf('.');
  const inFront: Start[] = dot > 0 ? [[path.slice(0, dot), path.slice(dot + 1)]] : [];
  if (object?.includes(':')) return (await reports.starts(object, path)) ?? inFront;
  return object === null ? inFront : [[object, path], ...inFront];
}

async function goneField(ctx: TxContext, resolve: FieldResolver | null, names: GoneNames, starts: readonly Start[]): Promise<string | null> {
  let found: string | null = null;
  for (const [object, path] of starts) {
    const steps = path.split('.');
    let broken = -1;
    for (const [i] of steps.entries()) {
      if (resolve && await resolve(ctx, object, steps.slice(0, i + 1).join('.'))) continue;
      broken = i;
      break;
    }
    if (broken < 0) return null;
    const field = steps[broken]!.toLowerCase().replace(/__r$/, '__c');
    const name = broken === 0 ? `${object.toLowerCase()}.${field}` : [...names.keys()].find((n) => n.endsWith(`.${field}`));
    found ??= (name && names.get(name)) ?? null;
  }
  return found;
}

/** An action or a list view may be written without its object. */
async function goneDesign(ctx: TxContext, deps: WriteDeps, kind: DesignKind, names: GoneNames, path: string): Promise<string | null> {
  const isIt = (name: string): boolean => name === path || name.endsWith(`.${path}`);
  const found = [...names.keys()].find(isIt);
  if (!found || [...(await deps.snapshots.kind(ctx.db, kind)).keys()].some(isIt)) return null;
  return names.get(found)!;
}
