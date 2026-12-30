import type { FieldValue, RecordValues } from '@sales-suite/platform';
import type { ActionResult } from '@sales-suite/platform/api';
import { BadInput, notFound } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { valueOf } from './formulas.js';
import { sameAsOpened } from './stale.js';

/** The saved design of a quick action. */
export interface QuickActionBody {
  readonly type: string;
  readonly targetObject?: string;
  readonly targetParentField?: string;
  readonly quickActionLayout?: { readonly quickActionLayoutColumns?: readonly { readonly quickActionLayoutItems?: readonly { readonly field?: string; readonly uiBehavior?: string }[] }[] };
  readonly fieldOverrides?: readonly { readonly field: string; readonly formula?: string; readonly literalValue?: FieldValue }[];
  readonly successMessage?: string;
}

interface OverridePlace {
  /** The object the values go into, and the record the action was started from. */
  readonly object: string;
  readonly from: string;
  /** Null when it was started from no record; a formula then reads blanks. */
  readonly fromId: string | null;
}

/** The values the action sets by itself ("Predefined Field Values"). */
export async function overrides(call: SalesCall, action: QuickActionBody, { object, from, fromId }: OverridePlace): Promise<RecordValues> {
  const values: RecordValues = {};
  let record: RecordValues | null = null;
  for (const { field, formula, literalValue } of action.fieldOverrides ?? []) {
    const target = await call.views.schemas.field(object, field);
    if (!target) continue;
    if (!formula) values[field] = literalValue ?? null;
    else {
      if (fromId !== null) record ??= (await call.core.platform.records.get(call.ctx, from, fromId))?.values ?? {};
      values[field] = await valueOf(call, formula, { object: from, record, target, kind: 'flow' });
    }
  }
  return values;
}

/** Only what is on the action's window can be set through it. */
function onWindow(action: QuickActionBody, given: RecordValues): RecordValues {
  const items = (action.quickActionLayout?.quickActionLayoutColumns ?? []).flatMap((c) => c.quickActionLayoutItems ?? []);
  const open = new Set(items.filter((i) => i.uiBehavior !== 'Readonly').flatMap((i) => (i.field === 'Name' ? ['Name', 'FirstName', 'LastName', 'Salutation', 'MiddleName', 'Suffix'] : i.field ? [i.field] : [])));
  const other = Object.keys(given).find((field) => !open.has(field));
  if (other) throw new BadInput(`${other} is not on this window.`);
  return given;
}

export async function runQuickAction(call: SalesCall, name: string, recordId: string, given: RecordValues): Promise<ActionResult> {
  const { core, ctx } = call;
  const { designs, records } = core.platform;
  const action = await designs.getActive<QuickActionBody>(ctx, { kind: 'quickAction', name });
  if (!action) throw notFound('This action');
  const from = name.split('.')[0]!;
  const { body } = action;
  const values = onWindow(body, given);
  const toast = (title: string) => ({ variant: 'success', title: body.successMessage || title } as const);

  // A preset for a field on the window is only what the window starts with. One whose preset is locked can't be typed over.
  const locked = (await designs.lockedParts(ctx, { kind: 'quickAction', name })).some((part) => part.path.startsWith('fieldOverrides'));
  if (locked && body.type !== 'Update') throw new BadInput('This button is locked and can only change the record it stands on.');
  const joined = (presets: RecordValues): RecordValues => (locked ? { ...values, ...presets } : { ...presets, ...values });

  if (body.type === 'Update') {
    const presets = await overrides(call, body, { object: from, from, fromId: recordId });
    const all = joined(presets);
    const opened = call.body.has('lastModified') ? call.body.instant('lastModified') : null;
    await records.transaction(ctx, async (tx) => {
      await records.lock(tx, from, [recordId]);
      if (opened) await sameAsOpened(tx, records, from, recordId, opened);
      await records.update(tx, from, recordId, all);
    }, { repeatable: true });
    const { label, nameField } = await call.views.schemas.describe(from);
    const saved = body.successMessage ? null : await records.get(ctx, from, recordId);
    return { toast: toast(`${label} "${String(saved?.values[nameField] ?? '')}" was saved.`), changed: [{ object: from, id: recordId }] };
  }
  if ((body.type === 'Create' || body.type === 'LogACall') && body.targetObject) {
    const object = body.targetObject;
    const made = await records.create(ctx, object, {
      ...(body.targetParentField && { [body.targetParentField]: recordId }), ...joined(await overrides(call, body, { object, from, fromId: recordId })),
    });
    const { label, nameField } = await call.views.schemas.describe(object);
    const { id } = made;
    // Read back for an automatic number. The record is saved by now: an error here
    // would make the person press Save again and make a second one.
    const name = body.successMessage ? '' : (await call.views.find(object, id, [nameField]).catch(() => null))?.display[nameField] ?? '';
    return {
      toast: name ? { ...toast(`${label} "${name}" was created.`), record: { object, id, name } } : toast(`${label} was created.`),
      changed: [{ object, id }, { object: from, id: recordId }],
    };
  }
  throw new BadInput('This action has its own window and is not saved here.');
}
