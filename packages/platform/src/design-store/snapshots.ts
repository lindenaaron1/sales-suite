import type { Db, Design, DesignKind, JsonObject } from '../contracts.js';
import { isTransaction, type DatabaseTx } from '../db/database.js';
import type { LockedPart } from './types.js';

export interface StoredDesign {
  readonly newest: Design;
  readonly active: Design | null;
  readonly createdBy: string;
  readonly lockedParts: readonly LockedPart[];
}

/** Every design of one kind, by lower-case name. */
export type KindSnapshot = ReadonlyMap<string, StoredDesign>;

interface DesignRow {
  id: string; kind: DesignKind; name: string; label: string; version: number; active_version: number | null; locked: boolean;
  lock_reason: string | null; locked_parts: LockedPart[]; owner_id: string | null; updated_at: string; updated_by: string; created_at: string; created_by: string;
  body: JsonObject; active_label: string | null; active_body: JsonObject | null;
}

export const DESIGN_COLUMNS = `d.id, d.kind, d.name, d.label, d.version, d.active_version, d.locked, d.lock_reason, d.locked_parts,
  d.owner_id, d.updated_at, d.updated_by, d.created_at, d.created_by, v.body,
  CASE WHEN d.active_version <> d.version THEN a.label END AS active_label,
  CASE WHEN d.active_version <> d.version THEN a.body END AS active_body`;

export const DESIGN_TABLES = `crm_designs d
  JOIN crm_design_versions v ON v.design_id = d.id AND v.version = d.version
  LEFT JOIN crm_design_versions a ON a.design_id = d.id AND a.version = d.active_version`;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

export function storedDesign(row: DesignRow): StoredDesign {
  const newest: Design = deepFreeze({
    id: row.id, kind: row.kind, name: row.name, label: row.label, body: row.body, version: row.version, activeVersion: row.active_version,
    locked: row.locked, lockReason: row.lock_reason, ownerId: row.owner_id, createdAt: row.created_at, updatedAt: row.updated_at, updatedBy: row.updated_by,
  });
  const active = row.active_version === null ? null
    : row.active_version === row.version ? newest
      : deepFreeze({ ...newest, label: row.active_label!, body: row.active_body! });
  return { newest, active, createdBy: row.created_by, lockedParts: deepFreeze(row.locked_parts) };
}

/**
 * Cached reads. Each kind has a generation number that changes with every change to it; a copy is kept under the number
 * it was read with, so it can never be wrong, only old. The numbers themselves are asked for at most every `maxAgeMs`,
 * and again at once after a change made by this process.
 */
export class DesignSnapshots {
  readonly #kept = new Map<DesignKind, { generation: number; snapshot: KindSnapshot }[]>();
  readonly #changedIn = new WeakSet<object>();
  #numbers: { at: number; map: ReadonlyMap<DesignKind, number> } | null = null;
  /** Goes up with every change made by this process. */
  #changes = 0;

  constructor(private readonly maxAgeMs: number) {}

  /** Call inside the transaction of a change, after raising the kind's number. */
  noteChange(tx: DatabaseTx): void {
    this.#changedIn.add(tx.root);
    tx.afterCommit(() => {
      this.#numbers = null;
      this.#changes += 1;
    });
  }

  async generations(db: Db): Promise<ReadonlyMap<DesignKind, number>> {
    const ownChange = isTransaction(db) && this.#changedIn.has((db as DatabaseTx).root ?? db);
    if (!ownChange && this.#numbers && performance.now() - this.#numbers.at < this.maxAgeMs) return this.#numbers.map;
    const [at, changes] = [performance.now(), this.#changes];
    const { rows } = await db.query<{ kind: DesignKind; generation: number }>('SELECT kind, generation FROM crm_design_state');
    const map = new Map(rows.map((r) => [r.kind, Number(r.generation)]));
    // A transaction may see an older moment (an export, a report), and so may an answer that a change of ours overtook: neither is for everybody.
    if (!isTransaction(db) && changes === this.#changes) this.#numbers = { at, map };
    return map;
  }

  async kind(db: Db, kind: DesignKind): Promise<KindSnapshot> {
    return this.#of(db, kind, await this.generations(db));
  }

  /** Several kinds, in the order asked for, with one question for their numbers. */
  async kinds(db: Db, kinds: readonly DesignKind[]): Promise<KindSnapshot[]> {
    const numbers = await this.generations(db);
    const found: KindSnapshot[] = [];
    for (const kind of kinds) found.push(await this.#of(db, kind, numbers));
    return found;
  }

  async #of(db: Db, kind: DesignKind, numbers: ReadonlyMap<DesignKind, number>): Promise<KindSnapshot> {
    const wanted = numbers.get(kind) ?? 0;
    const kept = this.#kept.get(kind)?.find((k) => k.generation === wanted);
    if (kept) return kept.snapshot;

    // The number and the designs in one statement, so that they belong together.
    const { rows } = await db.query<DesignRow & { generation: number | null }>(
      `SELECT s.generation, x.* FROM (SELECT (SELECT generation FROM crm_design_state WHERE kind = $1) AS generation) s
       LEFT JOIN (SELECT ${DESIGN_COLUMNS} FROM ${DESIGN_TABLES} WHERE d.kind = $1 AND d.deleted_at IS NULL) x ON true
       ORDER BY lower(x.name)`, [kind]);
    const generation = Number(rows[0]?.generation ?? 0);
    const snapshot: KindSnapshot = new Map(rows.filter((r) => r.id !== null).map((r) => [r.name.toLowerCase(), storedDesign(r)]));
    this.#kept.set(kind, [{ generation, snapshot }, ...(this.#kept.get(kind) ?? []).filter((k) => k.generation !== generation)].slice(0, 3));
    return snapshot;
  }
}
