import { useState } from 'react';
import type { LookupView } from '../../../../packages/platform/src/api.js';
import { Button, Combobox, iconOr, Input, Lookup, Modal, RichText, webHref, type LookupItem } from '../../ui';
import { objectNamed, useCrm, useLoad, useSession } from '../api/context';
import type { MergeField } from './merge';

/** What an e-mail can be kept on, beside objects made in the Builder that have activities. */
const ABOUT = new Set(['Lead', 'Contact', 'Opportunity', 'Account']);

/** The record the e-mail is about, for an e-mail that was not opened from one. */
export function RelatedToLookup({ value, onChange }: { readonly value: LookupItem | null; readonly onChange: (value: LookupItem | null) => void }) {
  const crm = useCrm();
  const session = useSession();
  const [asked, setAsked] = useState('');
  const keeps = (object: string): boolean => {
    const def = objectNamed(session, object);
    return ABOUT.has(object) || (def?.custom === true && def.allowActivities === true);
  };
  const itemsOf = (results: LookupView['results']): readonly LookupItem[] => results.filter((r) => keeps(r.object)).map((r) => ({ id: r.id, label: r.title, description: r.subtitle ?? undefined, icon: iconOr(r.icon) }));
  const found = useLoad(asked || null, async () => itemsOf((await crm.suggest(asked)).results));
  const recent = useLoad(value ? null : 'recent', async () => itemsOf((await crm.recent()).map((r) => {
    const def = objectNamed(session, r.object);
    return { id: r.id, object: r.object, title: r.display[def?.nameField ?? 'Name'] ?? '', subtitle: def?.label ?? null, icon: def?.icon ?? '' };
  })));
  return <Lookup label="Related To" required objectPlural="records" value={value} onChange={onChange} onSearch={setAsked} results={found.data ?? []} recent={recent.data ?? []} loading={found.loading} />;
}

export function MergeFieldWindow({ fields, onInsert, onClose }: { readonly fields: readonly MergeField[]; readonly onInsert: (token: string) => void; readonly onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  return (
    <Modal title="Insert Merge Field" size="small" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!token} onClick={() => { onClose(); onInsert(token!); }}>Insert</Button></>}>
      <Combobox label="Merge Field" placeholder="Search fields..." searchable options={fields.map((f) => ({ value: f.token, label: f.label }))} value={token} onChange={setToken} />
    </Modal>
  );
}

export function PreviewWindow({ to, subject, html, onClose }: { readonly to: string; readonly subject: string; readonly html: string; readonly onClose: () => void }) {
  return (
    <Modal title="Preview Email" size="medium" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <dl className="dl-email-preview"><dt>To</dt><dd>{to || '(nobody yet)'}</dd><dt>Subject</dt><dd>{subject || '(no subject)'}</dd></dl>
      <RichText html={html} pictures="any" />
    </Modal>
  );
}

/** `start`: the marked words, which may be the address itself. */
export function LinkWindow({ start, onDone }: { readonly start: string; readonly onDone: (href: string | null) => void }) {
  const [text, setText] = useState(webHref(start) ? start.trim() : '');
  const href = webHref(text);
  return (
    <Modal title="Insert Link" size="small" onClose={() => onDone(null)}
      footer={<><Button onClick={() => onDone(null)}>Cancel</Button><Button variant="brand" disabled={!href} onClick={() => onDone(href)}>Save</Button></>}>
      <div className="dl-form"><Input label="Link Address" required autoFocus placeholder="https://" value={text} onChange={setText} error={text.trim() && !href ? 'Enter a web address, for example https://example.com' : null} /></div>
    </Modal>
  );
}

export function ImageWindow({ onDone }: { readonly onDone: (image: { readonly src: string; readonly alt: string } | null) => void }) {
  const [src, setSrc] = useState('');
  const [alt, setAlt] = useState('');
  const good = /^https:\/\/\S+$/i.test(src.trim());
  return (
    <Modal title="Insert Image" size="small" onClose={() => onDone(null)}
      footer={<><Button onClick={() => onDone(null)}>Cancel</Button><Button variant="brand" disabled={!good} onClick={() => onDone({ src: src.trim(), alt: alt.trim() })}>Insert</Button></>}>
      <div className="dl-form">
        <Input label="Image Address" required placeholder="https://" value={src} onChange={setSrc} error={src && !good ? 'Enter an address that starts with https://' : null} />
        <Input label="Alternative Text" value={alt} onChange={setAlt} maxLength={200} />
        {/* The page's own Content-Security-Policy lets it load pictures only from this program. */}
        <p>The e-mail keeps the address of the picture. Here you see only its alternative text.</p>
      </div>
    </Modal>
  );
}
