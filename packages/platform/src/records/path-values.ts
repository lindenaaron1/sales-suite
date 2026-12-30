import type { RecordValues, RunContext } from '../contracts.js';
import { evaluateFormulaDetailed } from '../formula/index.js';
import { formulaEnv } from './formula.js';
import type { Model, ObjectModel } from './model.js';
import type { QueryDeps } from './query/run.js';
import { preloadPaths, rulePaths } from './save/lookups.js';

/** What paths give for records that may not be saved yet: stored fields, formula fields and fields through a lookup. */
export async function pathValues(ctx: RunContext, model: Model, object: ObjectModel, records: readonly RecordValues[], paths: readonly string[], deps: QueryDeps): Promise<RecordValues[]> {
  const readers = await preloadPaths(ctx, model, object, records, rulePaths(model, object, paths), deps);
  const env = formulaEnv(model, object, deps);
  return readers.map((read) => Object.fromEntries(paths.map((path) => {
    const field = env.field(path);
    if (field?.type !== 'formula') return [path, read(path)];
    const own = formulaEnv(model, object, deps, { kind: 'flow', result: { type: field.resultType!, scale: field.scale } });
    return [path, evaluateFormulaDetailed(path, own, { values: read, user: ctx.user, now: ctx.now, timeZone: ctx.user.timeZone }).value];
  })));
}
