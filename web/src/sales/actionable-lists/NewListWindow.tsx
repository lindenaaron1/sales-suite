import { useState } from 'react';
import { Button, Combobox, InlineAlert, Input, Modal, Textarea, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { fieldNamed, useFormCrm, useDescribe, useSession, useTellChanges } from '../api/context';
import { useNavigation } from '../nav/context';
import { useAskToClose, useDiffers } from '../../lib/unsaved';

/** "New" on the Actionable Lists tab. */
export function NewActionableListWindow({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const crm = useFormCrm();
  const toast = useToast();
  const tell = useTellChanges();
  const { objects } = useSession();
  const { links, go } = useNavigation();
  const describe = useDescribe('ActionableList');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<string | null>('Lead');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const types = (fieldNamed(describe, 'ObjectName')?.picklist ?? []).filter((p) => p.active !== false).map((p) => ({ value: p.value, label: objects.find((o) => o.name === p.value)?.label ?? p.label }));

  const save = async (): Promise<void> => {
    setTried(true);
    if (!name.trim() || !type) return;
    setBusy(true);
    setError(null);
    try {
      const { id } = await crm.create('ActionableList', { values: { Name: name.trim(), Description: description.trim() || null, ObjectName: type } });
      tell([{ object: 'ActionableList', id }]);
      toast({ variant: 'success', title: `List ${name.trim()} was created.` });
      saved();
      onClose();
      if (open) go(links.record('ActionableList', id));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  const { close, saved } = useAskToClose(useDiffers(name, description, type), onClose);
  return (
    <Modal title="New Actionable List" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void save()}>Create List</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <div className="dl-form">
        <p>Give your list a name and description, then select which type of members to include.</p>
        <Input label="Name" required autoFocus value={name} maxLength={255} error={tried && !name.trim() ? 'Complete this field.' : null} onChange={setName} />
        <Textarea label="Description" value={description} maxLength={255} rows={2} onChange={setDescription} />
        <Combobox label="Member Type" required options={types} value={type} error={tried && !type ? 'Complete this field.' : null} onChange={setType} />
      </div>
    </Modal>
  );
}
