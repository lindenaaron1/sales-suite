import type { FieldDef, ObjectDescribe, RunContext } from '../../contracts.js';
import { coerce, fieldForPerson, type FieldModel, type Records } from '../../records/index.js';

/** The record a cell means, or why it can't be told. */
export type Found = { readonly id: string } | { readonly problem: string };

const MAX_KEPT = 10_000;

interface Target {
  readonly describe: ObjectDescribe;
  /** Where a cell's text is looked for: the name, unique fields and, for people, the e-mail. */
  readonly fields: readonly string[];
}

const either = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)!}`);

/** Finds the records that lookup columns name: by id, by name or by a unique field. */
export class LookupFinder {
  readonly #targets = new Map<string, readonly Target[]>();
  readonly #known = new Map<string, Found>();

  constructor(private readonly records: Pick<Records, 'describe' | 'query' | 'objects'>, private readonly maxKept = MAX_KEPT) {}

  async prepare(ctx: RunContext, fields: readonly FieldDef[]): Promise<void> {
    const existing = new Set((await this.records.objects()).map((o) => o.name));
    for (const field of fields.filter((f) => f.type === 'reference')) {
      const targets: Target[] = [];
      for (const name of (field.referenceTo ?? []).filter((n) => existing.has(n))) {
        const describe = await this.records.describe(name);
        const own = describe.fields.filter((f) => fieldForPerson(ctx, f) && ['string', 'email', 'phone', 'name', 'autonumber'].includes(f.type)
          && (f.name === describe.nameField || f.unique || f.externalId || (name === 'User' && f.name === 'Email')));
        targets.push({ describe, fields: own.map((f) => f.name) });
      }
      this.#targets.set(field.name, targets);
    }
  }

  /** Before the columns of a batch are loaded, never between them: `find` needs what all of them found. */
  makeRoom(): void {
    if (this.#known.size > this.maxKept) this.#known.clear();
  }

  /** Looks up every text of one column at once; afterwards `find` answers without asking the database. */
  async load(ctx: RunContext, field: FieldDef, texts: readonly string[]): Promise<void> {
    const targets = this.#targets.get(field.name) ?? [];
    const open = [...new Set(texts.map((t) => t.toLowerCase()))].filter((t) => t !== '' && !this.#known.has(`${field.name} ${t}`));
    const words = open.filter((t) => !texts.some((x) => x.toLowerCase() === t && this.#idOf(field, x) !== null));
    if (words.length === 0) return;
    const ids = new Map<string, Set<string>>(words.map((w) => [w, new Set()]));
    for (const { describe, fields } of targets) {
      for (const name of fields) {
        const { records } = await this.records.query(ctx, { object: describe.name, fields: [name], filters: [{ field: name, operator: 'in', value: words, literal: true }] });
        for (const record of records) ids.get(String(record.values[name] ?? '').toLowerCase())?.add(record.id);
      }
    }
    const what = either(targets.map((t) => t.describe.label)) || 'record';
    // For people the e-mail goes without saying.
    const own = targets.filter((t) => t.describe.name !== 'User').flatMap(({ describe, fields }) => fields.filter((f) => f !== describe.nameField).map((f) => describe.fields.find((d) => d.name === f)!.label));
    const by = either(['name', ...new Set(own)]);
    for (const [word, found] of ids) {
      this.#known.set(`${field.name} ${word}`, found.size === 1 ? { id: [...found][0]! }
        : { problem: `${field.label}: ${found.size === 0 ? 'no' : 'more than one'} ${what} has this ${by}` });
    }
  }

  find(field: FieldDef, text: string): Found {
    const id = this.#idOf(field, text);
    return id !== null ? { id } : this.#known.get(`${field.name} ${text.toLowerCase()}`) ?? { problem: `${field.label}: not found` };
  }

  /** The 18-character id of a cell that holds an id; some reports write only its first 15 characters. */
  #idOf(field: FieldDef, text: string): string | null {
    if (!/^(?:[A-Za-z0-9]{15}|[A-Za-z0-9]{18})$/.test(text) || !this.#targets.get(field.name)?.some((t) => text.startsWith(t.describe.keyPrefix))) return null;
    const { value } = coerce(field as FieldModel, text, 'UTC');
    return typeof value === 'string' ? value : null;
  }
}
