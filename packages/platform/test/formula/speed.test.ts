import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { UserContext } from '../../src/contracts.js';
import { evaluateFormulaFields, planFormulaFields, type FormulaEnv } from '../../src/formula/index.js';
import { useDatabase } from './database.js';
import { environment } from './fields.js';
import { NOW, PG_TYPES, USER } from './parity.js';
import { randomizer, randomValue } from './records.js';
import { SAMPLE_OBJECTS, SAMPLE_TEXTS } from './samples.js';

/**
 * Not part of the normal run. `FORMULA_SPEED=<file>` sorts 100,000 made-up leads by a nested formula and writes the times
 * to that file. PGlite runs in WebAssembly on one core; a real server is several times faster.
 */
const REPORT = process.env['FORMULA_SPEED'];
const ROWS = 100_000;

describe.skipIf(!REPORT)('speed over 100,000 records', () => {
  const db = useDatabase();

  const measure = async (title: string, env: FormulaEnv, filter: string, sort: string, user: UserContext, texts: readonly string[]): Promise<string> => {
    const columns = new Map<string, string>();
    const params: string[] = [];
    const started = performance.now();
    const plan = planFormulaFields([filter, sort], env, {
      now: NOW, user, timeZone: user.timeZone,
      column: (path) => `r.${columns.get(path) ?? columns.set(path, `c${columns.size + 1}`).get(path)!}`,
      param: (value) => `$${params.push(value)}`,
    });
    const compiled = performance.now() - started;

    const random = randomizer(3);
    const typeOf = (path: string): string => PG_TYPES[env.field(path)?.type ?? 'double'] ?? 'text';
    const record = (): Record<string, unknown> => Object.fromEntries([...columns].map(([path, name]) =>
      [name, randomValue(env.field(path)!, random, { now: NOW, texts })]));
    await db().exec(`DROP TABLE IF EXISTS leads; CREATE TABLE leads (${[...columns].map(([path, name]) => `${name} ${typeOf(path)}`).join(', ')})`);
    const some = Array.from({ length: 2_000 }, record);
    await db().query('INSERT INTO leads SELECT s.* FROM jsonb_populate_recordset(NULL::leads, $1::jsonb) s, generate_series(1, $2::int)', [
      JSON.stringify(some), ROWS / some.length,
    ]);

    const fields = plan.fields;
    const key = `(${fields.get(sort)!.sql}) COLLATE "C"`;
    const sql = `SELECT ${key} AS k FROM leads r${plan.joins} WHERE ${fields.get(filter)!.sql} ORDER BY 1 LIMIT 50`;
    const { rows } = await db().query<{ 'QUERY PLAN': string }>(`EXPLAIN (ANALYZE, TIMING OFF) ${sql}`, params);
    const text = rows.map((row) => row['QUERY PLAN']);
    const times = text.filter((line) => /^(Planning|Execution) Time/.test(line)).join(', ');

    const byPath = new Map([...columns].map(([path, name]) => [path, name]));
    const before = performance.now();
    for (const one of some) {
      evaluateFormulaFields([filter, sort], env, {
        now: NOW, user, timeZone: user.timeZone, values: (path) => one[byPath.get(path)!] as never,
      });
    }
    const each = (performance.now() - before) / some.length;
    return `${title}: compile ${compiled.toFixed(1)} ms, SQL ${sql.length} characters, ${times}; evaluator ${each.toFixed(3)} ms a record`;
  };

  it('writes its report', async () => {
    const lines = [await measure('samples', environment(SAMPLE_OBJECTS, 'Parcel'), 'On_Round__c', 'Load_Key__c',
      { ...USER, values: { Round_Regions__c: 'Coast;Hills;Lakes', Sort_1__c: 'Town', Sort_2__c: 'Postage' } }, SAMPLE_TEXTS)];
    writeFileSync(REPORT!, `${lines.join('\n')}\n`);
    expect(lines.length).toBeGreaterThan(0);
  }, 300_000);
});
