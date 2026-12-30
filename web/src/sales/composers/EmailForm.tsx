import { useEffect, useRef, useState } from 'react';
import type { EmailTemplate, RecordView } from '../../../../packages/platform/src/api.js';
import { useUnsavedInTab } from '../../lib/unsaved';
import { Button, ButtonIcon, ConfirmModal, InlineAlert, Input, isEmail, MenuButton, PillRow, RichTextEditor, useToast, type LookupItem } from '../../ui';
import { isConflict, messageOf, type CrmFile } from '../api/client';
import { objectNamed, useCrm, useDescribe, useLoad, useSession, useTellChanges, type RecordRef } from '../api/context';
import { objectOfId } from '../fields/kinds';
import { AddressInput } from './AddressInput';
import { addressesIn } from './addresses';
import type { ComposerAbout } from './context';
import { ImageWindow, LinkWindow, MergeFieldWindow, PreviewWindow, RelatedToLookup } from './EmailParts';
import { fillMerge, mergeFields } from './merge';
import { InPlace, type ComposerPlace } from './Slot';
import { InsertTemplateWindow, NewTemplateWindow } from './Templates';
import { NO_SENDING, writtenWords } from './written';

const MOST_BYTES = 25 * 1024 * 1024;
/** The most people in one list e-mail. */
const MOST_PEOPLE = 200;
const addressOf = (r: RecordView | null | undefined): string => String(r?.values['Email'] ?? '');
type Image = { readonly src: string; readonly alt: string } | null;

/** An e-mail from the person's own mailbox, kept on the record it is about. Ticked rows of a list get one each. */
export function EmailForm({ about, place, onClose, onDirty }: { readonly about: ComposerAbout; readonly place: ComposerPlace; readonly onClose: () => void; readonly onDirty: (dirty: boolean) => void }) {
  const crm = useCrm();
  const session = useSession();
  const tell = useTellChanges();
  const toast = useToast();
  const [people, setPeople] = useState(about.recordIds);
  const many = about.recordIds.length > 1;
  const [picked, setPicked] = useState<LookupItem | null>(null);
  const id = people[0] ?? picked?.id ?? null;
  const object = id ? objectOfId(session, id) ?? null : null;
  const record = useLoad(!about.record && id && object ? id : null, () => crm.record(object!, id!));
  const view = about.record ?? record.data;
  const describe = useDescribe(object ?? 'Lead');
  const [to, setTo] = useState<readonly string[] | null>(null);
  const [cc, setCc] = useState<readonly string[] | null>(null);
  const [bcc, setBcc] = useState<readonly string[] | null>(null);
  /** The template that was put in last: "Update Template" saves over it. */
  const [template, setTemplate] = useState<EmailTemplate | null>(null);
  const [replacing, setReplacing] = useState<EmailTemplate | null>(null);
  const [subject, setSubject] = useState(about.subject ?? '');
  const [html, setHtml] = useState('');
  /** What the window had in it before the person wrote anything. */
  const [start, setStart] = useState({ subject: about.subject ?? '', html: '' });
  const starting = useLoad(about.template ?? null, async () => ({ template: (await crm.emailTemplates()).templates.find((t) => t.id === about.template) ?? null }));
  const noStart = starting.error ? `The template this e-mail starts with could not be loaded: ${starting.error}` : starting.data && !starting.data.template ? 'The template this e-mail starts with is not there for you any more. Insert another one, or write the e-mail yourself.' : null;
  useEffect(() => {
    const given = starting.data?.template;
    if (!given) return;
    const first = { subject: about.subject ?? given.subject, html: given.html };
    setTemplate(given);
    setStart(first);
    // What was typed while the template was on its way stays.
    setSubject((now) => (now === (about.subject ?? '') ? first.subject : now));
    setHtml((now) => now || first.html);
  }, [starting.data, about.subject]);
  const [files, setFiles] = useState<readonly CrmFile[]>([]);
  /** Files on their way: the e-mail waits for them. */
  const [loading, setLoading] = useState(0);
  const givenTo = addressesIn(about.to || addressOf(view)).all;
  const toList = to ?? givenTo;
  const dirty = loading > 0 || subject !== start.subject || html !== start.html || files.length > 0 || toList.join() !== givenTo.join() || Boolean(cc?.length || bcc?.length);
  useUnsavedInTab(dirty);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<readonly string[]>([]);
  /** How many are written down already; null while nothing is being done. */
  const [written, setWritten] = useState<number | null>(null);
  const [open, setOpen] = useState<'merge' | 'preview' | 'template' | 'newTemplate' | null>(null);
  const [linkAsked, setLinkAsked] = useState<{ readonly start: string; readonly done: (href: string | null) => void } | null>(null);
  const [imageAsked, setImageAsked] = useState<{ readonly done: (image: Image) => void } | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const picker = useRef<HTMLInputElement>(null);
  const spot = useRef<Range | null>(null);
  const nameOf = (r: RecordView | null | undefined): string => (r ? r.display[objectNamed(session, r.object)?.nameField ?? 'Name'] ?? '' : '');
  const names = view && addressOf(view) ? { [addressOf(view).toLowerCase()]: nameOf(view) } : {};
  const attach = async (list: FileList | null): Promise<void> => {
    setError(null);
    for (const file of [...(list ?? [])]) {
      if (file.size > MOST_BYTES) { setError(`${file.name} is too large. The limit is 25 MB.`); continue; }
      setLoading((n) => n + 1);
      try {
        const kept = await crm.upload(many ? null : id, file);
        setFiles((all) => [...all, kept]);
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setLoading((n) => n - 1);
      }
    }
  };

  const writeOne = (r: RecordView, [first = [], second = [], third = []]: readonly (readonly string[])[], sendKey: string) => crm.sendEmail({
    relatedTo: r.id, to: first, cc: second, bcc: third, subject: fillMerge(subject.trim(), r, session.user, false), html: fillMerge(html, r, session.user, true),
    attachments: files.map((f) => ({ fileId: f.id })), key: sendKey,
  });
  const writeMany = async (): Promise<void> => {
    if (people.length > MOST_PEOPLE) return setError(`One e-mail can go to ${MOST_PEOPLE} people at most. Tick fewer rows.`);
    const problems: string[] = [];
    const left: string[] = [];
    const changed: RecordRef[] = [];
    let done = 0;
    for (const one of people) {
      setWritten(done);
      let name = one;
      try {
        const r = await crm.record(objectOfId(session, one) ?? '', one);
        name = nameOf(r) || one;
        const address = addressOf(r);
        if (!isEmail(address)) throw new Error('There is no e-mail address.');
        // The same key again after an unclear answer never writes a second e-mail to this person.
        changed.push(...(await writeOne(r, [[address]], `${key}-${one}`)).changed, { object: r.object, id: r.id });
        done += 1;
      } catch (e) {
        problems.push(`${name}: ${messageOf(e)}`);
        left.push(one);
      }
    }
    setWritten(null);
    tell(changed);
    if (done > 0) toast({ variant: left.length ? 'warning' : 'success', ...writtenWords(done, left.length) });
    if (!left.length) return onClose();
    setPeople(left);
    setFailed(problems);
    return undefined;
  };
  const write = async (): Promise<void> => {
    setError(null);
    setFailed([]);
    if (!subject.trim()) return setError('Enter a subject.');
    if (many) return writeMany();
    if (!id || !object) return setError('Choose the record this e-mail is about under Related To.');
    if (!view) return setError(record.error ?? 'The record is still loading. Try again.');
    const lines = [toList, cc ?? [], bcc ?? []];
    const wrong = lines.flat().find((a) => !isEmail(a));
    if (wrong) return setError(`"${wrong}" is not an e-mail address.`);
    if (!toList.length) return setError('Enter at least one address under To.');
    setWritten(0);
    try {
      const result = await writeOne(view, lines, key);
      tell([...result.changed, { object, id }]);
      toast(result.toast ? { variant: result.toast.variant, title: result.toast.title, message: result.toast.message } : { variant: 'success', title: writtenWords(1, 0).title });
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setWritten(null);
    }
    return undefined;
  };

  const editor = (): HTMLElement | null => place.body.querySelector<HTMLElement>('[contenteditable="true"]');
  const askMerge = (): void => {
    const at = document.getSelection();
    spot.current = at?.rangeCount && editor()?.contains(at.anchorNode) ? at.getRangeAt(0).cloneRange() : null;
    setOpen('merge');
  };
  const insert = (token: string): void => {
    // The window gives the focus back first.
    requestAnimationFrame(() => {
      const area = editor();
      const at = document.getSelection();
      if (!area || !at) return;
      area.focus();
      if (spot.current) { at.removeAllRanges(); at.addRange(spot.current); } else { at.selectAllChildren(area); at.collapseToEnd(); }
      document.execCommand('insertText', false, token);
    });
  };
  const fillWith = (t: EmailTemplate): void => {
    setReplacing(null);
    setTemplate(t);
    if (t.subject) setSubject(t.subject);
    setHtml(t.html);
  };
  /** Words of the person's own go only after a question; an earlier template makes way at once. */
  const pickTemplate = (t: EmailTemplate): void => {
    const own = (text: string, ...given: (string | undefined)[]): boolean => text.trim() !== '' && !given.includes(text);
    if ((t.subject && own(subject, template?.subject, about.subject)) || own(html, template?.html)) setReplacing(t);
    else fillWith(t);
  };
  const updateTemplate = async (t: EmailTemplate): Promise<void> => {
    setError(null);
    try {
      setTemplate(await crm.updateEmailTemplate(t.id, { name: t.name, folder: t.folder, shared: t.shared, version: t.version, subject, html }));
      toast({ variant: 'success', title: `The template "${t.name}" was updated.` });
    } catch (e) {
      setError(isConflict(e) ? `Somebody else changed the template "${t.name}" meanwhile. Insert it again, or save yours as a new one.` : messageOf(e));
    }
  };
  const plural = objectNamed(session, object ?? '')?.labelPlural ?? 'records';
  return (
    <>
      <InPlace place={place}
        body={(
          <div className="dl-form">
            {error && <InlineAlert variant="error">{error}</InlineAlert>}
            {noStart && <InlineAlert variant="warning">{noStart}</InlineAlert>}
            {failed.length > 0 && <InlineAlert variant="error"><p>These were not written down. Write Down tries them again.</p><ul className="slds-list_dotted">{failed.map((f) => <li key={f}>{f}</li>)}</ul></InlineAlert>}
            <InlineAlert variant="info">{NO_SENDING}</InlineAlert>
            <Input label="From" value={session.user.email} onChange={() => undefined} disabled hint={session.user.email ? undefined : 'You can enter your own e-mail address under Settings, General.'} />
            {many ? <Input label="To" value={`${people.length} ${plural}`} onChange={() => undefined} disabled hint="Each gets an e-mail of their own." /> : (
              <>
                <div className="dl-email-line">
                  <AddressInput label="To" value={toList} onChange={setTo} names={names} />
                  {cc === null && <Button variant="base" onClick={() => setCc([])}>Cc</Button>}
                  {bcc === null && <Button variant="base" onClick={() => setBcc([])}>Bcc</Button>}
                </div>
                {cc !== null && <AddressInput label="Cc" value={cc} onChange={setCc} names={names} />}
                {bcc !== null && <AddressInput label="Bcc" value={bcc} onChange={setBcc} names={names} />}
              </>
            )}
            <Input label="Subject" hideLabel placeholder="Enter Subject..." value={subject} onChange={setSubject} maxLength={255} />
            <RichTextEditor label="Email Body" hideLabel value={html} onChange={setHtml} minHeight={180}
              tools={['font', 'size', 'bold', 'italic', 'underline', 'color', 'bulletedList', 'numberedList', 'left', 'center', 'right', 'link', 'image', 'clear']}
              onAskLink={(start) => new Promise<string | null>((done) => setLinkAsked({ start, done }))}
              onAskImage={() => new Promise<Image>((done) => setImageAsked({ done }))} />
            {files.length > 0 && <PillRow label="Attached files" items={files.map((f) => ({ id: f.id, label: f.name }))} onRemove={(f) => setFiles(files.filter((x) => x.id !== f))} />}
            {!many && (about.recordIds.length > 0 ? <Input label="Related To" value={nameOf(view)} onChange={() => undefined} disabled /> : <RelatedToLookup value={picked} onChange={setPicked} />)}
          </div>
        )}
        foot={(
          <>
            <span className="dl-email-tools">
              <ButtonIcon icon="utility:attach" label="Attach file" variant="bare" onClick={() => picker.current?.click()} />
              <input ref={picker} type="file" multiple hidden onChange={(e) => { void attach(e.target.files); e.target.value = ''; }} />
              <ButtonIcon icon="utility:merge_field" label="Insert merge field" variant="bare" onMouseDown={(e) => e.preventDefault()} onClick={askMerge} />
              <MenuButton icon="utility:text_template" label="Insert, create, or update template" variant="bare" align="start" items={[
                { id: 'insert', label: 'Insert Template', onSelect: () => setOpen('template') },
                { id: 'new', label: 'Save as New Template', onSelect: () => setOpen('newTemplate') },
                ...(template ? [{ id: 'update', label: `Update "${template.name}"`, onSelect: () => void updateTemplate(template) }] : []),
              ]} />
              <ButtonIcon icon="utility:preview" label="Preview" variant="bare" onClick={() => setOpen('preview')} />
            </span>
            {many && written !== null && <span role="status">Writing {written + 1} of {people.length}</span>}
            {loading > 0 && <span role="status">Uploading...</span>}
            <Button variant="brand" disabled={written !== null || loading > 0} onClick={() => void write()}>Write Down</Button>
          </>
        )} />
      {open === 'merge' && <MergeFieldWindow fields={mergeFields(describe)} onInsert={insert} onClose={() => setOpen(null)} />}
      {open === 'preview' && <PreviewWindow to={many ? addressOf(view) : toList.join('; ')} subject={fillMerge(subject, view, session.user, false)} html={fillMerge(html, view, session.user, true)} onClose={() => setOpen(null)} />}
      {open === 'template' && <InsertTemplateWindow onPick={pickTemplate} onClose={() => setOpen(null)} />}
      {replacing && <ConfirmModal title="Insert Template" confirmLabel="Replace" onConfirm={() => fillWith(replacing)} onCancel={() => setReplacing(null)}>The template &quot;{replacing.name}&quot; replaces the subject and body you have written. Do you want to replace them?</ConfirmModal>}
      {open === 'newTemplate' && <NewTemplateWindow subject={subject} html={html} onClose={() => setOpen(null)} onSaved={(t) => { setTemplate(t); toast({ variant: 'success', title: `The template "${t.name}" was saved.` }); }} />}
      {linkAsked && <LinkWindow start={linkAsked.start} onDone={(href) => { setLinkAsked(null); linkAsked.done(href); }} />}
      {imageAsked && <ImageWindow onDone={(image) => { setImageAsked(null); imageAsked.done(image); }} />}
    </>
  );
}
