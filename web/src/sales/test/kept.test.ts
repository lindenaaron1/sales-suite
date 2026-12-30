import { afterEach, expect, test, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fillKept, keep, kept } from '../ui/kept';

afterEach(() => vi.unstubAllGlobals());

test('every key starts with the name of the program', () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  for (const key of ['density', 'list-widths:Lead/All', 'nav']) keep('made-up-user', key, { key });
  expect(kept('made-up-user', 'density')).toEqual({ key: 'density' });
  expect(store.size).toBe(3);
  for (const key of store.keys()) expect(key).toMatch(/^sales-suite:/);
});

test('the server gets every choice, in order, and gives them back at the next visit', async () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  const sent: unknown[] = [];
  const save = async (key: string, value: unknown): Promise<void> => {
    await Promise.resolve();
    sent.push([key, value]);
    if (value === 'refused') throw new Error('No.');
  };
  fillKept('ann', { density: 'compact' }, save);
  expect(kept('ann', 'density')).toBe('compact');
  keep('ann', 'density', 'refused');
  keep('ann', 'density', 'comfy');
  fillKept('ann', { density: 'compact' }, save);
  expect(kept('ann', 'density')).toBe('comfy');
  keep('', 'app', 'Sales');
  await vi.waitFor(() => expect(sent).toEqual([['density', 'refused'], ['density', 'comfy']]));
});

test('what this browser kept before the server did goes there once', async () => {
  const store: Record<string, string> = { 'sales-suite:bea:density': '"comfy"', 'sales-suite:bea:nav': '["Lead"]', 'sales-suite:cleo:nav': '["Other"]' };
  const functions = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
  vi.stubGlobal('localStorage', new Proxy(store, { get: (_, name: string) => functions[name as keyof typeof functions] ?? store[name] }));
  const sent: unknown[] = [];
  const save = async (key: string, value: unknown): Promise<void> => void sent.push([key, value]);
  fillKept('bea', { density: 'compact' }, save);
  await vi.waitFor(() => expect(sent).toEqual([['nav', ['Lead']]]));
  expect(kept('bea', 'density')).toBe('compact');
  fillKept('cleo', { sent: true }, save);
  fillKept('bea', {}, save);
  await Promise.resolve();
  expect(sent.filter((s) => (s as unknown[])[0] !== 'nav')).toEqual([]);
  expect(sent).toHaveLength(2);
});

test('no other file of Sales writes to the browser\'s storage', () => {
  const root = new URL('../', import.meta.url);
  const writers = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('test') && /localStorage|sessionStorage|indexedDB/.test(readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8')));
  expect(writers.map((f) => f.replaceAll('\\', '/'))).toEqual(['ui/kept.ts']);
});
