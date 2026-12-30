import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROGRAM_TEXTS } from '../../../../packages/platform/src/page-engine/index.js';
import { ALLOWED } from './allowed-in-code';

/**
 * Whatever the App Builder can change is a saved design. This test reads Sales's code
 * and fails when a picklist's value, a list of fields, a field's label, a text of the Builder or a table's heading is written
 * there and allowed-in-code.ts has no reason for it. It can't see numbers (how many rows, how many days) or a rule that is
 * written as a condition: those take a person who reads the change.
 */
const ROOT = path.resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/') + '/';
const FOLDERS = ['web/src/sales', 'apps/sales/src', 'packages/platform/src'];
/** The starting designs, what the App Builder's own settings start with, and tests. */
const LEFT_OUT = /^(?:apps\/sales\/src\/seed|packages\/platform\/src\/(?:page-engine|testing))\/|\/test\/|\.test\.tsx?$/;

type Kind = 'values' | 'fields' | 'labels' | 'headings';
interface Finding { readonly file: string; readonly line: number; readonly kind: Kind; readonly words: readonly string[] }

interface FieldSeed { readonly name: string; readonly label: string; readonly body: { readonly valueSet?: { readonly valueSetDefinition?: { readonly value?: readonly { readonly valueName: string }[] } } } }
const SEED = path.join(ROOT, 'apps/sales/seed');
const objects = readdirSync(path.join(SEED, 'field')).map((file) => file.slice(0, -'.json'.length));
const designs = objects.flatMap((name) => JSON.parse(readFileSync(path.join(SEED, 'field', `${name}.json`), 'utf8')) as FieldSeed[]);
const fields = new Set(designs.map((d) => d.name.split('.')[1]!));

/** Values that are ordinary words in code: names of objects and fields, buttons and kinds of activities. */
const PLAIN = new Set([...objects, ...fields, 'New', 'Other', 'Call', 'Last', 'Web', 'Failed', 'Closed']);
const values = new Set(designs.flatMap((d) => (d.body.valueSet?.valueSetDefinition?.value ?? []).map((v) => v.valueName)).filter((v) => !PLAIN.has(v)));
const labels = new Set([...designs.map((d) => d.label), ...PROGRAM_TEXTS.map((t) => t.value)].filter((words) => words.includes(' ') && !words.includes('\n')));

/** The quoted words of a line and the plain words between its tags. */
const quoted = (line: string): readonly string[] => [...line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? m[2] ?? '').replaceAll("\\'", "'"));
const between = (line: string): readonly string[] => [...line.matchAll(/>([^<>{}]+)</g)].map((m) => m[1]!.trim()).filter(Boolean);

function findings(file: string, source: string): readonly Finding[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const lists = [...code.matchAll(/\[[^[\]]*\n[^[\]]*\]/g)].flatMap((m): Finding[] => {
    const named = [...new Set(quoted(m[0]))].filter((w) => fields.has(w));
    return named.length >= 3 ? [{ file, line: code.slice(0, m.index).split('\n').length, kind: 'fields', words: named }] : [];
  });
  return [...lists, ...code.split('\n').flatMap((line, i): Finding[] => {
    const words = [...new Set(quoted(line))];
    const all: readonly (readonly [Kind, readonly string[]])[] = [
      ['values', words.filter((w) => values.has(w))],
      ['fields', words.filter((w) => fields.has(w))],
      ['labels', [...words, ...between(line)].filter((w) => labels.has(w))],
      ['headings', file.endsWith('.tsx') ? [...[...line.matchAll(/<th\b[^>]*>([^<{]+)</g)].map((m) => m[1]!.trim()), ...(/\b(?:text|render|draw): \(/.test(line) ? [...line.matchAll(/\blabel: '([^']+)'/g)].map((m) => m[1]!) : [])] : []],
    ];
    return all.filter(([kind, found]) => found.length >= (kind === 'fields' ? 3 : 1)).map(([kind, found]) => ({ file, line: i + 1, kind, words: found }));
  })];
}

const files = FOLDERS.flatMap((folder) => readdirSync(path.join(ROOT, folder), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.tsx?$/.test(f.name)).map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').slice(ROOT.length))).filter((f) => !LEFT_OUT.test(f));
const found = files.flatMap((f) => findings(f, readFileSync(path.join(ROOT, f), 'utf8')));

const HOW = 'Make it a design that the App Builder opens (a component\'s setting, a text, a layout, a list view, a setting or a flow). Only when the program itself needs it, name it in allowed-in-code.ts with the reason.';

describe('what the Builder can change is a design, not code', () => {
  it('has a reason for every value, list of fields, label and heading in the code', () => {
    expect(designs.length).toBeGreaterThan(200);
    const allowed = (file: string): readonly string[] => ALLOWED.flatMap(({ files: of }) => of[file] ?? []);
    const wrong = found.filter((f) => !f.words.every((w) => allowed(f.file).includes(w)));
    expect(wrong.map((f) => `${f.file}:${f.line} ${f.kind}: ${f.words.join(', ')}`), HOW).toEqual([]);
  });

  it('allows nothing that is not in the code any more', () => {
    const inCode = (file: string): readonly string[] => found.filter((f) => f.file === file).flatMap((f) => f.words);
    expect(ALLOWED.flatMap(({ files: of }) => Object.entries(of).flatMap(([file, words]) => words.filter((w) => !inCode(file).includes(w)).map((w) => `${file}: ${w}`)))).toEqual([]);
  });

  it('sees a column, a choice, a label and a heading that somebody writes into a screen', () => {
    const kinds = (line: string): readonly Kind[] => findings('web/src/sales/made-up/Screen.tsx', line).map((f) => f.kind);
    expect(kinds(`const COLUMNS = ['Company', 'City', 'Phone'];`)).toEqual(['fields']);
    expect(kinds("const COLUMNS = [\n  'Company',\n  'City',\n  'Phone',\n];")).toEqual(['fields']);
    expect(kinds('<Button>Add to Campaign</Button>')).toEqual(['labels']);
    expect(kinds(`const STATUSES = ['Negotiation'];`)).toEqual(['values']);
    expect(kinds(`<option>Annual Revenue</option>`)).toEqual(['labels']);
    expect(kinds(`{ id: 'x', label: 'Company', render: (r) => r.x }`)).toEqual(['headings']);
    expect(kinds(`const one = values['City']; // 'Company', 'City', 'Phone'`)).toEqual([]);
  });
});
