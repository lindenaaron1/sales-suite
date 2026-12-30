import type { DesignKind, Json, JsonObject, RunContext } from '../contracts.js';
import { relatedListObjects } from './reference-objects.js';
import { FIELD_KEYS } from './references.js';
import type { FieldResolver } from './types.js';

/** These mention a field only to show it. A deleted field leaves them; it is not kept because of them. */
export const DROPS_DELETED_FIELDS: readonly DesignKind[] = ['layout', 'searchLayout'];

/** What a path from an object leads to: a field that must go, another field, or nothing. */
type Find = (object: string, path: string) => Promise<'the field' | 'another' | null>;

/** A layout, search layout or list view without a field that is being deleted. */
export function withoutField(
  ctx: Pick<RunContext, 'db'>, resolve: FieldResolver | null, own: string | null, body: JsonObject, field: string,
): Promise<JsonObject> {
  const wanted = field.toLowerCase();
  const find: Find = async (object, path) => {
    if (!resolve) return `${object}.${path}`.toLowerCase() === wanted ? 'the field' : null;
    let end = null;
    for (const [i] of path.split('.').entries()) {
      end = await resolve(ctx, object, path.split('.').slice(0, i + 1).join('.'));
      if (end && `${end.object}.${end.field}`.toLowerCase() === wanted) return 'the field';
    }
    return end && 'another';
  };
  return withoutFields(own, body, find, (name) => name === wanted);
}

/**
 * Leaves out every item that is such a field or shows it through a lookup, every related-list column of it, and the
 * related lists that hang on it. `goes` gets the name `object.field` in lower case.
 */
export async function withoutFields(own: string | null, body: JsonObject, find: Find, goes: (name: string) => boolean): Promise<JsonObject> {
  // A list of tasks and events keeps a column that one of the two still has.
  const gone = async (objects: readonly string[], path: string): Promise<boolean> => {
    const found = await Promise.all(objects.map((o) => find(o, path)));
    return found.includes('the field') && !found.includes('another');
  };

  const drops = async (item: Json, key: string, objects: readonly string[]): Promise<boolean> => {
    if (typeof item === 'string') return FIELD_KEYS.has(key) && gone(objects, item);
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
    const list = item['relatedList'];
    if (typeof list === 'string') return goes(list.toLowerCase());
    const shown = item['field'] ?? (item['layoutItem'] as JsonObject | null | undefined)?.['field'];
    return typeof shown === 'string' && gone(objects, shown);
  };

  const without = async (value: Json, key: string, objects: readonly string[]): Promise<Json> => {
    if (Array.isArray(value)) {
      const kept: Json[] = [];
      for (const item of value) if (!await drops(item, key, objects)) kept.push(await without(item, key, objects));
      return kept;
    }
    if (typeof value !== 'object' || value === null) return value;
    const inside = typeof value['relatedList'] === 'string' ? relatedListObjects(value['relatedList']) : objects;
    const kept: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v !== 'string' || !await drops(v, k, inside)) kept[k] = await without(v, k, inside);
    }
    if ('sortField' in value && !('sortField' in kept)) delete kept['sortOrder'];
    return kept;
  };
  return await without(body, '', own === null ? [] : [own]) as JsonObject;
}
