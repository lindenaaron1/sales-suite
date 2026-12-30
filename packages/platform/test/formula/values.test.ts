import { describe, expect, it } from 'vitest';
import type { FieldValue } from '../../src/contracts.js';
import { checkFormula, compileFormula, evaluateFormulaDetailed } from '../../src/formula/index.js';
import { useDatabase } from './database.js';
import { environment, formula, type FieldSpec } from './fields.js';
import { comparableSql, NOW, PG_TYPES, USER } from './parity.js';

const list = (...values: string[]) => values.map((value) => ({ value, label: value }));

const FIELDS: Record<string, FieldSpec & { value?: FieldValue }> = {
  Ten__c: { type: 'double', scale: 2, value: 10 }, Minus__c: { type: 'double', scale: 2, value: -2.5 },
  Zero__c: { type: 'double', scale: 0, value: 0 }, None__c: { type: 'double', scale: 2, value: null },
  Half__c: { type: 'percent', scale: 1, value: 50 },
  Name__c: { type: 'string', value: 'Lakeside Dental' }, Blank__c: { type: 'string', value: null }, Empty__c: { type: 'string', value: '' },
  Tag__c: { type: 'string', value: '<b>&"' }, NumText__c: { type: 'string', value: '1200.50' },
  Day__c: { type: 'date', value: '2026-01-31' }, NoDay__c: { type: 'date', value: null },
  At__c: { type: 'datetime', value: '2026-03-10T03:30:00.000Z' }, Clock__c: { type: 'time', value: '13:05:09.250Z' },
  Yes__c: { type: 'boolean', value: true }, Unset__c: { type: 'boolean', value: null },
  Stage__c: { type: 'picklist', picklist: list('New', 'Won'), value: 'Won' }, NoStage__c: { type: 'picklist', value: null },
  Topics__c: { type: 'multipicklist', picklist: list('Glass', 'Food', 'Paper Bags'), value: 'Glass;Paper Bags' },
  Rate__c: formula('percent', 'Ten__c / 40', { scale: 1 }),
};

/** Worked out by hand. `'#'` stands for #Error!. */
const CASES: readonly (readonly [string, FieldValue])[] = [
  // Numbers: exact decimals, half away from zero.
  ['0.1 + 0.2 = 0.3', true], ['Ten__c / 4', 2.5], ['ROUND(2.5, 0)', 3], ['ROUND(Minus__c, 0)', -3], ['ROUND(1250, -2)', 1300],
  ['TRUNC(Minus__c * 1.13, 1)', -2.8], ['MOD(-7, 3)', -1], ['MOD(Minus__c, 2)', -0.5], ['CEILING(Minus__c)', -3], ['FLOOR(Minus__c)', -2],
  ['MCEILING(Minus__c)', -2], ['MFLOOR(Minus__c)', -3], ['Ten__c / 3 * 3', 10], ['CEILING(Ten__c / 3 * 3)', 10],
  // Constants, then the same again with fields, which the compiler can't work out beforehand.
  ['2*3^2', 36], ['-2^2', 4], ['2^3^2', 64], ['4^0.5', '#'],
  ['2*Ten__c^2', 400], ['-Ten__c^2', 100], ['Ten__c^3^2', 1_000_000], ['Ten__c^Half__c', '#'],
  ['Ten__c ^ -1', 0.1], ['-Ten__c - -1', -9], ['MAX(Ten__c, Minus__c, 3)', 10], ['MIN(Ten__c, None__c)', null], ['ABS(Minus__c)', 2.5],
  ['Half__c', 0.5], ['Half__c * Ten__c', 5], ['Rate__c', 0.25], ['ROUND(EXP(LN(Ten__c)), 6)', 10], ['LOG(1000)', 3], ['SQRT(Ten__c * 2.5)', 5],
  // Errors, and what stops them.
  ['ROUND(DISTANCE(GEOLOCATION(43.094722, -75.275833), GEOLOCATION(33.37088, -122.61715), "mi"), 6)', 2618.913459],
  ['DISTANCE(GEOLOCATION(200, 200), GEOLOCATION(33.37088, -122.61715), "mi")', '#'], ['DISTANCE(GEOLOCATION(Ten__c, None__c), GEOLOCATION(33, -122), "mi")', '#'],
  ['DISTANCE(GEOLOCATION(None__c, None__c), GEOLOCATION(33, -122), "mi")', null],
  ['Ten__c / Zero__c', '#'], ['None__c / Zero__c', null], ['MOD(Ten__c, Zero__c)', '#'], ['SQRT(Minus__c)', '#'], ['VALUE(Name__c)', '#'],
  ['DATE(2026, 2, 29)', '#'], ['IF(Zero__c = 0, 1, Ten__c / Zero__c)', 1], ['AND(Zero__c <> 0, Ten__c / Zero__c > 1)', false],
  ['OR(Zero__c = 0, Ten__c / Zero__c > 1)', true], ['CASE(Zero__c, 0, 1, Ten__c / Zero__c)', '#'], ['BLANKVALUE(Ten__c, 1 / Zero__c)', '#'],
  // Blanks.
  ['None__c + 1', null], ['None__c > 1', false], ['NOT(None__c > 1)', false], ['IF(None__c > 1, "a", "b")', 'b'], ['None__c = NULL', false],
  ['ISBLANK(None__c)', true], ['ISBLANK(Empty__c)', true], ['ISNULL(Blank__c)', false], ['BLANKVALUE(Blank__c, "x")', 'x'],
  ['NULLVALUE(Blank__c, "x")', null], ['NULLVALUE(None__c, 4)', 4], ['Blank__c = ""', true], ['Blank__c = Empty__c', true], ['Blank__c <> "x"', true],
  ['"a" & Blank__c & "b"', 'ab'], ['Blank__c & Empty__c', null], ['LEN(Blank__c)', 0], ['Unset__c', false], ['NoDay__c + 1', null], ['NoDay__c < TODAY()', false],
  ['CASE(Blank__c, "", "none", "some")', 'none'], ['CONTAINS(Name__c, Blank__c)', true], ['CONTAINS(Blank__c, "x")', false], ['NOT(CONTAINS(Blank__c, "x"))', false],
  // Text.
  ['Name__c = "lakeside dental"', false], ['BEGINS(Name__c, "Lake")', true], ['FIND("d", Name__c)', 7], ['FIND("e", Name__c, 5)', 8], ['LEFT(Name__c, 4) & RIGHT(Name__c, 2)', 'Lakeal'],
  ['MID(Name__c, 0, 3)', 'Lak'], ['LPAD("7", 3, "0")', '007'], ['RPAD(Name__c, 4)', 'Lake'], ['SUBSTITUTE(Name__c, "a", "")', 'Lkeside Dentl'],
  ['SUBSTITUTE(Name__c, "e", LEFT(Name__c, 4))', 'LakLakesidLake DLakental'], ['SUBSTITUTE(Blank__c, "a", Name__c)', null], ['SUBSTITUTE(Name__c, Blank__c, Name__c)', 'Lakeside Dental'],
  ['SUBSTITUTE(RPAD(Name__c, 3000, "a"), "a", RPAD(Name__c, 100, "b"))', '#'],
  ['LEN(SUBSTITUTE(LPAD("x", 200, "x"), "x", LPAD("y", 200, "y")))', 40000], ['SUBSTITUTE(SUBSTITUTE(LPAD("x", 200, "x"), "x", LPAD("x", 200, "x")), "x", LPAD("x", 200, "x"))', '#'],
  ['UPPER(LEFT(Name__c, 4))', 'LAKE'],
  ['TRIM("  x y ")', 'x y'], ['VALUE(NumText__c)', 1200.5], ['TEXT(VALUE(NumText__c))', '1200.5'], ['TEXT(1000000)', '1000000'], ['TEXT(-0.50)', '-0.5'],
  ['VALUE("1,000")', '#'], ['ISNUMBER("1,000")', false], ['ISNUMBER("-1.5e3")', true], ['INITCAP("new JERSEY")', 'New Jersey'],
  ['CASESAFEID("001A0000006Vm9r")', '001A0000006Vm9rIAC'], ['"it\\\'s \\"so\\""', 'it\'s "so"'],
  // Picklists.
  ['ISPICKVAL(Stage__c, "Won")', true], ['ISPICKVAL(Stage__c, "won")', false], ['ISPICKVAL(NoStage__c, "")', true], ['CASE(Stage__c, "New", 1, "Won", 2, 3)', 2],
  ['TEXT(Stage__c)', 'Won'], ['INCLUDES(Topics__c, "Paper Bags")', true], ['INCLUDES(Topics__c, "Food")', false], ['PICKLISTCOUNT(Topics__c)', 2],
  // Dates and times. The person is in New York, where 03:30 UTC on March 10 is still March 9.
  ['Day__c + 1', '2026-02-01'], ['Day__c + 1.9', '2026-02-01'], ['Day__c - DATE(2026, 1, 1)', 30], ['ADDMONTHS(Day__c, 1)', '2026-02-28'], ['ADDMONTHS(DATE(2026, 2, 28), 1)', '2026-03-31'],
  ['WEEKDAY(Day__c)', 7], ['YEAR(Day__c) * 100 + MONTH(Day__c)', 202601], ['DAYOFYEAR(Day__c)', 31], ['ISOWEEK(DATE(2027, 1, 3))', 53], ['ISOYEAR(DATE(2027, 1, 3))', 2026],
  ['At__c + 0.5', '2026-03-10T15:30:00.000Z'], ['At__c - DATETIMEVALUE(DATE(2026, 3, 9))', 1.1458333333333333], ['DATEVALUE(At__c)', '2026-03-09'], ['HOUR(TIMEVALUE(At__c))', 3],
  ['DATETIMEVALUE(Day__c)', '2026-01-31T00:00:00.000Z'], ['TEXT(At__c)', '2026-03-10 03:30:00Z'], ['TEXT(Day__c)', '2026-01-31'], ['TEXT(Clock__c)', '13:05:09.250'],
  ['DATEVALUE("2026-3-5")', '2026-03-05'], ['DATEVALUE("3/5/2026")', '#'], ['DATETIMEVALUE("2026-03-05 17:30:00")', '2026-03-05T17:30:00.000Z'], ['Clock__c + 3600000', '14:05:09.250Z'],
  ['NOW()', '2026-12-21T20:15:30.000Z'], ['TODAY()', '2026-12-21'], ['UNIXTIMESTAMP(DATE(1970, 1, 2))', 86400], ['FORMATDURATION(3661)', '01:01:01'], ['FORMATDURATION(90061, TRUE)', '1:01:01:01'],
  // Links and pictures: everything from the record is escaped, the tags are not.
  ['HYPERLINK("tel:555-0101", "Call")', '<a href="tel:555-0101" target="_blank">Call</a>'],
  ['HYPERLINK("/" & Name__c, Tag__c, "_self") & BR() & "x"', '<a href="/Lakeside Dental" target="_self">&lt;b&gt;&amp;&quot;</a><br>x'],
  ['IMAGE("/flag.png", "Flag", 12, 16)', '<img src="/flag.png" alt="Flag" style="height:12px; width:16px;" border="0"/>'],
  ['IMAGE("/flag.png", Blank__c)', '<img src="/flag.png" alt="" border="0"/>'], ['Tag__c & "x"', '<b>&"x'],
];

describe('values worked out by hand', () => {
  const env = environment({ Thing: FIELDS }, 'Thing');
  const values = (path: string): FieldValue => FIELDS[path]!.value ?? null;
  const shared = { user: USER, now: NOW, timeZone: USER.timeZone };
  const db = useDatabase();

  it.each(CASES)('%s', (source, expected) => {
    const { value, error } = evaluateFormulaDetailed(source, env, { ...shared, values });
    expect(error ? '#' : value).toEqual(expected);
  });

  it('are the same in PostgreSQL', async () => {
    const stored = Object.entries(FIELDS).filter(([, f]) => f.type !== 'formula');
    await db().exec(`CREATE TABLE things (${stored.map(([name, f]) => `"${name}" ${PG_TYPES[f.type] ?? 'text'}`).join(', ')})`);
    await db().query(`INSERT INTO things VALUES (${stored.map((_, i) => `$${i + 1}`).join(', ')})`, stored.map(([, f]) => f.value ?? null));
    for (const [source, expected] of CASES) {
      const params: string[] = [];
      const sql = compileFormula(source, env, { ...shared, column: (path) => `t."${path}"`, param: (value) => `$${params.push(value)}` });
      const { type } = checkFormula(source, env);
      const { rows: [row] } = await db().query<{ v: string | null }>(`SELECT ${comparableSql(sql, type!)} AS v FROM things t`, params);
      const got = typeof expected === 'number' ? Number(row!.v) : row!.v;
      expect([source, got]).toEqual([source, expected === '#' || expected === null ? null : typeof expected === 'boolean' ? String(expected) : expected]);
    }
  }, 30_000);

  it('count a blank number as zero when the formula says so', () => {
    const zero = { ...env, blankAsZero: true };
    const run = (source: string): FieldValue => evaluateFormulaDetailed(source, zero, { ...shared, values }).value;
    expect([run('None__c + 1'), run('ISBLANK(None__c)'), run('ISBLANK(NoDay__c)'), run('ISBLANK(Blank__c)')]).toEqual([1, false, true, true]);
  });

  it('are rounded to the scale of the field they go into', () => {
    const into = (type: 'double' | 'percent', scale: number): FieldValue =>
      evaluateFormulaDetailed('Ten__c / 3', { ...env, result: { type, scale } }, { ...shared, values }).value;
    expect([into('double', 2), into('percent', 1)]).toEqual([3.33, 333.3]);
  });
});
