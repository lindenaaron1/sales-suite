import { useState } from 'react';
import { Button, Combobox, InlineAlert, Input, inSentence, Modal, RadioGroup, Textarea, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useButtonText, useFormCrm, useLoad, useObject } from '../api/context';
import { useLinks } from '../nav/context';
import type { ActionWindowProps } from '../record/actions';
import { Answer } from '../ui/Stencil';
import { listWords, useAddToList } from './calls';
import { useAskToClose, useDiffers } from '../../lib/unsaved';

export function AddToListAction({ object, ids, onClose }: ActionWindowProps) {
  const crm = useFormCrm();
  const words = useButtonText();
  const addTo = useAddToList();
  const toast = useToast();
  const links = useLinks();
  const def = useObject(object) ?? { label: 'Record', labelPlural: 'Records' };
  const lists = useLoad(object, async () => (await crm.query({
    object: 'ActionableList', fields: ['Name', 'MemberCount'], filters: [{ field: 'ObjectName', operator: 'equals', value: object }], sort: [{ field: 'Name', direction: 'asc' }], limit: 500,
  })).records.map((r) => ({ value: r.id, label: r.display['Name'] ?? '(no name)', description: `${r.display['MemberCount'] || 0} members` })));
  const [mode, setMode] = useState<'existing' | 'new' | null>(null);
  const [listId, setListId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNew = (mode ?? (lists.data?.length ? 'existing' : 'new')) === 'new';
  const missing = isNew ? !name.trim() : !listId;
  const missed = checked && missing ? 'Complete this field.' : null;

  const save = async (): Promise<void> => {
    setChecked(true);
    if (missing) return;
    setBusy(true);
    setError(null);
    try {
      let [id, title] = [listId ?? '', lists.data?.find((l) => l.value === listId)?.label ?? ''];
      if (isNew) {
        title = name.trim();
        id = (await crm.create('ActionableList', { values: { Name: title, Description: description.trim() || null, ObjectName: object } })).id;
        // A second try after a refusal goes to the list that was made, not to another one.
        setListId(id);
        setMode('existing');
        lists.reload();
        toast({ variant: 'success', title: `List ${title} was created.` });
      }
      const result = await addTo(id, ids);
      onClose();
      toast({ ...listWords(result, def, <a href={links.record('ActionableList', id)}>{title}</a>), hasLink: true });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  const { close } = useAskToClose(useDiffers(name, description), onClose);
  return (
    <Modal title={words('AddToActionableList')} tagline={`${ids.length} ${inSentence(ids.length === 1 ? def.label : def.labelPlural)} selected`} requiredNote onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || !lists.data} onClick={() => void save()}>{isNew ? 'Create List' : 'Add'}</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <Answer of={lists}>{(options) => (
        <div className="dl-form">
          <RadioGroup label="List" hideLabel options={[{ value: 'existing', label: 'Choose a list', disabled: !options.length }, { value: 'new', label: 'New Actionable List' }]} value={isNew ? 'new' : 'existing'} onChange={(v) => { setChecked(false); setMode(v as 'existing' | 'new'); }} />
          {isNew ? (
            <>
              <Input label="Name" required value={name} maxLength={255} error={missed} onChange={setName} />
              <Textarea label="Description" value={description} maxLength={255} rows={2} onChange={setDescription} />
              <Input label="Member Type" value={def.label} disabled onChange={() => undefined} />
            </>
          ) : <Combobox label="Actionable List" required searchable options={options} value={listId} error={missed} onChange={setListId} />}
        </div>
      )}</Answer>
    </Modal>
  );
}
