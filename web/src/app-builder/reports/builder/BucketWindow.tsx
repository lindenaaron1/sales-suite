import { useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { Button, ButtonIcon, Checkbox, Combobox, InlineAlert, Input, Modal, Textarea } from '../../../ui';
import { bucketProblem, newBucket, readBucket, writeBucket, type BucketDraft, type BucketRow } from '../model/bucket';
import { isNumber, type FieldBook } from '../model/fields';
import { freeName, MOST, nameOfMade } from '../model/report';
import { useAskToClose, useDiffers } from '../../frame/leave';

export interface BucketWindowProps {
  /** The report, or the block, that gets the bucket field. */
  readonly part: JsonObject;
  readonly book: FieldBook;
  readonly item: JsonObject | null;
  readonly source?: string;
  readonly onApply: (item: JsonObject) => void;
  readonly onClose: () => void;
}
/** "Edit Bucket Column": ranges of a number, or lists of values of anything else. Dates have no buckets. */
export function BucketWindow({ part, book, item, source, onApply, onClose }: BucketWindowProps) {
  const start = (name: string): BucketDraft => { const f = book.find(name); return newBucket(f?.name ?? '', '', f ? isNumber(f) : false); };
  const [draft, setDraft] = useState<BucketDraft>(() => (item ? readBucket(item) : start(source ?? '')));
  const [tried, setTried] = useState(false);
  const field = book.find(draft.source);
  const problem = bucketProblem(draft);
  const set = (change: Partial<BucketDraft>): void => setDraft({ ...draft, ...change });
  const row = (at: number, change: Partial<BucketRow>): void => set({ rows: draft.rows.map((r, i) => (i === at ? { ...r, ...change } : r)) });
  const add = (): void => set({ rows: draft.isNumber ? [...draft.rows.slice(0, -1), { label: '', to: null, values: [] }, ...draft.rows.slice(-1)] : [...draft.rows, { label: '', to: null, values: [] }] });
  const apply = (): void => { setTried(true); if (!problem) onApply(writeBucket(item ? nameOfMade(item) : freeName(part, draft.label, 'BucketField'), draft)); };
  const { close } = useAskToClose(useDiffers(draft), onClose);
  return (
    <Modal title={item ? 'Edit Bucket Column' : 'Add Bucket Column'} size="medium" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={apply}>Apply</Button></>}>
      <div className="lb-form">
        {tried && problem ? <InlineAlert variant="error">{problem}</InlineAlert> : null}
        <div className="rp-pair">
          <Combobox label="Field" required searchable options={book.options((f) => f.made === null && !f.isDate && f.type !== 'boolean')} value={field?.name ?? null} onChange={(name) => { if (name) setDraft({ ...start(name), label: draft.label }); }} />
          <Input label="Bucket Name" required value={draft.label} maxLength={40} onChange={(label) => set({ label })} />
        </div>
        {draft.source ? (
          <table className="rp-buckets">
            <thead><tr>{draft.isNumber ? <><th scope="col">Range</th><th scope="col">Up To</th></> : <th scope="col">Values</th>}<th scope="col">Bucket</th><th scope="col"><span className="slds-assistive-text">Remove</span></th></tr></thead>
            <tbody>
              {draft.rows.map((r, i) => {
                const last = i === draft.rows.length - 1;
                const before = i > 0 ? draft.rows[i - 1]!.to : null;
                return (
                  <tr key={i}>
                    {draft.isNumber ? <><td>{before === null ? (last && i > 0 ? 'Above the range before' : 'From the lowest') : `Above ${before}`}</td><td>{last ? 'The highest' : <Input type="number" scale={null} label={`End of range ${i + 1}`} hideLabel value={r.to} onChange={(to) => row(i, { to })} />}</td></>
                      : <td>{field?.picklist ? <Combobox multiple searchable label={`Values of bucket ${i + 1}`} hideLabel options={field.picklist.map((p) => ({ value: p.value, label: p.label }))} value={r.values} onChange={(values) => row(i, { values })} /> : <Textarea label={`Values of bucket ${i + 1}`} hideLabel rows={2} placeholder="One value on each line" value={r.values.join('\n')} onChange={(v) => row(i, { values: v.split('\n') })} onBlur={() => row(i, { values: r.values.map((v) => v.trim()).filter(Boolean) })} />}</td>}
                    <td><Input label={`Name of bucket ${i + 1}`} hideLabel value={r.label} maxLength={40} onChange={(label) => row(i, { label })} /></td>
                    <td>{draft.rows.length > (draft.isNumber ? 2 : 1) ? <ButtonIcon icon="utility:close" size="small" label={`Remove bucket ${i + 1}`} onClick={() => set({ rows: draft.rows.filter((_, n) => n !== i) })} /> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
        {draft.source ? <Button className="rp-start" disabled={draft.rows.length >= MOST.bucketValues} onClick={add}>Add Bucket</Button> : null}
        {draft.source && draft.isNumber ? <Checkbox label="Treat empty values as zeros" checked={draft.blankAsZero} onChange={(blankAsZero) => set({ blankAsZero })} /> : null}
        {draft.source && !draft.isNumber ? (
          <>
            <Checkbox label="Bucket remaining values as" checked={draft.useOther} onChange={(useOther) => set({ useOther })} />
            {draft.useOther ? <Input label="Name for the remaining values" value={draft.other} maxLength={40} onChange={(other) => set({ other })} /> : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
