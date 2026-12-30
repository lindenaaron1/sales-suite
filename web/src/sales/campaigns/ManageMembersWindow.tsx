import { useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { Button, DataTable, InlineAlert, Modal, SearchInput, useToast, type Column } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useDescribe, useLoad, useTellChanges, type RecordRef } from '../api/context';
import { labelOf } from '../fields/kinds';
import { Answer } from '../ui/Stencil';
import { useCampaignCalls } from './calls';
import { MemberStatus, useMemberStatus } from './MemberStatus';
import { counted } from './words';

const MOST = 1000;

export function ManageMembersWindow({ campaign, columns, onClose }: { readonly campaign: RecordRef; readonly columns: readonly string[]; readonly onClose: () => void }) {
  const crm = useCrm();
  const calls = useCampaignCalls();
  const tell = useTellChanges();
  const toast = useToast();
  const describe = useDescribe('CampaignMember');
  const [text, setText] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const [asking, setAsking] = useState<'status' | 'remove' | null>(null);
  const [status, setStatus] = useMemberStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const members = useLoad(campaign.id, () => crm.query({ object: 'CampaignMember', fields: columns, filters: [{ field: 'CampaignId', operator: 'equals', value: campaign.id }], sort: [{ field: 'CreatedDate', direction: 'desc' }], limit: MOST, withTotal: true }));
  const wanted = text.trim().toLowerCase();
  const matching = (rows: readonly RecordView[]): readonly RecordView[] => (wanted ? rows.filter((r) => columns.some((c) => r.display[c]?.toLowerCase().includes(wanted))) : rows);
  const run = async (work: () => Promise<string>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const title = await work();
      toast({ variant: 'success', title });
      setTicked([]);
      setAsking(null);
      members.reload();
      tell([{ object: 'CampaignMember', id: '*' }, { object: 'Campaign', id: campaign.id }]);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const words = (n: number): string => counted(n, 'campaign member', 'campaign members');
  if (asking) {
    const isStatus = asking === 'status';
    const submit = (): Promise<void> => run(async () => (isStatus ? `${words((await calls.setStatus(campaign.id, ticked, status)).changed)} updated.` : `${words((await calls.remove(campaign.id, ticked)).removed)} removed.`));
    return (
      <Modal title={isStatus ? 'Update Status' : 'Remove Campaign Members'} onClose={() => setAsking(null)}
        footer={<><Button onClick={() => setAsking(null)}>Cancel</Button><Button variant={isStatus ? 'brand' : 'destructive'} disabled={busy} onClick={() => void submit()}>{isStatus ? 'Save' : 'Remove'}</Button></>}>
        {error && <InlineAlert variant="error">{error}</InlineAlert>}
        {isStatus ? <div className="dl-form"><p>{words(ticked.length)} selected.</p><MemberStatus value={status} onChange={setStatus} /></div> : <p>Are you sure you want to remove {words(ticked.length)} from this campaign? The leads and contacts themselves stay.</p>}
      </Modal>
    );
  }
  return (
    <Modal title="Manage Campaign Members" size="large" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>Done</Button>}>
      <div className="dl-members-bar">
        <SearchInput label="Search members" placeholder="Search this list..." value={text} onChange={setText} />
        <Button disabled={!ticked.length} onClick={() => setAsking('status')}>Update Status</Button>
        <Button disabled={!ticked.length} onClick={() => setAsking('remove')}>Remove</Button>
      </div>
      <Answer of={members}>{({ records, total }) => (
        <>
          <p className="dl-none">{words(total ?? records.length)}{ticked.length ? ` • ${ticked.length} selected` : ''}{(total ?? 0) > MOST ? ` • the newest ${MOST} are shown` : ''}</p>
          <DataTable label="Campaign Members" rows={matching(records)} rowId={(r) => r.id} height={420} selected={ticked} onSelectedChange={setTicked} empty="No items to display."
            columns={columns.map((path): Column<RecordView> => ({ id: path, label: labelOf(describe, path), render: (r) => (path === 'HasResponded' ? (r.values[path] === true ? 'Yes' : 'No') : r.display[path] ?? ''), text: (r) => r.display[path] ?? '', noMenu: true }))} />
        </>
      )}</Answer>
    </Modal>
  );
}
