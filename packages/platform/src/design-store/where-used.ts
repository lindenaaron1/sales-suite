import type { DesignKind, DesignRef, JsonObject, RunContext } from '../contracts.js';
import { mentionsOfObject } from './object-parts.js';
import { referenceSteps } from './references.js';
import { ReportPaths } from './report-objects.js';
import type { DesignUse, FieldResolver, UseTarget } from './types.js';

type Read = Pick<RunContext, 'db'>;
export type UseFinder = (ctx: Read, target: UseTarget) => Promise<DesignUse[]>;
/** Where a body mentions a design, one entry per mention: also for a body that is not saved. */
export type MentionFinder = (ctx: Read, target: UseTarget, design: DesignRef & { readonly body: JsonObject }) => Promise<readonly string[]>;

interface Mention { readonly object: string | null; readonly path: string }
interface RefRow extends Mention {
  id: string; kind: DesignKind; name: string; label: string; place: string;
}

const ROWS = `SELECT d.id, d.kind, d.name, d.label, r.object, r.path, r.place FROM crm_design_refs r
  JOIN crm_designs d ON d.id = r.design_id WHERE d.deleted_at IS NULL AND r.target_kind = $1`;

const fieldOf = (target: UseTarget): readonly [object: string, field: string] => {
  const name = target.name.toLowerCase();
  return [name.slice(0, name.indexOf('.')), name.slice(name.indexOf('.') + 1)];
};

/** The last parts of a path under which a design can be mentioned. */
function leavesOf(target: UseTarget): readonly string[] {
  const name = target.name.toLowerCase();
  // An action or a list view may be written without its object.
  if (target.kind !== 'field') return [name, name.slice(name.lastIndexOf('.') + 1)];
  const [, field] = fieldOf(target);
  // `Zone__c` is mentioned as `Zone__r` in a path, a standard `OwnerId` as `Owner`.
  return [field, field.replace(/__c$/, '__r'), field.replace(/(?<=.)id$/, '')];
}

/** Finds the designs that mention a design. The mentions are kept as written; paths through lookups are followed here. */
export function useFinder(resolve: FieldResolver | null): UseFinder {
  return async (ctx, target) => {
    const name = target.name.toLowerCase();
    const found = await ctx.db.query<RefRow>(`${ROWS} AND r.leaf = ANY($2::text[])`, [target.kind, leavesOf(target)]);
    let rows = found.rows;
    if (target.kind === 'field') {
      rows = [];
      const reports = new ReportPaths(ctx);
      const follow = resolve?.forOneQuestion?.(ctx) ?? resolve;
      for (const row of found.rows) if (await leadsTo(ctx, follow, reports, row, target)) rows.push(row);
    }
    const uses = new Map<string, DesignUse & { places: string[] }>();
    for (const row of rows) {
      const isItself = row.kind === target.kind && row.name.toLowerCase() === name;
      if (isItself || (target.kind === 'object' && isPartOf(row, target.name))) continue;
      const use = uses.get(row.id) ?? { id: row.id, kind: row.kind, name: row.name, label: row.label, places: [] };
      if (!use.places.includes(row.place)) use.places.push(row.place);
      uses.set(row.id, use);
    }
    return [...uses.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
  };
}

export function mentionFinder(resolve: FieldResolver | null): MentionFinder {
  return async (ctx, target, { kind, name, body }) => {
    if (target.kind === 'object') return mentionsOfObject(target.name, body);
    const leaves = leavesOf(target);
    const steps = referenceSteps(kind, name, body).filter((s) => s.kind === target.kind && leaves.includes(s.leaf));
    if (target.kind !== 'field') return steps.map((s) => s.place);
    const reports = new ReportPaths(ctx);
    const follow = resolve?.forOneQuestion?.(ctx) ?? resolve;
    const places: string[] = [];
    for (const step of steps) if (await leadsTo(ctx, follow, reports, step, target)) places.push(step.place);
    return places;
  };
}

async function leadsTo(ctx: Read, resolve: FieldResolver | null, reports: ReportPaths, mention: Mention, target: UseTarget): Promise<boolean> {
  const [object, field] = fieldOf(target);
  const [first, ...rest] = mention.path.split('.');
  const ofReport = mention.object?.includes(':') ?? false;
  const starts = ofReport ? await reports.starts(mention.object!, mention.path) : null;
  const tries: [string, string][] = starts ?? (ofReport || mention.object === null ? [] : [[mention.object, mention.path]]);
  // Roll-ups write the object in front, and so do reports: `Lead.Company`.
  if (!starts && rest.length > 0) tries.push([first!, rest.join('.')]);
  let known = starts !== null || (mention.object !== null && !ofReport);
  for (const [from, path] of tries) {
    const end = resolve ? await resolve(ctx, from, path) : from.toLowerCase() === object && !path.includes('.') ? { object: from, field: path } : null;
    if (!end) continue;
    known = true;
    if (end.object.toLowerCase() === object && end.field.toLowerCase() === field) return true;
  }
  // Nothing says which object is meant: better one mention too many than a field deleted from under a design.
  return !known && rest.length === 0 && first!.toLowerCase() === field;
}

/** The object's own fields, layouts and rules do not count as users of it. */
function isPartOf(row: Pick<RefRow, 'name'>, object: string): boolean {
  return row.name.toLowerCase().startsWith(`${object.toLowerCase()}.`);
}
