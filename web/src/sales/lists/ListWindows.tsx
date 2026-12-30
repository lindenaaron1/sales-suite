import { useState } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { Design } from '../../../../packages/platform/src/contracts.js';
import { useAskToClose, useDiffers } from '../../lib/unsaved';
import { Button, Combobox, ConfirmModal, DualListbox, InlineAlert, Input, Modal, useToast } from '../../ui';
import { isConflict, messageOf } from '../api/client';
import { useCrm, useFormCrm } from '../api/context';
import { isInner, typeOf } from '../fields/kinds';
import { toJson, type ListBody } from './body';
import { groupFields, moneyFields, type KanbanSettings } from './groups';

export type ListWindowKind = 'new' | 'clone' | 'rename' | 'fields' | 'delete' | 'kanban';
export interface ListWindowProps {
  readonly kind: ListWindowKind;
  readonly describe: DescribeView;
  readonly list: Design;
  /** The body a clone starts from: Save As keeps the filters that were changed in the panel. */
  readonly body: ListBody;
  readonly kanban: KanbanSettings;
  readonly onKanban: (settings: KanbanSettings) => void;
  readonly onClose: () => void;
  /** The list was made or changed; `isNew` opens it with its filters. */
  readonly onSaved: (name: string, isNew: boolean) => void;
  readonly onDeleted: () => void;
  /** Somebody else changed the list meanwhile: it is read again. */
  readonly onStale: () => void;
}
export const CHANGED_ELSEWHERE = 'This list view was changed somewhere else meanwhile. What you changed is still here: press Save again to put it over the newer list view.';
export const bareName = (list: Design): string => list.name.slice(list.name.indexOf('.') + 1);

export function ListWindow(props: ListWindowProps) {
  switch (props.kind) {
    case 'delete': return <DeleteList {...props} />;
    case 'fields': return <FieldsWindow {...props} />;
    case 'kanban': return <KanbanWindow {...props} />;
    default: return <NameWindow {...props} />;
  }
}

function useSaving({ list, onClose, onStale }: Pick<ListWindowProps, 'list' | 'onClose' | 'onStale'>) {
  /** What the person saw when the window opened; null once they know of a newer one. */
  const [version, setVersion] = useState<number | null>(list.version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await work();
      onClose();
    } catch (e) {
      if (isConflict(e)) { setVersion(null); onStale(); }
      setError(isConflict(e) ? CHANGED_ELSEWHERE : messageOf(e));
      setBusy(false);
    }
  };
  return { busy, error, run, version: version ?? list.version, problem: error && <InlineAlert variant="error">{error}</InlineAlert> };
}
const apiName = (label: string): string => label.trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'X$1').slice(0, 40);

function NameWindow({ kind, describe, list, body, onClose, onSaved, onStale }: ListWindowProps) {
  const crm = useFormCrm();
  const toast = useToast();
  const { busy, run, problem, version } = useSaving({ list, onClose, onStale });
  const [label, setLabel] = useState(kind === 'rename' ? list.label : kind === 'clone' ? `Copy of ${list.label}` : '');
  const [typedName, setTypedName] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const { close, saved } = useAskToClose(useDiffers(label, typedName), onClose);
  const save = (): void => {
    setTried(true);
    if (!label.trim() || typedName?.trim() === '') return;
    void run(async () => {
      if (kind === 'rename') {
        await crm.listSave(describe.name, bareName(list), { label: label.trim(), body: list.body, shared: true, version });
        saved();
        toast({ variant: 'success', title: 'List view updated.' });
        onSaved(bareName(list), false);
        return;
      }
      const fresh: ListBody = { filterScope: describe.fields.some((f) => f.name === 'OwnerId') ? 'Mine' : 'Everything', columns: body.columns, filters: [], booleanFilter: null, sortField: describe.nameField, sortOrder: 'Asc' };
      const { widths: _widths, ...copied } = body;
      const made = await crm.listCreate(describe.name, { label: label.trim(), ...(typedName && { name: typedName.trim() }), shared: true, body: toJson(kind === 'clone' ? { ...copied, filterScope: copied.filterScope === 'RecentlyViewed' ? 'Everything' : copied.filterScope } : fresh) });
      saved();
      toast({ variant: 'success', title: 'List view created.' });
      onSaved(bareName(made), true);
    });
  };
  const title = kind === 'rename' ? 'Rename List View' : kind === 'clone' ? 'Clone List View' : 'New List View';
  return (
    <Modal title={title} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      {problem}
      <div className="dl-form">
        <Input label="List Name" required value={label} onChange={setLabel} maxLength={80} error={tried && !label.trim() ? 'Complete this field.' : null} autoFocus />
        <Input label="List API Name" required value={kind === 'rename' ? bareName(list) : typedName ?? apiName(label)} onChange={setTypedName} maxLength={40} readOnly={kind === 'rename'} error={tried && typedName?.trim() === '' ? 'Complete this field.' : null} />
      </div>
    </Modal>
  );
}

const NOT_SHOWN = new Set(['id', 'address', 'encryptedstring']);
function FieldsWindow({ describe, list, body, onClose, onSaved, onStale }: ListWindowProps) {
  const crm = useCrm();
  const { busy, run, problem, version } = useSaving({ list, onClose, onStale });
  const [columns, setColumns] = useState<readonly string[]>(body.columns ?? []);
  const { close, saved } = useAskToClose(useDiffers(columns), onClose);
  const known = new Set(describe.fields.map((f) => f.name));
  const options = [
    ...describe.fields.filter((f) => !NOT_SHOWN.has(typeOf(f)) && (!isInner(f) || columns.includes(f.name))).map((f) => ({ value: f.name, label: f.label })).sort((a, b) => a.label.localeCompare(b.label)),
    // Columns through a lookup (Owner.Alias) stay in the list.
    ...columns.filter((c) => !known.has(c)).map((c) => ({ value: c, label: c.replaceAll('.', ' ').replace(/__[cr]\b/g, '').replaceAll('_', ' ') })),
  ];
  const save = (): void => void run(async () => {
    await crm.listSave(describe.name, bareName(list), { label: list.label, body: toJson({ ...body, columns }), shared: true, version });
    saved();
    onSaved(bareName(list), false);
  });
  return (
    <Modal title="Select Fields to Display" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || columns.length === 0} onClick={save}>Save</Button></>}>
      {problem}
      <DualListbox label="Fields" hideLabel availableLabel="Available Fields" selectedLabel="Visible Fields" options={options} value={columns} onChange={setColumns} rows={10} />
      <p className="dl-none">Press Ctrl (Cmd on Mac) + Left Arrow or Ctrl + Right Arrow to move items between lists. Supports single character navigation.</p>
    </Modal>
  );
}

function DeleteList({ describe, list, onClose, onDeleted, onStale }: ListWindowProps) {
  const crm = useCrm();
  const toast = useToast();
  const { busy, run, problem } = useSaving({ list, onClose, onStale });
  return (
    <ConfirmModal title="Delete" confirmLabel="Delete" busy={busy} onCancel={onClose} onConfirm={() => void run(async () => {
      await crm.listDelete(describe.name, bareName(list));
      toast({ variant: 'success', title: 'List view deleted.' });
      onDeleted();
    })}>{problem}Are you sure you want to delete this list view?</ConfirmModal>
  );
}

function KanbanWindow({ describe, kanban, onKanban, onClose }: ListWindowProps) {
  const [next, setNext] = useState(kanban);
  return (
    <Modal title="Kanban Settings" requiredNote onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" onClick={() => { onKanban(next); onClose(); }}>Save</Button></>}>
      <div className="dl-form">
        <Combobox label="Summarize By" noneOption options={moneyFields(describe).map((f) => ({ value: f.name, label: f.label }))} value={next.summarizeBy} onChange={(summarizeBy) => setNext({ ...next, summarizeBy })} />
        <Combobox label="Group By" required options={groupFields(describe).map((f) => ({ value: f.name, label: f.label }))} value={next.groupBy} onChange={(groupBy) => groupBy && setNext({ ...next, groupBy })} />
      </div>
    </Modal>
  );
}
