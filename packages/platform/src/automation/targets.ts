import type { FlowBody } from './metadata.js';

/** The settings that name where a step puts a value. `outputReference` takes the record that Get Records found. */
const TARGET = /^(\w*ToReference|outputReference|objectFieldReference)$/;

/**
 * Whether a value put here would make `$Record` stand for another record: the whole record, its Id, or something behind a lookup.
 * An update of `$Record` after that would change a record that nobody saved.
 */
export const movesRecord = (path: string): boolean => /^\s*\$Record\s*(\.\s*Id\s*|\.[^.]*\..*)?$/i.test(path);

/** The names of the parts that put a value into one of these places, with the place. */
export function recordMovers(body: FlowBody): readonly { readonly name: string | null; readonly path: string }[] {
  const found: { name: string | null; path: string }[] = [];
  const walk = (value: unknown, name: string | null): void => {
    if (Array.isArray(value)) for (const item of value) walk(item, name);
    else if (typeof value === 'object' && value !== null) {
      const own = 'name' in value && 'label' in value && typeof value.name === 'string' ? value.name : name;
      for (const [key, inside] of Object.entries(value)) {
        if (typeof inside === 'string' && TARGET.test(key) && movesRecord(inside)) found.push({ name: own, path: inside });
        else walk(inside, own);
      }
    }
  };
  walk(body, null);
  return found;
}
