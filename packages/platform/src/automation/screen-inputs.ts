import type { Json } from '../contracts.js';
import type { FlowScreenField } from './metadata.js';
import { partInput, TEXT, type PartOutputs, type ScreenPart } from './screen-part.js';
import type { Scope } from './scope.js';
import type { FlowValue } from './types.js';

export const EMAIL_COMPONENT = 'flowruntime:email';
export const PHONE_COMPONENT = 'flowruntime:phone';
export const ADDRESS_COMPONENT = 'flowruntime:address';

/** As long as these fields are on a record. */
const LONGEST = { email: 80, phone: 40, street: 255, line: 80 };
const EMAIL = /^[^\s@<>",;:\\()[\]]+@[^\s@<>",;:\\()[\]]+\.[^\s@<>",;:\\()[\].]{2,}$/;
const INVALID = 'You have entered an invalid format.';

const written = (value: Json | FlowValue | undefined): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '').trim();

function isPattern(source: string): boolean {
  try {
    return Boolean(new RegExp(`^(?:${source})$`));
  } catch {
    return false;
  }
}

/** Email and Phone: one line of text. */
function linePart(extension: string, longest: number, more: Pick<ScreenPart, 'problems'> & { wrong(field: FlowScreenField, value: string, scope: Scope): boolean }): ScreenPart {
  return {
    extension, outputs: [{ name: 'value', label: 'Value' }],
    outputType: (_, name) => (name === 'value' ? TEXT : null),
    problems: more.problems,
    start: (field, scope) => ({ value: written(scope.given(partInput(field, 'value'))) || null }),
    take: (_, answer) => {
      const value = written(answer['value']);
      return value.length > longest ? { outputs: { value: value.slice(0, longest) }, problem: `Enter no more than ${longest} characters.` } : { outputs: { value: value || null } };
    },
    isEmpty: (outputs) => !outputs['value'],
    check: (field, outputs, scope) => (outputs['value'] && more.wrong(field, String(outputs['value']), scope) ? INVALID : null),
  };
}

export const emailPart = linePart(EMAIL_COMPONENT, LONGEST.email, { problems: () => [], wrong: (_, value) => !EMAIL.test(value) });

export const phonePart = linePart(PHONE_COMPONENT, LONGEST.phone, {
  problems: (field) => {
    const pattern = partInput(field, 'pattern')?.stringValue;
    return pattern && !pattern.includes('{!') && !isPattern(pattern) ? [`${field.name}: the pattern isn't a valid regular expression.`] : [];
  },
  // A phone number is checked only when the automation gives a pattern.
  wrong: (field, value, scope) => {
    const pattern = written(scope.given(partInput(field, 'pattern')));
    return pattern !== '' && !scope.run.deps.matches(pattern, value);
  },
});

export const ADDRESS_PARTS = [
  { name: 'street', label: 'Street' }, { name: 'city', label: 'City' }, { name: 'province', label: 'State/Province' },
  { name: 'postalCode', label: 'Zip/Postal Code' }, { name: 'country', label: 'Country' },
] as const;

const address = (value: (name: string) => Json | FlowValue | undefined): PartOutputs => Object.fromEntries(ADDRESS_PARTS.map(({ name }) => [name, written(value(name)) || null]));

export const addressPart: ScreenPart = {
  extension: ADDRESS_COMPONENT, outputs: ADDRESS_PARTS,
  outputType: (_, name) => (ADDRESS_PARTS.some((p) => p.name === name) ? TEXT : null),
  problems: () => [],
  start: (field, scope) => address((name) => scope.given(partInput(field, name))),
  take: (_, answer) => {
    const outputs = address((name) => answer[name]);
    const long = ADDRESS_PARTS.find(({ name }) => String(outputs[name] ?? '').length > (name === 'street' ? LONGEST.street : LONGEST.line));
    return long ? { outputs, problem: `${long.label}: enter no more than ${long.name === 'street' ? LONGEST.street : LONGEST.line} characters.` } : { outputs };
  },
  /** A required address asks for each of its lines. */
  isEmpty: (outputs) => ADDRESS_PARTS.some(({ name }) => !outputs[name]),
};
