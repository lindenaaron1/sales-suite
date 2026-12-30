import type { FormulaError, StaticType } from './types.js';

/** What Check Syntax says. */
export const messages = {
  missing: (token: string) => `Syntax error.  Missing '${token}'`,
  found: (token: string) => `Syntax error.  Found '${token}'`,
  extra: (token: string) => `Syntax error. Extra ${token}`,
  syntax: () => 'Syntax error',
  noField: (path: string) => `Field ${path} does not exist. Check spelling.`,
  /** The second sentence says what to do. */
  recordOutsideFlow: (path: string) =>
    `Field ${path} does not exist. Check spelling. $Record works only in an automation: here, write ${path.replace(/^\$Record(__Prior)?\./i, '')} instead.`,
  noFunction: (name: string) => `Unknown function ${name}. Check spelling.`,
  argType: (owner: string, expected: string, received: string) =>
    `Incorrect parameter type for ${describe(owner)}. Expected ${expected}, received ${received}`,
  argKind: (owner: string) => `Incorrect argument type for ${describe(owner)}.`,
  argCount: (owner: string, expected: number, received: number) =>
    `Incorrect number of parameters for ${describe(owner)}. Expected ${expected}, received ${received}`,
  argValue: (owner: string) => `Incorrect parameter for ${describe(owner)}.`,
  javascript: (owner: string) => `Incorrect argument value for ${describe(owner)}. Javascript is not allowed.`,
  includesValue: () =>
    'Incorrect parameter for function INCLUDES(). Text Literal must be a valid value for this multi-select picklist field.',
  noFieldForFunction: (owner: string, path: string) => `The ${owner} function cannot reference the ${path} field.`,
  resultType: (expected: string, received: string) =>
    `Formula result is data type (${received}), incompatible with expected data type (${expected}).`,
  fieldType: (type: string, path: string) =>
    `You referenced an unsupported field type called "${type}" using the following field: ${path}`,
  picklist: (path: string) => `Field ${path} is a picklist field. Picklist fields are only supported in certain functions.`,
  multipicklist: (path: string) =>
    `Field ${path} is a multi-select picklist field. Multi-select picklist fields are only supported in certain functions.`,
  notAllowed: (name: string) => `Function ${name} may not be used in this type of formula`,
  nested: (path: string, inner: string) => `Error in referenced formula ${path}, ${inner}`,
  cycle: () => 'Formula cannot use another formula field that directly or indirectly refers to itself.',
  tooLong: (length: number, limit: number) =>
    `Formula is too long (${length.toLocaleString('en-US')} characters).  Maximum length is ${limit.toLocaleString('en-US')} characters`,
  tooBig: (size: number, limit: number) =>
    `Compiled formula is too big to execute (${size.toLocaleString('en-US')} characters). Maximum size is ${limit.toLocaleString('en-US')} characters`,
  tooComplex: () => 'Compiled formula is too big to execute',
} as const;

/** What Check Syntax shows when nothing is wrong. */
export const SYNTAX_OK = 'No syntax errors in merge fields or functions.';

function describe(owner: string): string {
  return /^[A-Za-z]/.test(owner) ? `function '${owner}()'` : `operator '${owner}'`;
}

const TYPE_LABELS: Record<StaticType, string> = {
  number: 'Number', text: 'Text', date: 'Date', datetime: 'DateTime', time: 'Time', boolean: 'Boolean',
  picklist: 'Picklist', multipicklist: 'Multi-Select Picklist', location: 'Geolocation', null: 'Null', any: 'Any',
};

export function typeLabel(type: StaticType | 'literal'): string {
  return type === 'literal' ? 'Text Literal' : TYPE_LABELS[type];
}

export function errorAt(source: string, message: string, start: number, end: number): FormulaError {
  const before = source.slice(0, start);
  const line = before.split('\n').length;
  return { message: `Error: ${message}`, start, end, line, column: start - (before.lastIndexOf('\n') + 1) + 1 };
}
