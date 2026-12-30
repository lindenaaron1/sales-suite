import { CLOSED_RECORD, type CrmRecord, type FieldDef, type QuerySpec, type RecordValues, type RunContext } from '@sales-suite/platform';
import type { QueryView, RecordView } from '@sales-suite/platform/api';
import { relationshipOf } from '@sales-suite/platform/records';
import { notFound } from '@sales-suite/app-builder';
import type { Core } from '../core/core.js';
import { SYSTEM_USER } from '../core/users.js';
import { displayText, typeOf } from './display.js';
import type { Reaching } from '../team/rows.js';
import { Schemas } from './schemas.js';

const MAX_ROWS = 2000;

interface Shown {
  readonly path: string;
  readonly field: FieldDef;
  /** Where the name of the record it points at is read. */
  readonly nameAt: string | null;
}

interface Plan {
  readonly shown: readonly Shown[];
  readonly ask: readonly string[];
}

/** Records as the screens get them. One for each request. */
export class Views {
  readonly schemas: Schemas;
  readonly #plans = new Map<string, Promise<Plan>>();

  #held: Promise<Reaching | null> | null = null;

  constructor(private readonly core: Pick<Core, 'platform' | 'gate'>, readonly ctx: RunContext) {
    this.schemas = new Schemas(core.platform, ctx, async () => {
      const reaching = await this.#reaching();
      return reaching && ((object) => !reaching.may(object, 'see'));
    });
  }

  /** What the person of this request reaches; null when nothing is closed to them. */
  #reaching(): Promise<Reaching | null> {
    return (this.#held ??= this.core.gate.held(this.ctx));
  }

  async find(object: string, id: string, paths: readonly string[] | null = null): Promise<RecordView | null> {
    const plan = await this.#plan(object, paths);
    const record = await this.core.platform.records.get(this.ctx, object, id, plan.ask);
    return record && (await this.#views(object, [record], plan))[0]!;
  }

  /** Whether the person may change and delete each record is part of what the screens get. */
  async #views(object: string, records: readonly CrmRecord[], plan: Plan): Promise<RecordView[]> {
    const reaching = await this.#reaching();
    if (!reaching || records.length === 0) return records.map((r) => this.#view(r, plan, false));
    const ids = records.map((r) => r.id);
    const [edit, remove] = await Promise.all([this.core.gate.within(this.ctx, object, ids, 'edit', { deleted: true }), this.core.gate.within(this.ctx, object, ids, 'delete', { deleted: true })]);
    return records.map((r) => {
      const view = this.#view(r, plan, true);
      return { ...view, access: { edit: view.access.edit && edit.has(r.id), delete: view.access.delete && remove.has(r.id) } };
    });
  }

  async get(object: string, id: string, paths: readonly string[] | null = null): Promise<RecordView> {
    const found = await this.find(object, id, paths);
    if (!found) throw notFound('This record');
    return found;
  }

  async query(spec: QuerySpec): Promise<QueryView> {
    const plan = await this.#plan(spec.object, spec.fields);
    const { records, total } = await this.core.platform.records.query(this.ctx, { ...spec, fields: plan.ask, limit: Math.min(spec.limit ?? MAX_ROWS, MAX_ROWS) });
    return { records: await this.#views(spec.object, records, plan), total: total ?? null };
  }

  /** Records by id, in the order of the ids; those that are gone are left out. */
  async byIds(object: string, ids: readonly string[], paths: readonly string[]): Promise<readonly RecordView[]> {
    if (ids.length === 0) return [];
    const { records } = await this.query({ object, fields: paths, filters: [{ field: 'Id', operator: 'in', value: [...ids] }] });
    const found = new Map(records.map((r) => [r.id, r]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }

  #plan(object: string, paths: readonly string[] | null): Promise<Plan> {
    const key = JSON.stringify([object, paths]);
    let plan = this.#plans.get(key);
    if (!plan) {
      plan = this.#makePlan(object, paths);
      this.#plans.set(key, plan);
    }
    return plan;
  }

  /** A field that is not there any more, or that the person may not see, is left out: an old layout must still open. */
  async #makePlan(object: string, paths: readonly string[] | null): Promise<Plan> {
    const wanted = paths ?? (await this.schemas.forPerson(object)).fields.map((f) => f.name);
    const shown: Shown[] = [];
    for (const path of new Set(wanted)) {
      const field = await this.schemas.field(object, path);
      if (!field) continue;
      const before = path.slice(0, path.lastIndexOf('.') + 1);
      shown.push({ path, field, nameAt: await this.#nameAt(object, before, field) });
    }
    const extra = [...shown.map((s) => s.nameAt), ...(object === 'Lead' ? ['IsConverted'] : [])].filter((p) => p !== null);
    return { shown, ask: [...new Set([...shown.map((s) => s.path), ...extra])] };
  }

  async #nameAt(object: string, before: string, field: FieldDef): Promise<string | null> {
    const relationship = field.type === 'reference' ? relationshipOf(field) : null;
    if (!relationship) return null;
    const step = `${before}${relationship}`;
    if (await this.schemas.field(object, `${step}.Name`)) return `${step}.Name`;
    for (const target of field.referenceTo ?? []) {
      if (!(await this.schemas.has(target))) continue;
      const { nameField } = await this.schemas.describe(target);
      if (await this.schemas.field(object, `${step}.${nameField}`)) return `${step}.${nameField}`;
    }
    return null;
  }

  /**
   * `held`: something is closed to the person, so a lookup without a name points at a record that is out of their reach.
   * What the program made itself has nobody as its maker, and says so as the history of a record does.
   */
  #view(record: CrmRecord, { shown }: Plan, held: boolean): RecordView {
    const values: RecordValues = {};
    const html: string[] = [];
    const display: Record<string, string> = {};
    for (const { path, field, nameAt } of shown) {
      const value = record.values[path] ?? null;
      values[path] = value;
      const text = typeOf(field) === 'reference' ? (value === null ? '' : String((nameAt && record.values[nameAt]) ?? (value === SYSTEM_USER.id ? BY_THE_PROGRAM : held ? CLOSED_RECORD : value))) : displayText(field, value, this.ctx.user.timeZone);
      if (text === '') continue;
      display[path] = text;
      if (field.htmlFormatted) html.push(path);
    }
    return { id: record.id, object: record.object, values, display, access: accessOf(record), ...(html.length > 0 && { html }) };
  }
}

const BY_THE_PROGRAM = 'Automatic';

/** A converted lead can't be changed or deleted, and the owner of the program can't be deleted. */
function accessOf({ object, values }: CrmRecord): RecordView['access'] {
  const open = values['IsConverted'] !== true;
  return { edit: open, delete: open && object !== 'User' };
}
