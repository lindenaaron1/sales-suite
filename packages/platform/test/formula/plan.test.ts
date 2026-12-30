import { describe, expect, it } from 'vitest';
import type { RecordValues } from '../../src/contracts.js';
import {
  checkFormula, compileFormula, evaluateFormula, planFormulaFields, type CompileContext,
} from '../../src/formula/index.js';
import { useDatabase } from './database.js';
import { environment, type FieldSpec } from './fields.js';
import { compareWithSql, NOW, USER } from './parity.js';
import { SAMPLE_OBJECTS, SAMPLE_TEXTS } from './samples.js';

const db = useDatabase();

const context = (params: string[]): CompileContext => ({
  user: USER, now: NOW, timeZone: USER.timeZone, column: (path) => `r."${path}"`, param: (value) => `$${params.push(value)}`,
});

describe('the sample formulas', () => {
  const fields = Object.entries(SAMPLE_OBJECTS['Parcel']!).filter(([, f]) => f.formula !== undefined);

  it('have no errors', () => {
    for (const [name, field] of fields) {
      const env = environment(SAMPLE_OBJECTS, 'Parcel', { kind: 'formulaField', blankAsZero: field.blankAsZero ?? false });
      expect([name, checkFormula(field.formula!, env, field.resultType).errors]).toEqual([name, []]);
    }
  });

  it('give the same answers in PostgreSQL, for several people and moments', async () => {
    const people: RecordValues[] = [
      {}, { Round_Regions__c: 'Coast;Hills', Sort_1__c: 'Town', Round_Size__c: 40 },
      { Round_Contents__c: 'Food;Glass', Sort_1__c: 'Postage', Sort_1_Back__c: true, Sort_2__c: 'Region' }, { Round_Only_New__c: true, Sort_1__c: 'Stops' },
    ];
    for (const [i, values] of people.entries()) {
      const now = new Date(['2026-12-21T20:15:30Z', '2026-07-01T13:00:00Z', '2026-03-08T07:30:00Z', '2026-06-10T02:10:00Z'][i]!);
      const report = await compareWithSql(db(), {
        env: environment(SAMPLE_OBJECTS, 'Parcel'), fields: fields.map(([name]) => name), records: 80, seed: i, now, texts: SAMPLE_TEXTS,
        user: { ...USER, values },
      });
      expect(report.differences.slice(0, 3)).toEqual([]);
    }
  }, 30_000);
});

describe('the plan of a query', () => {
  it('works shared fields out once, so its size follows the formulas and not their nesting', () => {
    const chain = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`F${i + 1}__c`, {
      type: 'formula' as const, resultType: 'double' as const, scale: 2,
      formula: `IF(F${i}__c > ${i}, F${i}__c + 1, F${i}__c / (F${i}__c - 3)) + F${i}__c`,
    }]));
    const env = environment({ Thing: { F0__c: { type: 'double', scale: 2 }, ...chain } }, 'Thing');
    const plan = planFormulaFields(['F30__c', 'F29__c'], env, context([]));
    expect(plan.joins.length).toBeLessThan(25_000);
    expect(plan.steps.length).toBeLessThanOrEqual(70);
  });

  it('asks for each column once and adds only the parameters it uses', () => {
    const params: string[] = [];
    const asked: string[] = [];
    const env = environment(SAMPLE_OBJECTS, 'Parcel');
    const base = context(params);
    const plan = planFormulaFields(['Load_Key__c', 'State_Line__c'], env, {
      ...base, user: { ...USER, values: { Round_Regions__c: 'Coast', Sort_1__c: 'Town' } }, column: (path) => { asked.push(path); return base.column(path); },
    });
    expect(new Set(asked).size).toBe(asked.length);
    const sql = plan.joins + [...plan.fields.values()].map((f) => f.sql).join('');
    params.forEach((_, i) => expect(sql).toContain(`$${i + 1}`));
    expect(sql).not.toMatch(/[\0\x02]/);
  });

  it('survives the longest chains that fit into 3,900 characters, with the shortest names a field can have', async () => {
    const long = (resultType: 'double' | 'string', field: string, operator: string): FieldSpec => {
      const terms = Math.floor((3_900 + operator.length) / (field.length + operator.length));
      return { type: 'formula', resultType, scale: 0, formula: Array(terms).fill(field).join(operator) };
    };
    const fields = {
      Sum__c: long('double', 'A__c', '+'), Text__c: long('string', 'Id', '&'), Mixed__c: long('double', 'A__c', '-'), Joined__c: long('string', 'Id', '+'),
    };
    const env = environment({ Thing: { A__c: { type: 'double', scale: 0 }, Id: { type: 'string' }, ...fields } }, 'Thing', { kind: 'formulaField' });
    for (const field of Object.values(fields)) expect(checkFormula(field.formula!, env).errors).toEqual([]);
    expect((await compareWithSql(db(), { env, fields: Object.keys(fields), records: 5 })).differences).toEqual([]);
  });

  it('checks and works out a chain of any length, and refuses what would hold the database up', () => {
    const env = environment({ Thing: { A: { type: 'double', scale: 0 } } }, 'Thing');
    const run = { user: USER, now: NOW, timeZone: USER.timeZone, values: () => 1 };
    const sum = Array(60_000).fill('A').join(' + ');
    expect(evaluateFormula(sum, env, run)).toBe(60_000);
    expect(compileFormula(Array(8_000).fill('A').join(' + '), env, context([])).length).toBeGreaterThan(8_000);
    expect(() => compileFormula(sum, env, context([]))).toThrow('Compiled formula is too big to execute');
    expect(checkFormula(sum, env).errors.map((e) => e.message)).toEqual([expect.stringMatching(/^Error: Formula is too long/)]);
    const divisions = Array(1_900).fill('A').join('/');
    expect(evaluateFormula(divisions, env, run)).toBe(1);
    expect(() => compileFormula(divisions, env, context([]))).toThrow('Compiled formula is too big to execute');
  });

  it('does not double the work with every CASE inside another', () => {
    let nested = 'A__c / B__c';
    for (let i = 0; i < 40; i += 1) nested = `CASE(A__c, ${i}, 1, ${nested})`;
    const env = environment({ Thing: { A__c: { type: 'double', scale: 0 }, B__c: { type: 'double', scale: 0 } } }, 'Thing');
    expect(compileFormula(nested, env, context([])).length).toBeLessThan(20_000);
    const values = (path: string): number => (path === 'A__c' ? 100 : 4);
    expect(evaluateFormula(nested, env, { user: USER, now: NOW, timeZone: USER.timeZone, values })).toBe(25);
  });
});
