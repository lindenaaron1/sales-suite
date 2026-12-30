import { describe, expect, it } from 'vitest';
import type { FieldValue } from '../../src/contracts.js';
import {
  compileFormula, evaluateFormula, evaluateFormulaDetailed, FormulaCompileError, type EvaluationContext, type FormulaEnv,
} from '../../src/formula/index.js';
import { useDatabase } from './database.js';
import { environment, formula, type Objects } from './fields.js';
import { compareWithSql, NOW, USER } from './parity.js';

const db = useDatabase();

const OBJECTS: Objects = {
  Thing: {
    Amount__c: { type: 'double', scale: 2 }, City: { type: 'string' }, Phone: { type: 'phone' },
    Status: { type: 'picklist', picklist: [{ value: 'New', label: 'New' }, { value: 'Old', label: 'Old' }] },
    Double__c: formula('double', 'Amount__c * 2', { scale: 0 }),
    Open__c: { type: 'formula', resultType: 'boolean', formula: 'TRUE', computedBy: 'windowOpen' },
    Link__c: formula('string', 'HYPERLINK("/lead/" & City, City)'),
    Card__c: formula('string', 'Link__c & BR() & Phone'),
    Raw__c: { type: 'url' }, RawLink__c: formula('string', 'HYPERLINK(Raw__c, "go")'),
  },
  User: { Home_City__c: { type: 'string' }, Goal__c: { type: 'percent', scale: 0 } },
};

const context = (record: Record<string, FieldValue>, more: Partial<EvaluationContext> = {}): EvaluationContext => ({
  user: { ...USER, values: { Home_City__c: 'Akron', Goal__c: 25 } }, now: NOW, timeZone: USER.timeZone,
  values: (path) => record[path] ?? null, ...more,
});

describe('values that do not come from the record', () => {
  const env = environment(OBJECTS, 'Thing', { labels: { Greeting: 'Good day' } });

  it('reads the signed-in person, labels, flow clocks and other globals', () => {
    const run = (source: string): FieldValue => evaluateFormula(source, env, context({}, { global: (path) => (path === '$Api.Session_ID' ? 'none' : null) }));
    expect(run('$User.Home_City__c & "/" & $User.Id')).toBe('Akron/005xx000001SvogAAC');
    expect(run('$User.Goal__c')).toBe(0.25);
    expect(run('$Label.Greeting')).toBe('Good day');
    expect(run('$Flow.CurrentDateTime = NOW() && $Flow.CurrentDate = TODAY()')).toBe(true);
    expect(run('ROUND(NOW() - $System.OriginDateTime, 0)')).toBe(46376);
    expect(run('$Api.Session_ID')).toBe('none');
  });

  it('reads $Record like the record itself', () => {
    expect(evaluateFormula('$Record.City', env, context({ '$Record.City': 'Akron' }))).toBe('Akron');
  });
});

describe('what a save changes', () => {
  const env: FormulaEnv = environment(OBJECTS, 'Thing', { kind: 'validationRule' });
  const saving = (source: string, before: Record<string, FieldValue> | null, after: Record<string, FieldValue>): FieldValue =>
    evaluateFormula(source, env, context(after, before ? { prior: (path) => before[path] ?? null } : { isNew: true }));

  it.each([
    ['ISCHANGED(City)', { City: 'Akron' }, { City: 'Dayton' }, true], ['ISCHANGED(City)', { City: 'Akron' }, { City: 'Akron' }, false],
    ['ISCHANGED(City)', { City: null }, { City: '' }, false], ['ISCHANGED(City)', null, { City: 'Akron' }, false],
    ['ISCHANGED(Amount__c)', { Amount__c: 1 }, { Amount__c: '1.00' }, false], ['ISCHANGED(Double__c)', { Amount__c: 1 }, { Amount__c: 2 }, true],
    ['PRIORVALUE(Amount__c)', null, { Amount__c: 2 }, 2], ['ISPICKVAL(PRIORVALUE(Status), "New")', null, { Status: 'New' }, true],
    ['PRIORVALUE(Amount__c)', { Amount__c: 1 }, { Amount__c: 2 }, 1], ['PRIORVALUE(Double__c)', { Amount__c: 1 }, { Amount__c: 5 }, 2],
    ['AND(ISCHANGED(Status), ISPICKVAL(PRIORVALUE(Status), "Old"))', { Status: 'Old' }, { Status: 'New' }, true],
    ['ISNEW()', null, {}, true], ['ISNEW()', {}, {}, false], ['REGEX(City, "(?i)[a-z]{5}")', null, { City: 'AKRON' }, true],
    ['REGEX(City, "[a-z]")', null, { City: 'ab' }, false], ['REGEX(City, "")', null, { City: null }, true],
  ] as const)('%s', (source, before, after, expected) => {
    expect(saving(source, before as never, after as never)).toBe(expected);
  });

  it.each(['a*'.repeat(11), '(a|[ab]|[ac])'.repeat(18), 'a?'.repeat(40)])('stops a REGEX with many parts that would hold up the server, also on a short text (%s)', (parts) => {
    const start = performance.now();
    const { error } = evaluateFormulaDetailed(`REGEX(City, "${parts}b")`, env, context({ City: 'a'.repeat(20) }, { isNew: true }));
    expect([error, performance.now() - start < 1_500]).toEqual([true, true]);
  });

  it('takes the spaces from both ends of a long text quickly', () => {
    const start = performance.now();
    const { value } = evaluateFormulaDetailed('TRIM(City)', env, context({ City: `  a${' '.repeat(100_000)}b  ` }, {}));
    expect(value).toBe(`a${' '.repeat(100_000)}b`);
    expect(performance.now() - start).toBeLessThan(1_500);
  });

  it('stops a REGEX that would hold up the server', () => {
    const run = (text: string) => evaluateFormulaDetailed('REGEX(City, "(a+)+b")', env, context({ City: text }, { isNew: true }));
    const began = performance.now();
    expect(run('a'.repeat(60))).toMatchObject({ value: null, error: true });
    expect(performance.now() - began).toBeLessThan(2000);
    expect(run(`${'a'.repeat(60)}b`).value).toBe(true);
    for (let i = 0; i < 4; i++) run('a'.repeat(60));
    const then = performance.now();
    for (let i = 0; i < 200; i++) expect(run('a'.repeat(60))).toMatchObject({ value: null, error: true });
    expect(performance.now() - then).toBeLessThan(1000);
  });

  it('has no SQL form, unless it does not depend on the record', () => {
    const compile = (source: string): string => compileFormula(source, env, { ...context({}), column: (path) => path, param: (value) => `'${value}'` });
    expect(() => compile('ISCHANGED(City)')).toThrow(FormulaCompileError);
    expect(() => compile('REGEX(City, "a")')).toThrow(FormulaCompileError);
    expect(() => compile('REGEX("a", "a")')).not.toThrow();
  });

  it('refuses a formula with errors', () => {
    expect(() => evaluateFormula('Nope', env, context({}))).toThrow('Field Nope does not exist');
  });
});

describe('the rules of the Sales that look at the earlier value', () => {
  const status = { type: 'picklist', picklist: ['New', 'Visit planned', 'STOP'].map((value) => ({ value, label: value })) } as const;
  const env = environment({
    Lead: { DoNotCall: { type: 'boolean' }, Price_Hold__c: { type: 'boolean' }, Status: status, Visit_At__c: { type: 'datetime' } },
    Task: { Call_Result__c: { type: 'picklist', picklist: ['Reached', 'No answer'].map((value) => ({ value, label: value })) } },
  }, 'Lead', { kind: 'validationRule' });
  const task = environment({ Task: { Call_Result__c: { type: 'picklist' } } }, 'Task', { kind: 'validationRule' });
  const PRICE = 'AND(PRIORVALUE(Price_Hold__c), NOT(Price_Hold__c))';
  const PERSON = 'AND(PRIORVALUE(DoNotCall), NOT(DoNotCall))';
  const STATUS = 'AND(ISPICKVAL(PRIORVALUE(Status), "STOP"), NOT(ISPICKVAL(Status, "STOP")))';
  const VISIT = 'AND(ISPICKVAL(Status, "Visit planned"), ISBLANK(Visit_At__c))';
  const RESULT = 'AND(NOT(ISNEW()), NOT(ISBLANK(TEXT(PRIORVALUE(Call_Result__c)))), ISCHANGED(Call_Result__c))';

  it.each([
    [PERSON, null, { DoNotCall: false }, false], [PERSON, null, { DoNotCall: true }, false],
    [PERSON, { DoNotCall: true }, { DoNotCall: false }, true], [PERSON, { DoNotCall: false }, { DoNotCall: true }, false],
    [PRICE, null, { Price_Hold__c: false }, false], [PRICE, null, { Price_Hold__c: true }, false],
    [PRICE, { Price_Hold__c: true }, { Price_Hold__c: false }, true], [PRICE, { Price_Hold__c: true }, { Price_Hold__c: true }, false],
    [STATUS, null, { Status: 'New' }, false], [STATUS, null, { Status: 'STOP' }, false],
    [STATUS, { Status: 'STOP' }, { Status: 'New' }, true], [STATUS, { Status: 'New' }, { Status: 'STOP' }, false],
    [VISIT, null, { Status: 'Visit planned' }, true], [VISIT, null, { Status: 'New' }, false],
    [VISIT, { Status: 'New' }, { Status: 'Visit planned', Visit_At__c: '2026-12-22T15:00:00.000Z' }, false],
    [RESULT, null, { Call_Result__c: 'Reached' }, false], [RESULT, null, {}, false], [RESULT, {}, { Call_Result__c: 'Reached' }, false],
    [RESULT, { Call_Result__c: 'Reached' }, { Call_Result__c: 'No answer' }, true], [RESULT, { Call_Result__c: 'Reached' }, { Call_Result__c: 'Reached' }, false],
  ] as const)('%s from %j to %j: %s', (rule, before, after, stops) => {
    const old = before as Record<string, FieldValue> | null;
    const at = context(after as Record<string, FieldValue>, old ? { prior: (path) => old[path] ?? null } : { isNew: true });
    expect(evaluateFormula(rule, rule === RESULT ? task : env, at)).toBe(stops);
  });
});

describe('locked functions', () => {
  it('take the place of the field\'s formula, in both forms', async () => {
    const env = environment(OBJECTS, 'Thing', {
      computed: {
        windowOpen: {
          evaluate: ({ value }) => Number(value('Double__c')) > 10,
          sql: ({ column, param }) => `(COALESCE(${column('Double__c')}, 0) > ${param('10')}::text::numeric)`,
        },
      },
    });
    const objects = { ...OBJECTS, Thing: { ...OBJECTS['Thing'], Use__c: formula('string', 'IF(Open__c && Amount__c < 200, "open", "shut")') } };
    const report = await compareWithSql(db(), { env: { ...environment(objects, 'Thing'), computed: env.computed! }, fields: ['Open__c', 'Use__c'], records: 40 });
    expect(report.differences).toEqual([]);
    expect(report.seen.get('Open__c')!.values).toBeGreaterThan(3);
  });
});

describe('text that tries to be something else', () => {
  const HOSTILE = [
    "'; DROP TABLE records; --", '\\', "\\'", '$1', '$$', '\x01x\x02y\x03z\x04', '</a><script>x</script>', 'a\x02\x30\x02b', 'x\r\ny', '" onload="x',
    'javascript:alert(1)', ' java\tscript:alert(1)', 'data:text/html,x', '/ok',
  ];

  it('stays text in SQL and in links', async () => {
    const literals = HOSTILE.filter((text) => !/[\r\n]/.test(text)).map((text) => text.replace(/[\\"]/g, '\\$&'));
    const fields = Object.fromEntries(literals.map((text, i) => [`L${i}__c`, formula('string', `"${text}" & City & "${text}"`)]));
    const compare = Object.fromEntries(literals.map((text, i) => [`E${i}__c`, formula('boolean', `City = "${text}"`)]));
    const objects = { ...OBJECTS, Thing: { ...OBJECTS['Thing'], ...fields, ...compare, Own__c: formula('boolean', 'City = $User.Home_City__c') } };
    for (const own of HOSTILE) {
      const report = await compareWithSql(db(), {
        env: environment(objects, 'Thing'), fields: [...Object.keys(fields), ...Object.keys(compare), 'Own__c', 'Card__c', 'RawLink__c'],
        records: 25, texts: HOSTILE, user: { ...USER, values: { Home_City__c: own } },
      });
      expect(report.differences).toEqual([]);
    }
  }, 30_000);

  it('cannot become a tag or a script link', () => {
    const env = environment(OBJECTS, 'Thing');
    const card = evaluateFormula('Card__c', env, context({ City: '</a><script>\x01', Phone: '555-0101 "x"' }));
    expect(card).toBe('<a href="/lead/&lt;/a&gt;&lt;script&gt;" target="_blank">&lt;/a&gt;&lt;script&gt;</a><br>555-0101 &quot;x&quot;');
    for (const url of ['javascript:alert(1)', ' java\tscript:alert(1)', 'DATA:text/html,x']) {
      expect(evaluateFormula('RawLink__c', env, context({ Raw__c: url }))).toBe('<a href="" target="_blank">go</a>');
    }
  });

  it('gives encoders for pages and addresses', () => {
    const env = environment(OBJECTS, 'Thing');
    const run = (source: string, City: string): FieldValue => evaluateFormula(source, env, context({ City }));
    expect(run('HTMLENCODE(City)', `<a> & "b" 'c'`)).toBe('&lt;a&gt; &amp; &quot;b&quot; &#39;c&#39;');
    expect(run('JSENCODE(City)', `</x> 'y' \\ "z"\n`)).toBe(`\\u003C/x\\u003E \\'y\\' \\\\ \\"z\\"\\n`);
    expect(run('URLENCODE(City)', 'a b&c=é/~')).toBe('a+b%26c%3D%C3%A9%2F%7E');
  });
});
