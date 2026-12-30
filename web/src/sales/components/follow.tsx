import { useState } from 'react';
import { Button, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useLoad, useTellChanges } from '../api/context';

interface Following { readonly following: boolean }

/** "+ Follow" of a record's header. Without `recordId` it is only drawn, as in the Builder. */
export function FollowButton({ recordId }: { readonly recordId: string | null }) {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const ask = async (method: 'GET' | 'PUT' | 'DELETE'): Promise<Following> => (await crm.send({ method, path: `/following/${encodeURIComponent(recordId!)}` })).data as Following;
  const now = useLoad(recordId && `following:${recordId}`, () => ask('GET'));
  if (!recordId) return <Button icon="utility:add">Follow</Button>;
  if (!now.data) return null;
  const { following } = now.data;
  const change = async (): Promise<void> => {
    setBusy(true);
    try {
      now.set(await ask(following ? 'DELETE' : 'PUT'));
      setOver(false);
      tell([{ object: 'EntitySubscription', id: recordId }]);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  if (!following) return <Button icon="utility:add" disabled={busy} onClick={() => void change()}>Follow</Button>;
  return (
    <Button icon={over ? 'utility:close' : 'utility:check'} aria-label="Unfollow" disabled={busy} onClick={() => void change()}
      onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)} onFocus={() => setOver(true)} onBlur={() => setOver(false)}>
      {over ? 'Unfollow' : 'Following'}
    </Button>
  );
}
