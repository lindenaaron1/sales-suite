import { useState, type ReactNode } from 'react';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { FieldError } from '../../../../packages/platform/src/contracts.js';
import { useUnsaved } from '../../lib/unsaved';
import { InlineEditBar, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useTellChanges } from '../api/context';
import { labelOf } from '../fields/kinds';
import { toReadAgain, unreadable, updateOf, type CellDraft, type RowDrafts } from './cells';

interface Drafts {
  readonly drafts: RowDrafts;
  /** Why a row was not saved, by its record. */
  readonly errors: Readonly<Record<string, string>>;
  readonly change: (rowId: string, column: string, value: unknown) => void;
  /** Cancel and Save under the table, once something was changed. */
  readonly bar: ReactNode;
}

/** The bar says what is wrong as long as that is short; the red mark of each row says its own part. */
export function snagText(errors: Readonly<Record<string, string>>): string {
  const reasons = [...new Set(Object.values(errors))];
  return ['This could not be saved.', ...(reasons.length > 2 ? ['Click the red mark of a row to read what to fix.'] : reasons)].join('\n');
}

/** One line for each reason. One that belongs to a field begins with the field's name, which the server writes itself for a value of the wrong kind. */
export const reasonsOf = (errors: readonly FieldError[] | undefined, describe: DescribeView | null | undefined): string =>
  errors?.map((e) => {
    const start = e.field ? `${labelOf(describe, e.field)}: ` : '';
    return e.message.startsWith(start) ? e.message : start + e.message;
  }).join('\n') || 'This record could not be saved.';

/** The changes typed in the cells of a table of records, until they are saved in one go. */
export function useDrafts({ object, label, describe, records, selected }: { readonly object: string; readonly label: string; readonly describe: DescribeView | null | undefined; readonly records: readonly RecordView[]; readonly selected: readonly string[] | undefined }): Drafts {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const [drafts, setDrafts] = useState<RowDrafts>({});
  /** Each changed row as it was when its first cell was changed. */
  const [began, setBegan] = useState<Readonly<Record<string, RecordView>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | undefined>();
  const dirty = Object.keys(drafts).length > 0;
  useUnsaved(dirty, { title: `Editing item(s) in ${label}`, text: 'You have unsaved changes. Are you sure you want to discard these changes?', stay: 'Stay on this List', leave: 'Discard Changes' });

  const refuse = (wrong: Readonly<Record<string, string>>): void => { setErrors(wrong); setFailed(Object.keys(wrong).length ? snagText(wrong) : undefined); };
  const save = async (): Promise<void> => {
    const wrong = unreadable(drafts, describe);
    refuse(wrong);
    if (Object.keys(wrong).length) return;
    setSaving(true);
    const sent = drafts;
    const ids = Object.keys(sent);
    try {
      const { results } = await crm.updateMany(object, { updates: ids.map((id) => updateOf(id, sent[id]!, records, began[id])) });
      const bad = Object.fromEntries(ids.flatMap((id, i) => (results[i]?.ok ? [] : [[id, reasonsOf(results[i]?.errors, describe)]])));
      refuse(bad);
      // A cell that was changed while the save was under way waits for the next one.
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id, cells]) => id in bad || cells !== sent[id])));
      // The rows that were saved, or that somebody else had changed, are read again: the next save goes by what stands there then.
      const again = new Set(toReadAgain(object, ids, results).map((r) => r.id));
      setBegan((b) => Object.fromEntries(Object.entries(b).filter(([id]) => !again.has(id))));
      if (!Object.keys(bad).length) toast({ variant: 'success', title: 'Your changes are saved.' });
      tell(toReadAgain(object, ids, results));
    } catch (error) {
      setFailed(messageOf(error));
    } finally {
      setSaving(false);
    }
  };
  return {
    drafts, errors,
    change: (rowId, column, value) => {
      const { all, ...draft } = value as CellDraft;
      const ids = all ? selected ?? [rowId] : [rowId];
      setBegan((b) => ({ ...Object.fromEntries(records.filter((r) => ids.includes(r.id) && !(r.id in drafts)).map((r) => [r.id, r])), ...b }));
      setDrafts((d) => ({ ...d, ...Object.fromEntries(ids.map((id) => [id, { ...d[id], [column]: draft }])) }));
    },
    bar: dirty ? <InlineEditBar saving={saving} error={failed} onSave={() => void save()} onCancel={() => { setDrafts({}); setBegan({}); refuse({}); }} /> : null,
  };
}
