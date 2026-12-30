import { useState } from 'react';
import { isInner, labelOf } from '../../sales/fields/kinds';
import type { ListBody } from '../../sales/lists/body';
import { Button, ConfirmModal, DualListbox, InlineAlert, Modal, useToast } from '../../ui';
import { apiNameFrom, apiNameProblem, partName } from '../designs/names';
import { NameFields, useRequest } from '../designs/windows';
import type { DescribeView, Design, JsonObject } from '../engine';
import { useApi } from '../frame/context';
import { fieldOptions } from '../objects/shared';
import { createList } from './requests';
import { useAskToClose, useDiffers } from '../frame/leave';

const Buttons = ({ busy, onSave, onClose }: { readonly busy: boolean; readonly onSave: () => void; readonly onClose: () => void }) => <><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy} onClick={onSave}>Save</Button></>;
const Problem = ({ text }: { readonly text: string | null }) => (text ? <InlineAlert variant="error">{text}</InlineAlert> : null);

export type ListDesign = Design<ListBody>;
interface ListWindowProps {
  readonly list: ListDesign;
  readonly onClose: () => void;
  readonly onDone: (list: Design) => void;
}

/** A new list starts with one's own records by name; its columns are those of the object's compact list, or its name. */
const startBody = (describe: DescribeView | null, like: ListBody | undefined): ListBody => {
  const name = describe?.nameField ?? 'Name';
  return { filterScope: describe?.fields.some((f) => f.name === 'OwnerId') ? 'Mine' : 'Everything', columns: like?.columns?.length ? like.columns : [name], filters: [], booleanFilter: null, sortField: name, sortOrder: 'Asc' };
};

export interface NewListWindowProps {
  readonly object: string;
  readonly describe: DescribeView | null;
  /** "Clone" and "Save As" start from this list; its columns also start a new one. */
  readonly from: { readonly label: string; readonly body: ListBody } | null;
  readonly clone?: boolean;
  readonly onClose: () => void;
  readonly onDone: (list: Design) => void;
}
/** "New List View" and "Clone List View". */
export function NewListWindow({ object, describe, from, clone = false, onClose, onDone }: NewListWindowProps) {
  const api = useApi();
  const toast = useToast();
  const [to, setTo] = useState(() => { const label = clone && from ? `Copy of ${from.label}`.slice(0, 80) : ''; return { label, name: apiNameFrom(label) }; });
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const save = (): void => {
    setTried(true);
    if (!to.label.trim() || apiNameProblem(to.name)) return;
    const label = to.label.trim();
    const { widths: _widths, ...copied } = from?.body ?? {};
    void run(async () => {
      const made = await createList(api, { name: `${object}.${to.name}`, label }, { ...(clone ? copied : startBody(describe, from?.body)), label } as unknown as JsonObject);
      toast({ variant: 'success', title: 'List view created.' });
      onDone(made);
    });
  };
  const { close } = useAskToClose(useDiffers(to), onClose);
  return (
    <Modal title={clone ? 'Clone List View' : 'New List View'} requiredNote onClose={close} footer={<Buttons busy={busy} onSave={save} onClose={close} />}>
      <div className="lb-form"><Problem text={error} /><NameFields {...to} labelLabel="List Name" nameLabel="List API Name" showProblems={tried} onChange={setTo} /></div>
    </Modal>
  );
}

export function RenameListWindow({ list, onClose, onDone }: ListWindowProps) {
  const api = useApi();
  const toast = useToast();
  const [to, setTo] = useState({ label: list.label, name: partName(list.name) });
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const save = (): void => {
    setTried(true);
    const newName = to.name !== partName(list.name);
    if (!to.label.trim() || (newName && apiNameProblem(to.name))) return;
    void run(async () => {
      onDone(await api.rename(list, { label: to.label.trim(), ...(newName && { name: `${list.name.split('.')[0]}.${to.name}` }) }));
      toast({ variant: 'success', title: 'List view updated.' });
    });
  };
  const { close } = useAskToClose(useDiffers(to), onClose);
  return (
    <Modal title="Rename List View" requiredNote onClose={close} footer={<Buttons busy={busy} onSave={save} onClose={close} />}>
      <div className="lb-form"><Problem text={error} /><NameFields {...to} labelLabel="List Name" nameLabel="List API Name" showProblems={tried} onChange={setTo} /></div>
    </Modal>
  );
}

export function DeleteListWindow({ list, onClose, onDone }: Omit<ListWindowProps, 'onDone'> & { readonly onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const { busy, error, run } = useRequest();
  const remove = (): void => void run(async () => {
    await api.remove(list);
    toast({ variant: 'success', title: 'List view deleted.' });
    onDone();
  });
  return <ConfirmModal title="Delete" confirmLabel="Delete" busy={busy} onCancel={onClose} onConfirm={remove}><Problem text={error} /><p>Are you sure you want to delete this list view?</p></ConfirmModal>;
}

const NEVER_COLUMNS = new Set(['id', 'address', 'encryptedstring']);
export interface FieldsWindowProps {
  readonly describe: DescribeView;
  readonly columns: readonly string[];
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSave: (columns: readonly string[]) => void;
}
export function FieldsWindow({ describe, columns, busy, error, onClose, onSave }: FieldsWindowProps) {
  const [chosen, setChosen] = useState(columns);
  const [tried, setTried] = useState(false);
  const known = new Set(describe.fields.map((f) => f.name));
  // Columns through a lookup, such as the owner's alias, have no field of this object's own.
  const through = columns.filter((c) => !known.has(c)).map((c) => ({ value: c, label: labelOf(describe, c) }));
  const options = [...fieldOptions(describe.fields.filter((f) => !(NEVER_COLUMNS.has(f.type) || isInner(f)) || columns.includes(f.name))), ...through];
  const { close } = useAskToClose(useDiffers(chosen), onClose);
  return (
    <Modal title="Select Fields to Display" size="medium" onClose={close} footer={<Buttons busy={busy} onClose={close} onSave={() => { setTried(true); if (chosen.length) onSave(chosen); }} />}>
      <Problem text={error} />
      <DualListbox label="Fields" hideLabel rows={12} availableLabel="Available Fields" selectedLabel="Visible Fields" options={options} value={chosen} error={tried && !chosen.length ? 'Select at least one field.' : null} onChange={setChosen} />
      <p className="lb-weak">Press Ctrl (Cmd on Mac) + Left Arrow or Ctrl + Right Arrow to move items between lists. Supports single character navigation.</p>
    </Modal>
  );
}
