import { SaveError, type FieldError, type SaveOptions } from '../../contracts.js';
import { inTransaction } from '../../db/database.js';
import type { Model, ObjectModel } from '../model.js';
import { uniqueFieldOf } from '../schema/indexes.js';
import { duplicateMessage } from './checks.js';
import { saveBatch, type BatchInput, type TxContext } from './pipeline.js';
import { RefusedRows, type SaveDeps, type SaveResult } from './types.js';

interface DatabaseError extends Error {
  readonly code?: string;
  readonly constraint?: string;
}

/** Failures of the database itself (no connection, a deadlock, out of space): no record is at fault. */
function isOutage(error: unknown): boolean {
  if (error instanceof SaveError) return false;
  const { code, message = '' } = (error ?? {}) as Partial<DatabaseError>;
  if (typeof code === 'string') return /^(08|40|53|55|57|58|XX)/.test(code) || /^E[A-Z]+$/.test(code);
  return /connection (error|terminated|closed)|terminated/i.test(message);
}

function describe(object: ObjectModel, error: unknown): FieldError[] {
  if (error instanceof SaveError) return [...error.errors];
  const { code, constraint, message } = error as DatabaseError;
  if (code === '23505') {
    // Another transaction saved the same value between the check and the write.
    const field = uniqueFieldOf(object, constraint ?? '');
    return [{ field: field?.name ?? null, code: 'DUPLICATE_VALUE', message: field ? duplicateMessage(field) : 'Another record already has a value that must be unique.' }];
  }
  return [{ field: null, code: 'UNKNOWN_EXCEPTION', message: message ?? String(error) }];
}

/**
 * Saves a batch so that one bad record never undoes the others: when a record is refused after the write, the batch is
 * undone and saved again without it; when nobody can say which record is at fault, the batch is halved until it is alone.
 * With `rethrow`, an unexpected error of a single record is thrown as it is.
 */
export async function saveIsolated(ctx: TxContext, model: Model, object: ObjectModel, inputs: readonly BatchInput[], options: SaveOptions, deps: SaveDeps, rethrow: boolean): Promise<Map<number, SaveResult>> {
  const failed = new Map<number, SaveResult>();
  let left = inputs;
  while (left.length > 0) {
    try {
      const saved = await inTransaction(ctx.db, (tx) => saveBatch({ ...ctx, db: tx }, model, object, left, options, deps));
      return new Map([...failed, ...saved]);
    } catch (error) {
      const idOf = (i: BatchInput): string => i.input.id ?? (typeof i.input.values['Id'] === 'string' ? i.input.values['Id'] : i.newId);
      const refused = error instanceof RefusedRows ? left.filter((i) => error.refused.has(idOf(i))) : [];
      if (refused.length > 0) {
        for (const i of refused) failed.set(i.index, { ok: false, id: i.input.id ?? null, errors: (error as RefusedRows).refused.get(idOf(i))! });
        left = left.filter((i) => !refused.includes(i));
        continue;
      }
      if (isOutage(error)) throw error;
      if (left.length === 1) {
        const expected = error instanceof SaveError || /^23/.test((error as DatabaseError).code ?? '');
        if (rethrow && !expected) throw error;
        failed.set(left[0]!.index, { ok: false, id: left[0]!.input.id ?? null, errors: describe(object, error) });
        return failed;
      }
      const middle = Math.ceil(left.length / 2);
      for (const half of [left.slice(0, middle), left.slice(middle)]) {
        for (const [index, result] of await saveIsolated(ctx, model, object, half, options, deps, rethrow)) failed.set(index, result);
      }
      return failed;
    }
  }
  return failed;
}
