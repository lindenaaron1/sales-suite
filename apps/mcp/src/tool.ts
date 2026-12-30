import { z } from 'zod';
import { PlainError, type Json, type JsonObject, type Program } from './program.js';

/** What a tool gives back: a sentence or two, and the details as JSON when there are any. */
export interface Answer {
  readonly say?: string;
  readonly data?: unknown;
}

/** What one connection knows while it is open. */
export interface Session {
  readonly program: Program;
  readonly version: string;
  /** The designs whose removal was announced with the number of records that go along: only then can the person have agreed. */
  readonly told: Set<string>;
}

export interface Marks {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: false;
}

export const LOOKS: Marks = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const MAKES: Marks = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
/** Doing it twice is the same as once. */
export const SETS: Marks = { ...MAKES, idempotentHint: true };
export const REMOVES: Marks = { ...MAKES, destructiveHint: true };
/** Writes over what was there, and doing it twice is the same as once. */
export const OVERWRITES: Marks = { ...SETS, destructiveHint: true };

export interface Tool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly marks: Marks;
  /** It works for a person who may build only, and its description says so. */
  readonly builds?: true;
  readonly inputSchema: JsonObject;
  readonly run: (given: unknown, session: Session) => Promise<Answer>;
}

const ONLY_BUILDERS = 'Only for a person who may build: get_started says when this one can\'t.';

interface Plan<S extends z.ZodRawShape> extends Omit<Tool, 'inputSchema' | 'run'> {
  readonly input: S;
  readonly run: (input: z.output<z.ZodObject<S>>, session: Session) => Promise<Answer>;
}

export function tool<S extends z.ZodRawShape>({ input, run, ...about }: Plan<S>): Tool {
  const shape = z.strictObject(input);
  const inputSchema = plainSchema(z.toJSONSchema(shape, { io: 'input' }) as Json) as JsonObject;
  return { ...about, ...(about.builds && { description: `${about.description} ${ONLY_BUILDERS}` }), inputSchema, run: async (given, session) => run(read(about.name, shape as unknown as z.ZodObject<S>, inputSchema, given), session) };
}

const LARGEST = [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER];

/** Every AI program understands the simple words of JSON Schema. The others go. */
function plainSchema(value: Json): Json {
  if (Array.isArray(value)) return value.map(plainSchema);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key, v]) => key !== '$schema' && key !== 'propertyNames' && !((key === 'maximum' || key === 'minimum') && LARGEST.includes(v as number)) && !(key === 'additionalProperties' && typeof v === 'object'))
    .map(([key, v]) => [key, plainSchema(v)]));
}

type Property = { readonly type?: string; readonly enum?: readonly string[] };

function read<S extends z.ZodRawShape>(name: string, shape: z.ZodObject<S>, schema: JsonObject, given: unknown): z.output<z.ZodObject<S>> {
  const properties = schema['properties'] as unknown as Readonly<Record<string, Property>>;
  const sent = unpacked(given ?? {}, properties);
  const answer = shape.safeParse(sent);
  if (answer.success) return answer.data;
  const said = [...new Set(answer.error.issues.map((issue) => sentence(issue, name, properties, sent)))];
  throw new PlainError(said[0]!, null, said);
}

/** Some AI programs send a list or an object as text. */
function unpacked(given: unknown, properties: Readonly<Record<string, Property>>): unknown {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return given;
  return Object.fromEntries(Object.entries(given).map(([key, value]) => {
    const type = properties[key]?.type;
    if (typeof value !== 'string' || (type !== 'object' && type !== 'array')) return [key, value];
    try {
      return [key, JSON.parse(value)];
    } catch {
      return [key, value];
    }
  }));
}

const WORDS: Readonly<Record<string, string>> = { string: 'a text', number: 'a number', int: 'a whole number', boolean: 'true or false', object: 'an object', record: 'an object', array: 'a list' };

function sentence(issue: z.core.$ZodIssue, name: string, properties: Readonly<Record<string, Property>>, sent: unknown): string {
  const at = issue.path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`)).join('');
  if (issue.code === 'unrecognized_keys') return `${name} does not take ${issue.keys.map((k) => `"${k}"`).join(' and ')}${at ? ` in "${at}"` : ''}. ${at ? 'Leave it out.' : `It takes: ${Object.keys(properties).join(', ') || 'nothing'}.`}`;
  if (!at) return `${name} takes an object with its inputs.`;
  if (issue.path.reduce<unknown>((from, key) => (from as Readonly<Record<PropertyKey, unknown>> | null | undefined)?.[key], sent) === undefined) return `"${at}" is missing.`;
  if (issue.code === 'invalid_type') return `"${at}" has to be ${WORDS[issue.expected] ?? issue.expected}.`;
  if (issue.code === 'invalid_value') return `"${at}" has to be one of: ${issue.values.join(', ')}.`;
  if (issue.code === 'too_small') return issue.origin === 'string' || issue.origin === 'array' ? `"${at}" can't be empty.` : `"${at}" has to be at least ${issue.minimum}.`;
  if (issue.code === 'too_big') return `"${at}" can ${issue.origin === 'string' ? `have ${issue.maximum} characters` : issue.origin === 'array' ? `hold ${issue.maximum} items` : `be ${issue.maximum}`} at most.`;
  return `"${at}": ${issue.message}`;
}

/** Nothing missing by mistake: a message for a choice that the schema can't say. */
export const need = (value: unknown, what: string): void => {
  if (value === undefined || value === null || value === '') throw new PlainError(what);
};
