import { describe, expect, it } from 'vitest';
import { checkFormula } from '../../src/formula/index.js';
import { useDatabase } from './database.js';
import { environment, formula, type FieldSpec } from './fields.js';
import { FormulaWriter, KINDS, RESULT, THING, ZONE } from './generated.js';
import { compareWithSql, NOW, USER } from './parity.js';
import { randomizer } from './records.js';

const ROUNDS = Number(process.env['FORMULA_ROUNDS'] ?? 12);
const FORMULAS = 40;

/** Random formulas over random records: the evaluator and PostgreSQL must agree on every value and every #Error!. */
describe('evaluator and PostgreSQL agree', () => {
  const db = useDatabase();
  const user = { ...USER, values: { City: 'North', Goal__c: 40 } };
  const personal = { City: { type: 'string' }, Goal__c: { type: 'double', scale: 0 } } satisfies Record<string, FieldSpec>;

  for (let round = 0; round < ROUNDS; round += 1) {
    it(`for ${FORMULAS} generated formulas, round ${round + 1}`, async () => {
      const writer = new FormulaWriter(randomizer(1000 + round));
      const made: Record<string, FieldSpec> = {};
      const objects = { Thing: { ...THING, ...made }, Zone__c: ZONE, User: personal };
      for (let i = 0; Object.keys(made).length < FORMULAS && i < FORMULAS * 5; i += 1) {
        const kind = KINDS[i % KINDS.length]!;
        const source = writer.write(kind, 3);
        const check = checkFormula(source, environment(objects, 'Thing'), RESULT[kind]);
        // NULL in some places leaves no type to work with.
        if (check.errors.length === 0) made[`F${i}__c`] = formula(RESULT[kind], source, { blankAsZero: i % 2 === 0, ...(kind === 'number' ? { scale: 6 } : {}) });
      }
      const report = await compareWithSql(db(), {
        env: environment({ ...objects, Thing: { ...THING, ...made } }, 'Thing'), fields: Object.keys(made), records: 30, seed: round, user, now: NOW,
      });
      const shown = report.differences.map((line) => `${made[line.split(' ')[0]!]!.formula}\n  ${line}`);
      expect(shown.slice(0, 3)).toEqual([]);
    }, 30_000);
  }
});
