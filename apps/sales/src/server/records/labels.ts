import { BadInput, notFound } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { objectOfId } from './defaults.js';

const [LABEL, LINK] = ['UserDefinedLabel', 'UserDefinedLabelAssignment'];
const MOST_LABELS = 2000;

/** All changes of the Labels window, or none of them. Labels are personal: those of other people are neither used nor taken off. */
export async function saveLabels(call: SalesCall): Promise<{ readonly ok: true }> {
  const { core, ctx, body, user } = call;
  const { records } = core.platform;
  const recordIds = [...new Set(body.ids('recordIds'))];
  const labelIds = body.ids('labelIds');
  const names = body.texts('newLabels', { max: 50, length: 80 }).map((n) => n.trim());
  const replace = body.bool('replace');
  if (recordIds.length === 0) throw new BadInput('Select at least one record and try again.');
  if (names.includes('')) throw new BadInput('Enter a label name.');
  await mustSee(call, recordIds);

  await records.transaction(ctx, async (tx) => {
    // Two windows of one person take turns, so neither makes a label or an assignment twice.
    await records.lock(tx, 'User', [user.id]);
    const { records: own } = await records.query(tx, { object: LABEL, fields: ['Name'], filters: [{ field: 'OwnerId', operator: 'equals', value: user.id }], limit: MOST_LABELS });
    const known = new Set(own.map((l) => l.id));
    if (!labelIds.every((id) => known.has(id))) throw notFound('This label');
    const byName = new Map(own.map((l) => [String(l.values['Name']).toLowerCase(), l.id]));
    const wanted = new Set(labelIds);
    for (const name of names) {
      const id = byName.get(name.toLowerCase()) ?? (await records.create(tx, LABEL, { Name: name })).id;
      byName.set(name.toLowerCase(), id);
      wanted.add(id);
    }

    const { records: links } = await records.query(tx, { object: LINK, fields: ['LabelId', 'RecordId'], filters: [{ field: 'RecordId', operator: 'in', value: recordIds }, { field: 'Label.OwnerId', operator: 'equals', value: user.id }] });
    const there = new Set(links.map(({ values }) => `${String(values['RecordId'])}/${String(values['LabelId'])}`));
    const missing = recordIds.flatMap((RecordId) => [...wanted].filter((LabelId) => !there.has(`${RecordId}/${LabelId}`)).map((LabelId) => ({ values: { LabelId, RecordId } })));
    if (missing.length > 0) await records.saveMany(tx, LINK, missing, { allOrNone: true });
    if (replace) for (const link of links) if (!wanted.has(String(link.values['LabelId']))) await records.remove(tx, LINK, link.id);
  }, { repeatable: true });
  return { ok: true };
}

/** One record that is gone, or that this person may not open, refuses them all. */
async function mustSee(call: SalesCall, ids: readonly string[]): Promise<void> {
  const { core, ctx } = call;
  const byPrefix = new Map<string, string[]>();
  for (const id of ids) byPrefix.set(id.slice(0, 3), [...byPrefix.get(id.slice(0, 3)) ?? [], id]);
  for (const some of byPrefix.values()) {
    const object = await objectOfId(call, some[0]!);
    if (!object || await core.platform.records.count(ctx, { object, fields: ['Id'], filters: [{ field: 'Id', operator: 'in', value: some }] }) !== some.length) throw notFound('This record');
  }
}
