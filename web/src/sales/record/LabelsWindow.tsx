import { useState } from 'react';
import type { LabelsRequest } from '../../../../packages/platform/src/api.js';
import { Button, InlineAlert, Lookup, Modal, useToast, type LookupItem } from '../../ui';
import { messageOf } from '../api/client';
import { useButtonText, useCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { Stencil } from '../ui/Stencil';

const LINK = 'UserDefinedLabelAssignment';
const NEW = 'new:';
const itemOf = (id: string, label = ''): LookupItem => ({ id, label, icon: 'standard:topic2' });

/** "Edit Labels" of one record, or "Assign Label" for several rows of a list. */
export function LabelsWindow({ ids, onClose }: { readonly ids: readonly string[]; readonly onClose: () => void }) {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { user } = useSession();
  const words = useButtonText();
  const one = ids.length === 1 ? ids[0]! : null;
  const start = useLoad(ids.join(), async () => {
    const [labels, links] = await Promise.all([
      crm.query({ object: 'UserDefinedLabel', fields: ['Name'], filters: [{ field: 'OwnerId', operator: 'equals', value: user.id }], sort: [{ field: 'Name', direction: 'asc' }], limit: 500 }),
      one ? crm.query({ object: LINK, fields: ['LabelId'], filters: [{ field: 'RecordId', operator: 'equals', value: one }, { field: 'Label.OwnerId', operator: 'equals', value: user.id }], limit: 200 }) : null,
    ]);
    return { labels: labels.records.map((l) => itemOf(l.id, l.display['Name'])), assigned: links?.records.map((l) => itemOf(String(l.values['LabelId']), l.display['LabelId'])) ?? [] };
  });
  const [picked, setPicked] = useState<readonly LookupItem[] | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = picked ?? start.data?.assigned ?? [];
  const typed = text.trim();
  const known = start.data?.labels ?? [];
  const results = [
    ...(typed && !known.some((l) => l.label.toLowerCase() === typed.toLowerCase()) ? [{ id: `${NEW}${typed}`, label: `+ Create label "${typed}"` }] : []),
    ...known.filter((l) => l.label.toLowerCase().includes(typed.toLowerCase()) && !value.some((v) => v.id === l.id)),
  ];
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      const isNew = ({ id }: LookupItem): boolean => id.startsWith(NEW);
      const body: LabelsRequest = { recordIds: ids, labelIds: value.filter((v) => !isNew(v)).map((v) => v.id), newLabels: value.filter(isNew).map((v) => v.id.slice(NEW.length)), replace: one !== null };
      await crm.send({ method: 'PUT', path: '/labels', body });
      tell([{ object: LINK, id: '*' }]);
      toast({ variant: 'success', title: one ? 'Labels were saved.' : `Labels were assigned to ${ids.length} records.` });
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={words(one ? 'EditLabels' : 'AssignLabel')} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || picked === null} onClick={() => void save()}>Save</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      {start.data ? <Lookup multiple label="Assigned Labels" placeholder="Search Labels..." objectPlural="Labels" value={value} results={results} recent={known.filter((l) => !value.some((v) => v.id === l.id))} onSearch={setText}
        onChange={(next) => setPicked(next.map((n) => (n.id.startsWith(NEW) ? { ...n, label: n.id.slice(NEW.length) } : n)))} /> : start.error ? <InlineAlert variant="error">{start.error}</InlineAlert> : <Stencil />}
    </Modal>
  );
}
