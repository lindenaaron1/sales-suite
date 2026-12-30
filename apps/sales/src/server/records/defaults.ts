import type { FieldDef, FieldValue, RecordValues } from '@sales-suite/platform';
import { today } from '../core/clock.js';
import type { SalesCall } from '../http/route.js';
import { overrides, type QuickActionBody } from './quick-actions.js';
import { valueOf } from './formulas.js';

const NOT_ON_A_FORM = new Set(['Id', 'IsDeleted', 'CreatedDate', 'CreatedById', 'LastModifiedDate', 'LastModifiedById', 'SystemModstamp', 'MasterRecordId']);

/** What a "New" window is filled in with: the fields' defaults, the owner, and the record it was opened from. */
export async function newDefaults(call: SalesCall, object: string, options: { readonly parentId: string | null; readonly action: string | null }): Promise<RecordValues> {
  const { views, user, ctx, core } = call;
  const action = options.action ? await core.platform.designs.getActive<QuickActionBody>(ctx, { kind: 'quickAction', name: options.action }) : null;
  // The window of an action that changes the record itself shows the record, with only the action's presets over it.
  if (action?.body.type === 'Update') return options.parentId ? overrides(call, action.body, { object, from: object, fromId: options.parentId }) : {};

  const { fields } = await views.schemas.forPerson(object);
  const values: RecordValues = {};
  for (const field of fields) {
    if (!field.createable || NOT_ON_A_FORM.has(field.name)) continue;
    const value = await defaultOf(call, object, field);
    if (value !== null) values[field.name] = value;
  }
  if (fields.some((f) => f.name === 'OwnerId')) values['OwnerId'] = user.id;
  if (object === 'Event') Object.assign(values, nextHour(ctx.now));

  const parent = options.parentId ? await objectOfId(call, options.parentId) : null;
  if (parent && options.parentId) {
    const lookup = action?.body.targetParentField ?? lookupTo(fields, parent)?.name;
    if (lookup) values[lookup] = options.parentId;
  }
  if (action) Object.assign(values, await overrides(call, action.body, { object, from: parent ?? action.name.split('.')[0]!, fromId: parent && options.parentId }));
  if (object === 'Task' && action?.body.type === 'LogACall') Object.assign(values, { Status: 'Completed', ActivityDate: today(ctx) });
  return values;
}

async function defaultOf(call: SalesCall, object: string, field: FieldDef): Promise<FieldValue> {
  const { defaultValue, defaultValueFormula, picklist } = field;
  if (field.dependentValues) return null;
  if (typeof defaultValue === 'boolean' || typeof defaultValue === 'number' || typeof defaultValue === 'string') return defaultValue;
  const picked = picklist?.find((p) => p.default && p.active !== false)?.value;
  if (picked !== undefined) return picked;
  return defaultValueFormula ? valueOf(call, defaultValueFormula, { object, record: null, target: field, kind: 'defaultValue' }) : null;
}

/** The order for activities: a person goes into Name, anything else into Related To. */
const lookupTo = (fields: readonly FieldDef[], object: string): FieldDef | undefined => fields.find((f) => f.type === 'reference' && f.createable && !NOT_ON_A_FORM.has(f.name) && f.referenceTo?.includes(object));

/** The object a record id belongs to, by its first three characters. */
export async function objectOfId({ views }: SalesCall, id: string): Promise<string | null> {
  return (await views.schemas.objects()).find((o) => id.startsWith(o.keyPrefix))?.name ?? null;
}

/** A new event starts at the next full hour and lasts one. */
function nextHour(now: Date): RecordValues {
  const start = Math.ceil((now.getTime() + 1) / 3_600_000) * 3_600_000;
  return { StartDateTime: new Date(start).toISOString(), EndDateTime: new Date(start + 3_600_000).toISOString() };
}

/** "Clone": every field a person may fill in, except the ones that must be different on each record. */
export async function cloneDefaults(call: SalesCall, object: string, id: string): Promise<RecordValues> {
  const { fields } = await call.views.schemas.forPerson(object);
  const wanted = fields.filter((f) => f.createable && !f.unique && !NOT_ON_A_FORM.has(f.name) && f.type !== 'address' && f.type !== 'name').map((f) => f.name);
  const { values } = await call.views.get(object, id, wanted);
  const closed = await closedLookups(call, fields, values);
  return { ...Object.fromEntries(Object.entries(values).filter(([name, v]) => v !== null && !closed.has(name))), ...('OwnerId' in values && { OwnerId: call.user.id }) };
}

/** Lookups to records that are closed to the person. A save would refuse them as gone, so a copy starts without them. */
async function closedLookups(call: SalesCall, fields: readonly FieldDef[], values: RecordValues): Promise<ReadonlySet<string>> {
  const { core, ctx } = call;
  const closed = new Set<string>();
  if (!(await core.gate.held(ctx))) return closed;
  for (const { name, type } of fields) {
    const to = values[name];
    if (type !== 'reference' || typeof to !== 'string' || name === 'OwnerId') continue;
    const target = await objectOfId(call, to);
    if (!target || !(await core.gate.within(ctx, target, [to], 'see')).has(to)) closed.add(name);
  }
  return closed;
}
