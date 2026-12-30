import { BadInput } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { objectOfId } from '../records/defaults.js';

const MEMBER = 'ActionableListMember';

export interface AddedToList { readonly added: number; readonly already: number }

/** Adds records to an actionable list. A list holds records of one kind, each once. */
export async function addToActionableList(call: SalesCall, listId: string): Promise<AddedToList> {
  const { core, ctx, body, views } = call;
  const { records } = core.platform;
  const ids = [...new Set(body.ids('ids', 2000))];
  if (ids.length === 0) throw new BadInput('Select at least one record and try again.');
  const list = await views.get('ActionableList', listId, ['ObjectName']);
  const object = String(list.values['ObjectName'] ?? '');
  const kinds = new Set(await Promise.all([...new Set(ids.map((id) => id.slice(0, 3)))].map((start) => objectOfId(call, ids.find((id) => id.startsWith(start))!))));
  if (kinds.size !== 1 || !kinds.has(object)) throw new BadInput(`This list holds only records of the type ${object}.`);
  return records.transaction(ctx, async (tx) => {
    await records.lock(tx, 'ActionableList', [listId]);
    const { records: there } = await records.query(tx, {
      object: MEMBER, fields: ['ReferenceRecordId'], filters: [{ field: 'ActionableListId', operator: 'equals', value: listId }, { field: 'ReferenceRecordId', operator: 'in', value: ids }],
    });
    const known = new Set(there.map((m) => m.values['ReferenceRecordId']));
    const missing = ids.filter((id) => !known.has(id));
    await records.saveMany(tx, MEMBER, missing.map((id) => ({ values: { ActionableListId: listId, ReferenceRecordId: id } })), { allOrNone: true });
    return { added: missing.length, already: ids.length - missing.length };
  }, { repeatable: true });
}
