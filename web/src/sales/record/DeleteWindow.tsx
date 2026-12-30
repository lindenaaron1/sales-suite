import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ConfirmModal, InlineAlert, inSentence, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useObject, useTellChanges } from '../api/context';
import { closeTab } from '../nav/close-tab';
import { useNavigation } from '../nav/context';

export interface DeleteWindowProps {
  readonly object: string;
  readonly id: string;
  readonly name: string;
  /** Where to go: the object's list from the record's own page, nowhere from a list. */
  readonly after: 'list' | 'stay';
  readonly onClose: () => void;
}

/** The objects that tasks and events are about, beside a person's own ones with activities: these go with their record. */
const WITH_ACTIVITIES: ReadonlySet<string> = new Set(['Account', 'Contact', 'Lead', 'Opportunity', 'Campaign']);

export const deleteWords = (object: string, label: string, ownWithActivities = false): string =>
  `Are you sure you want to delete this ${inSentence(label)}?${WITH_ACTIVITIES.has(object) || ownWithActivities ? ' Its tasks and events go to the Recycle Bin with it.' : ''}`;

export function DeleteWindow({ object, id, name, after, onClose }: DeleteWindowProps) {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { links, go } = useNavigation();
  const { pathname } = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What of other people goes with it: undefined until the program has said it, and Delete waits for that.
  const [along, setAlong] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let asked = true;
    void Promise.resolve().then(() => crm.goesAlong(object, id)).then((view) => asked && setAlong(view.said), () => asked && setAlong(null));
    return () => { asked = false; };
  }, [crm, object, id]);
  const def = useObject(object);
  const label = def?.label ?? object;
  const undo = async (): Promise<void> => {
    try {
      await crm.undelete(object, id);
      tell([{ object, id }]);
      toast({ variant: 'success', title: `${label}${name && ` "${name}"`} was restored.` });
    } catch (e) {
      toast({ variant: 'error', title: messageOf(e) });
    }
  };
  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      await crm.remove(object, id);
      onClose();
      // Beside a list (Split View) the list that is open stays, whichever of the object's lists it is.
      const list = links.list(object);
      if (after === 'list' && pathname !== list.split('?')[0]) go(list, { replace: true });
      closeTab(links.record(object, id));
      tell([{ object, id, gone: true }]);
      toast({ variant: 'success', hasLink: true, title: <>{label}{name && <> &quot;{name}&quot;</>} was deleted. <button type="button" className="slds-button dl-toast-button" onClick={() => void undo()}>Undo</button></> });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <ConfirmModal title={`Delete ${label}`} confirmLabel="Delete" destructive busy={busy || along === undefined} onCancel={onClose} onConfirm={() => void confirm()}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <p>{deleteWords(object, label, def?.custom === true && def.allowActivities === true)}{along && ` ${along}`}</p>
    </ConfirmModal>
  );
}
