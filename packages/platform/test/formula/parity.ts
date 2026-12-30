import type { FieldValue, UserContext } from '../../src/contracts.js';
import {
  evaluateFormulaFields, planFormulaFields, type FormulaEnv, type FormulaPlan,
} from '../../src/formula/index.js';
import type { FormulaDatabase } from './database.js';
import { randomizer, randomValue } from './records.js';

export const NOW = new Date('2026-12-21T20:15:30.000Z');

export const USER: UserContext = { id: '005xx000001SvogAAC', role: 'admin', values: {}, timeZone: 'America/New_York' };

export interface ParityInput {
  readonly env: FormulaEnv;
  readonly fields: readonly string[];
  readonly records: number;
  readonly user?: UserContext;
  readonly now?: Date;
  readonly texts?: readonly string[];
  readonly seed?: number;
}

export const PG_TYPES: Record<string, string> = {
  boolean: 'boolean', double: 'numeric', currency: 'numeric', percent: 'numeric', int: 'integer', date: 'date', datetime: 'timestamptz',
  time: 'time',
};

/** What a query returns for a value, written so that it can be compared with the evaluator's. */
export function comparableSql(sql: string, type: string): string {
  if (type === 'date') return `to_char(${sql}, 'YYYY-MM-DD')`;
  if (type === 'datetime') return `to_char((${sql}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  if (type === 'time') return `to_char((${sql})::interval, 'HH24:MI:SS.MS"Z"')`;
  return `(${sql})::text`;
}

function comparable(value: FieldValue): string | null {
  return value === null ? null : String(value);
}

export interface ParityReport {
  readonly differences: string[];
  /** For each field, how many records gave a value (not blank, not false) and how many an error. */
  readonly seen: Map<string, { values: number; errors: number }>;
  readonly plan: FormulaPlan;
}

/** Works the fields out for the same made-up records twice, in TypeScript and in PostgreSQL, and lists what differs. */
export async function compareWithSql(db: FormulaDatabase, input: ParityInput): Promise<ParityReport> {
  const { env, now = NOW, user = USER } = input;
  const columns = new Map<string, string>();
  const params: string[] = [];
  const plan = planFormulaFields(input.fields, env, {
    now, user, timeZone: user.timeZone,
    column: (path) => {
      if (!columns.has(path)) columns.set(path, `c${columns.size + 1}`);
      return `r.${columns.get(path)!}`;
    },
    param: (value) => `$${params.push(value)}`,
  });

  const random = randomizer(input.seed ?? 1);
  const records = Array.from({ length: input.records }, () =>
    new Map([...columns.keys()].map((path) => {
      const def = env.field(path) ?? { type: 'double' as const, scale: 6 };
      return [path, randomValue(def, random, { now, ...(input.texts ? { texts: input.texts } : {}) })] as const;
    })));

  const typed = [...columns].map(([path, name]) => `${name} ${PG_TYPES[env.field(path)?.type ?? 'double'] ?? 'text'}`);
  await db.exec(`DROP TABLE IF EXISTS records; CREATE TABLE records (${['id integer', ...typed].join(', ')})`);
  await db.query(`INSERT INTO records SELECT * FROM jsonb_populate_recordset(NULL::records, $1::jsonb)`, [
    JSON.stringify(records.map((record, id) => ({
      id, ...Object.fromEntries([...columns].map(([path, name]) => [name, record.get(path)])),
    }))),
  ]);

  const outputs = [...plan.fields].map(([, f], i) =>
    `${comparableSql(f.sql, f.type)} AS v${i}, ${f.error ?? 'false'} AS e${i}`);
  const { rows } = await db.query<Record<string, string | boolean | null>>(
    `SELECT ${outputs.join(', ')} FROM records r${plan.joins} ORDER BY r.id`, params);

  const differences: string[] = [];
  const seen = new Map(input.fields.map((path) => [path, { values: 0, errors: 0 }]));
  records.forEach((record, id) => {
    const results = evaluateFormulaFields(input.fields, env, {
      now, user, timeZone: user.timeZone, values: (path) => record.get(path) ?? null,
    });
    [...plan.fields].forEach(([path, field], i) => {
      const { value, error } = results.get(path)!;
      const row = rows[id]!;
      const numeric = typeof value === 'number' && row[`v${i}`] !== null;
      const same = numeric ? Number(row[`v${i}`]) === value : row[`v${i}`] === comparable(value);
      if (!same || row[`e${i}`] !== error) {
        differences.push(`${path} (${field.type}): evaluator ${error ? 'ERROR' : JSON.stringify(value)}, `
          + `SQL ${row[`e${i}`] ? 'ERROR' : JSON.stringify(row[`v${i}`])} for ${JSON.stringify(Object.fromEntries(record))}`);
      }
      if (error) seen.get(path)!.errors += 1;
      else if (value !== null && value !== false) seen.get(path)!.values += 1;
    });
  });
  return { differences, seen, plan };
}
