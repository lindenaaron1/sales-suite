import { useEffect, useState } from 'react';
import type { NotSentMail } from '../../../packages/platform/src/api.js';
import { messageOf } from '../sales/api/client';
import { linksUnder } from '../sales/nav/links';
import { PlainLink } from '../shell/Shell';
import { Button, Card, ConfirmModal, formatDateTime, Illustration, InlineAlert, Modal, RichText, Spinner, useArea, useToast } from '../ui';
import type { SettingsPageProps } from './Settings';

const links = linksUnder('/sales', '/sales');
const FROM: Readonly<Record<NotSentMail['origin'], string>> = { window: 'The Email window', automation: 'Automation', subscription: 'Subscription' };
const originOf = ({ origin, source }: NotSentMail): string => (source ? `${FROM[origin]}: ${source}` : FROM[origin]);

/** What the program would have sent. It has no way to send, so the texts wait here to be read or copied. */
export function NotSent({ api }: SettingsPageProps) {
  const { timeZone } = useArea();
  const toast = useToast();
  const [items, setItems] = useState<readonly NotSentMail[] | null>(null);
  const [more, setMore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<NotSentMail | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = async (before: string | null): Promise<void> => {
    try {
      const answer = await api.notSent(before);
      setItems((now) => (before === null ? answer.items : [...(now ?? []), ...answer.items]));
      setMore(answer.more);
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  };
  useEffect(() => { void load(null); }, [api]);
  const forget = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.forgetNotSent();
      toast({ variant: 'success', title: 'The list is empty now.' });
      await load(null);
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
    setAsked(false);
  };
  return (
    <div className="st-cards st-cards_wide">
      <InlineAlert variant="info">Sales Suite sends no e-mail. What you write in the Email window, and what your automations and subscriptions would send, is written down here. You can copy it into your own e-mail program.</InlineAlert>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <Card title="Written E-Mails" icon="standard:email" flush actions={items?.length ? <Button onClick={() => setAsked(true)}>Empty the List</Button> : undefined}>
        {items === null ? (error ? null : <div className="st-wait"><Spinner size="small" /></div>) : items.length === 0 ? <Illustration title="Nothing here yet.">E-mails that you, an automation or a subscription write stand here.</Illustration> : (
          <table className="st-table">
            <thead><tr><th scope="col">When</th><th scope="col">To</th><th scope="col">Subject</th><th scope="col">From</th><th scope="col">About</th></tr></thead>
            <tbody>
              {items.map((m) => (
                <tr key={m.id}>
                  <td>{formatDateTime(m.at, timeZone)}</td>
                  <td>{m.to.join(', ')}</td>
                  <th scope="row"><Button variant="base" onClick={() => setOpen(m)}>{m.subject || '(no subject)'}</Button></th>
                  <td>{originOf(m)}</td>
                  <td>{m.record ? <PlainLink to={links.record(m.record.object, m.record.id)}>{m.record.name || 'Open'}</PlainLink> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {more ? <div className="st-more"><Button onClick={() => void load(more)}>Show More</Button></div> : null}
      </Card>
      {open ? (
        <Modal title={open.subject || '(no subject)'} size="medium" onClose={() => setOpen(null)} footer={<Button onClick={() => setOpen(null)}>Close</Button>}>
          <dl className="st-facts">
            <dt>To</dt><dd>{open.to.join(', ')}</dd>
            {open.cc.length ? <><dt>Cc</dt><dd>{open.cc.join(', ')}</dd></> : null}
            {open.bcc.length ? <><dt>Bcc</dt><dd>{open.bcc.join(', ')}</dd></> : null}
            <dt>From</dt><dd>{originOf(open)}</dd>
            <dt>When</dt><dd>{formatDateTime(open.at, timeZone)}</dd>
            {open.attachments.length ? <><dt>Files</dt><dd>{open.attachments.join(', ')}</dd></> : null}
          </dl>
          <div className="st-mail">{open.html ? <RichText html={open.html} /> : open.text}</div>
        </Modal>
      ) : null}
      {asked ? <ConfirmModal title="Empty the list" confirmLabel="Empty" busy={busy} onCancel={() => setAsked(false)} onConfirm={() => void forget()}>Every e-mail in this list is deleted for good. Nothing else changes.</ConfirmModal> : null}
    </div>
  );
}
