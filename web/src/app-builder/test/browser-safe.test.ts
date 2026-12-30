import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '../..');
const ENGINE = path.resolve(SRC, '../../packages/platform/src');

const filesIn = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((e) => {
  const at = path.join(folder, e.name);
  if (e.isDirectory()) return ['dev', 'test', 'build'].includes(e.name) ? [] : filesIn(at);
  return /\.tsx?$/.test(e.name) && !/\.(test|config)\.tsx?$/.test(e.name) && !e.name.startsWith('dev-') ? [at] : [];
});

/** What a file loads when it runs: imports of types only are gone by then. */
const loadedBy = (text: string): string[] => [...text.matchAll(/^(?:import|export)\s+(?!type\b)(?:([^'";]*?)\s*from\s+)?'([^']+)'/gm)].flatMap(([, names, from]) => {
  const inBraces = /^\{([^}]*)\}$/.exec(names?.trim() ?? '')?.[1];
  const onlyTypes = inBraces !== undefined && inBraces.split(',').map((n) => n.trim()).filter(Boolean).every((n) => n.startsWith('type '));
  return onlyTypes ? [] : [from!];
});

const found = (from: string, file: string): string | null => {
  const base = path.resolve(path.dirname(file), from.replace(/\.js$/, ''));
  return [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')].find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
};

// The tests run on Node, where such a module exists. In a browser the whole app stays white.
test('no part of the engine that the browser loads asks for a module of Node', () => {
  const wrong: string[] = [];
  const seen = new Set<string>();
  const todo = [...filesIn(path.join(SRC, 'sales')), ...filesIn(path.join(SRC, 'app-builder')), ...filesIn(path.join(SRC, 'ui'))];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const from of loadedBy(readFileSync(file, 'utf8'))) {
      if (from.startsWith('node:')) wrong.push(`${path.relative(SRC, file)}: ${from}`);
      const next = from.startsWith('.') ? found(from, file) : null;
      if (next) todo.push(next);
    }
  }
  expect(wrong).toEqual([]);
  for (const known of ['formula/functions/catalog.ts', 'design-store/locks.ts', 'page-engine/index.ts']) expect(seen.has(path.join(ENGINE, known)), known).toBe(true);
});
