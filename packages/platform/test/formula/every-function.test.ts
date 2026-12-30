import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SaveError, type CrmRecord, type FieldType, type FieldValue, type JsonObject, type RecordValues } from '../../src/contracts.js';
import { evaluateFormula, FUNCTION_CATALOG } from '../../src/formula/index.js';
import { functionNames } from '../../src/formula/functions/registry.js';
import { testPlatform, type TestPlatform } from '../support/platform.js';
import { BUTTON_CASES, CLOCK, EXTRA_FIELDS, FIELD_CASES, LEADS, RULE_CASES } from './every-function.cases.js';
import { environment } from './fields.js';

type ResultType = Exclude<FieldType, 'formula' | 'rollup'>;
const RESULT_TYPES: Readonly<Record<string, ResultType>> = {
  Number: 'double', Currency: 'currency', Percent: 'percent', Text: 'string', Date: 'date', DateTime: 'datetime', Time: 'time', Checkbox: 'boolean',
};

/** `Number 2 blank=0` as what the Builder's formula field page sends. */
function formulaField(type: string, formula: string): { body: JsonObject; resultType: ResultType; scale?: number; blankAsZero: boolean } {
  const [name = '', digits] = type.split(' ');
  const scale = digits && /^\d+$/.test(digits) ? Number(digits) : undefined;
  const blankAsZero = type.endsWith('blank=0');
  return {
    resultType: RESULT_TYPES[name]!, scale, blankAsZero,
    body: { type: name, ...(scale !== undefined && { precision: 18, scale }), formula, formulaTreatBlanksAs: blankAsZero ? 'BlankAsZero' : 'BlankAsBlank' },
  };
}

const proved = (rows: readonly (readonly [string, ...unknown[]])[]): string[] => rows.flatMap(([names]) => names.split(' '));
const fieldName = (row: number): string => `Case_${row + 1}__c`;

let p: TestPlatform;
let ids: string[];

beforeAll(async () => {
  p = await testPlatform();
  p.clock.now = CLOCK;
  for (const [name, body] of Object.entries(EXTRA_FIELDS)) {
    await p.schema.createField(p.ctx('builder'), { object: 'Lead', name, label: name, body });
  }
  ids = [];
  for (const values of LEADS) ids.push((await p.records.create(p.ctx(), 'Lead', values)).id);
}, 120_000);
afterAll(() => p.db.close());

describe('every function of the engine', () => {
  it('has a case here', () => {
    const names = functionNames().sort();
    expect([...new Set([...proved(FIELD_CASES), ...proved(RULE_CASES), ...proved(BUTTON_CASES)])].sort()).toEqual(names);
    expect(FUNCTION_CATALOG.map((f) => f.name).sort()).toEqual(names);
    const formulas = [...FIELD_CASES.map(([n, , f]) => [n, f] as const), ...RULE_CASES.map(([n, f]) => [n, f] as const), ...BUTTON_CASES.map(([n, f]) => [n, f] as const)];
    for (const [proves, formula] of formulas) {
      for (const name of proves.split(' ')) expect(formula).toMatch(new RegExp(`\\b${name}\\(`));
    }
  });

  it('gives the results worked out by hand, in a formula field made as the Builder makes it', async () => {
    const wrong: string[] = [];
    for (const [i, [, type, formula]] of FIELD_CASES.entries()) {
      const { body, ...choice } = formulaField(type, formula);
      const issues = await p.schema.checkFormula(p.ctx('builder'), { object: 'Lead', formula, kind: 'formulaField', ...choice });
      if (issues.length) wrong.push(`${formula}: Check Syntax says ${issues[0]!.message}`);
      else await p.schema.createField(p.ctx('builder'), { object: 'Lead', name: fieldName(i), label: `Case ${i + 1}`, body });
    }
    expect(wrong).toEqual([]);

    const fields = FIELD_CASES.map((_, i) => fieldName(i));
    const one: (CrmRecord | null)[] = [];
    for (const id of ids) one.push(await p.records.get(p.ctx(), 'Lead', id));
    const { records } = await p.records.query(p.ctx(), { object: 'Lead', fields });
    const listed = ids.map((id) => records.find((r) => r.id === id));
    // Records hold every time, typed in or worked out.
    expect(one[0]!.values['Opens_At__c']).toBe('13:05:09.250');
    for (const [i, [, type, formula, results]] of FIELD_CASES.entries()) {
      for (const [lead, result] of results.entries()) {
        const expected = type === 'Time' && typeof result === 'string' ? result.replace(/Z$/, '') : result;
        for (const [where, record] of [['record', one[lead]], ['list', listed[lead]]] as const) {
          const value: FieldValue | undefined = record?.values[fieldName(i)];
          if (!Object.is(value, expected)) wrong.push(`${formula}, lead ${lead + 1}, ${where}: ${JSON.stringify(value)} instead of ${JSON.stringify(expected)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 240_000);
});

describe('functions that a formula field may not have', () => {
  const REFUSED: readonly (readonly [string, string])[] = [
    ...RULE_CASES.map(([name, formula]) => [name, formula] as const), ...BUTTON_CASES.map(([name, formula]) => [name, formula] as const),
  ];

  it.each(REFUSED)('%s is refused by Check Syntax and by saving', async (name, formula) => {
    const { body, ...choice } = formulaField(BUTTON_CASES.some(([n]) => n === name) ? 'Text' : 'Checkbox', formula);
    expect(await p.schema.checkFormula(p.ctx('builder'), { object: 'Lead', formula, kind: 'formulaField', ...choice })).toEqual([
      expect.objectContaining({ message: expect.stringContaining(name) }),
    ]);
    await expect(p.schema.createField(p.ctx('builder'), { object: 'Lead', name: 'Refused__c', label: 'Refused', body })).rejects.toThrow(name);
  });

  it('work in validation rules, for a new lead and a changed one', async () => {
    const wrong: string[] = [];
    for (const [i, [, formula, save, expected]] of RULE_CASES.entries()) {
      const ref = { kind: 'validationRule' as const, name: `Lead.Case_${i + 1}`, label: `Case_${i + 1}` };
      const rule = (active: boolean): JsonObject => ({ active, errorConditionFormula: formula, errorMessage: `Refused by case ${i + 1}` });
      const made = await p.designs.save(p.ctx('builder'), { ...ref, body: rule(true), baseVersion: null });
      for (const [lead, refused] of expected.entries()) {
        const got = await refusedBy(() => (save === 'new'
          ? p.records.create(p.ctx(), 'Lead', LEADS[lead]!, { dryRun: true })
          : p.records.update(p.ctx(), 'Lead', ids[lead]!, save, { dryRun: true })), `Refused by case ${i + 1}`);
        if (got !== refused) wrong.push(`${formula}, lead ${lead + 1}, ${save === 'new' ? 'new' : 'changed'}: ${got ? 'refused' : 'saved'}`);
      }
      await p.designs.save(p.ctx('builder'), { ...ref, body: rule(false), baseVersion: made.version });
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it.each(BUTTON_CASES.map(([name, formula, results]) => ({ name, formula, results })))('$name works in a button', ({ formula, results }) => {
    const env = environment({ Lead: { Company: { type: 'string' } } }, 'Lead', { kind: 'button' });
    const { user, now } = p.ctx();
    const run = (lead: RecordValues): FieldValue => evaluateFormula(formula, env, { user, now, timeZone: user.timeZone, values: (path) => lead[path] ?? null });
    expect(LEADS.map(run)).toEqual(results);
  });
});

async function refusedBy(save: () => Promise<unknown>, message: string): Promise<boolean> {
  try {
    await save();
    return false;
  } catch (error) {
    if (error instanceof SaveError && error.errors.every((e) => e.message === message)) return true;
    throw error;
  }
}
