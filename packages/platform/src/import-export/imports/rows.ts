import type { FieldDef, FieldValue, ObjectDescribe, RecordValues, RunContext, UserContext } from '../../contracts.js';
import { coerce, type FieldModel, type Records } from '../../records/index.js';
import type { SheetRow } from '../read/table.js';
import { NEVER_CLEARED } from './fields.js';
import { LookupFinder } from './lookups.js';
import { notThere, rowMessage } from './messages.js';
import type { CheckedPlan } from './plan.js';
import { fullZipCodes, tidyCell, tidyRow } from './values.js';

/** The server's own cleaning of a row (one spelling per city), by field name; it gives back the texts to use. */
export type CleanRow = (object: string, texts: Readonly<Record<string, string>>) => Readonly<Record<string, string>>;

/** The same for a row that changes a record: `given` holds its filled cells, `stored` the whole record as it stands. */
export type CleanUpdate = (object: string, given: RecordValues, stored: RecordValues) => RecordValues;

export interface PlannerOptions {
  readonly cleanRow?: CleanRow;
  readonly cleanUpdate?: CleanUpdate;
  /** How many texts of lookup columns are remembered from batch to batch. */
  readonly keptLookups?: number;
  /** Whether records can be closed to this person. A record that a save doesn't find is then not said to be deleted. Without it, no. */
  readonly held?: (user: UserContext) => boolean;
}

/** A row read from the file: its values in the fields' own form. Blank cells are not among them. */
export interface ReadRow {
  readonly number: number;
  readonly values: RecordValues;
  /** Mapped fields whose cell is blank. */
  readonly blanks: readonly string[];
  /** What the match fields hold, in the form in which two values are the same; null when one is blank. */
  readonly key: string | null;
  readonly problem: string | null;
}

export type RowPlan =
  | { readonly row: ReadRow; readonly action: 'create'; readonly values: RecordValues }
  | { readonly row: ReadRow; readonly action: 'update'; readonly id: string; readonly values: RecordValues; readonly before: RecordValues; readonly kept: number }
  | { readonly row: ReadRow; readonly action: 'unchanged'; readonly id: string; readonly kept: number }
  | { readonly row: ReadRow; readonly action: 'failed'; readonly id: string | null; readonly message: string };

/** Fields a table keeps: what a backup holds and what an undo can put back. */
export function storedNames(describe: ObjectDescribe): string[] {
  return describe.fields.filter((f) => !['formula', 'rollup', 'name', 'address', 'location'].includes(f.type)).map((f) => f.name);
}

const isBlank = (value: FieldValue | undefined): boolean => value === null || value === undefined || value === '';
/** For "Fill only empty fields": a box nobody ticked is empty, although it holds "false". */
const isFilled = (value: FieldValue): boolean => !isBlank(value) && value !== false;

/** What a formula leaves behind that found nothing or no longer works. It is no value. */
const EXCEL_ERROR = /^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!|FIELD!|BLOCKED!)$/;

/** "1.200" is 1,200 in many countries. Read as 1.2 it would be saved a thousand times too small, and nobody would see it. */
const isUnclear = (field: FieldDef, text: string): boolean =>
  (field.type === 'currency' || field.type === 'double' || field.type === 'int') && (field.scale ?? 0) < 3 && /^-?[1-9]\d{0,2}\.\d{3}$/.test(text);

/** Turns rows of the file into what to do with each: the preview, the backup and the import all go through here. */
export class RowPlanner {
  readonly #lookups: LookupFinder;
  readonly #seen = new Set<string>();

  constructor(private readonly records: Pick<Records, 'describe' | 'query' | 'objects' | 'lock'>, readonly checked: CheckedPlan, private readonly options: PlannerOptions = {}) {
    this.#lookups = new LookupFinder(records, options.keptLookups);
  }

  held({ user }: Pick<RunContext, 'user'>): boolean {
    return this.options.held?.(user) === true;
  }

  /** Before the first row, and never inside a transaction: descriptions are read on a connection of their own. */
  async prepare(ctx: RunContext): Promise<void> {
    await this.#lookups.prepare(ctx, this.checked.fields.map((f) => f.field));
  }

  /** Remembers the keys of the rows it reads, so rows that were done before a restart must go through here again. */
  async read(ctx: RunContext, rows: readonly SheetRow[]): Promise<ReadRow[]> {
    const texts = rows.map((row) => this.#texts(row));
    this.#lookups.makeRoom();
    for (const { field } of this.checked.fields) {
      if (field.type === 'reference') await this.#lookups.load(ctx, field, texts.map((t) => t[field.name]!));
    }
    return rows.map((row, i) => this.#readRow(ctx, row.number, texts[i]!));
  }

  #texts(row: SheetRow): Record<string, string> {
    const texts = tidyRow(this.checked.fields, row.cells);
    return this.options.cleanRow ? { ...texts, ...this.options.cleanRow(this.checked.describe.name, texts) } : texts;
  }

  #readRow(ctx: RunContext, number: number, texts: Readonly<Record<string, string>>): ReadRow {
    const values: RecordValues = {};
    const blanks: string[] = [];
    const problems: string[] = [];
    for (const { field, pointDecimals } of this.checked.fields) {
      const text = texts[field.name]!;
      if (text === '') {
        blanks.push(field.name);
        continue;
      }
      if (EXCEL_ERROR.test(text)) {
        problems.push(`${field.label}: the cell holds the Excel error ${text}`);
        continue;
      }
      if (field.type === 'reference') {
        const found = this.#lookups.find(field, text);
        if ('id' in found) values[field.name] = found.id;
        else problems.push(found.problem);
        continue;
      }
      const result = coerce(field as FieldModel, text, ctx.user.timeZone, { exact: true });
      if (result.error) problems.push(rowMessage(this.checked.describe, [result.error]));
      else if (result.value === null) blanks.push(field.name);
      else if (!pointDecimals && isUnclear(field, text)) problems.push(`${field.label}: ${text} may mean ${text.replace('.', ',')} or ${Number(text)}. Write it without a point for thousands`);
      else values[field.name] = result.value;
    }
    const { match, plan } = this.checked;
    const key = this.#key(ctx, texts);
    const blankMatch = match.find((f) => blanks.includes(f.name));
    if (key !== null && problems.length === 0) {
      if (this.#seen.has(key)) problems.push(`Another row above has the same ${match.map((f) => f.label).join(' and ')}, so this one was not used`);
      this.#seen.add(key);
    } else if (blankMatch && !(plan.mode === 'upsert' && blankMatch.name === 'Id')) {
      problems.push(`${blankMatch.label} is blank, so this row can't be matched`);
    }
    return { number, values, blanks, key, problem: problems.length > 0 ? problems.join('; ') : null };
  }

  #key(ctx: RunContext, texts: Readonly<Record<string, string>>): string | null {
    const parts = this.checked.match.map((field) => {
      const { value } = coerce(field as FieldModel, texts[field.name]!, ctx.user.timeZone);
      return isBlank(value) ? null : keyText(field, value!);
    });
    return parts.length > 0 && parts.every((p) => p !== null) ? parts.join('\n') : null;
  }

  /** The records the rows match: ids by key. */
  async match(ctx: RunContext, rows: readonly ReadRow[]): Promise<Map<string, string[]>> {
    const { match, describe } = this.checked;
    const found = new Map<string, string[]>();
    const usable = rows.filter((r) => r.key !== null && r.problem === null);
    const first = match[0];
    if (!first || usable.length === 0) return found;
    const { records } = await this.records.query(ctx, {
      object: describe.name, fields: ['Id', ...match.map((f) => f.name)],
      filters: [{ field: first.name, operator: 'in', value: [...new Set(usable.map((r) => r.values[first.name] as Exclude<FieldValue, null>))], literal: true }],
    });
    for (const record of records) {
      const key = this.#recordKey(record.id, record.values);
      found.set(key, [...(found.get(key) ?? []), record.id]);
    }
    return found;
  }

  #recordKey(id: string, values: RecordValues): string {
    return this.checked.match.map((f) => {
      const value = f.name === 'Id' ? id : values[f.name];
      return isBlank(value) ? '' : keyText(f, value!);
    }).join('\n');
  }

  /** What becomes of each row, by the records as they stand. Holds the matched records until the transaction ends. */
  async decide(ctx: RunContext, rows: readonly ReadRow[]): Promise<RowPlan[]> {
    const { describe } = this.checked;
    const byKey = await this.match(ctx, rows);
    const ids = [...new Set([...byKey.values()].filter((v) => v.length === 1).flat())];
    if (ids.length > 0) await this.records.lock(ctx, describe.name, ids);
    const current = new Map((await readStored(this.records, ctx, describe, ids)).map((r) => [r.id, r.values]));

    return rows.map((row) => this.#decideRow(ctx, row, row.key === null ? [] : byKey.get(row.key) ?? [], current));
  }

  #decideRow(ctx: RunContext, row: ReadRow, matched: readonly string[], current: ReadonlyMap<string, RecordValues>): RowPlan {
    const { describe, plan, match } = this.checked;
    if (row.problem !== null) return { row, action: 'failed', id: null, message: row.problem };
    if (matched.length > 1) return { row, action: 'failed', id: null, message: `This row matches more than one record (${matched.length})` };
    const id = matched[0];
    if (id === undefined) {
      if (plan.mode === 'update' || (row.key !== null && match[0]!.name === 'Id')) {
        return { row, action: 'failed', id: null, message: `No ${describe.label.toLowerCase()} has this ${match.map((f) => f.label).join(' and ')}, so nothing was changed` };
      }
      return { row, action: 'create', values: this.#newValues(row) };
    }
    const before = current.get(id);
    if (!before) return { row, action: 'failed', id, message: notThere(this.held(ctx)) };
    // Someone may have changed it between the search and the lock.
    if (this.#recordKey(id, before) !== row.key) return { row, action: 'failed', id, message: `The ${match.map((f) => f.label).join(' or ')} of the record was changed a moment ago, so it no longer matches this row` };
    const fillOnly = plan.fillOnly === true;
    const cleared = fillOnly ? undefined : [...NEVER_CLEARED].find((name) => before[name] === true && row.values[name] === false);
    if (cleared) return { row, action: 'failed', id, message: `${this.checked.fields.find((f) => f.field.name === cleared)!.field.label} can't be turned off by an import` };
    const values = this.#changes(ctx, row, before, fillOnly);
    const kept = fillOnly ? this.#differing(row, before) : 0;
    return Object.keys(values).length > 0 ? { row, action: 'update', id, values, before, kept } : { row, action: 'unchanged', id, kept };
  }

  /** How many cells say something else than the record, which keeps its value. */
  #differing({ values }: ReadRow, before: RecordValues): number {
    const matched = new Set(['Id', ...this.checked.match.map((f) => f.name)]);
    return this.checked.fields.filter(({ field }) => {
      const [mine, now] = [values[field.name], before[field.name] ?? null];
      return !matched.has(field.name) && !isBlank(mine) && isFilled(now) && keyText(field, mine!) !== keyText(field, now!);
    }).length;
  }

  #newValues({ values }: ReadRow): RecordValues {
    const { plan, describe } = this.checked;
    const { Id: _, ...own } = values;
    const has = (name: string): boolean => describe.fields.some((f) => f.name === name);
    if (plan.ownerId && !('OwnerId' in own) && has('OwnerId')) own['OwnerId'] = plan.ownerId;
    if (plan.leadSource && !('LeadSource' in own) && has('LeadSource')) own['LeadSource'] = plan.leadSource;
    return own;
  }

  #changes(ctx: RunContext, row: ReadRow, before: RecordValues, fillOnly: boolean): RecordValues {
    const { plan, match } = this.checked;
    const cleared = Object.fromEntries(plan.blankClears ? row.blanks.filter((name) => !NEVER_CLEARED.has(name)).map((name) => [name, null]) : []);
    const own = { ...row.values, ...fullZipCodes(row.values, { ...before, ...row.values, ...cleared }) };
    const given: RecordValues = { ...own, ...this.#cleaned(ctx, own, before), ...cleared };
    if (plan.ownerForAll && plan.ownerId && !('OwnerId' in given) && 'OwnerId' in before) given['OwnerId'] = plan.ownerId;
    const matched = new Set(['Id', ...match.map((f) => f.name)]);
    return Object.fromEntries(Object.entries(given).filter(([name, value]) => {
      const now = before[name] ?? null;
      if (matched.has(name) || (fillOnly && isFilled(now))) return false;
      return typeof now === 'boolean' ? now !== (value ?? false) : now !== value;
    }));
  }

  /** Only fields the row itself fills are taken over: nobody mapped, saw or agreed to any other. */
  #cleaned(ctx: RunContext, values: RecordValues, before: RecordValues): RecordValues {
    const { describe, fields } = this.checked;
    const cleaned = this.options.cleanUpdate?.(describe.name, { ...values }, before);
    const kept: RecordValues = {};
    if (!cleaned) return kept;
    for (const { field } of fields) {
      const value = cleaned[field.name];
      if (!(field.name in values) || NEVER_CLEARED.has(field.name) || isBlank(value)) continue;
      const result = coerce(field as FieldModel, value, ctx.user.timeZone);
      if (!result.error && result.value !== null) kept[field.name] = result.value;
    }
    return kept;
  }
}

/** Text matches without regard to capitals, as unique fields do, and in the form an import would give it; ids are exact. */
function keyText(field: FieldDef, value: Exclude<FieldValue, null>): string {
  if (field.type === 'id' || field.type === 'reference') return String(value);
  if (typeof value !== 'string') return String(value);
  return tidyCell(field, value).toLowerCase();
}

/** Every stored value of some records, also those hidden from the person: this is for the comparison and the backup. */
export async function readStored(records: Pick<Records, 'query'>, ctx: RunContext, describe: ObjectDescribe, ids: readonly string[]): Promise<{ readonly id: string; readonly values: RecordValues }[]> {
  if (ids.length === 0) return [];
  const { records: found } = await records.query({ ...ctx, source: 'job' }, { object: describe.name, fields: storedNames(describe), filters: [{ field: 'Id', operator: 'in', value: ids }] });
  return [...found];
}
