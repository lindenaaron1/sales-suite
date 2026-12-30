import { useState } from 'react';
import type { EmailTemplate } from '../../../../packages/platform/src/api.js';
import { Button, ButtonIcon, ConfirmModal, InlineAlert, Input, Modal, SearchInput } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useFormCrm, useLoad } from '../api/context';
import { Answer } from '../ui/Stencil';
import { useAskToClose, useDiffers } from '../../lib/unsaved';

const byFolder = (a: EmailTemplate, b: EmailTemplate): number => (a.folder ?? '').localeCompare(b.folder ?? '') || a.name.localeCompare(b.name);

/** "Insert Email Template": pick one by its name, or delete one. */
export function InsertTemplateWindow({ onPick, onClose }: { readonly onPick: (template: EmailTemplate) => void; readonly onClose: () => void }) {
  const crm = useCrm();
  const loaded = useLoad('email-templates', async () => [...(await crm.emailTemplates()).templates].sort(byFolder));
  const [asked, setAsked] = useState('');
  const [deleting, setDeleting] = useState<EmailTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = asked.trim().toLowerCase();
  const remove = async (id: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await crm.deleteEmailTemplate(id);
      loaded.reload();
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
    setDeleting(null);
  };
  return (
    <>
      <Modal title="Insert Email Template" size="medium" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
        <div className="dl-form">
          {error && <InlineAlert variant="error">{error}</InlineAlert>}
          <SearchInput label="Search templates" placeholder="Search templates..." value={asked} onChange={setAsked} />
          <Answer of={loaded}>{(all) => {
            const shown = all.filter((t) => [t.name, t.folder ?? '', t.subject].some((x) => x.toLowerCase().includes(words)));
            if (!shown.length) return <p className="dl-none">{all.length ? 'No templates found.' : 'There are no templates yet. Write an e-mail and choose Save as New Template.'}</p>;
            return (
              <table className="slds-table slds-table_bordered slds-table_cell-buffer" aria-label="Email templates">
                <thead><tr><th scope="col">Name</th><th scope="col">Subject</th><th scope="col">Folder</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
                <tbody>{shown.map((t) => (
                  <tr key={t.id}>
                    <th scope="row"><Button variant="base" onClick={() => { onClose(); onPick(t); }}>{t.name}</Button></th>
                    <td>{t.subject}</td><td>{t.folder ?? ''}</td>
                    <td><ButtonIcon icon="utility:delete" label={`Delete ${t.name}`} variant="bare" size="small" onClick={() => setDeleting(t)} /></td>
                  </tr>
                ))}</tbody>
              </table>
            );
          }}</Answer>
        </div>
      </Modal>
      {deleting && <ConfirmModal title="Delete Email Template" confirmLabel="Delete" destructive busy={busy} onConfirm={() => void remove(deleting.id)} onCancel={() => setDeleting(null)}>Are you sure you want to delete the template &quot;{deleting.name}&quot;?</ConfirmModal>}
    </>
  );
}

/** "Save as New Template": the subject and the body as they stand in the composer. */
export function NewTemplateWindow({ subject, html, onSaved, onClose }: { readonly subject: string; readonly html: string; readonly onSaved: (template: EmailTemplate) => void; readonly onClose: () => void }) {
  const crm = useFormCrm();
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (): Promise<void> => {
    if (!name.trim()) return setMissing(true);
    setBusy(true);
    setError(null);
    try {
      onSaved(await crm.createEmailTemplate({ name: name.trim(), folder: folder.trim() || null, subject, html, shared: true }));
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
    return undefined;
  };
  const { close } = useAskToClose(useDiffers(name, folder), onClose);
  return (
    <Modal title="Save as New Template" size="small" requiredNote onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void save()}>Save</Button></>}>
      <div className="dl-form">
        {error && <InlineAlert variant="error">{error}</InlineAlert>}
        <Input label="Email Template Name" required value={name} onChange={(v) => { setName(v); setMissing(false); }} maxLength={80} error={missing ? 'Complete this field.' : null} />
        <Input label="Folder" value={folder} onChange={setFolder} maxLength={80} />
      </div>
    </Modal>
  );
}
