import { useEffect, useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { numberOf } from '../../../../packages/platform/src/page-engine/index.js';
import { useAskToClose } from '../../lib/unsaved';
import { Button, Card, Checkbox, formatDateTime, InlineAlert, Input, MenuButton, Modal, useArea, useToast } from '../../ui';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { isConflict, messageOf } from '../api/client';
import { fieldNamed, useButtonText, useChanges, useCrm, useFormCrm, useDescribe, useLoad, useSession, useTellChanges, type RecordRef } from '../api/context';
import { useNoteCalls } from '../notes/calls';
import { NoteBody } from '../notes/NoteBody';
import { NoteConflict } from '../notes/NoteConflict';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { saveUnlessChanged } from '../record/unless-changed';
import { Answer } from '../ui/Stencil';
import { useFiles } from './files';

export const NOTES_TITLE = 'Notes & Attachments';
const FIELDS = ['Title', 'Body', 'OwnerId', 'CreatedById', 'LastModifiedDate'];
const PRIVATE = 'IsPrivate';

interface NotesCardProps { readonly parent: RecordRef; readonly rows: number; readonly mayAdd?: boolean }

export function NotesCard({ parent, rows }: NotesCardProps) {
  const notes = useNotes(parent, rows);
  return <Card flush title={`Notes (${notes.count})`} icon="standard:note" actions={<Button onClick={notes.add}>New</Button>}>{notes.drawn}</Card>;
}

/** Notes & Attachments: the notes, then the record's files with the box to add more. */
export function NotesAndFilesCard({ parent, rows, title = NOTES_TITLE, mayAdd = true }: NotesCardProps & { readonly title?: string }) {
  const words = useButtonText();
  const notes = useNotes(parent, rows);
  const files = useFiles(parent.id, rows);
  return (
    <Card flush title={`${title} (${notes.count + files.count})`} icon="standard:file" footer={files.footer}
      actions={<MenuButton label={`Show actions for ${title}`} icon="utility:down" variant="border-filled" size="small"
        items={[{ id: 'files', label: 'Upload Files', onSelect: files.choose }, ...(mayAdd ? [{ id: 'note', label: words('NewNote'), onSelect: notes.add }] : [])]} />}>
      {notes.drawn}
      {files.drawn}
    </Card>
  );
}

function useNotes(parent: RecordRef, rows: number) {
  const crm = useCrm();
  const { timeZone } = useArea();
  const describe = useDescribe('Note');
  const [open, setOpen] = useState<RecordView | 'new' | null>(null);
  // The box "Private" is there only in a team.
  const fields = fieldNamed(describe, PRIVATE) ? [...FIELDS, PRIVATE] : FIELDS;
  const notes = useLoad(`${parent.id}:${rows}:${fields.length}`, () => crm.query({ object: 'Note', fields, filters: [{ field: 'ParentId', operator: 'equals', value: parent.id }], sort: [{ field: 'LastModifiedDate', direction: 'desc' }], limit: rows, withTotal: true }));
  useChanges([{ object: 'Note', id: '*' }], notes.reload);
  const drawn = (
    <>
      <Answer of={notes}>{({ records }) => (records.length === 0 ? null : (
        <ul className="dl-rows">
          {records.map((n) => (
            <li key={n.id}>
              <button type="button" className="slds-button slds-text-link" onClick={() => setOpen(n)}>{n.display['Title'] || 'Untitled Note'}</button>
              <div className="dl-none">{formatDateTime(String(n.values['LastModifiedDate'] ?? ''), timeZone)} by {n.display['CreatedById']}</div>
            </li>
          ))}
        </ul>
      ))}</Answer>
      {open && describe && <NoteWindow note={open === 'new' ? null : open} parent={parent} rich={fieldNamed(describe, 'Body')?.type === 'richtext'} onClose={() => setOpen(null)} />}
    </>
  );
  return { count: notes.data?.total ?? 0, drawn, add: () => setOpen('new') };
}

export function NoteWindow({ note, parent, rich, onClose }: { readonly note: RecordView | null; readonly parent: RecordRef; readonly rich: boolean; readonly onClose: () => void }) {
  const crm = useFormCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { remove } = useActions();
  const [title, setTitle] = useState(String(note?.values['Title'] ?? ''));
  const [text, setText] = useState(String(note?.values['Body'] ?? ''));
  const { user } = useSession();
  // Only its writer keeps a note to themselves, and only in a team is there a box for it.
  const privateField = fieldNamed(useDescribe('Note'), PRIVATE);
  const marks = privateField !== undefined && (!note || note.values['OwnerId'] === user.id);
  const [isPrivate, setPrivate] = useState(note?.values[PRIVATE] === true);
  /** The note as it was when this window opened it. */
  const [base, setBase] = useState<RecordValues>(note?.values ?? {});
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { open: remember } = useNoteCalls();
  const words = useButtonText();
  // The server puts a note under "Recently Viewed" of the Notes tab when it is asked for by itself.
  useEffect(() => { if (note) remember(note.id).catch(() => undefined); }, [note, remember]);
  const mayEdit = !note || note.access.edit;
  const mayDelete = note?.access.delete;
  const { close, saved: isSaved } = useAskToClose(mayEdit && (title !== String(base['Title'] ?? '') || text !== String(base['Body'] ?? '') || (marks && isPrivate !== (base[PRIVATE] === true))), onClose);
  const save = async (over = base): Promise<void> => {
    setBusy(true);
    const values = { Title: title.trim() || 'Untitled Note', Body: text, ...(marks && { [PRIVATE]: isPrivate }) };
    try {
      const saved = note
        ? await saveUnlessChanged(over, values, (lastModified) => crm.update('Note', note.id, { values, ...(lastModified && { lastModified }) }), (fields) => crm.record('Note', note.id, fields))
        : await crm.create('Note', { values: { ...values, ParentId: parent.id } });
      isSaved();
      if (!note) void remember(saved.id).catch(() => undefined);
      tell([{ object: 'Note', id: saved.id }]);
      toast({ variant: 'success', title: 'Note saved.' });
      onClose();
    } catch (e) {
      setConflict(isConflict(e));
      setError(isConflict(e) ? null : messageOf(e));
      setBusy(false);
    }
  };
  /** After a conflict: the note as it is now, to write over or to show. */
  const readAgain = (then: (now: RecordValues) => void): void => void crm.record('Note', note!.id, marks ? [...FIELDS, PRIVATE] : FIELDS).then(({ values }) => then(values), (e: unknown) => setError(messageOf(e)));
  const openNew = (now: RecordValues): void => {
    setBase(now);
    setTitle(String(now['Title'] ?? ''));
    setText(String(now['Body'] ?? ''));
    if (marks) setPrivate(now[PRIVATE] === true);
    setConflict(false);
  };
  return (
    <Modal title={note ? 'Note' : words('NewNote')} onClose={close}
      footerStart={note && mayDelete && <Button variant="text-destructive" onClick={() => { isSaved(); onClose(); remove('Note', note.id, title); }}>Delete</Button>}
      footer={<><Button onClick={close}>Cancel</Button>{mayEdit && <Button variant="brand" disabled={busy} onClick={() => void save()}>Save</Button>}</>}>
      <div className="dl-form">
        {error && <InlineAlert variant="error">{error}</InlineAlert>}
        {conflict && <NoteConflict onKeep={() => readAgain((now) => void save(now))} onOpen={() => readAgain(openNew)} />}
        <Input label="Title" hideLabel placeholder="Untitled Note" value={title} onChange={setTitle} maxLength={80} disabled={!mayEdit} />
        {rich
          ? <NoteBody value={text} onChange={setText} disabled={!mayEdit} minHeight={200} noteId={note ? async () => note.id : undefined} />
          : <textarea className="slds-textarea dl-note-text" aria-label="Note" placeholder="Enter a note..." rows={12} value={text} readOnly={!mayEdit} onChange={(e) => setText(e.target.value)} />}
        {marks && <Checkbox label={privateField.label} helpText={privateField.helpText ?? undefined} checked={isPrivate} onChange={setPrivate} />}
      </div>
    </Modal>
  );
}

function Notes({ component }: ComponentProps) {
  const { record, made } = usePage();
  return !record || made ? <Card title="Notes (0)" icon="standard:note" /> : <NotesCard parent={record} rows={numberOf(component, 'rowsToDisplay') || 6} />;
}

export const NOTES: DrawnComponent = { name: 'force:notes', draw: Notes };
