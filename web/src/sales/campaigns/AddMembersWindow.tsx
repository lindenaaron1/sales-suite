import { useState } from 'react';
import { Button, InlineAlert, inSentence, Modal, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useLoad, useObject, useTellChanges, type RecordRef } from '../api/context';
import { useCampaignCalls } from './calls';
import { MemberStatus, Overwrite, useMemberStatus } from './MemberStatus';
import { PickRecords } from './PickRecords';
import { addedWords } from './words';
import { useAskToClose, useDiffers } from '../../lib/unsaved';

export interface AddMembersProps { readonly object: 'Lead' | 'Contact'; readonly campaign: RecordRef; readonly onClose: () => void }

/** Step one: find and tick them. Step two: the status they get. */
export function AddMembersWindow({ object, campaign, onClose }: AddMembersProps) {
  const crm = useCrm();
  const calls = useCampaignCalls();
  const tell = useTellChanges();
  const toast = useToast();
  const def = useObject(object);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [step, setStep] = useState<'choose' | 'status'>('choose');
  const [status, setStatus] = useMemberStatus();
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = useLoad(campaign.id, async () => (await crm.record('Campaign', campaign.id, ['Name'])).display['Name'] ?? '');
  const [one, many] = [inSentence(def?.label ?? ''), inSentence(def?.labelPlural ?? '')];
  const title = `Add ${def?.labelPlural ?? ''} to Campaign`;
  const add = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await calls.add(campaign.id, { object, ids: ticked, status, overwrite });
      tell([{ object: 'CampaignMember', id: '*' }, { object: 'Campaign', id: campaign.id }]);
      onClose();
      toast(addedWords(result, one, many, name.data || 'the campaign'));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const { close } = useAskToClose(useDiffers(ticked), onClose);
  if (step === 'status') {
    return (
      <Modal title={title} tagline={`${ticked.length} ${ticked.length === 1 ? one : many} selected`} requiredNote onClose={close} footerStart={<Button onClick={() => setStep('choose')}>Back</Button>}
        footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void add()}>Submit</Button></>}>
        {error && <InlineAlert variant="error">{error}</InlineAlert>}
        <div className="dl-form"><MemberStatus value={status} onChange={setStatus} /><Overwrite value={overwrite} onChange={setOverwrite} /></div>
      </Modal>
    );
  }
  return (
    <Modal title={title} size="medium" onClose={close} footerStart={<span className="dl-none">{ticked.length} selected</span>}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={ticked.length === 0} onClick={() => setStep('status')}>Next</Button></>}>
      <PickRecords object={object} ticked={ticked} onTicked={setTicked} />
    </Modal>
  );
}
