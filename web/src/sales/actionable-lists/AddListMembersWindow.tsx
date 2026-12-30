import { useState } from 'react';
import type { ObjectDef } from '../../../../packages/platform/src/contracts.js';
import { Button, InlineAlert, Modal, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { PickRecords } from '../campaigns/PickRecords';
import { listWords, useAddToList } from './calls';
import { useAskToClose, useDiffers } from '../../lib/unsaved';

export interface AddListMembersProps { readonly listId: string; readonly def: ObjectDef; readonly onClose: () => void }

export function AddListMembersWindow({ listId, def, onClose }: AddListMembersProps) {
  const addTo = useAddToList();
  const toast = useToast();
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await addTo(listId, ticked);
      onClose();
      toast(listWords(result, def, 'the list'));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const { close } = useAskToClose(useDiffers(ticked), onClose);
  return (
    <Modal title={`Add ${def.labelPlural}`} size="medium" onClose={close} footerStart={<span className="dl-none">{ticked.length} selected</span>}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || ticked.length === 0} onClick={() => void add()}>Add</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <PickRecords object={def.name} ticked={ticked} onTicked={setTicked} />
    </Modal>
  );
}
