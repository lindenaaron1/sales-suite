import type { FieldError, RecordChange, RecordValues, SaveHook } from '../../contracts.js';
import type { FieldCipher } from '../crypto.js';
import type { ObjectModel } from '../model.js';
import type { QueryDeps } from '../query/run.js';

export interface SaveInput {
  /** Absent for a new record. */
  readonly id?: string | null;
  readonly values: RecordValues;
}

export type SaveResult =
  | { readonly ok: true; readonly id: string; readonly created: boolean; readonly changed: readonly string[]; readonly values: RecordValues }
  | { readonly ok: false; readonly id: string | null; readonly errors: readonly FieldError[] };

export interface SaveDeps extends QueryDeps {
  readonly hooks: readonly SaveHook[];
  readonly cipher: FieldCipher;
}

/** One record on its way through a save. */
export interface Row {
  /** Its place in the caller's list. */
  readonly index: number;
  readonly id: string;
  readonly isNew: boolean;
  /** The caller's values, in the field's own form and spelling. */
  readonly given: RecordValues;
  readonly old: RecordValues | null;
  readonly change: RecordChange;
  /** What encrypted fields hold in the database, by field name. */
  readonly secrets: Record<string, string | null>;
  readonly oldSecrets: Readonly<Record<string, string | null>>;
  readonly errors: FieldError[];
}

export interface Batch {
  readonly object: ObjectModel;
  readonly rows: readonly Row[];
}

/** Rows that turned out bad after something was written: the batch is undone and saved again without them. */
export class RefusedRows extends Error {
  constructor(readonly refused: ReadonlyMap<string, readonly FieldError[]>) {
    super('Some records were refused.');
    this.name = 'RefusedRows';
  }
}
