import type { RunContext } from '@sales-suite/platform';
import type { Records } from '@sales-suite/platform/records';
import { Refusal } from '@sales-suite/app-builder';

export const STALE = 'Someone else changed this record while you were editing. Reload it to see the changes, then make yours again.';

/** Which of these records were saved since a person opened them, with their time stamp of now. An import may have brought an older one along. Hold them with `lock` first. */
export async function changedSince(tx: RunContext, records: Records, object: string, opened: ReadonlyMap<string, string>): Promise<ReadonlyMap<string, string>> {
  if (opened.size === 0) return new Map();
  const { records: now } = await records.query(tx, { object, fields: ['LastModifiedDate'], filters: [{ field: 'Id', operator: 'in', value: [...opened.keys()] }] });
  return new Map(now.flatMap(({ id, values }) => {
    const at = values['LastModifiedDate'];
    return typeof at === 'string' && Date.parse(at) !== Date.parse(opened.get(id)!) ? [[id, at] as const] : [];
  }));
}

export async function sameAsOpened(tx: RunContext, records: Records, object: string, id: string, opened: string): Promise<void> {
  const newer = (await changedSince(tx, records, object, new Map([[id, opened]]))).get(id);
  if (newer) throw new Refusal(409, STALE, newer);
}
