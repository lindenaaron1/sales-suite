import { describe, expect, test } from 'vitest';
import { TOOLS } from '../src/tools/index.js';
import { PlainError, type Json, type JsonObject, type Program } from '../src/program.js';

const every = (value: Json): readonly JsonObject[] => (Array.isArray(value) ? value.flatMap(every) : typeof value === 'object' && value !== null ? [value as JsonObject, ...Object.values(value).flatMap(every)] : []);
/** A program that must not be asked: a wrong input is found before. */
const program: Program = { url: 'http://127.0.0.1:1', call: () => Promise.reject(new Error('It was asked.')) };
const said = async (name: string, input: unknown): Promise<readonly string[]> => {
  const error: unknown = await TOOLS.find((t) => t.name === name)!.run(input, { program, version: '1', told: new Set() }).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(PlainError);
  return (error as PlainError).problems;
};

describe.each(TOOLS.map((t) => [t.name, t] as const))('%s', (_, tool) => {
  test('says what it does and how to use it, short enough for every AI program', () => {
    expect(tool.description.length).toBeGreaterThan(40);
    expect(tool.description.length).toBeLessThan(2000);
    expect(tool.title.length).toBeLessThan(40);
    expect(tool.name).toMatch(/^[a-z_]{3,40}$/);
  });
  test('takes only what its schema names, in simple words', () => {
    expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    const words = new Set(['type', 'properties', 'required', 'additionalProperties', 'description', 'enum', 'items', 'default', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'anyOf']);
    const check = (schema: JsonObject): void => {
      expect(Object.keys(schema).filter((k) => !words.has(k))).toEqual([]);
      for (const p of Object.values((schema['properties'] ?? {}) as Record<string, JsonObject>)) check(p);
      if (schema['items']) check(schema['items'] as JsonObject);
    };
    check(tool.inputSchema);
    expect(every(tool.inputSchema).some((o) => '$ref' in o)).toBe(false);
  });
});

test('the marks say which tools look, change and take away', () => {
  const by = (test: (t: (typeof TOOLS)[number]) => boolean) => TOOLS.filter(test).map((t) => t.name).sort();
  expect(by((t) => t.marks.readOnlyHint)).toEqual(['check_design', 'describe_object', 'get_design', 'get_examples', 'get_record', 'get_started', 'list_apps', 'list_designs', 'list_history', 'open_link', 'read_plan', 'run_report', 'search_records', 'test_automation', 'where_used']);
  expect(by((t) => t.marks.destructiveHint)).toEqual(['move_to_recycle_bin', 'update_record']);
  expect(TOOLS.every((t) => t.marks.openWorldHint === false)).toBe(true);
});

test('a wrong input is said in one plain sentence each', async () => {
  expect(await said('create_field', {})).toEqual(['"object" is missing.', '"label" is missing.', '"type" is missing.']);
  expect(await said('create_field', { object: 'Job__c', label: '', type: 'Text' })).toEqual(['"label" can\'t be empty.']);
  expect(await said('create_field', { object: 'Job__c', label: 'x'.repeat(41), type: 'Text' })).toEqual(['"label" can have 40 characters at most.']);
  expect(await said('create_field', { object: 'Job__c', label: 'A', type: 'Text', length: 'long' })).toEqual(['"length" has to be a number.']);
  expect(await said('list_history', { limit: 500 })).toEqual(['"limit" can be 50 at most.']);
  expect(await said('list_history', { limit: 0 })).toEqual(['"limit" has to be at least 1.']);
  expect(await said('save_plan', { plan: 'A', more: 1 })).toEqual(['save_plan does not take "more". It takes: plan.']);
  expect(await said('search_records', { object: 'Job__c', filters: [{ field: 'Name', operator: 'is' }] })).toEqual([expect.stringMatching(/^"filters\[0\]\.operator" has to be one of: equals, /)]);
  expect(await said('save_design', { kind: 'listView', name: 'Job__c.A', body: '{not json' })).toEqual(['"body" has to be an object.']);
  expect(await said('get_design', 'app')).toEqual(['get_design takes an object with its inputs.']);
});
