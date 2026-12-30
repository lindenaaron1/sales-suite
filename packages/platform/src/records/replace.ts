import { SaveError, type RunContext } from '../contracts.js';
import { inTransaction } from '../db/database.js';
import { quoted } from '../db/names.js';
import { mayWrite } from './access.js';
import { UnknownNameError, type FieldModel, type ObjectModel } from './model.js';
import { closedFields, loadForUpdate, newRow, stampOf } from './save/prepare.js';
import { applyStandardBehaviour } from './save/standard.js';
import type { SaveDeps } from './save/types.js';
import { finishValues, updateRows, writeHistory } from './save/write.js';

export interface ReplaceValue {
  readonly object: string;
  readonly field: string;
  /** The stored value, letter for letter. It may be one that the picklist no longer has. */
  readonly from: string;
  /** One of the picklist's values, or null for blank. */
  readonly to: string | null;
}

export interface ReplaceOptions {
  readonly batchSize?: number;
  /** After each batch: how many records were changed so far. */
  readonly onProgress?: (done: number) => void | Promise<void>;
}

const refusal = (field: FieldModel, message: string): SaveError => new SaveError([{ field: field.name, code: 'FIELD_INTEGRITY_EXCEPTION', message }]);

function checked(ctx: RunContext, object: ObjectModel, { field: name, from, to }: ReplaceValue, deps: SaveDeps): FieldModel {
  const field = object.byName.get(name.toLowerCase());
  if (!field) throw new UnknownNameError('INVALID_FIELD', `There is no field ${name} on ${object.def.label}.`);
  if (field.type !== 'picklist' && field.type !== 'multipicklist') throw refusal(field, `${field.label} is not a picklist, so its values can't be replaced.`);
  if (!mayWrite(ctx, field)) throw new SaveError([closedFields([field.name])]);
  const guard = deps.hooks.find((hook) => hook.guardedFields?.[object.def.name]?.includes(field.name));
  if (field.locked || guard) throw refusal(field, `${field.label} follows a locked rule, so its values can't be replaced on all records at once.`);
  if (from === '') throw refusal(field, 'Give the value to replace.');
  if (to === from) throw refusal(field, 'Pick another value than the one to replace.');
  if (to === null && field.required) throw refusal(field, `${field.label} is required, so it can't be made blank.`);
  if (to !== null && !field.picklist?.some((p) => p.value === to)) throw refusal(field, `${field.label} has no value "${to}". Add it to the picklist first.`);
  return field;
}

const valuesIn = (field: FieldModel, stored: string): string[] => (field.type === 'picklist' ? [stored] : stored.split(';'));

function replaced(field: FieldModel, stored: string, from: string, to: string | null): string | null {
  const values = new Set(valuesIn(field, stored).flatMap((v) => (v === from ? to ?? [] : v)));
  const order = (field.picklist ?? []).map((p) => p.value);
  const place = (value: string): number => (order.includes(value) ? order.indexOf(value) : order.length);
  return [...values].sort((a, b) => place(a) - place(b)).join(';') || null;
}

/**
 * "Replace" of a picklist value, on every record of the object, also those in the recycle bin. As there, no
 * automation and no validation rule runs, and who changed the record last, and when, is updated. That is why a field that
 * a locked rule guards is refused: the rule would not run either. It writes the field history.
 * Each batch is a transaction of its own; after an error, running it again does the rest.
 */
export async function replaceValue(ctx: RunContext, objectOf: (ctx: Pick<RunContext, 'db'>) => Promise<ObjectModel>, input: ReplaceValue, options: ReplaceOptions, deps: SaveDeps): Promise<{ readonly count: number }> {
  const size = options.batchSize ?? 500;
  let count = 0;
  let last: string | null = null;
  for (;;) {
    const done: { changed: number; last: string | null } = await inTransaction(ctx.db, async (tx) => {
      const inTx = { ...ctx, db: tx };
      const object = await objectOf(inTx);
      const field = checked(ctx, object, input, deps);
      const column = quoted(field.column!);
      const holds = field.type === 'picklist' ? `${column} = $1` : `position(';' || $1::text || ';' in ';' || ${column} || ';') > 0`;
      const { rows: found } = await tx.query<{ id: string }>(
        `SELECT id FROM ${quoted(object.table)} WHERE ${holds} AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3::int`, [input.from, last, size]);
      const records = await loadForUpdate(inTx, object, found.map((r) => r.id), deps, { deleted: true });
      const rows = [...records].flatMap(([id, { values, secrets }], index) => {
        const stored = values[field.name];
        // Somebody may have changed it before the record was held.
        if (typeof stored !== 'string' || !valuesIn(field, stored).includes(input.from)) return [];
        const now = stampOf(ctx, values);
        const given = { [field.name]: replaced(field, stored, input.from, input.to) };
        const row = newRow(object, index, id, { id, values: given }, given, [], values, { ...values, ...given, LastModifiedDate: now, LastModifiedById: ctx.user.id, SystemModstamp: now }, { ...secrets });
        applyStandardBehaviour(inTx, object, row);
        finishValues(object, row);
        return [row];
      });
      await updateRows(inTx, { object, rows }, deps);
      await writeHistory(inTx, { object, rows });
      return { changed: rows.length, last: found.length === size ? found.at(-1)!.id : null };
    }, { repeatable: true });
    count += done.changed;
    last = done.last;
    await options.onProgress?.(count);
    if (last === null) return { count };
  }
}
