import type { FieldValue, RecordValues, RunContext } from '../../contracts.js';
import { formulaPaths } from '../../design-store/references.js';
import { ofTheSystem } from '../access.js';
import { resolvePath, type Model, type ObjectModel } from '../model.js';
import { runQuery, type QueryDeps } from '../query/run.js';

/** The stored fields a formula ends up reading, through the formula fields it uses. */
export function rulePaths(model: Model, object: ObjectModel, formulas: readonly string[]): string[] {
  const found = new Set<string>();
  const seen = new Set<string>();
  const visit = (source: string, prefix: string): void => {
    for (const written of formulaPaths(source)) {
      if (written.startsWith('$')) continue;
      const path = prefix + written;
      if (seen.has(path.toLowerCase())) continue;
      seen.add(path.toLowerCase());
      const field = resolvePath(model, object, path)?.field;
      if (!field) continue;
      if (field.type === 'formula') visit(field.formula ?? '', path.slice(0, path.lastIndexOf('.') + 1));
      else found.add(path);
    }
  };
  for (const formula of formulas) visit(formula, '');
  return [...found];
}

export type PathReader = (path: string) => FieldValue;

/**
 * Readers for records whose values may not be saved yet: their own fields come from the values given, fields through a
 * lookup from the database, in one query per lookup for the whole batch.
 */
export async function preloadPaths(ctx: RunContext, model: Model, object: ObjectModel, records: readonly RecordValues[], paths: readonly string[], deps: QueryDeps): Promise<PathReader[]> {
  const loaded = records.map((values) => new Map<string, FieldValue>(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v])));
  const system = ofTheSystem(ctx);

  const byLookup = new Map<string, string[]>();
  const ownWorked: string[] = [];
  for (const path of paths) {
    const dot = path.indexOf('.');
    if (dot > 0) byLookup.set(path.slice(0, dot).toLowerCase(), [...(byLookup.get(path.slice(0, dot).toLowerCase()) ?? []), path]);
    else if (object.byName.get(path.toLowerCase())?.type === 'rollup') ownWorked.push(path);
  }

  for (const [relationship, wanted] of byLookup) {
    const lookup = object.byRelationship.get(relationship)!;
    const ids = [...new Set(records.map((r) => r[lookup.name]).filter((id): id is string => typeof id === 'string'))];
    for (const name of lookup.referenceTo ?? []) {
      const target = model.find(name);
      const own = target ? ids.filter((id) => id.startsWith(target.def.keyPrefix)) : [];
      if (!target || own.length === 0) continue;
      const fields = wanted.map((p) => p.slice(relationship.length + 1)).filter((p) => resolvePath(model, target, p));
      const { records: found } = await runQuery(model, system, { object: name, fields, filters: [{ field: 'Id', operator: 'in', value: own }] }, deps);
      const byId = new Map(found.map((r) => [r.id, r.values]));
      records.forEach((r, i) => {
        const values = byId.get(r[lookup.name] as string);
        if (values) for (const field of fields) loaded[i]!.set(`${relationship}.${field.toLowerCase()}`, values[field] ?? null);
      });
    }
  }

  const saved = ownWorked.length === 0 ? [] : records.flatMap((r) => (typeof r['Id'] === 'string' ? [r['Id']] : []));
  if (saved.length > 0) {
    const { records: found } = await runQuery(model, system, { object: object.def.name, fields: ownWorked, filters: [{ field: 'Id', operator: 'in', value: saved }] }, deps);
    const byId = new Map(found.map((r) => [r.id, r.values]));
    records.forEach((r, i) => {
      for (const field of ownWorked) loaded[i]!.set(field.toLowerCase(), byId.get(r['Id'] as string)?.[field] ?? null);
    });
  }
  return loaded.map((values) => (path) => values.get(path.toLowerCase()) ?? null);
}
