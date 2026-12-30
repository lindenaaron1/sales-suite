import { useState } from 'react';
import { Button, InlineAlert, inSentence, Modal, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useButtonText, useObject, useTellChanges } from '../api/context';
import { RecordLookup } from '../fields/FieldInput';
import type { ActionWindowProps } from '../record/actions';
import { useCampaignCalls } from './calls';
import { MemberStatus, Overwrite, useMemberStatus } from './MemberStatus';
import { addedWords } from './words';

export const AddToCampaignAction = ({ object, ids, onClose }: ActionWindowProps) => <AddToCampaignWindow object={object} ids={ids} onClose={onClose} />;

export function AddToCampaignWindow({ object, ids, onClose }: { readonly object: string; readonly ids: readonly string[]; readonly onClose: () => void }) {
  const calls = useCampaignCalls();
  const tell = useTellChanges();
  const toast = useToast();
  const def = useObject(object);
  const words = useButtonText();
  const [campaign, setCampaign] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const [status, setStatus] = useMemberStatus();
  const [overwrite, setOverwrite] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [one, many] = [inSentence(def?.label ?? 'record'), inSentence(def?.labelPlural ?? 'records')];
  const save = async (): Promise<void> => {
    if (!campaign) return setMissing(true);
    setBusy(true);
    setError(null);
    try {
      const result = await calls.add(campaign.id, { object, ids, status, overwrite });
      tell([{ object: 'CampaignMember', id: '*' }, { object: 'Campaign', id: campaign.id }]);
      onClose();
      toast(addedWords(result, one, many, campaign.name));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
    return undefined;
  };
  return (
    <Modal title={words('AddToCampaign')} tagline={ids.length > 1 ? `${ids.length} ${many} selected` : undefined} requiredNote onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void save()}>Save</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <div className="dl-form">
        <RecordLookup object="CampaignMember" field={{ name: 'CampaignId', referenceTo: ['Campaign'] }} label="Campaign" required mayCreate value={campaign?.id ?? null} name={campaign?.name ?? ''} error={missing && !campaign ? 'Complete this field.' : null}
          onChange={(id, name) => setCampaign(id ? { id, name } : null)} />
        <MemberStatus value={status} onChange={setStatus} />
        <Overwrite value={overwrite} onChange={setOverwrite} />
      </div>
    </Modal>
  );
}
