import { describe, expect, it } from 'vitest';
import { checkFormula, evaluateFormula, FUNCTION_CATALOG, parseFormula, type FormulaEnv } from '../../src/formula/index.js';
import { functionNames, functionSpec } from '../../src/formula/functions/registry.js';
import { environment, formula, type Objects } from './fields.js';
import { NOW, USER } from './parity.js';

const OBJECTS: Objects = {
  Thing: {
    Amount__c: { type: 'currency', scale: 2 }, City: { type: 'string' }, Day__c: { type: 'date' }, At__c: { type: 'datetime' },
    Yes__c: { type: 'boolean' }, Notes__c: { type: 'longtextarea' }, Address: { type: 'address' },
    Status: { type: 'picklist', picklist: [{ value: 'New', label: 'New' }] },
    Topics__c: { type: 'multipicklist', picklist: [{ value: 'Glass', label: 'Glass' }] },
    Zone__c: { type: 'reference', relationshipName: 'Zone__r', referenceTo: ['Zone__c'] },
    Bad__c: formula('double', 'City + 1'), Broken__c: formula('double', 'Bad__c * 2'),
    Loop1__c: formula('double', 'Loop2__c + 1'), Loop2__c: formula('double', 'Loop1__c + 1'),
  },
  Zone__c: { Name: { type: 'string' } },
};

const envFor = (kind: FormulaEnv['kind']): FormulaEnv => environment(OBJECTS, 'Thing', kind ? { kind } : {});
const errorsOf = (source: string, kind: FormulaEnv['kind'] = 'formulaField', expected?: 'string' | 'double' | 'boolean'): string[] =>
  checkFormula(source, envFor(kind), expected).errors.map((e) => e.message);

describe('Check Syntax', () => {
  it.each([
    ['Cty', 'Error: Field Cty does not exist. Check spelling.'],
    ['Zone__r.Nme', 'Error: Field Zone__r.Nme does not exist. Check spelling.'],
    ['FOO(1)', 'Error: Unknown function FOO. Check spelling.'],
    ['IF(Yes__c, 1', "Error: Syntax error.  Missing ')'"],
    ['1 +', "Error: Syntax error.  Found 'end of formula'"],
    ['City City', 'Error: Syntax error. Extra City'],
    ['"open', "Error: Syntax error.  Missing '\"'"],
    ['LEN(City, 2)', "Error: Incorrect number of parameters for function 'LEN()'. Expected 1, received 2"],
    ['LEN(Amount__c)', "Error: Incorrect parameter type for function 'LEN()'. Expected Text, received Number"],
    ['City + 1', "Error: Incorrect parameter type for operator '+'. Expected Text, received Number"],
    ['Day__c > At__c', "Error: Incorrect parameter type for operator '>'. Expected Date, received DateTime"],
    ['YEAR(At__c)', "Error: Incorrect parameter type for function 'YEAR()'. Expected Date, received DateTime"],
    ['Status = "New"', 'Error: Field Status is a picklist field. Picklist fields are only supported in certain functions.'],
    ['TEXT(Topics__c)', 'Error: Field Topics__c is a multi-select picklist field. Multi-select picklist fields are only supported in certain functions.'],
    ['ISPICKVAL(Status, City)', "Error: Incorrect parameter type for function 'ISPICKVAL()'. Expected Text Literal, received Text"],
    ['INCLUDES(Topics__c, "Nope")', 'Error: Incorrect parameter for function INCLUDES(). Text Literal must be a valid value for this multi-select picklist field.'],
    ['CASE(Amount__c, 1, "a")', "Error: Incorrect number of parameters for function 'CASE()'. Expected 4, received 3"],
    ['ISCHANGED(City)', 'Error: Function ISCHANGED may not be used in this type of formula'],
    ['LEN(Notes__c)', 'Error: You referenced an unsupported field type called "Long Text Area" using the following field: Notes__c'],
    ['HYPERLINK("javascript:alert(1)", "x")', "Error: Incorrect argument value for function 'HYPERLINK()'. Javascript is not allowed."],
    ['Broken__c', "Error: Error in referenced formula Broken__c, Error in referenced formula Bad__c, Incorrect parameter type for operator '+'. Expected Text, received Number"],
    ['Loop1__c', 'Error: Formula cannot use another formula field that directly or indirectly refers to itself.'],
    ['', "Error: Syntax error.  Found 'end of formula'"],
  ])('%s', (source, message) => {
    expect(errorsOf(source)).toEqual([message]);
  });

  it('says when the result does not fit the field', () => {
    expect(errorsOf('Amount__c', 'formulaField', 'string')).toEqual(['Error: Formula result is data type (Number), incompatible with expected data type (Text).']);
    expect(errorsOf('NULL', 'formulaField', 'string')).toEqual([]);
  });

  it.each(['formulaField', 'validationRule', 'defaultValue', 'flow'] as const)('refuses over 3,900 characters: %s', (kind) => {
    expect(errorsOf(`"${'x'.repeat(3_898)}"`, kind)).toEqual([]);
    expect(errorsOf(`"${'x'.repeat(3_900)}"`, kind)[0]).toMatch(/^Error: Formula is too long \(3,902 characters\)/);
  });

  it('knows $Record only in flows', () => {
    const message = 'Error: Field $Record.City does not exist. Check spelling. $Record works only in an automation: here, write City instead.';
    expect(errorsOf('LEN($Record.City)')).toEqual([message]);
    expect(errorsOf('LEN($Record.City)', 'validationRule')).toEqual([message]);
    expect(errorsOf('LEN($Record.City)', 'flow')).toEqual([]);
  });

  it('knows $Record in a formula of a flow that another one uses', () => {
    const known = environment({ Flow: {
      Phone: { type: 'phone' }, fDigits: formula('string', 'SUBSTITUTE($Record.Phone, "-", "") & SUBSTITUTE($Record__Prior.Phone, "-", "")'),
    } }, 'Flow');
    const flow: FormulaEnv = { ...known, kind: 'flow', picklistAsText: true, field: (path) => known.field(path.replace(/^\$Record(__Prior)?\./, '')) };
    expect(checkFormula('RIGHT(fDigits, 4)', flow).errors).toEqual([]);
    const values = (path: string): string => (path === '$Record.Phone' ? '555-0101' : '555-0102');
    expect(evaluateFormula('RIGHT(fDigits, 11)', flow, { user: USER, now: NOW, timeZone: USER.timeZone, values })).toBe('01015550102');
    expect(checkFormula('LEN(fDigits)', { ...flow, kind: 'validationRule' }).errors[0]!.message).toContain('$Record works only in an automation');
  });

  it('points at the place and keeps looking for more', () => {
    const { errors, type } = checkFormula('IF(Yes__c,\n  Cty,\n  Stte)', envFor('formulaField'));
    expect(type).toBeNull();
    expect(errors.map((e) => [e.line, e.column, e.start, e.end])).toEqual([[2, 3, 13, 16], [3, 3, 20, 24]]);
  });

  it('allows more in validation rules', () => {
    expect(errorsOf('AND(ISCHANGED(Status), ISPICKVAL(PRIORVALUE(Status), "New"), REGEX(City, "[A-Z].*"), LEN(Notes__c) > 5)', 'validationRule', 'boolean')).toEqual([]);
    expect(errorsOf('ISCHANGED(Zone__r.Name)', 'validationRule')).toEqual(['Error: The ISCHANGED function cannot reference the Zone__r.Name field.']);
  });

  it('gives the type, the fields and the functions', () => {
    const check = checkFormula('IF(yes__c, Len(Zone__r.Name) + Amount__c, NULL)', envFor('formulaField'));
    expect(check).toEqual({ type: 'double', errors: [], fields: ['yes__c', 'Zone__r.Name', 'Amount__c'], functions: ['IF', 'LEN'] });
  });
});

describe('the parser', () => {
  it('reads comments, merge fields, both quotes and every operator', () => {
    const { errors } = parseFormula("/* a \n note */ {!Get_Lead.Status} == 'it\\'s' && 1 != 2 || !(-3 ^ 2 >= +.5)");
    expect(errors).toBeUndefined();
  });

  it('stops at absurd nesting instead of running out of memory', () => {
    expect(parseFormula('('.repeat(5_000)).errors).toHaveLength(1);
    expect(parseFormula('-'.repeat(5_000)).errors).toHaveLength(1);
    expect(parseFormula(Array(3_000).fill('"a"').join('&')).errors).toBeUndefined();
  });
});

describe('the function list', () => {
  it('describes every function, and only those', () => {
    expect(FUNCTION_CATALOG.map((f) => f.name).sort()).toEqual(functionNames().sort());
    expect(FUNCTION_CATALOG.every((f) => f.help.length > 5 && f.syntax.startsWith(`${f.name}(`))).toBe(true);
  });

  it('gives every function one evaluator, and a SQL form unless it is only for saves and pages', () => {
    for (const spec of functionNames().map((name) => functionSpec(name)!)) {
      expect([spec.name, !spec.evaluate !== !spec.evaluateNode]).toEqual([spec.name, true]);
      const constantOnly = spec.params?.length === 0 || spec.name === 'GEOLOCATION';
      if (!spec.only && !constantOnly) expect([spec.name, !spec.sql !== !spec.sqlNode]).toEqual([spec.name, true]);
    }
  });
});

it('a reference that is never closed is read at once', () => {
  for (const length of [2_000, 50_000]) {
    const began = performance.now();
    expect(errorsOf(`{!${' '.repeat(length)}`)).not.toEqual([]);
    expect(performance.now() - began).toBeLessThan(1_000);
  }
  expect(errorsOf('{! City } & {!City}')).toEqual([]);
}, 60_000);
