import { useState, type FormEvent } from 'react';
import type { AiKeyRow } from '../../../../packages/platform/src/team-api.js';
import { Copy } from '../../team/Copy';
import { Button, Card, ConfirmModal, formatDateTime, Illustration, InlineAlert, Input, Modal, useArea, useToast } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { useAsk, useSaving, Waiting } from './parts';
import { useProof } from './Prove';

function KeyTable({ rows, people, onCancel }: { readonly rows: readonly AiKeyRow[]; readonly people: boolean; readonly onCancel: (row: AiKeyRow) => void }) {
  const { timeZone } = useArea();
  return (
    <div className="st-scroll">
      <table className="st-table">
        <thead><tr>{people ? <th scope="col">Person</th> : null}<th scope="col">Name of the key</th><th scope="col">Made</th><th scope="col">Last used</th><th scope="col"><span className="slds-assistive-text">Cancel</span></th></tr></thead>
        <tbody>
          {rows.map((k) => (
            <tr key={k.id}>
              {people ? <td>{k.person.name}</td> : null}
              <th scope="row">{k.label}</th>
              <td>{formatDateTime(k.madeAt, timeZone)}</td>
              <td>{k.lastUsedAt ? `${formatDateTime(k.lastUsedAt, timeZone)}${k.lastClient ? `, ${k.lastClient}` : ''}` : 'Never'}</td>
              <td className="st-end"><Button aria-label={`Cancel the key ${k.label}${people ? ` of ${k.person.name}` : ''}`} onClick={() => onCancel(k)}>Cancel Key</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The keys one table shows, and the question before one is cancelled. */
function useKeys({ team }: SettingsPageProps, all: boolean) {
  const toast = useToast();
  const keys = useAsk(() => team.aiKeys(all));
  const { busy, error, say, save } = useSaving();
  const [asked, setAsked] = useState<AiKeyRow | null>(null);
  const cancel = async (row: AiKeyRow): Promise<void> => {
    if (!await save(() => team.cancelAiKey(row.id))) return;
    setAsked(null);
    toast({ variant: 'success', title: `The key ${row.label} was cancelled.` });
    keys.reload();
  };
  const question = asked ? (
    <ConfirmModal title="Cancel this key" cancelLabel="Keep It" confirmLabel="Cancel Key" destructive busy={busy} onCancel={() => { setAsked(null); say(null); }} onConfirm={() => void cancel(asked)}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      The AI that uses "{asked.label}"{all ? ` of ${asked.person.name}` : ''} can't reach Sales Suite any more, from now on. This can't be undone, but a new key can be made.
    </ConfirmModal>
  ) : null;
  return { keys, ask: setAsked, question };
}

export function MyKeys(props: SettingsPageProps & { readonly onKey: (key: string) => void }) {
  const { keys, ask, question } = useKeys(props, false);
  const [open, setOpen] = useState(false);
  return (
    <Card title="Your keys" icon="standard:password" flush actions={<Button onClick={() => setOpen(true)}>Make a Key</Button>}>
      {!keys.data ? <Waiting of={keys} /> : keys.data.length === 0 ? <Illustration picture="none" title="You have no key yet.">Your AI needs one to get in. Make one for each program or computer, so that you can cancel one without the others.</Illustration> : <KeyTable rows={keys.data} people={false} onCancel={ask} />}
      {question}
      {open ? <NewKey {...props} onMade={(key) => { props.onKey(key); keys.reload(); }} onClose={() => setOpen(false)} /> : null}
    </Card>
  );
}

function NewKey({ team, onMade, onClose }: SettingsPageProps & { readonly onMade: (key: string) => void; readonly onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const { busy, error, say, save } = useSaving();
  const { prove, question } = useProof();
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (label.trim() === '') { say('Give the key a name.'); return; }
    const answer = await save(() => prove((proof) => team.newAiKey(label.trim(), proof)));
    if (!answer) return;
    setMade(answer.done.key);
    onMade(answer.done.key);
  };
  if (made) {
    return (
      <Modal title="Your new key" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>Done</Button>}>
        <div className="st-form">
          <Copy text={made} label="Copy the key" autoFocus />
          <InlineAlert variant="info">You see it only now. It stands in the steps below too, until you leave this page. Whoever has it can do in Sales Suite what your AI may do, so show it to nobody.</InlineAlert>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Make a key" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="new-key" variant="brand" disabled={busy}>Make the Key</Button></>}>
      <form id="new-key" className="st-form" onSubmit={(e) => void send(e)} noValidate>
        <Input label="Name of the key" required autoFocus maxLength={80} value={label} onChange={(v) => { setLabel(v); say(null); }} error={error} hint="Such as the AI and the computer: Claude on my laptop." />
      </form>
      {question}
    </Modal>
  );
}

/** For admins: the keys of everybody. */
export function AllKeys(props: SettingsPageProps) {
  const { keys, ask, question } = useKeys(props, true);
  return (
    <Card title="Keys of the whole team" icon="standard:people" flush actions={<Button onClick={keys.reload}>Refresh</Button>}>
      {!keys.data ? <Waiting of={keys} /> : keys.data.length === 0 ? <Illustration picture="none" title="Nobody has a key." /> : <KeyTable rows={keys.data} people onCancel={ask} />}
      {question}
    </Card>
  );
}
