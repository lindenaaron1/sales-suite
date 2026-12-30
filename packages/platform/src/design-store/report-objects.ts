import type { Json, JsonObject, RunContext } from '../contracts.js';

type Read = Pick<RunContext, 'db'>;

/** Which objects the column names of a report type can start at. Names are in lower case. */
interface ReportObjects {
  readonly base: string;
  /** Objects that make rows: `Task$Subject`. */
  readonly tables: ReadonlyMap<string, string>;
  /** Objects the main one looks up to, by the lookup's name in a path: `Lead.Company` is `Who.Company` of a task. */
  readonly ups: ReadonlyMap<string, string>;
}

const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? value : [value]).filter((v): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v));
const text = (value: Json | undefined): string | null => (typeof value === 'string' && value !== '' ? value : null);

async function bodyOf(ctx: Read, kind: 'report' | 'reportType', name: string): Promise<JsonObject | null> {
  const { rows } = await ctx.db.query<{ body: JsonObject }>(
    `SELECT v.body FROM crm_designs d JOIN crm_design_versions v ON v.design_id = d.id AND v.version = d.version
     WHERE d.kind = $1 AND lower(d.name) = lower($2) AND d.deleted_at IS NULL`, [kind, name]);
  return rows[0]?.body ?? null;
}

function objectsOf(body: JsonObject): ReportObjects | null {
  const base = text(body['baseObject']);
  if (!base) return null;
  const tables = new Map([[base.toLowerCase(), base]]);
  const add = (joins: readonly JsonObject[]): void => {
    for (const join of joins) {
      const object = text(join['object']);
      if (object) tables.set((text(join['name']) ?? object).toLowerCase(), object);
      add(list(join['join']));
    }
  };
  add(list(body['join']));
  const ups = new Map(list(body['joins']).flatMap((join) => {
    const [object, relationship] = [text(join['object']), text(join['relationship'])];
    return object && relationship ? [[object.toLowerCase(), relationship] as const] : [];
  }));
  return { base, tables, ups };
}

/** `Lead`, or `Lead$Task.WhoId`: an object, or a pair of related ones, is a report type without a design. */
function automatic(name: string): ReportObjects | null {
  const [, base, child] = /^(\w+)(?:\$(\w+)\.\w+)?$/.exec(name) ?? [];
  return base ? objectsOf({ baseObject: base, ...(child && { join: { object: child } }) }) : null;
}

/** The object whose records a report is about. `typeBody` gives the body of a report type that has a design. */
export function baseOfReport(report: JsonObject, typeBody: (type: string) => JsonObject | null): string | null {
  const type = text(report['reportType']);
  if (type === null) return null;
  const body = typeBody(type);
  return (body ? objectsOf(body) : automatic(type))?.base ?? null;
}

/** Follows the columns of reports and dashboards to where they start. One is made per question, and reads each type once. */
export class ReportPaths {
  readonly #types = new Map<string, Promise<ReportObjects | null>>();

  constructor(private readonly ctx: Read) {}

  /** Every object and path the column may mean, or null when the report or its type is not there. */
  async starts(object: string, path: string): Promise<[string, string][] | null> {
    let known = this.#types.get(object);
    if (!known) this.#types.set(object, known = this.#read(object));
    const found = await known;
    if (!found) return null;
    const starts: [string, string][] = [[found.base, path]];
    const dot = path.indexOf('.');
    if (dot > 0) {
      const [first, rest] = [path.slice(0, dot).toLowerCase(), path.slice(dot + 1)];
      const [table, up] = [found.tables.get(first), found.ups.get(first)];
      if (table) starts.push([table, rest]);
      if (up) starts.push([found.base, `${up}.${rest}`]);
    }
    return starts;
  }

  async #read(object: string): Promise<ReportObjects | null> {
    const colon = object.indexOf(':');
    let name: string | null = object.slice(colon + 1);
    if (object.slice(0, colon) === 'report') name = text((await bodyOf(this.ctx, 'report', name))?.['reportType']);
    if (name === null) return null;
    const body = await bodyOf(this.ctx, 'reportType', name);
    return body ? objectsOf(body) : automatic(name);
  }
}
