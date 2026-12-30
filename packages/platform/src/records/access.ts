import type { FieldDef, RunContext, UserContext } from '../contracts.js';
import { lookupsOnPath, type FieldModel, type Model, type ObjectModel } from './model.js';

export const isHiddenFrom = (user: UserContext, field: FieldDef): boolean => field.access?.[user.role] === 'hidden';

/** Automations, jobs and migrations act for the system; pages, imports and the Builder act for the person. */
function actsForPerson(ctx: RunContext): boolean {
  return ctx.source === 'page' || ctx.source === 'import' || ctx.source === 'builder';
}

export function mayRead(ctx: RunContext, field: FieldDef): boolean {
  return !(actsForPerson(ctx) || ctx.forPerson === true) || !isHiddenFrom(ctx.user, field);
}

/** For what a save reads to do its own work: every field, whoever the save is for. */
export const ofTheSystem = (ctx: RunContext): RunContext => ({ ...ctx, source: 'automation', forPerson: false });

/** A path is read when the field it ends at may be read, and every lookup that leads there. */
export function mayReadPath(model: Model, object: ObjectModel, ctx: RunContext, path: string, end: FieldModel): boolean {
  return mayRead(ctx, end) && lookupsOnPath(model, object, path).every((lookup) => mayRead(ctx, lookup));
}

export function mayWrite(ctx: RunContext, field: FieldDef): boolean {
  return !actsForPerson(ctx) || field.access?.[ctx.user.role] === undefined;
}
