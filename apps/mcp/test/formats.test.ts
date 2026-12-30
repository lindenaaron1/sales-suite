import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { FORMATS, KINDS, type Kind } from '../src/formats/index.js';
import type { Json, JsonObject } from '../src/program.js';
import { shapeProblems } from '../../../packages/platform/src/automation/shape.js';

const SEED = fileURLToPath(new URL('../../sales/seed/', import.meta.url));
type Design = { readonly name: string; readonly body: Json };
const seeds = (kind: Kind): readonly Design[] => {
  try {
    return readdirSync(join(SEED, kind)).flatMap((f) => { const read = JSON.parse(readFileSync(join(SEED, kind, f), 'utf8')) as Design | readonly Design[]; return Array.isArray(read) ? read as readonly Design[] : [read as Design]; });
  } catch { return []; }
};

const filled = (value: Json): Json => (Array.isArray(value) ? value.map(filled) : typeof value === 'object' && value !== null
  ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, filled(v)])) : value);
/** Every key has to be named in the format, so that nothing in an example stays unexplained. */
const closed = (schema: Json): Json => {
  if (Array.isArray(schema)) return schema.map(closed);
  if (typeof schema !== 'object' || schema === null) return schema;
  const inner = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, closed(v)]));
  return inner['type'] === 'object' && inner['properties'] && inner['additionalProperties'] === undefined ? { ...inner, additionalProperties: false } : inner;
};
const wrong = (schema: JsonObject, value: Json): readonly string[] => {
  const answer = z.fromJSONSchema(closed(schema) as Parameters<typeof z.fromJSONSchema>[0]).safeParse(value);
  return answer.success ? [] : answer.error.issues.map((i) => `${i.path.map((p) => (typeof p === 'number' ? '#' : String(p))).join('.')}: ${i.message}`);
};

/** The smallest value that a format allows, or one with everything that it names. */
const made = (schema: JsonObject, whole: boolean): Json => {
  if (Array.isArray(schema['enum'])) return schema['enum'][0]!;
  if (schema['type'] === 'array') return [made(schema['items'] as JsonObject, whole)];
  if (schema['type'] !== 'object') return ({ string: 'a', boolean: true } as Record<string, Json>)[schema['type'] as string] ?? 1;
  const [all, needed] = [Object.entries((schema['properties'] ?? {}) as { readonly [key: string]: JsonObject }), (schema['required'] ?? []) as readonly string[]];
  return Object.fromEntries(all.filter(([key]) => whole || needed.includes(key)).map(([key, inner]) => [key, made(inner, whole)]));
};
test('the program keeps every automation that the format allows, the smallest and the fullest', () => {
  const { schema } = FORMATS.flow;
  const lists = Object.entries(schema['properties'] as { readonly [key: string]: JsonObject }).filter(([, inner]) => inner['type'] === 'array');
  expect(lists.length).toBeGreaterThan(8);
  for (const whole of [false, true]) {
    const body = { ...(made(schema, whole) as JsonObject), ...Object.fromEntries(lists.map(([key, inner]) => [key, made(inner, whole)])) };
    expect(shapeProblems(body), JSON.stringify(body)).toEqual([]);
  }
});

/** What only the program itself writes. get_examples says that it is sent back as it was read. */
const OF_THE_PROGRAM = /"(?:fullName|custom|createable|updateable|enableFeeds|hasOwner|component)"|^nameField|^type: Invalid option/;

describe.each(KINDS)('%s', (kind) => {
  const format = FORMATS[kind];
  test('has two examples that its format describes completely', () => {
    expect(format.examples).toHaveLength(2);
    for (const { name, label, body } of format.examples) {
      expect(label).not.toBe('');
      expect(wrong(format.schema, body), name).toEqual([]);
    }
  });
  test('describes what came with the program, which an AI reads and sends back', () => {
    expect([...new Set(seeds(kind).flatMap(({ body }) => wrong(format.schema, filled(body))))].filter((w) => !OF_THE_PROGRAM.test(w))).toEqual([]);
  });
  test('is not too long to read', () => {
    expect(JSON.stringify(format).length).toBeLessThan(40_000);
  });
});
